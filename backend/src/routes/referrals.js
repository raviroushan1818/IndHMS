const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { getActiveDietOrder } = require('../services/dietOrders');
const { buildReferralPdf } = require('../services/referralPdf');

const router = express.Router();
router.use(requireAuth, requireTenant);

const VIEW_ROLES = ['hospital_admin', 'doctor', 'reception', 'nurse', 'billing'];
const WRITE_ROLES = ['hospital_admin', 'doctor'];

const URGENCIES = new Set(['EMERGENCY', 'URGENT', 'ROUTINE']);
const STATUSES = new Set(['DRAFT', 'ISSUED', 'ACKNOWLEDGED', 'COMPLETED', 'CANCELLED']);

async function nextReferralNo(tenantId) {
  const t = await pool.query(`SELECT code FROM tenants WHERE id = $1`, [tenantId]);
  const code = (t.rows[0]?.code || 'HOS').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'HOS';
  const year = new Date().getFullYear();
  const prefix = `REF-${code}-${year}-`;
  const countRes = await pool.query(
    `SELECT COUNT(*)::int AS count FROM referrals WHERE tenant_id = $1 AND referral_no LIKE $2`,
    [tenantId, `${prefix}%`]
  );
  const seq = String((countRes.rows[0]?.count || 0) + 1).padStart(5, '0');
  return `${prefix}${seq}`;
}

async function buildClinicalSnapshot(tenantId, encounterId) {
  const [diagnoses, complaints, vitals, diet, labs] = await Promise.all([
    pool.query(
      `SELECT code, label, is_primary FROM encounter_diagnoses
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order, is_primary DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT code, text FROM encounter_complaints
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2, recorded_at
       FROM visit_vitals WHERE encounter_id = $1 AND tenant_id = $2`,
      [encounterId, tenantId]
    ),
    getActiveDietOrder(tenantId, encounterId),
    pool.query(
      `SELECT test_code, test_name, status FROM lab_orders
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY ordered_at DESC LIMIT 20`,
      [encounterId, tenantId]
    ),
  ]);

  const bed = await pool.query(
    `SELECT b.bed_number, w.name AS ward_name
     FROM bed_allocations ba
     JOIN beds b ON b.id = ba.bed_id
     JOIN wards w ON w.id = b.ward_id
     WHERE ba.encounter_id = $1 AND ba.released_at IS NULL
     LIMIT 1`,
    [encounterId]
  );

  return {
    diagnoses: diagnoses.rows,
    complaints: complaints.rows,
    vitals: vitals.rows[0] || null,
    diet_name: diet?.diet_name || null,
    diet_notes: diet?.notes || null,
    labs: labs.rows,
    bed_number: bed.rows[0]?.bed_number || null,
    ward_name: bed.rows[0]?.ward_name || null,
  };
}

function defaultClinicalSummary(encounter, snapshot) {
  const parts = [];
  if (encounter.chief_complaint) parts.push(`Chief complaint: ${encounter.chief_complaint}`);
  if (snapshot.complaints?.length) {
    parts.push(`Symptoms: ${snapshot.complaints.map((c) => c.text).filter(Boolean).join('; ')}`);
  }
  if (snapshot.diagnoses?.length) {
    parts.push(
      `Diagnosis: ${snapshot.diagnoses.map((d) => `${d.code} ${d.label}`).join('; ')}`
    );
  }
  if (encounter.clinical_notes) parts.push(`Notes: ${String(encounter.clinical_notes).slice(0, 800)}`);
  return parts.join('\n') || 'Clinical details as assessed at referring hospital.';
}

async function loadReferralRow(tenantId, id) {
  const row = await pool.query(
    `SELECT r.*,
            p.full_name AS patient_name, p.gender, p.phone_number, p.date_of_birth,
            e.encounter_type, e.status AS encounter_status, e.visit_status,
            u.full_name AS referred_by_name,
            EXISTS (
              SELECT 1 FROM bed_allocations ba
              WHERE ba.encounter_id = r.encounter_id AND ba.released_at IS NULL
            ) AS has_active_bed
     FROM referrals r
     JOIN patients p ON p.uhid = r.uhid
     JOIN encounters e ON e.id = r.encounter_id
     LEFT JOIN users u ON u.id = r.referred_by
     WHERE r.id = $1 AND r.tenant_id = $2`,
    [id, tenantId]
  );
  return row.rows[0] || null;
}

router.get(
  '/suggest/hospitals',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = await pool.query(
      `SELECT DISTINCT destination_hospital AS name
       FROM referrals
       WHERE tenant_id = $1
         AND destination_hospital IS NOT NULL
         AND destination_hospital <> ''
       ORDER BY destination_hospital
       LIMIT 80`,
      [req.tenantId]
    );
    let list = rows.rows.map((r) => r.name);
    if (q) list = list.filter((n) => String(n).toLowerCase().includes(q));
    res.json(list.slice(0, 20));
  })
);

router.get(
  '/',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const status = String(req.query.status || '').trim().toUpperCase();
    const uhid = String(req.query.uhid || '').trim();
    const encounterId = String(req.query.encounter_id || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();

    const params = [req.tenantId];
    const where = ['r.tenant_id = $1'];
    if (status && STATUSES.has(status)) {
      params.push(status);
      where.push(`r.status = $${params.length}`);
    }
    if (uhid) {
      params.push(uhid);
      where.push(`r.uhid = $${params.length}`);
    }
    if (encounterId) {
      params.push(encounterId);
      where.push(`r.encounter_id = $${params.length}`);
    }

    const rows = await pool.query(
      `SELECT r.id, r.referral_no, r.status, r.urgency, r.destination_hospital, r.specialty,
              r.reason, r.uhid, r.encounter_id, r.issued_at, r.created_at,
              p.full_name AS patient_name,
              u.full_name AS referred_by_name,
              e.encounter_type
       FROM referrals r
       JOIN patients p ON p.uhid = r.uhid
       JOIN encounters e ON e.id = r.encounter_id
       LEFT JOIN users u ON u.id = r.referred_by
       WHERE ${where.join(' AND ')}
       ORDER BY COALESCE(r.issued_at, r.created_at) DESC
       LIMIT 200`,
      params
    );

    let list = rows.rows;
    if (q) {
      list = list.filter(
        (r) =>
          String(r.destination_hospital || '')
            .toLowerCase()
            .includes(q) ||
          String(r.patient_name || '')
            .toLowerCase()
            .includes(q) ||
          String(r.referral_no || '')
            .toLowerCase()
            .includes(q) ||
          String(r.uhid || '')
            .toLowerCase()
            .includes(q)
      );
    }
    res.json(list);
  })
);

router.get(
  '/:id/pdf',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const pdf = await buildReferralPdf(req.tenantId, req.params.id);
    if (!pdf) return res.status(404).json({ error: 'Referral not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="referral-${pdf.referral_no || pdf.uhid || req.params.id}.pdf"`
    );
    res.send(pdf.buffer);
  })
);

router.get(
  '/:id',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const row = await loadReferralRow(req.tenantId, req.params.id);
    if (!row) return res.status(404).json({ error: 'Referral not found' });
    res.json(row);
  })
);

router.post(
  '/',
  requireRoles(...WRITE_ROLES),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const encounterId = body.encounter_id;
    if (!encounterId) return res.status(400).json({ error: 'encounter_id is required.' });

    const destination_hospital = String(body.destination_hospital || '').trim();
    const reason = String(body.reason || '').trim();
    if (!destination_hospital) {
      return res.status(400).json({ error: 'Destination hospital is required.' });
    }
    if (!reason) return res.status(400).json({ error: 'Reason for referral is required.' });

    let urgency = String(body.urgency || 'ROUTINE').trim().toUpperCase();
    if (!URGENCIES.has(urgency)) urgency = 'ROUTINE';

    const encRes = await pool.query(
      `SELECT e.*, p.full_name, p.phone_number
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid
       WHERE e.id = $1 AND e.tenant_id = $2 AND e.status = 'ACTIVE'`,
      [encounterId, req.tenantId]
    );
    if (!encRes.rows.length) {
      return res.status(404).json({ error: 'Active visit / admission not found.' });
    }
    const encounter = encRes.rows[0];

    const snapshot = await buildClinicalSnapshot(req.tenantId, encounterId);
    const clinical_summary =
      String(body.clinical_summary || '').trim() || defaultClinicalSummary(encounter, snapshot);
    const investigations_summary =
      String(body.investigations_summary || '').trim() ||
      (snapshot.labs?.length
        ? snapshot.labs.map((l) => `${l.test_name} (${l.status})`).join('; ')
        : null);

    const referral_no = await nextReferralNo(req.tenantId);
    const inserted = await pool.query(
      `INSERT INTO referrals (
         tenant_id, encounter_id, uhid, referral_no, status, urgency,
         destination_hospital, destination_department, destination_doctor, specialty,
         clinical_summary, reason, advice_given, investigations_summary, contact_phone,
         clinical_snapshot, referred_by, issued_at
       ) VALUES (
         $1,$2,$3,$4,'ISSUED',$5,
         $6,$7,$8,$9,
         $10,$11,$12,$13,$14,
         $15::jsonb,$16,CURRENT_TIMESTAMP
       ) RETURNING *`,
      [
        req.tenantId,
        encounterId,
        encounter.uhid,
        referral_no,
        urgency,
        destination_hospital,
        String(body.destination_department || '').trim() || null,
        String(body.destination_doctor || '').trim() || null,
        String(body.specialty || '').trim() || null,
        clinical_summary,
        reason,
        String(body.advice_given || '').trim() || null,
        investigations_summary,
        String(body.contact_phone || '').trim() || encounter.phone_number || null,
        JSON.stringify(snapshot),
        req.userId,
      ]
    );

    const referral = inserted.rows[0];
    const bedded =
      encounter.encounter_type === 'IPD' ||
      Boolean(snapshot.bed_number) ||
      (await pool.query(
        `SELECT 1 FROM bed_allocations WHERE encounter_id = $1 AND released_at IS NULL LIMIT 1`,
        [encounterId]
      )).rows.length > 0;

    await auditLog(
      req.userId,
      'REFERRAL_ISSUED',
      'EMR',
      { referral_id: referral.id, referral_no, encounter_id: encounterId, destination_hospital },
      req
    );
    broadcast(
      'REFERRAL_ISSUED',
      { referralId: referral.id, encounter_id: encounterId, uhid: encounter.uhid },
      req.tenantId
    );

    const full = await loadReferralRow(req.tenantId, referral.id);
    res.status(201).json({
      referral: full,
      pdfUrl: `/api/referrals/${referral.id}/pdf`,
      needs_discharge: bedded,
      message: bedded
        ? 'Referral letter issued. Complete facility exit on Discharge as Referred when ready.'
        : 'Referral letter issued.',
    });
  })
);

router.patch(
  '/:id',
  requireRoles(...WRITE_ROLES),
  asyncHandler(async (req, res) => {
    const existing = await loadReferralRow(req.tenantId, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Referral not found' });

    const body = req.body || {};
    let status = existing.status;
    if (body.status != null) {
      const next = String(body.status).trim().toUpperCase();
      if (!STATUSES.has(next)) {
        return res.status(400).json({ error: 'Invalid referral status.' });
      }
      status = next;
    }

    const cancel_reason =
      status === 'CANCELLED'
        ? String(body.cancel_reason || body.reason || existing.cancel_reason || '').trim() || null
        : existing.cancel_reason;

    if (status === 'CANCELLED' && !cancel_reason) {
      return res.status(400).json({ error: 'Cancel reason is required.' });
    }

    const urgencyRaw = body.urgency != null ? String(body.urgency).trim().toUpperCase() : existing.urgency;
    const urgency = URGENCIES.has(urgencyRaw) ? urgencyRaw : existing.urgency;

    const updated = await pool.query(
      `UPDATE referrals SET
         status = $1,
         urgency = $2,
         destination_hospital = COALESCE(NULLIF(TRIM($3), ''), destination_hospital),
         destination_department = COALESCE($4, destination_department),
         destination_doctor = COALESCE($5, destination_doctor),
         specialty = COALESCE($6, specialty),
         clinical_summary = COALESCE(NULLIF(TRIM($7), ''), clinical_summary),
         reason = COALESCE(NULLIF(TRIM($8), ''), reason),
         advice_given = COALESCE($9, advice_given),
         investigations_summary = COALESCE($10, investigations_summary),
         contact_phone = COALESCE($11, contact_phone),
         cancel_reason = $12,
         cancelled_at = CASE WHEN $1 = 'CANCELLED' THEN COALESCE(cancelled_at, CURRENT_TIMESTAMP) ELSE cancelled_at END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $13 AND tenant_id = $14
       RETURNING *`,
      [
        status,
        urgency,
        body.destination_hospital != null ? String(body.destination_hospital) : null,
        body.destination_department !== undefined
          ? String(body.destination_department || '').trim() || null
          : null,
        body.destination_doctor !== undefined
          ? String(body.destination_doctor || '').trim() || null
          : null,
        body.specialty !== undefined ? String(body.specialty || '').trim() || null : null,
        body.clinical_summary != null ? String(body.clinical_summary) : null,
        body.reason != null ? String(body.reason) : null,
        body.advice_given !== undefined ? String(body.advice_given || '').trim() || null : null,
        body.investigations_summary !== undefined
          ? String(body.investigations_summary || '').trim() || null
          : null,
        body.contact_phone !== undefined ? String(body.contact_phone || '').trim() || null : null,
        cancel_reason,
        req.params.id,
        req.tenantId,
      ]
    );

    await auditLog(
      req.userId,
      status === 'CANCELLED' ? 'REFERRAL_CANCELLED' : 'REFERRAL_UPDATED',
      'EMR',
      { referral_id: req.params.id, status },
      req
    );

    const full = await loadReferralRow(req.tenantId, updated.rows[0].id);
    res.json(full);
  })
);

module.exports = router;
