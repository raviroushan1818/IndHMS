const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { calculateEncounterBill } = require('../services/tariffs');
const { MASTER_COMPLAINTS } = require('../data/masters');
const { loadTenantMasters, mergeCatalogue } = require('./masters');
const {
  getActiveDietOrder,
  assignEncounterDiet,
  clearEncounterDiet,
} = require('../services/dietOrders');
const { normalizeRxForm, hasRxFormContent } = require('../services/prescriptionTemplateSchema');

const router = express.Router();
router.use(requireAuth, requireTenant);

async function getTenantConfig(tenantId) {
  const t = await pool.query(`SELECT config FROM tenants WHERE id = $1`, [tenantId]);
  return t.rows[0]?.config || {};
}

function vitalsEnabled(config) {
  if (config && typeof config.vitals_enabled === 'boolean') return config.vitals_enabled;
  return true;
}

async function loadVitalsWithRecorder(tenantId, encounterId) {
  const vitals = await pool.query(
    `SELECT vv.*,
            u.full_name AS recorded_by_name,
            u.email AS recorded_by_email,
            (
              SELECT utr.role
              FROM user_tenant_roles utr
              WHERE utr.user_id = vv.recorded_by
                AND utr.tenant_id = vv.tenant_id
                AND utr.status = 'active'
              ORDER BY CASE utr.role
                WHEN 'nurse' THEN 0
                WHEN 'doctor' THEN 1
                WHEN 'hospital_admin' THEN 2
                ELSE 3
              END
              LIMIT 1
            ) AS recorded_by_role
     FROM visit_vitals vv
     LEFT JOIN users u ON u.id = vv.recorded_by
     WHERE vv.encounter_id = $1 AND vv.tenant_id = $2`,
    [encounterId, tenantId]
  );
  return vitals.rows[0] || null;
}

async function loadVisitBundle(tenantId, encounterId) {
  const enc = await pool.query(
    `SELECT e.*, p.full_name, p.gender, p.date_of_birth, p.phone_number, p.abha_id,
            u.full_name AS doctor_name,
            d.name AS department_name, s.name AS specialty_name,
            b.id AS bed_id, b.bed_number, w.name AS ward_name, w.type AS ward_type
     FROM encounters e
     JOIN patients p ON p.uhid = e.uhid
     LEFT JOIN users u ON u.id = e.primary_doctor_id
     LEFT JOIN hospital_departments d ON d.id = e.department_id
     LEFT JOIN hospital_specialties s ON s.id = e.specialty_id
     LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
     LEFT JOIN beds b ON b.id = ba.bed_id
     LEFT JOIN wards w ON w.id = b.ward_id
     WHERE e.id = $1 AND e.tenant_id = $2`,
    [encounterId, tenantId]
  );
  if (!enc.rows.length) return null;
  const encounter = enc.rows[0];

  const [vitalsRow, diagnoses, complaints, services, prescriptions, labs, lastVisit, dietOrder] =
    await Promise.all([
    loadVitalsWithRecorder(tenantId, encounterId),
    pool.query(
      `SELECT * FROM encounter_diagnoses WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order, is_primary DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT * FROM encounter_complaints WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT * FROM service_orders WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'CANCELLED' ORDER BY ordered_at`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT id, items, clinical_notes, status, created_at FROM prescriptions
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT id, test_code, test_name, status, ordered_at FROM lab_orders
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY ordered_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT e.id, e.admitted_at, e.discharged_at, e.chief_complaint, e.clinical_notes, e.visit_status,
              (SELECT json_agg(json_build_object('code', d.code, 'label', d.label, 'is_primary', d.is_primary)
                 ORDER BY d.sort_order)
               FROM encounter_diagnoses d WHERE d.encounter_id = e.id) AS diagnoses,
              (SELECT json_agg(json_build_object('items', pr.items, 'clinical_notes', pr.clinical_notes, 'created_at', pr.created_at)
                 ORDER BY pr.created_at DESC)
               FROM prescriptions pr WHERE pr.encounter_id = e.id) AS prescriptions
       FROM encounters e
       WHERE e.tenant_id = $1 AND e.uhid = $2 AND e.id <> $3
         AND (e.status = 'DISCHARGED' OR e.visit_status = 'COMPLETED')
       ORDER BY COALESCE(e.discharged_at, e.admitted_at) DESC
       LIMIT 1`,
      [tenantId, encounter.uhid, encounterId]
    ),
    getActiveDietOrder(tenantId, encounterId),
  ]);

  const bill = await calculateEncounterBill(tenantId, encounterId);
  const config = await getTenantConfig(tenantId);

  return {
    encounter,
    vitals: vitalsRow,
    diagnoses: diagnoses.rows,
    complaints: complaints.rows,
    services: services.rows,
    prescriptions: prescriptions.rows,
    lab_orders: labs.rows,
    diet_order: dietOrder,
    last_visit: lastVisit.rows[0] || null,
    suggested_total: bill.total,
    bill_details: bill.details,
    vitals_enabled: vitalsEnabled(config),
  };
}

async function replaceComplaints(client, tenantId, encounterId, complaints) {
  await client.query(`DELETE FROM encounter_complaints WHERE encounter_id = $1 AND tenant_id = $2`, [
    encounterId,
    tenantId,
  ]);
  const list = Array.isArray(complaints) ? complaints : [];
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i];
    const text = (c.text || c.name || c.label || '').trim();
    if (!text) continue;
    await client.query(
      `INSERT INTO encounter_complaints (tenant_id, encounter_id, code, text, sort_order)
       VALUES ($1, $2, $3, $4, $5)`,
      [tenantId, encounterId, c.code || null, text, i]
    );
  }
}

async function replaceDiagnoses(client, tenantId, encounterId, diagnoses) {
  await client.query(`DELETE FROM encounter_diagnoses WHERE encounter_id = $1 AND tenant_id = $2`, [
    encounterId,
    tenantId,
  ]);
  const list = Array.isArray(diagnoses) ? diagnoses : [];
  for (let i = 0; i < list.length; i += 1) {
    const d = list[i];
    const label = (d.label || d.name || '').trim();
    if (!label) continue;
    let code = (d.code || '').trim();
    if (!code) {
      const slug = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      code = `CUSTOM-${slug || i + 1}`;
    }
    await client.query(
      `INSERT INTO encounter_diagnoses (tenant_id, encounter_id, code, label, is_primary, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [tenantId, encounterId, code, label, Boolean(d.is_primary) || i === 0, i]
    );
  }
}

router.get(
  '/queue',
  requireRoles('hospital_admin', 'doctor', 'reception', 'nurse'),
  asyncHandler(async (req, res) => {
    // Optional narrow filter; Doctor Station loads all active patients by default.
    const mine = req.query.mine === '1' || req.query.mine === 'true';
    const doctorFilter = mine ? req.userId : null;

    const rows = await pool.query(
      `SELECT e.id, e.uhid, e.encounter_type, e.status, e.visit_status, e.primary_doctor_id,
              e.admitted_at, e.appointment_id, e.chief_complaint, e.department_id, e.specialty_id,
              p.full_name, p.gender, p.phone_number, p.date_of_birth,
              u.full_name AS doctor_name,
              d.name AS department_name, s.name AS specialty_name,
              a.scheduled_at AS appointment_at, a.reason AS appointment_reason,
              b.bed_number, w.name AS ward_name, w.type AS ward_type,
              CASE
                WHEN e.encounter_type = 'IPD' THEN 'admitted'
                WHEN e.encounter_type = 'EMERGENCY' AND ba.id IS NOT NULL THEN 'admitted'
                ELSE 'opd'
              END AS queue_group
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid
       LEFT JOIN users u ON u.id = e.primary_doctor_id
       LEFT JOIN appointments a ON a.id = e.appointment_id
       LEFT JOIN hospital_departments d ON d.id = e.department_id
       LEFT JOIN hospital_specialties s ON s.id = e.specialty_id
       LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
       LEFT JOIN beds b ON b.id = ba.bed_id
       LEFT JOIN wards w ON w.id = b.ward_id
       WHERE e.tenant_id = $1
         AND e.status = 'ACTIVE'
         AND (
           -- OPD / ER consults still open (any day — unfinished visits stay visible)
           (
             e.encounter_type IN ('OPD', 'EMERGENCY')
             AND e.visit_status IN ('WAITING', 'IN_CONSULT')
           )
           -- All active IPD admissions
           OR e.encounter_type = 'IPD'
           -- Overnight emergency still on a ward bed
           OR (
             e.encounter_type = 'EMERGENCY'
             AND ba.id IS NOT NULL
           )
         )
         AND (
           $2::uuid IS NULL
           OR e.primary_doctor_id = $2
           OR e.primary_doctor_id IS NULL
         )
        AND ($3::uuid IS NULL OR e.department_id = $3::uuid)
        AND ($4::uuid IS NULL OR e.specialty_id = $4::uuid)
       ORDER BY
         CASE
           WHEN e.encounter_type = 'IPD' THEN 1
           WHEN e.encounter_type = 'EMERGENCY' AND ba.id IS NOT NULL THEN 1
           ELSE 0
         END,
         CASE e.visit_status
           WHEN 'IN_CONSULT' THEN 0
           WHEN 'WAITING' THEN 1
           WHEN 'COMPLETED' THEN 2
           ELSE 3
         END,
         e.admitted_at ASC`,
      [req.tenantId, doctorFilter, req.query.department_id || null, req.query.specialty_id || null]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/settings/clinical',
  requireRoles('hospital_admin', 'doctor', 'reception', 'nurse'),
  asyncHandler(async (req, res) => {
    const config = await getTenantConfig(req.tenantId);
    res.json({
      vitals_enabled: vitalsEnabled(config),
      opd_default_consult_fee: config.opd_default_consult_fee ?? null,
    });
  })
);

router.get(
  '/complaints/suggest',
  requireRoles('hospital_admin', 'doctor', 'reception', 'nurse'),
  asyncHandler(async (req, res) => {
    const query = (req.query.q || '').toLowerCase();
    const tenantRows = await loadTenantMasters(req.tenantId, 'complaint');
    const merged = mergeCatalogue('complaint', tenantRows);
    const builtinFallback = MASTER_COMPLAINTS.map((d) => ({
      code: d.code,
      name: d.name,
      item_type: 'complaint',
      meta: d,
    }));
    const list = merged.length ? merged : builtinFallback;
    res.json(
      list
        .filter((d) => d.code.toLowerCase().includes(query) || d.name.toLowerCase().includes(query))
        .map((d) => ({ code: d.code, name: d.name }))
        .slice(0, 40)
    );
  })
);

router.get(
  '/services/suggest',
  requireRoles('hospital_admin', 'doctor', 'reception', 'billing'),
  asyncHandler(async (req, res) => {
    const query = (req.query.q || '').toLowerCase();
    const tenantRows = await loadTenantMasters(req.tenantId, 'service');
    const merged = mergeCatalogue('service', tenantRows);
    res.json(
      merged
        .filter((d) => d.code.toLowerCase().includes(query) || d.name.toLowerCase().includes(query))
        .map((d) => ({
          code: d.code,
          name: d.name,
          price: d.meta?.price != null ? Number(d.meta.price) : undefined,
        }))
        .slice(0, 40)
    );
  })
);

router.get(
  '/:encounterId',
  requireRoles('hospital_admin', 'doctor', 'reception', 'nurse', 'billing'),
  asyncHandler(async (req, res) => {
    const visit = await loadVisitBundle(req.tenantId, req.params.encounterId);
    if (!visit) return res.status(404).json({ error: 'Visit not found' });
    res.json(visit);
  })
);

router.patch(
  '/:encounterId',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const {
      visit_status,
      chief_complaint,
      clinical_notes,
      follow_up_at,
      complaints,
      diagnoses,
      start_consult,
      items,
      rx_form,
      template_id,
    } = req.body || {};

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const encRes = await client.query(
        `SELECT * FROM encounters WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.encounterId, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Visit not found' });
      }

      let nextStatus = visit_status || encRes.rows[0].visit_status;
      if (start_consult) nextStatus = 'IN_CONSULT';
      if (nextStatus && !['ARRIVING', 'WAITING', 'IN_CONSULT', 'COMPLETED'].includes(nextStatus)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Invalid visit_status' });
      }

      const formNormalized = rx_form !== undefined ? normalizeRxForm(rx_form) : null;

      await client.query(
        `UPDATE encounters SET
           visit_status = COALESCE($1, visit_status),
           chief_complaint = COALESCE($2, chief_complaint),
           clinical_notes = COALESCE($3, clinical_notes),
           follow_up_at = COALESCE($4, follow_up_at),
           primary_doctor_id = COALESCE(primary_doctor_id, $5),
           rx_form = COALESCE($7::jsonb, rx_form)
         WHERE id = $6`,
        [
          nextStatus || null,
          chief_complaint !== undefined ? chief_complaint : null,
          clinical_notes !== undefined ? clinical_notes : null,
          follow_up_at || null,
          req.userId,
          req.params.encounterId,
          formNormalized ? JSON.stringify(formNormalized) : null,
        ]
      );

      if (complaints !== undefined) {
        await replaceComplaints(client, req.tenantId, req.params.encounterId, complaints);
      }
      if (diagnoses !== undefined) {
        await replaceDiagnoses(client, req.tenantId, req.params.encounterId, diagnoses);
      }

      // Persist draft medicines so reload / Medical Records stay in sync before Sign & complete
      if (Array.isArray(items)) {
        const existing = await client.query(
          `SELECT id FROM prescriptions
           WHERE encounter_id = $1 AND tenant_id = $2
             AND status IN ('DRAFT', 'PENDING_DISPENSE')
           ORDER BY created_at DESC LIMIT 1`,
          [req.params.encounterId, req.tenantId]
        );
        if (items.length === 0 && existing.rows.length) {
          await client.query(`DELETE FROM prescriptions WHERE id = $1 AND status = 'DRAFT'`, [
            existing.rows[0].id,
          ]);
        } else if (items.length) {
          if (existing.rows.length) {
            await client.query(
              `UPDATE prescriptions SET items = $1::jsonb, clinical_notes = COALESCE($2, clinical_notes),
                 doctor_id = COALESCE(doctor_id, $3),
                 template_id = COALESCE($5, template_id),
                 form_values = COALESCE($6::jsonb, form_values)
               WHERE id = $4`,
              [
                JSON.stringify(items),
                clinical_notes || null,
                req.userId,
                existing.rows[0].id,
                template_id || null,
                formNormalized ? JSON.stringify(formNormalized) : null,
              ]
            );
          } else {
            await client.query(
              `INSERT INTO prescriptions
                 (tenant_id, encounter_id, uhid, doctor_id, items, clinical_notes, status, template_id, form_values)
               VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT', $7, $8::jsonb)`,
              [
                req.tenantId,
                req.params.encounterId,
                encRes.rows[0].uhid,
                req.userId,
                JSON.stringify(items),
                clinical_notes || null,
                template_id || null,
                formNormalized ? JSON.stringify(formNormalized) : '{}',
              ]
            );
          }
        }
      } else if (formNormalized || template_id) {
        // Persist template clinical form even without medicines yet
        const existing = await client.query(
          `SELECT id FROM prescriptions
           WHERE encounter_id = $1 AND tenant_id = $2
             AND status IN ('DRAFT', 'PENDING_DISPENSE')
           ORDER BY created_at DESC LIMIT 1`,
          [req.params.encounterId, req.tenantId]
        );
        if (existing.rows.length) {
          await client.query(
            `UPDATE prescriptions SET
               template_id = COALESCE($1, template_id),
               form_values = COALESCE($2::jsonb, form_values),
               clinical_notes = COALESCE($3, clinical_notes),
               doctor_id = COALESCE(doctor_id, $4)
             WHERE id = $5`,
            [
              template_id || null,
              formNormalized ? JSON.stringify(formNormalized) : null,
              clinical_notes || null,
              req.userId,
              existing.rows[0].id,
            ]
          );
        }
      }

      await client.query('COMMIT');
      const visit = await loadVisitBundle(req.tenantId, req.params.encounterId);
      broadcast('VISIT_UPDATED', { encounterId: req.params.encounterId }, req.tenantId);
      res.json(visit);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.put(
  '/:encounterId/vitals',
  requireRoles('hospital_admin', 'doctor', 'nurse', 'reception'),
  asyncHandler(async (req, res) => {
    const config = await getTenantConfig(req.tenantId);
    if (!vitalsEnabled(config)) {
      return res.status(403).json({ error: 'Vital signs are disabled in hospital settings.' });
    }
    const enc = await pool.query(
      `SELECT id FROM encounters WHERE id = $1 AND tenant_id = $2`,
      [req.params.encounterId, req.tenantId]
    );
    if (!enc.rows.length) return res.status(404).json({ error: 'Visit not found' });

    const { weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2 } = req.body || {};
    const upserted = await pool.query(
      `INSERT INTO visit_vitals
         (tenant_id, encounter_id, weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2, recorded_by, recorded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
       ON CONFLICT (encounter_id) DO UPDATE SET
         weight_kg = EXCLUDED.weight_kg,
         temp_c = EXCLUDED.temp_c,
         pulse_bpm = EXCLUDED.pulse_bpm,
         bp_systolic = EXCLUDED.bp_systolic,
         bp_diastolic = EXCLUDED.bp_diastolic,
         spo2 = EXCLUDED.spo2,
         recorded_by = EXCLUDED.recorded_by,
         recorded_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        req.tenantId,
        req.params.encounterId,
        weight_kg != null && weight_kg !== '' ? Number(weight_kg) : null,
        temp_c != null && temp_c !== '' ? Number(temp_c) : null,
        pulse_bpm != null && pulse_bpm !== '' ? Number(pulse_bpm) : null,
        bp_systolic != null && bp_systolic !== '' ? Number(bp_systolic) : null,
        bp_diastolic != null && bp_diastolic !== '' ? Number(bp_diastolic) : null,
        spo2 != null && spo2 !== '' ? Number(spo2) : null,
        req.userId,
      ]
    );
    await auditLog(
      req.userId,
      'RECORD_VITALS',
      'EMR',
      { encounter_id: req.params.encounterId, vitals: upserted.rows[0] },
      req
    );
    const enriched = await loadVitalsWithRecorder(req.tenantId, req.params.encounterId);
    res.json(enriched || upserted.rows[0]);
  })
);

router.post(
  '/:encounterId/services',
  requireRoles('hospital_admin', 'doctor', 'billing'),
  asyncHandler(async (req, res) => {
    const { code, name, sessions, amount } = req.body || {};
    if (!code || !name) return res.status(400).json({ error: 'Service code and name are required.' });
    const enc = await pool.query(
      `SELECT id, uhid FROM encounters WHERE id = $1 AND tenant_id = $2`,
      [req.params.encounterId, req.tenantId]
    );
    if (!enc.rows.length) return res.status(404).json({ error: 'Visit not found' });

    const inserted = await pool.query(
      `INSERT INTO service_orders
         (tenant_id, encounter_id, uhid, code, name, sessions, amount, status, ordered_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ORDERED', $8)
       RETURNING *`,
      [
        req.tenantId,
        req.params.encounterId,
        enc.rows[0].uhid,
        String(code).trim(),
        String(name).trim(),
        Math.max(1, Number(sessions) || 1),
        Number(amount) || 0,
        req.userId,
      ]
    );

    const calc = await calculateEncounterBill(req.tenantId, req.params.encounterId);
    await pool.query(`UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3`, [
      calc.total,
      req.params.encounterId,
      req.tenantId,
    ]);

    res.status(201).json({ service: inserted.rows[0], suggested_total: calc.total, bill_details: calc.details });
    try {
      const { queueEncounterBillingSync } = require('../services/billingSync');
      queueEncounterBillingSync(req.tenantId, req.params.encounterId, req.userId, req.roles);
    } catch {
      /* ignore */
    }
  })
);

router.delete(
  '/:encounterId/services/:serviceId',
  requireRoles('hospital_admin', 'doctor', 'billing'),
  asyncHandler(async (req, res) => {
    const updated = await pool.query(
      `UPDATE service_orders SET status = 'CANCELLED'
       WHERE id = $1 AND encounter_id = $2 AND tenant_id = $3
       RETURNING *`,
      [req.params.serviceId, req.params.encounterId, req.tenantId]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Service order not found' });
    const calc = await calculateEncounterBill(req.tenantId, req.params.encounterId);
    await pool.query(`UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3`, [
      calc.total,
      req.params.encounterId,
      req.tenantId,
    ]);
    res.json({ message: 'Service removed', suggested_total: calc.total, bill_details: calc.details });
    try {
      const { queueEncounterBillingSync } = require('../services/billingSync');
      queueEncounterBillingSync(req.tenantId, req.params.encounterId, req.userId, req.roles);
    } catch {
      /* ignore */
    }
  })
);

router.put(
  '/:encounterId/diet',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    try {
      const order = await assignEncounterDiet(req.tenantId, req.params.encounterId, req.userId, {
        diet_id: req.body?.diet_id || null,
        custom_name: req.body?.custom_name || req.body?.name,
        source: req.body?.source || 'inhouse',
        notes: req.body?.notes,
      });
      await auditLog(
        req.userId,
        'VISIT_DIET_ASSIGN',
        'EMR',
        {
          encounter_id: req.params.encounterId,
          diet_id: order.diet_id,
          synced_to_ward: order.synced_to_ward,
        },
        req
      );
      res.json(order);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  })
);

router.delete(
  '/:encounterId/diet',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const result = await clearEncounterDiet(req.tenantId, req.params.encounterId);
    await auditLog(
      req.userId,
      'VISIT_DIET_CLEAR',
      'EMR',
      { encounter_id: req.params.encounterId, ...result },
      req
    );
    res.json({ message: 'Diet advice cleared', ...result });
  })
);

router.post(
  '/:encounterId/complete',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const {
      clinical_notes,
      chief_complaint,
      complaints,
      diagnoses,
      items,
      follow_up_at,
      vitals,
      template_id,
      rx_form,
    } = req.body || {};

    const client = await pool.connect();
    let prescriptionId = null;
    try {
      await client.query('BEGIN');
      const encRes = await client.query(
        `SELECT * FROM encounters WHERE id = $1 AND tenant_id = $2 AND status = 'ACTIVE' FOR UPDATE`,
        [req.params.encounterId, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Active visit not found' });
      }
      const encounter = encRes.rows[0];
      const formNormalized = normalizeRxForm(rx_form !== undefined ? rx_form : encounter.rx_form);

      if (complaints !== undefined) {
        await replaceComplaints(client, req.tenantId, encounter.id, complaints);
      }
      if (diagnoses !== undefined) {
        await replaceDiagnoses(client, req.tenantId, encounter.id, diagnoses);
      }

      const complaintText =
        chief_complaint ||
        (Array.isArray(complaints) ? complaints.map((c) => c.text || c.name).filter(Boolean).join('; ') : null) ||
        encounter.chief_complaint;

      // IPD stays admitted; mark consult round complete without discharging.
      // OPD / same-day emergency consult closes the visit.
      const nextVisitStatus =
        encounter.encounter_type === 'IPD' ? 'IN_CONSULT' : 'COMPLETED';

      await client.query(
        `UPDATE encounters SET
           visit_status = $6,
           chief_complaint = COALESCE($1, chief_complaint),
           clinical_notes = COALESCE($2, clinical_notes),
           follow_up_at = COALESCE($3, follow_up_at),
           primary_doctor_id = COALESCE(primary_doctor_id, $4),
           rx_form = $7::jsonb
         WHERE id = $5`,
        [
          complaintText,
          clinical_notes || null,
          follow_up_at || null,
          req.userId,
          encounter.id,
          nextVisitStatus,
          JSON.stringify(formNormalized),
        ]
      );

      if (encounter.appointment_id && encounter.encounter_type !== 'IPD') {
        await client.query(
          `UPDATE appointments SET status = 'COMPLETED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [encounter.appointment_id]
        );
      }

      // Record bedside / station visit on the ward timeline for admitted patients
      const activeDiet = await client.query(
        `SELECT pdo.notes, dc.name AS diet_name
         FROM patient_diet_orders pdo
         JOIN diet_catalogues dc ON dc.id = pdo.diet_id
         WHERE pdo.encounter_id = $1 AND pdo.tenant_id = $2 AND pdo.ended_at IS NULL
         ORDER BY pdo.effective_from DESC LIMIT 1`,
        [encounter.id, req.tenantId]
      );
      const dietLabel = activeDiet.rows[0]
        ? `Diet: ${activeDiet.rows[0].diet_name}${
            activeDiet.rows[0].notes ? ` (${String(activeDiet.rows[0].notes).slice(0, 80)})` : ''
          }`
        : null;

      if (encounter.encounter_type === 'IPD' || encounter.encounter_type === 'EMERGENCY') {
        const summaryParts = [];
        if (clinical_notes) summaryParts.push(String(clinical_notes).slice(0, 280));
        else summaryParts.push(`Doctor visit — ${items?.length || 0} Rx item(s)`);
        if (dietLabel) summaryParts.push(dietLabel);
        await client.query(
          `INSERT INTO ward_clinician_visits (tenant_id, encounter_id, role_label, summary, visited_by)
           VALUES ($1, $2, 'doctor', $3, $4)`,
          [req.tenantId, encounter.id, summaryParts.join(' · ').slice(0, 400), req.userId]
        );
      }

      const rxItems = Array.isArray(items) ? items : [];
      const shouldWriteRx =
        rxItems.length > 0 ||
        Boolean(activeDiet.rows[0]) ||
        Boolean(clinical_notes) ||
        Boolean(complaintText) ||
        hasRxFormContent(formNormalized) ||
        Boolean(template_id);
      if (shouldWriteRx) {
        const existing = await client.query(
          `SELECT id, status FROM prescriptions
           WHERE encounter_id = $1 AND tenant_id = $2
             AND status IN ('DRAFT', 'PENDING_DISPENSE')
           ORDER BY created_at DESC LIMIT 1`,
          [encounter.id, req.tenantId]
        );
        if (existing.rows.length) {
          const updated = await client.query(
            `UPDATE prescriptions SET
               items = $1::jsonb,
               clinical_notes = COALESCE($2, clinical_notes),
               doctor_id = COALESCE(doctor_id, $3),
               template_id = COALESCE($5, template_id),
               form_values = $6::jsonb,
               status = CASE WHEN status = 'DRAFT' THEN 'PENDING_DISPENSE' ELSE status END
             WHERE id = $4
             RETURNING id`,
            [
              JSON.stringify(rxItems),
              clinical_notes || null,
              req.userId,
              existing.rows[0].id,
              template_id || null,
              JSON.stringify(formNormalized),
            ]
          );
          prescriptionId = updated.rows[0].id;
        } else {
          const pres = await client.query(
            `INSERT INTO prescriptions
               (tenant_id, encounter_id, uhid, doctor_id, items, clinical_notes, status, template_id, form_values)
             VALUES ($1, $2, $3, $4, $5, $6, 'PENDING_DISPENSE', $7, $8::jsonb)
             RETURNING id`,
            [
              req.tenantId,
              encounter.id,
              encounter.uhid,
              req.userId,
              JSON.stringify(rxItems),
              clinical_notes || encounter.clinical_notes || null,
              template_id || null,
              JSON.stringify(formNormalized),
            ]
          );
          prescriptionId = pres.rows[0].id;
        }
      }

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    if (vitals && typeof vitals === 'object') {
      const config = await getTenantConfig(req.tenantId);
      if (vitalsEnabled(config)) {
        await pool.query(
          `INSERT INTO visit_vitals
             (tenant_id, encounter_id, weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2, recorded_by, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
           ON CONFLICT (encounter_id) DO UPDATE SET
             weight_kg = EXCLUDED.weight_kg,
             temp_c = EXCLUDED.temp_c,
             pulse_bpm = EXCLUDED.pulse_bpm,
             bp_systolic = EXCLUDED.bp_systolic,
             bp_diastolic = EXCLUDED.bp_diastolic,
             spo2 = EXCLUDED.spo2,
             recorded_by = EXCLUDED.recorded_by,
             recorded_at = CURRENT_TIMESTAMP`,
          [
            req.tenantId,
            req.params.encounterId,
            vitals.weight_kg != null && vitals.weight_kg !== '' ? Number(vitals.weight_kg) : null,
            vitals.temp_c != null && vitals.temp_c !== '' ? Number(vitals.temp_c) : null,
            vitals.pulse_bpm != null && vitals.pulse_bpm !== '' ? Number(vitals.pulse_bpm) : null,
            vitals.bp_systolic != null && vitals.bp_systolic !== '' ? Number(vitals.bp_systolic) : null,
            vitals.bp_diastolic != null && vitals.bp_diastolic !== '' ? Number(vitals.bp_diastolic) : null,
            vitals.spo2 != null && vitals.spo2 !== '' ? Number(vitals.spo2) : null,
            req.userId,
          ]
        );
      }
    }

    const calc = await calculateEncounterBill(req.tenantId, req.params.encounterId);
    await pool.query(`UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3`, [
      calc.total,
      req.params.encounterId,
      req.tenantId,
    ]);

    await auditLog(
      req.userId,
      'COMPLETE_VISIT',
      'CLINICAL',
      { encounterId: req.params.encounterId, prescriptionId },
      req
    );
    if (prescriptionId) {
      broadcast('PRESCRIPTION_CREATED', { prescriptionId, uhid: req.body?.uhid }, req.tenantId);
    }
    broadcast('VISIT_COMPLETED', { encounterId: req.params.encounterId }, req.tenantId);
    try {
      const { queueEncounterBillingSync } = require('../services/billingSync');
      queueEncounterBillingSync(req.tenantId, req.params.encounterId, req.userId, req.roles);
    } catch {
      /* ignore */
    }

    const visit = await loadVisitBundle(req.tenantId, req.params.encounterId);
    const isIpd = visit?.encounter?.encounter_type === 'IPD';
    res.json({
      message: isIpd
        ? 'Ward visit saved. Patient remains admitted — recorded on bed chart timeline.'
        : 'Visit completed. Clinical record saved.',
      prescriptionId,
      pdfUrl: prescriptionId ? `/api/prescriptions/${prescriptionId}/pdf` : null,
      suggested_total: calc.total,
      visit,
    });
  })
);

module.exports = router;
