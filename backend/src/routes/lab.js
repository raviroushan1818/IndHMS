const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { getMasterPrice, getTariffMap, calculateEncounterBill } = require('../services/tariffs');
const {
  flagForValue,
  normalizeResultData,
  getLabPanelForTenant,
  listLabPanelsForTenant,
  sanitizeComponents,
  getBuiltinLabPanel,
} = require('../data/labPanels');
const { buildLabReportPdf } = require('../services/labReportPdf');
const {
  labAttachmentUpload,
  safeOriginalName,
  persistLabAttachment,
  removeAttachmentQuiet,
  sendStoredFile,
  MAX_BYTES,
} = require('../utils/uploads');

const router = express.Router();
router.use(requireAuth, requireTenant);

function parseResultBody(req) {
  if (req.is('multipart/form-data') && req.body?.payload) {
    try {
      return typeof req.body.payload === 'string' ? JSON.parse(req.body.payload) : req.body.payload;
    } catch {
      return {};
    }
  }
  return req.body || {};
}

function runLabUpload(req, res, next) {
  const ct = String(req.headers['content-type'] || '');
  if (!ct.includes('multipart/form-data')) return next();
  labAttachmentUpload(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE'
        ? `Attachment too large (max ${Math.round(MAX_BYTES / (1024 * 1024))} MB).`
        : err.message || 'Upload failed';
      return res.status(400).json({ error: msg });
    }
    next();
  });
}

router.get(
  '/panels',
  requireRoles('hospital_admin', 'lab', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    res.json(await listLabPanelsForTenant(req.tenantId));
  })
);

router.get(
  '/panels/:testCode',
  requireRoles('hospital_admin', 'lab', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const panel = await getLabPanelForTenant(req.tenantId, req.params.testCode);
    res.json(panel);
  })
);

/** Admin / lab tech: save custom result-entry format for a lab test */
router.put(
  '/panels/:testCode',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const testCode = String(req.params.testCode || '').trim();
    const { name, section, components, freeform, price } = req.body || {};
    if (!testCode) return res.status(400).json({ error: 'Test code required' });

    const builtin = getBuiltinLabPanel(testCode);
    const cleanComponents = sanitizeComponents(components);
    const displayName = String(name || builtin?.name || testCode).trim();
    const meta = {
      section: section || builtin?.section || 'Laboratory',
      components: cleanComponents,
      freeform: Boolean(freeform) && !cleanComponents.length,
    };
    if (price !== undefined && price !== '' && price != null) meta.price = Number(price);
    else if (builtin?.price != null) meta.price = builtin.price;

    const result = await pool.query(
      `INSERT INTO hospital_masters (tenant_id, item_type, code, name, meta)
       VALUES ($1, 'lab_test', $2, $3, $4::jsonb)
       ON CONFLICT (tenant_id, item_type, code)
       DO UPDATE SET name = EXCLUDED.name,
                     meta = hospital_masters.meta || EXCLUDED.meta,
                     is_active = TRUE,
                     updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [req.tenantId, testCode, displayName, JSON.stringify(meta)]
    );
    await auditLog(req.userId, 'UPSERT_LAB_PANEL', 'LAB', { test_code: testCode }, req);
    const panel = await getLabPanelForTenant(req.tenantId, testCode);
    res.json({ master: result.rows[0], panel });
  })
);

router.get(
  '/',
  requireRoles('hospital_admin', 'lab', 'doctor', 'nurse', 'billing'),
  asyncHandler(async (req, res) => {
    const orders = await pool.query(
      `SELECT lo.*,
              p.full_name, p.gender, p.date_of_birth, p.phone_number,
              (SELECT lr.result_data FROM lab_results lr
               WHERE lr.lab_order_id = lo.id ORDER BY lr.resulted_at DESC LIMIT 1) AS result_data,
              (SELECT lr.resulted_at FROM lab_results lr
               WHERE lr.lab_order_id = lo.id ORDER BY lr.resulted_at DESC LIMIT 1) AS resulted_at,
              (SELECT CASE WHEN lr.attachment_path IS NOT NULL AND lr.attachment_path <> '' THEN true ELSE false END
               FROM lab_results lr
               WHERE lr.lab_order_id = lo.id ORDER BY lr.resulted_at DESC LIMIT 1) AS has_attachment,
              (SELECT lr.attachment_name FROM lab_results lr
               WHERE lr.lab_order_id = lo.id ORDER BY lr.resulted_at DESC LIMIT 1) AS attachment_name
       FROM lab_orders lo
       LEFT JOIN patients p ON p.uhid = lo.uhid AND p.tenant_id = lo.tenant_id
       WHERE lo.tenant_id = $1
       ORDER BY lo.ordered_at DESC
       LIMIT 100`,
      [req.tenantId]
    );
    res.json(orders.rows);
  })
);

router.get(
  '/check-duplicate',
  requireRoles('hospital_admin', 'doctor', 'lab'),
  asyncHandler(async (req, res) => {
    const { uhid, test_code } = req.query;
    const dupRes = await pool.query(
      `SELECT id, test_name, status, ordered_at FROM lab_orders
       WHERE tenant_id = $1 AND uhid = $2 AND test_code = $3 AND ordered_at >= CURRENT_DATE`,
      [req.tenantId, uhid, test_code]
    );
    if (dupRes.rows.length) return res.json({ duplicate: true, order: dupRes.rows[0] });
    res.json({ duplicate: false });
  })
);

router.get(
  '/:id',
  requireRoles('hospital_admin', 'lab', 'doctor', 'nurse', 'billing'),
  asyncHandler(async (req, res) => {
    const order = await pool.query(
      `SELECT lo.*, p.full_name, p.gender, p.date_of_birth, p.phone_number,
              u.full_name AS ordered_by_name
       FROM lab_orders lo
       JOIN patients p ON p.uhid = lo.uhid
       LEFT JOIN users u ON u.id = lo.ordered_by
       WHERE lo.id = $1 AND lo.tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    if (!order.rows.length) return res.status(404).json({ error: 'Lab order not found' });
    const result = await pool.query(
      `SELECT lr.*, tech.full_name AS resulted_by_name
       FROM lab_results lr
       LEFT JOIN users tech ON tech.id = lr.resulted_by
       WHERE lr.lab_order_id = $1
       ORDER BY lr.resulted_at DESC
       LIMIT 1`,
      [req.params.id]
    );
    const panel = await getLabPanelForTenant(req.tenantId, order.rows[0].test_code);
    res.json({
      order: order.rows[0],
      result: result.rows[0] || null,
      panel,
      normalized: result.rows[0]
        ? normalizeResultData(result.rows[0].result_data, order.rows[0].test_code)
        : null,
    });
  })
);

router.get(
  '/:id/pdf',
  requireRoles('hospital_admin', 'lab', 'doctor', 'nurse', 'billing'),
  asyncHandler(async (req, res) => {
    const pdf = await buildLabReportPdf(req.tenantId, req.params.id);
    if (!pdf) return res.status(404).json({ error: 'Lab order not found' });
    if (pdf.error) return res.status(400).json({ error: pdf.error });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="lab-report-${pdf.uhid || req.params.id}-${pdf.test_code || 'report'}.pdf"`
    );
    res.send(pdf.buffer);
  })
);

router.get(
  '/:id/attachment',
  requireRoles('hospital_admin', 'lab', 'doctor', 'nurse', 'billing', 'reception'),
  asyncHandler(async (req, res) => {
    const row = await pool.query(
      `SELECT lr.attachment_path, lr.attachment_mime, lr.attachment_name
       FROM lab_results lr
       JOIN lab_orders lo ON lo.id = lr.lab_order_id
       WHERE lo.id = $1 AND lo.tenant_id = $2
       ORDER BY lr.resulted_at DESC
       LIMIT 1`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length || !row.rows[0].attachment_path) {
      return res.status(404).json({ error: 'No attachment found for this lab order.' });
    }
    try {
      await sendStoredFile(res, {
        storedPath: row.rows[0].attachment_path,
        mime: row.rows[0].attachment_mime,
        downloadName: safeOriginalName(row.rows[0].attachment_name || 'lab-attachment'),
      });
    } catch (e) {
      res.status(e.status || 500).json({ error: e.message || 'Could not open attachment.' });
    }
  })
);

router.post(
  '/remarks/suggest',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const {
      test_name,
      test_code,
      patient_name,
      gender,
      components,
      free_text,
      remarks,
    } = req.body || {};
    const { generateLabRemarks } = require('../services/geminiLabRemarks');
    const text = await generateLabRemarks({
      testName: test_name,
      testCode: test_code,
      patientName: patient_name,
      gender,
      components: Array.isArray(components) ? components : [],
      freeText: free_text || '',
      existingRemarks: remarks || '',
    });
    res.json({ remarks: text, model: require('../config').gemini.model });
  })
);

router.post(
  '/',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const { encounter_id, uhid, test_code, test_name } = req.body;
    const orderRes = await pool.query(
      `INSERT INTO lab_orders (tenant_id, encounter_id, uhid, test_code, test_name, status, ordered_by)
       VALUES ($1, $2, $3, $4, $5, 'ORDERED', $6) RETURNING id`,
      [req.tenantId, encounter_id, uhid, test_code, test_name, req.userId]
    );
    const tariffs = await getTariffMap(req.tenantId);
    const price = await getMasterPrice(req.tenantId, 'lab_test', test_code, tariffs);
    await pool.query(
      `UPDATE bills SET total_amount = total_amount + $1 WHERE encounter_id = $2 AND tenant_id = $3`,
      [price, encounter_id, req.tenantId]
    );
    const orderId = orderRes.rows[0].id;
    await auditLog(req.userId, 'CREATE_LAB_ORDER', 'LAB', { orderId, test_code }, req);
    broadcast('LAB_ORDER_STATUS_CHANGED', { orderId, status: 'ORDERED' }, req.tenantId);
    try {
      const { queueEncounterBillingSync } = require('../services/billingSync');
      queueEncounterBillingSync(req.tenantId, encounter_id, req.userId, req.roles);
    } catch {
      /* ignore */
    }
    res.status(201).json({ orderId, message: 'Lab test ordered' });
  })
);

router.post(
  '/:id/accept',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const check = await pool.query(
      'SELECT status FROM lab_orders WHERE id = $1 AND tenant_id = $2',
      [req.params.id, req.tenantId]
    );
    if (!check.rows.length) return res.status(404).json({ error: 'Lab order not found' });
    if (check.rows[0].status !== 'ORDERED') {
      return res.status(400).json({ error: `Cannot accept order in status ${check.rows[0].status}` });
    }
    await pool.query(
      "UPDATE lab_orders SET status = 'ACCEPTED', accepted_by = $1, accepted_at = CURRENT_TIMESTAMP WHERE id = $2",
      [req.userId, req.params.id]
    );
    await auditLog(req.userId, 'ACCEPT_LAB_ORDER', 'LAB', { order_id: req.params.id }, req);
    broadcast('LAB_ORDER_STATUS_CHANGED', { orderId: req.params.id, status: 'ACCEPTED' }, req.tenantId);
    const codeRow = await pool.query('SELECT test_code FROM lab_orders WHERE id = $1', [req.params.id]);
    const panel = await getLabPanelForTenant(req.tenantId, codeRow.rows[0]?.test_code);
    res.json({ message: 'Lab order accepted', panel });
  })
);

router.post(
  '/:id/result',
  requireRoles('hospital_admin', 'lab'),
  runLabUpload,
  asyncHandler(async (req, res) => {
    const body = parseResultBody(req);
    const { result_data, components, remarks } = body;
    const hasFile = Boolean(req.file);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const check = await client.query(
        'SELECT status, test_code, test_name FROM lab_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [req.params.id, req.tenantId]
      );
      if (!check.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Lab order not found' });
      }
      const status = check.rows[0].status;
      if (!['ACCEPTED', 'ORDERED'].includes(status)) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Cannot enter results for order in status ${status}`,
        });
      }

      const panel = await getLabPanelForTenant(req.tenantId, check.rows[0].test_code);
      let payload = result_data;
      if (Array.isArray(components) && components.length) {
        const mapped = components.map((c) => {
          const def = panel?.components?.find((p) => p.code === c.code) || {};
          const merged = {
            code: c.code || def.code,
            name: c.name || def.name || c.code,
            value: c.value,
            unit: c.unit != null ? c.unit : def.unit,
            ref_low: c.ref_low != null ? c.ref_low : def.ref_low,
            ref_high: c.ref_high != null ? c.ref_high : def.ref_high,
            ref_note: c.ref_note || def.ref_note,
          };
          merged.flag = c.flag || flagForValue(merged.value, merged);
          return merged;
        });
        payload = {
          format: 'panel',
          panel_code: check.rows[0].test_code,
          section: panel?.section || 'Laboratory',
          remarks: remarks || '',
          components: mapped,
        };
      } else if (payload && typeof payload === 'object' && !payload.format) {
        payload = { format: 'text', value: payload.value || '', remarks: remarks || payload.remarks || '' };
      } else if (!payload && (remarks || hasFile)) {
        payload = {
          format: 'text',
          value: hasFile && !String(remarks || '').trim() ? 'See attached file.' : '',
          remarks: remarks || '',
        };
      }

      const hasComponentValue =
        Array.isArray(components) && components.some((c) => String(c.value || '').trim());
      const hasTextValue = payload && String(payload.value || '').trim();
      if (!hasComponentValue && !hasTextValue && !hasFile) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Enter at least one result value or attach a file.',
        });
      }

      if (!payload) {
        payload = {
          format: 'text',
          value: hasFile ? 'See attached file.' : '',
          remarks: remarks || '',
        };
      } else if (payload.format === 'text' && !String(payload.value || '').trim() && hasFile) {
        payload.value = 'See attached file.';
      }

      let attachmentPath = null;
      let attachmentMime = null;
      let attachmentName = null;
      if (req.file) {
        const saved = await persistLabAttachment(req);
        attachmentPath = saved.path;
        attachmentMime = saved.mime;
        attachmentName = saved.name;
      }

      try {
        await client.query("UPDATE lab_orders SET status = 'RESULTED' WHERE id = $1", [req.params.id]);
        await client.query(
          `INSERT INTO lab_results
             (lab_order_id, result_data, resulted_by, attachment_path, attachment_mime, attachment_name)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            req.params.id,
            JSON.stringify(payload),
            req.userId,
            attachmentPath,
            attachmentMime,
            attachmentName,
          ]
        );
        await client.query('COMMIT');
      } catch (err) {
        await removeAttachmentQuiet(attachmentPath);
        throw err;
      }
      await auditLog(
        req.userId,
        'RESULT_LAB_ORDER',
        'LAB',
        {
          order_id: req.params.id,
          has_attachment: hasFile,
          attachment_name: attachmentName,
          storage: attachmentPath && String(attachmentPath).startsWith('gcs://') ? 'gcs' : 'local',
        },
        req
      );
      broadcast('LAB_ORDER_STATUS_CHANGED', { orderId: req.params.id, status: 'RESULTED' }, req.tenantId);
      res.json({
        message: 'Results submitted',
        pdfUrl: `/api/lab-orders/${req.params.id}/pdf`,
        attachmentUrl: hasFile ? `/api/lab-orders/${req.params.id}/attachment` : null,
        attachmentName,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/cancel',
  requireRoles('hospital_admin', 'doctor', 'nurse', 'lab'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const orderRes = await client.query(
        'SELECT status, encounter_id FROM lab_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [req.params.id, req.tenantId]
      );
      if (!orderRes.rows.length) return res.status(404).json({ error: 'Lab order not found' });
      const { status, encounter_id } = orderRes.rows[0];
      if (status !== 'ORDERED') {
        return res.status(400).json({
          error: 'Cancellation Locked: order already accepted/processed.',
        });
      }
      await client.query("UPDATE lab_orders SET status = 'CANCELLED' WHERE id = $1", [req.params.id]);
      const calc = await calculateEncounterBill(req.tenantId, encounter_id);
      await client.query(
        `UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3`,
        [calc.total, encounter_id, req.tenantId]
      );
      await client.query('COMMIT');
      await auditLog(req.userId, 'CANCEL_LAB_ORDER', 'LAB', { order_id: req.params.id }, req);
      broadcast('LAB_ORDER_STATUS_CHANGED', { orderId: req.params.id, status: 'CANCELLED' }, req.tenantId);
      res.json({ message: 'Lab order cancelled' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
