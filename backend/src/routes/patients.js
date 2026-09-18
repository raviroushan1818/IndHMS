const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { sanitizePatientFields } = require('../utils/patientFields');

const router = express.Router();
router.use(requireAuth, requireTenant);

const PATIENT_COLS = `uhid, tenant_id, abha_id, abha_number, full_name, gender, date_of_birth, phone_number,
  care_of, govt_id_type, govt_id_number, address_line1, address_line2, city, state, pincode, created_at`;

function publicPatient(row) {
  if (!row) return null;
  return {
    uhid: row.uhid,
    abha_id: row.abha_id,
    abha_number: row.abha_number,
    full_name: row.full_name,
    gender: row.gender,
    date_of_birth: row.date_of_birth,
    phone_number: row.phone_number,
    care_of: row.care_of,
    govt_id_type: row.govt_id_type,
    govt_id_number: row.govt_id_number,
    address_line1: row.address_line1,
    address_line2: row.address_line2,
    city: row.city,
    state: row.state,
    pincode: row.pincode,
    created_at: row.created_at,
  };
}

router.post(
  '/',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const { ok, errors, fields } = sanitizePatientFields(req.body || {}, { partial: false });
    if (!ok) {
      return res.status(400).json({ error: Object.values(errors)[0] || 'Invalid patient data.', errors });
    }

    const tenantRes = await pool.query('SELECT code FROM tenants WHERE id = $1', [req.tenantId]);
    const tCode = tenantRes.rows[0].code;
    const currentYear = new Date().getFullYear();
    const countRes = await pool.query(
      'SELECT COUNT(*) FROM patients WHERE tenant_id = $1 AND uhid LIKE $2',
      [req.tenantId, `${tCode}-${currentYear}-%`]
    );
    const sequenceNum = String(parseInt(countRes.rows[0].count, 10) + 1).padStart(5, '0');
    const uhid = `${tCode}-${currentYear}-${sequenceNum}`;

    const inserted = await pool.query(
      `INSERT INTO patients (
         uhid, tenant_id, abha_id, abha_number, full_name, gender, date_of_birth, phone_number,
         care_of, govt_id_type, govt_id_number, address_line1, address_line2, city, state, pincode
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8,
         $9, $10, $11, $12, $13, $14, $15, $16
       )
       RETURNING ${PATIENT_COLS}`,
      [
        uhid,
        req.tenantId,
        fields.abha_id || null,
        fields.abha_number || null,
        fields.full_name,
        fields.gender,
        fields.date_of_birth,
        fields.phone_number || null,
        fields.care_of || null,
        fields.govt_id_type || null,
        fields.govt_id_number || null,
        fields.address_line1 || null,
        fields.address_line2 || null,
        fields.city || null,
        fields.state || null,
        fields.pincode || null,
      ]
    );
    await auditLog(req.userId, 'REGISTER_PATIENT', 'PATIENT', { uhid, full_name: fields.full_name }, req);
    try {
      const { syncPatientParty } = require('../services/billingSync');
      await syncPatientParty(req.tenantId, uhid);
    } catch (e) {
      console.warn('Billing party sync skipped:', e.message);
    }
    broadcast('PATIENT_REGISTERED', { uhid, full_name: fields.full_name }, req.tenantId);
    res.status(201).json(publicPatient(inserted.rows[0]));
  })
);

router.patch(
  '/:uhid',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const existing = await pool.query(
      `SELECT ${PATIENT_COLS} FROM patients WHERE uhid = $1 AND tenant_id = $2`,
      [req.params.uhid, req.tenantId]
    );
    if (!existing.rows.length) return res.status(404).json({ error: 'Patient not found' });

    const body = { ...req.body };
    // When patching govt id, validate with merged existing if only one side sent
    if (body.govt_id_type === undefined && body.govt_id_number !== undefined) {
      body.govt_id_type = existing.rows[0].govt_id_type;
    }
    if (body.govt_id_number === undefined && body.govt_id_type !== undefined) {
      body.govt_id_number = existing.rows[0].govt_id_number;
    }

    const { ok, errors, fields } = sanitizePatientFields(body, { partial: true });
    if (!ok) {
      return res.status(400).json({ error: Object.values(errors)[0] || 'Invalid patient data.', errors });
    }

    const cur = existing.rows[0];
    const next = {
      abha_id: fields.abha_id !== undefined ? fields.abha_id : cur.abha_id,
      abha_number: fields.abha_number !== undefined ? fields.abha_number : cur.abha_number,
      full_name: fields.full_name !== undefined ? fields.full_name : cur.full_name,
      gender: fields.gender !== undefined ? fields.gender : cur.gender,
      date_of_birth: fields.date_of_birth !== undefined ? fields.date_of_birth : cur.date_of_birth,
      phone_number: fields.phone_number !== undefined ? fields.phone_number : cur.phone_number,
      care_of: fields.care_of !== undefined ? fields.care_of : cur.care_of,
      govt_id_type: fields.govt_id_type !== undefined ? fields.govt_id_type : cur.govt_id_type,
      govt_id_number: fields.govt_id_number !== undefined ? fields.govt_id_number : cur.govt_id_number,
      address_line1: fields.address_line1 !== undefined ? fields.address_line1 : cur.address_line1,
      address_line2: fields.address_line2 !== undefined ? fields.address_line2 : cur.address_line2,
      city: fields.city !== undefined ? fields.city : cur.city,
      state: fields.state !== undefined ? fields.state : cur.state,
      pincode: fields.pincode !== undefined ? fields.pincode : cur.pincode,
    };

    const updated = await pool.query(
      `UPDATE patients SET
         abha_id = $1,
         abha_number = $2,
         full_name = $3,
         gender = $4,
         date_of_birth = $5,
         phone_number = $6,
         care_of = $7,
         govt_id_type = $8,
         govt_id_number = $9,
         address_line1 = $10,
         address_line2 = $11,
         city = $12,
         state = $13,
         pincode = $14
       WHERE uhid = $15 AND tenant_id = $16
       RETURNING ${PATIENT_COLS}`,
      [
        next.abha_id,
        next.abha_number,
        next.full_name,
        next.gender,
        next.date_of_birth,
        next.phone_number,
        next.care_of,
        next.govt_id_type,
        next.govt_id_number,
        next.address_line1,
        next.address_line2,
        next.city,
        next.state,
        next.pincode,
        req.params.uhid,
        req.tenantId,
      ]
    );

    await auditLog(
      req.userId,
      'UPDATE_PATIENT',
      'PATIENT',
      { uhid: req.params.uhid, fields: Object.keys(fields) },
      req
    );
    try {
      const { syncPatientParty } = require('../services/billingSync');
      await syncPatientParty(req.tenantId, req.params.uhid);
    } catch (e) {
      console.warn('Billing party sync skipped:', e.message);
    }
    broadcast('PATIENT_UPDATED', { uhid: req.params.uhid }, req.tenantId);
    res.json(publicPatient(updated.rows[0]));
  })
);

router.get(
  '/:uhid',
  requireRoles('hospital_admin', 'reception', 'doctor', 'nurse', 'lab', 'billing', 'pharmacy'),
  asyncHandler(async (req, res) => {
    const patientRes = await pool.query(
      `SELECT ${PATIENT_COLS} FROM patients WHERE uhid = $1 AND tenant_id = $2`,
      [req.params.uhid, req.tenantId]
    );
    if (!patientRes.rows.length) return res.status(404).json({ error: 'Patient not found' });
    res.json(publicPatient(patientRes.rows[0]));
  })
);

router.get(
  '/',
  requireRoles('hospital_admin', 'reception', 'doctor', 'nurse', 'lab', 'billing', 'pharmacy'),
  asyncHandler(async (req, res) => {
    const term = req.query.query ? `%${req.query.query}%` : '%';
    const patients = await pool.query(
      `SELECT ${PATIENT_COLS} FROM patients
       WHERE tenant_id = $1 AND (
         full_name ILIKE $2 OR uhid ILIKE $2 OR abha_id ILIKE $2 OR phone_number ILIKE $2
       )
       ORDER BY created_at DESC LIMIT 50`,
      [req.tenantId, term]
    );
    res.json(patients.rows.map(publicPatient));
  })
);

module.exports = router;
