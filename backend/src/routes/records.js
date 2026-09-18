const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { calculateEncounterBill } = require('../services/tariffs');

const router = express.Router();
router.use(requireAuth, requireTenant);

const VIEW_ROLES = ['hospital_admin', 'doctor', 'billing', 'lab'];

async function loadFullVisit(tenantId, encounterId) {
  const enc = await pool.query(
    `SELECT e.*, p.full_name, p.gender, p.date_of_birth, p.phone_number, p.abha_id, p.abha_number,
            u.full_name AS doctor_name
     FROM encounters e
     JOIN patients p ON p.uhid = e.uhid
     LEFT JOIN users u ON u.id = e.primary_doctor_id
     WHERE e.id = $1 AND e.tenant_id = $2`,
    [encounterId, tenantId]
  );
  if (!enc.rows.length) return null;
  const encounter = enc.rows[0];

  const [vitalsRow, diagnoses, complaints, services, prescriptions, labs, billRow, referrals, billingDoc] =
    await Promise.all([
    pool.query(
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
    ),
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
      `SELECT id, items, clinical_notes, status, created_at, doctor_id FROM prescriptions
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY created_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT lo.id, lo.test_code, lo.test_name, lo.status, lo.ordered_at, lo.ordered_by,
              (SELECT lr.result_data FROM lab_results lr
               WHERE lr.lab_order_id = lo.id ORDER BY lr.resulted_at DESC LIMIT 1) AS result_data,
              (SELECT lr.resulted_at FROM lab_results lr
               WHERE lr.lab_order_id = lo.id ORDER BY lr.resulted_at DESC LIMIT 1) AS resulted_at
       FROM lab_orders lo
       WHERE lo.encounter_id = $1 AND lo.tenant_id = $2
       ORDER BY lo.ordered_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT total_amount, paid_amount, status, settled_at FROM bills
       WHERE encounter_id = $1 AND tenant_id = $2 LIMIT 1`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT id, referral_no, status, urgency, destination_hospital, specialty, reason,
              issued_at, referred_by, cancelled_at
       FROM referrals
       WHERE encounter_id = $1 AND tenant_id = $2
       ORDER BY COALESCE(issued_at, created_at) DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT invoice_id, bill_no, status, payment_status, grand_total, amount_paid, synced_at
       FROM encounter_billing_docs
       WHERE encounter_id = $1 AND tenant_id = $2 LIMIT 1`,
      [encounterId, tenantId]
    ),
  ]);

  let billCalc = null;
  try {
    billCalc = await calculateEncounterBill(tenantId, encounterId);
  } catch {
    billCalc = null;
  }

  return {
    encounter,
    patient: {
      uhid: encounter.uhid,
      full_name: encounter.full_name,
      gender: encounter.gender,
      date_of_birth: encounter.date_of_birth,
      phone_number: encounter.phone_number,
      abha_id: encounter.abha_id,
      abha_number: encounter.abha_number,
    },
    vitals: vitalsRow.rows[0] || null,
    diagnoses: diagnoses.rows,
    complaints: complaints.rows,
    services: services.rows,
    prescriptions: prescriptions.rows,
    lab_orders: labs.rows,
    referrals: referrals.rows,
    bill: billRow.rows[0] || null,
    billing_doc: billingDoc.rows[0] || null,
    bill_details: billCalc?.details || null,
    suggested_total: billCalc?.total ?? (billRow.rows[0] ? Number(billRow.rows[0].total_amount) : 0),
  };
}

/** Recent hospital visits for accountability dashboard */
router.get(
  '/recent',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 40));
    const rows = await pool.query(
      `SELECT e.id AS encounter_id, e.uhid, e.encounter_type, e.status, e.visit_status,
              e.admitted_at, e.discharged_at, e.chief_complaint, e.discharge_type,
              p.full_name, p.gender, p.phone_number,
              u.full_name AS doctor_name,
              b.total_amount, b.paid_amount, b.status AS bill_status,
              (SELECT string_agg(d.label, '; ' ORDER BY d.sort_order)
                 FROM encounter_diagnoses d WHERE d.encounter_id = e.id) AS diagnoses_summary,
              (SELECT COUNT(*)::int FROM referrals rf
                 WHERE rf.encounter_id = e.id AND rf.status != 'CANCELLED') AS referral_count,
              (SELECT rf.destination_hospital FROM referrals rf
                 WHERE rf.encounter_id = e.id AND rf.status != 'CANCELLED'
                 ORDER BY COALESCE(rf.issued_at, rf.created_at) DESC LIMIT 1) AS referred_to
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid AND p.tenant_id = e.tenant_id
       LEFT JOIN users u ON u.id = e.primary_doctor_id
       LEFT JOIN bills b ON b.encounter_id = e.id AND b.tenant_id = e.tenant_id
       WHERE e.tenant_id = $1
       ORDER BY COALESCE(e.discharged_at, e.admitted_at) DESC
       LIMIT $2`,
      [req.tenantId, limit]
    );
    res.json(rows.rows);
  })
);

/** Search patients with visit counts */
router.get(
  '/patients',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(50, Math.max(5, Number(req.query.limit) || 25));
    let rows;
    if (!q) {
      rows = await pool.query(
        `SELECT p.uhid, p.full_name, p.gender, p.date_of_birth, p.phone_number, p.abha_id, p.created_at,
                COUNT(e.id)::int AS visit_count,
                MAX(COALESCE(e.discharged_at, e.admitted_at)) AS last_visit_at
         FROM patients p
         LEFT JOIN encounters e ON e.uhid = p.uhid AND e.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1
         GROUP BY p.uhid
         ORDER BY last_visit_at DESC NULLS LAST, p.created_at DESC
         LIMIT $2`,
        [req.tenantId, limit]
      );
    } else {
      const like = `%${q}%`;
      rows = await pool.query(
        `SELECT p.uhid, p.full_name, p.gender, p.date_of_birth, p.phone_number, p.abha_id, p.created_at,
                COUNT(e.id)::int AS visit_count,
                MAX(COALESCE(e.discharged_at, e.admitted_at)) AS last_visit_at
         FROM patients p
         LEFT JOIN encounters e ON e.uhid = p.uhid AND e.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1
           AND (
             p.uhid ILIKE $2 OR p.full_name ILIKE $2 OR COALESCE(p.phone_number, '') ILIKE $2
             OR COALESCE(p.abha_id, '') ILIKE $2 OR COALESCE(p.abha_number, '') ILIKE $2
           )
         GROUP BY p.uhid
         ORDER BY last_visit_at DESC NULLS LAST, p.full_name ASC
         LIMIT $3`,
        [req.tenantId, like, limit]
      );
    }
    res.json(rows.rows);
  })
);

/** Patient chart: demographics + full visit timeline */
router.get(
  '/patients/:uhid',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const patient = await pool.query(
      `SELECT uhid, full_name, gender, date_of_birth, phone_number, abha_id, abha_number, created_at
       FROM patients WHERE uhid = $1 AND tenant_id = $2`,
      [req.params.uhid, req.tenantId]
    );
    if (!patient.rows.length) return res.status(404).json({ error: 'Patient not found' });

    const visits = await pool.query(
      `SELECT e.id AS encounter_id, e.encounter_type, e.status, e.visit_status,
              e.admitted_at, e.discharged_at, e.chief_complaint, e.clinical_notes, e.follow_up_at,
              e.appointment_id, e.discharge_type, u.full_name AS doctor_name,
              b.total_amount, b.paid_amount, b.status AS bill_status,
              (SELECT string_agg(d.label, '; ' ORDER BY d.sort_order)
                 FROM encounter_diagnoses d WHERE d.encounter_id = e.id) AS diagnoses_summary,
              (SELECT COUNT(*)::int FROM prescriptions pr WHERE pr.encounter_id = e.id) AS prescription_count,
              (SELECT COUNT(*)::int FROM lab_orders lo WHERE lo.encounter_id = e.id AND lo.status != 'CANCELLED') AS lab_count,
              (SELECT COUNT(*)::int FROM service_orders so WHERE so.encounter_id = e.id AND so.status != 'CANCELLED') AS service_count,
              (SELECT COUNT(*)::int FROM referrals rf
                 WHERE rf.encounter_id = e.id AND rf.status != 'CANCELLED') AS referral_count,
              (SELECT rf.destination_hospital FROM referrals rf
                 WHERE rf.encounter_id = e.id AND rf.status != 'CANCELLED'
                 ORDER BY COALESCE(rf.issued_at, rf.created_at) DESC LIMIT 1) AS referred_to
       FROM encounters e
       LEFT JOIN users u ON u.id = e.primary_doctor_id
       LEFT JOIN bills b ON b.encounter_id = e.id AND b.tenant_id = e.tenant_id
       WHERE e.tenant_id = $1 AND e.uhid = $2
       ORDER BY COALESCE(e.discharged_at, e.admitted_at) DESC`,
      [req.tenantId, req.params.uhid]
    );

    await auditLog(
      req.userId,
      'VIEW_PATIENT_RECORDS',
      'RECORDS',
      { uhid: req.params.uhid, visit_count: visits.rows.length },
      req
    );

    res.json({
      patient: patient.rows[0],
      visits: visits.rows,
    });
  })
);

/** Full visit medical record (read-only accountability view) */
router.get(
  '/visits/:encounterId',
  requireRoles(...VIEW_ROLES),
  asyncHandler(async (req, res) => {
    const visit = await loadFullVisit(req.tenantId, req.params.encounterId);
    if (!visit) return res.status(404).json({ error: 'Visit record not found' });

    await auditLog(
      req.userId,
      'VIEW_VISIT_RECORD',
      'RECORDS',
      {
        encounterId: req.params.encounterId,
        uhid: visit.patient.uhid,
      },
      req
    );

    res.json(visit);
  })
);

module.exports = router;
