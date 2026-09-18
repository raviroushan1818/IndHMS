const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { MASTER_DIAGNOSES, MASTER_TESTS } = require('../data/masters');
const { suggestPrescriptionItems, loadTenantMasters, mergeCatalogue } = require('./masters');
const { calculateEncounterBill } = require('../services/tariffs');
const { buildPrescriptionPdf } = require('../services/prescriptionPdf');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get('/drugs/suggest', requireRoles('hospital_admin', 'doctor', 'pharmacy', 'nurse'), asyncHandler(async (req, res) => {
  const items = await suggestPrescriptionItems(req.tenantId, req.query.q || '');
  res.json(items);
}));

/** Quick-add hospital medicine so ward PRN / Rx can keep a permanent formulary record */
router.post(
  '/drugs',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Medicine name is required.' });
    const unit = String(req.body?.unit || req.body?.dose_unit || 'Nos').trim() || 'Nos';
    const form = String(req.body?.form || 'TABLET').trim() || 'TABLET';
    const route = String(req.body?.route || 'Oral').trim() || 'Oral';
    const codeRaw = String(req.body?.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const code =
      codeRaw ||
      `MED-${name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24)}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const meta = {
      generic: name,
      unit,
      form,
      route,
      price: req.body?.price != null ? Number(req.body.price) : 0,
    };
    const result = await pool.query(
      `INSERT INTO hospital_masters (tenant_id, item_type, code, name, meta)
       VALUES ($1, 'medicine', $2, $3, $4::jsonb)
       ON CONFLICT (tenant_id, item_type, code)
       DO UPDATE SET name = EXCLUDED.name, meta = hospital_masters.meta || EXCLUDED.meta,
                     is_active = TRUE, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [req.tenantId, code, name, JSON.stringify(meta)]
    );
    await auditLog(req.userId, 'UPSERT_MASTER', 'MASTERS', { item_type: 'medicine', code }, req);
    const row = result.rows[0];
    res.status(201).json({
      id: row.code,
      code: row.code,
      name: row.name,
      unit: meta.unit,
      form: meta.form,
      route: meta.route,
      category: 'medicine',
      source: 'hospital',
    });
  })
);

router.get('/diagnoses/suggest', requireRoles('hospital_admin', 'doctor'), asyncHandler(async (req, res) => {
  const query = (req.query.q || '').toLowerCase();
  const tenantRows = await loadTenantMasters(req.tenantId, 'diagnosis');
  const merged = mergeCatalogue('diagnosis', tenantRows);
  const builtinFallback = MASTER_DIAGNOSES.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'diagnosis',
    meta: d,
  }));
  const list = merged.length ? merged : builtinFallback;
  res.json(
    list
      .filter((d) => d.code.toLowerCase().includes(query) || d.name.toLowerCase().includes(query))
      .map((d) => ({ code: d.code, name: d.name }))
  );
}));

router.get('/tests/suggest', requireRoles('hospital_admin', 'doctor', 'lab'), asyncHandler(async (req, res) => {
  const query = (req.query.q || '').toLowerCase();
  const tenantRows = await loadTenantMasters(req.tenantId, 'lab_test');
  const merged = mergeCatalogue('lab_test', tenantRows);
  const builtinFallback = MASTER_TESTS.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'lab_test',
    meta: d,
  }));
  const list = merged.length ? merged : builtinFallback;
  res.json(
    list
      .filter((t) => t.code.toLowerCase().includes(query) || t.name.toLowerCase().includes(query))
      .map((t) => ({ code: t.code, name: t.name, price: t.meta?.price }))
  );
}));

router.post(
  '/prescriptions',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const { encounter_id, uhid, items, clinical_notes, complaints, diagnoses, chief_complaint, template_id } =
      req.body;
    if (!Array.isArray(items) || !items.length) {
      return res.status(400).json({ error: 'Add at least one medicine or hospital item to the prescription.' });
    }
    const enc = await pool.query(
      'SELECT id FROM encounters WHERE id = $1 AND tenant_id = $2',
      [encounter_id, req.tenantId]
    );
    if (!enc.rows.length) return res.status(404).json({ error: 'Encounter not found' });

    const client = await pool.connect();
    let prescriptionId;
    try {
      await client.query('BEGIN');
      const presRes = await client.query(
        `INSERT INTO prescriptions (tenant_id, encounter_id, uhid, doctor_id, items, clinical_notes, status, template_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'PENDING_DISPENSE', $7) RETURNING id`,
        [
          req.tenantId,
          encounter_id,
          uhid,
          req.userId,
          JSON.stringify(items),
          clinical_notes,
          template_id || null,
        ]
      );
      prescriptionId = presRes.rows[0].id;

      if (chief_complaint != null || clinical_notes != null) {
        await client.query(
          `UPDATE encounters SET
             chief_complaint = COALESCE($1, chief_complaint),
             clinical_notes = COALESCE($2, clinical_notes)
           WHERE id = $3 AND tenant_id = $4`,
          [chief_complaint || null, clinical_notes || null, encounter_id, req.tenantId]
        );
      }

      if (Array.isArray(complaints)) {
        await client.query(`DELETE FROM encounter_complaints WHERE encounter_id = $1 AND tenant_id = $2`, [
          encounter_id,
          req.tenantId,
        ]);
        for (let i = 0; i < complaints.length; i += 1) {
          const c = complaints[i];
          const text = (c.text || c.name || '').trim();
          if (!text) continue;
          await client.query(
            `INSERT INTO encounter_complaints (tenant_id, encounter_id, code, text, sort_order)
             VALUES ($1, $2, $3, $4, $5)`,
            [req.tenantId, encounter_id, c.code || null, text, i]
          );
        }
      }

      if (Array.isArray(diagnoses)) {
        await client.query(`DELETE FROM encounter_diagnoses WHERE encounter_id = $1 AND tenant_id = $2`, [
          encounter_id,
          req.tenantId,
        ]);
        for (let i = 0; i < diagnoses.length; i += 1) {
          const d = diagnoses[i];
          const code = (d.code || '').trim();
          const label = (d.label || d.name || '').trim();
          if (!code || !label) continue;
          await client.query(
            `INSERT INTO encounter_diagnoses (tenant_id, encounter_id, code, label, is_primary, sort_order)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [req.tenantId, encounter_id, code, label, Boolean(d.is_primary) || i === 0, i]
          );
        }
      }

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    const calc = await calculateEncounterBill(req.tenantId, encounter_id);
    await pool.query(`UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3`, [
      calc.total,
      encounter_id,
      req.tenantId,
    ]);

    await auditLog(req.userId, 'WRITE_PRESCRIPTION', 'CLINICAL', { prescriptionId, uhid }, req);
    broadcast('PRESCRIPTION_CREATED', { prescriptionId, uhid }, req.tenantId);
    res.status(201).json({
      prescriptionId,
      message: 'Prescription signed. Sent to hospital pharmacy for dispensing.',
      pdfUrl: `/api/prescriptions/${prescriptionId}/pdf`,
    });
  })
);

router.get(
  '/prescriptions/:id/pdf',
  requireRoles('hospital_admin', 'doctor', 'pharmacy', 'nurse', 'billing'),
  asyncHandler(async (req, res) => {
    const pdf = await buildPrescriptionPdf(req.tenantId, req.params.id, {
      templateId: req.query.template_id || null,
    });
    if (!pdf) return res.status(404).json({ error: 'Prescription not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="prescription-${pdf.uhid || req.params.id}.pdf"`
    );
    res.send(pdf.buffer);
  })
);

module.exports = router;
