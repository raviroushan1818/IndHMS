const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const {
  listDepartments,
  listSpecialties,
  assertDepartment,
  assertSpecialty,
  assertDoctorInDepartment,
} = require('../services/taxonomy');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get(
  '/',
  requireRoles('hospital_admin', 'reception', 'doctor', 'billing'),
  asyncHandler(async (req, res) => {
    const date = req.query.date || new Date().toISOString().slice(0, 10);
    const doctorId = req.query.doctor_id || null;
    const status = req.query.status || null;
    const departmentId = req.query.department_id || null;
    const specialtyId = req.query.specialty_id || null;
    const rows = await pool.query(
      `SELECT a.*,
              p.full_name, p.gender, p.phone_number, p.date_of_birth,
              p.care_of, p.govt_id_type, p.govt_id_number,
              p.address_line1, p.address_line2, p.city, p.state, p.pincode,
              u.full_name AS doctor_name,
              d.name AS department_name,
              s.name AS specialty_name,
              e.visit_status AS encounter_visit_status
       FROM appointments a
       JOIN patients p ON p.uhid = a.uhid AND p.tenant_id = a.tenant_id
       LEFT JOIN users u ON u.id = a.doctor_id
       LEFT JOIN hospital_departments d ON d.id = a.department_id
       LEFT JOIN hospital_specialties s ON s.id = a.specialty_id
       LEFT JOIN encounters e ON e.id = a.encounter_id
       WHERE a.tenant_id = $1
         AND a.scheduled_at::date = $2::date
         AND ($3::uuid IS NULL OR a.doctor_id = $3)
         AND ($4::text IS NULL OR a.status = $4)
         AND ($5::uuid IS NULL OR a.department_id = $5)
         AND ($6::uuid IS NULL OR a.specialty_id = $6)
       ORDER BY a.scheduled_at ASC`,
      [req.tenantId, date, doctorId, status, departmentId, specialtyId]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/taxonomy',
  requireRoles('hospital_admin', 'reception', 'doctor', 'billing'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      const departmentId = req.query.department_id || null;
      const [departments, specialties] = await Promise.all([
        listDepartments(client, req.tenantId),
        listSpecialties(client, req.tenantId, { departmentId }),
      ]);
      res.json({ departments, specialties });
    } finally {
      client.release();
    }
  })
);

router.get(
  '/doctors',
  requireRoles('hospital_admin', 'reception', 'doctor', 'billing'),
  asyncHandler(async (req, res) => {
    const departmentId = req.query.department_id || null;
    const specialtyId = req.query.specialty_id || null;
    const rows = await pool.query(
      `SELECT DISTINCT u.id, u.full_name, u.email
       FROM user_tenant_roles utr
       JOIN users u ON u.id = utr.user_id
       LEFT JOIN doctor_departments dd ON dd.doctor_id = u.id AND dd.tenant_id = utr.tenant_id
       LEFT JOIN doctor_specialties ds ON ds.doctor_id = u.id AND ds.tenant_id = utr.tenant_id
       WHERE utr.tenant_id = $1
         AND utr.role = 'doctor'
         AND utr.status = 'active'
         AND u.status = 'active'
         AND ($2::uuid IS NULL OR dd.department_id = $2::uuid)
         AND ($3::uuid IS NULL OR ds.specialty_id = $3::uuid)
       ORDER BY u.full_name`,
      [req.tenantId, departmentId, specialtyId]
    );
    res.json(rows.rows);
  })
);

router.post(
  '/',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const { uhid, doctor_id, department_id, specialty_id, scheduled_at, duration_min, reason } = req.body || {};
    if (!uhid || !scheduled_at || !department_id) {
      return res.status(400).json({ error: 'UHID, scheduled_at, and department_id are required.' });
    }
    const patient = await pool.query(
      'SELECT uhid FROM patients WHERE uhid = $1 AND tenant_id = $2',
      [uhid, req.tenantId]
    );
    if (!patient.rows.length) return res.status(404).json({ error: 'Patient not found' });

    const client = await pool.connect();
    try {
      await assertDepartment(client, req.tenantId, department_id);
      await assertSpecialty(client, req.tenantId, specialty_id || null, department_id);
    } finally {
      client.release();
    }

    if (doctor_id) {
      const doc = await pool.query(
        `SELECT 1 FROM user_tenant_roles
         WHERE user_id = $1 AND tenant_id = $2 AND role = 'doctor' AND status = 'active'`,
        [doctor_id, req.tenantId]
      );
      if (!doc.rows.length) return res.status(400).json({ error: 'Selected doctor is not active for this hospital.' });
      await assertDoctorInDepartment(pool, req.tenantId, doctor_id, department_id);
    }

    const inserted = await pool.query(
      `INSERT INTO appointments
         (tenant_id, uhid, doctor_id, department_id, specialty_id, scheduled_at, duration_min, reason, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'SCHEDULED', $9)
       RETURNING *`,
      [
        req.tenantId,
        uhid,
        doctor_id || null,
        department_id,
        specialty_id || null,
        scheduled_at,
        Math.max(5, Number(duration_min) || 15),
        reason || null,
        req.userId,
      ]
    );
    await auditLog(req.userId, 'BOOK_APPOINTMENT', 'OPD', { appointmentId: inserted.rows[0].id, uhid }, req);
    broadcast('APPOINTMENT_BOOKED', { appointmentId: inserted.rows[0].id, uhid }, req.tenantId);
    res.status(201).json(inserted.rows[0]);
  })
);

router.patch(
  '/:id',
  requireRoles('hospital_admin', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const { status, scheduled_at, doctor_id, reason, duration_min, department_id, specialty_id } = req.body || {};
    const allowed = ['SCHEDULED', 'ARRIVED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'COMPLETED'];
    if (status && !allowed.includes(status)) {
      return res.status(400).json({ error: 'Invalid appointment status.' });
    }
    const current = await pool.query(
      `SELECT id, department_id FROM appointments WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!current.rows.length) return res.status(404).json({ error: 'Appointment not found' });
    const effectiveDepartmentId = department_id || current.rows[0].department_id;
    if (department_id) await assertDepartment(pool, req.tenantId, department_id);
    if (specialty_id) await assertSpecialty(pool, req.tenantId, specialty_id, effectiveDepartmentId || null);
    if (doctor_id && effectiveDepartmentId) {
      await assertDoctorInDepartment(pool, req.tenantId, doctor_id, effectiveDepartmentId);
    }

    const updated = await pool.query(
      `UPDATE appointments SET
         status = COALESCE($1, status),
         scheduled_at = COALESCE($2, scheduled_at),
         doctor_id = COALESCE($3, doctor_id),
         reason = COALESCE($4, reason),
         duration_min = COALESCE($5, duration_min),
         department_id = COALESCE($6, department_id),
         specialty_id = COALESCE($7, specialty_id),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $8 AND tenant_id = $9
       RETURNING *`,
      [
        status || null,
        scheduled_at || null,
        doctor_id || null,
        reason || null,
        duration_min != null ? Number(duration_min) : null,
        department_id || null,
        specialty_id || null,
        req.params.id,
        req.tenantId,
      ]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Appointment not found' });
    res.json(updated.rows[0]);
  })
);

router.post(
  '/:id/check-in',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query(
        `SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!apptRes.rows.length) {
        return res.status(404).json({ error: 'Appointment not found' });
      }
      const appt = apptRes.rows[0];
      if (['CANCELLED', 'NO_SHOW', 'COMPLETED', 'CHECKED_IN'].includes(appt.status)) {
        return res.status(400).json({
          error: `Cannot check in appointment with status ${appt.status}.`,
        });
      }
      if (appt.encounter_id) {
        return res.status(400).json({ error: 'Appointment already linked to an encounter.' });
      }

      const active = await client.query(
        `SELECT id FROM encounters WHERE uhid = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
        [appt.uhid, req.tenantId]
      );
      if (active.rows.length) {
        return res.status(400).json({ error: 'Patient already has an active medical encounter.' });
      }

      const encRes = await client.query(
        `INSERT INTO encounters
           (tenant_id, uhid, encounter_type, status, primary_doctor_id, department_id, specialty_id, visit_status, appointment_id, chief_complaint)
         VALUES ($1, $2, 'OPD', 'ACTIVE', $3, $4, $5, 'WAITING', $6, $7)
         RETURNING id`,
        [
          req.tenantId,
          appt.uhid,
          appt.doctor_id || req.userId,
          appt.department_id,
          appt.specialty_id || null,
          appt.id,
          appt.reason || null,
        ]
      );
      const encounterId = encRes.rows[0].id;

      await client.query(
        `INSERT INTO bills (tenant_id, encounter_id, uhid, total_amount, paid_amount)
         VALUES ($1, $2, $3, 0.00, 0.00)`,
        [req.tenantId, encounterId, appt.uhid]
      );

      await client.query(
        `UPDATE appointments
         SET status = 'CHECKED_IN', encounter_id = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [encounterId, appt.id]
      );

      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'APPOINTMENT_CHECKIN',
        'OPD',
        { appointmentId: appt.id, encounterId, uhid: appt.uhid },
        req
      );
      broadcast('ENCOUNTER_CREATED', { encounterId, uhid: appt.uhid }, req.tenantId);
      broadcast('APPOINTMENT_CHECKED_IN', { appointmentId: appt.id, encounterId }, req.tenantId);
      res.status(201).json({
        encounterId,
        appointmentId: appt.id,
        message: 'Patient checked in and added to the doctor waiting queue.',
      });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);

const BILLING_SKIP_REASONS = ['bridge_down', 'staff_discretion', 'collect_later'];
const VITALS_SKIP_REASONS = ['deferred_to_consult', 'staff_discretion'];

router.post(
  '/:id/arrival/start',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const { doctor_id, department_id, specialty_id } = req.body || {};
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query(
        `SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!apptRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Appointment not found' });
      }
      const appt = apptRes.rows[0];
      if (['CANCELLED', 'NO_SHOW', 'COMPLETED', 'CHECKED_IN'].includes(appt.status)) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Cannot start arrival for appointment with status ${appt.status}.`,
        });
      }

      // Resume in-progress arrival
      if (appt.encounter_id) {
        const enc = await client.query(
          `SELECT id, visit_status, primary_doctor_id, department_id, specialty_id
           FROM encounters WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [appt.encounter_id, req.tenantId]
        );
        if (!enc.rows.length) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Linked encounter not found.' });
        }
        if (enc.rows[0].visit_status !== 'ARRIVING') {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Appointment already linked to an active visit.' });
        }
        let doctorId = doctor_id || appt.doctor_id || enc.rows[0].primary_doctor_id;
        let departmentId = department_id || appt.department_id || enc.rows[0].department_id;
        let specialtyId =
          specialty_id !== undefined ? specialty_id || null : appt.specialty_id || enc.rows[0].specialty_id;
        if (!doctorId) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Select a doctor before starting arrival.' });
        }
        if (departmentId) await assertDepartment(client, req.tenantId, departmentId);
        if (specialtyId) await assertSpecialty(client, req.tenantId, specialtyId, departmentId);
        await assertDoctorInDepartment(client, req.tenantId, doctorId, departmentId);

        await client.query(
          `UPDATE appointments SET
             status = 'ARRIVED',
             doctor_id = $1,
             department_id = COALESCE($2, department_id),
             specialty_id = $3,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [doctorId, departmentId || null, specialtyId, appt.id]
        );
        await client.query(
          `UPDATE encounters SET
             primary_doctor_id = $1,
             department_id = COALESCE($2, department_id),
             specialty_id = $3
           WHERE id = $4`,
          [doctorId, departmentId || null, specialtyId, appt.encounter_id]
        );
        await client.query('COMMIT');
        return res.json({
          encounterId: appt.encounter_id,
          appointmentId: appt.id,
          resumed: true,
          message: 'Arrival already in progress — continue billing and vitals.',
        });
      }

      const doctorId = doctor_id || appt.doctor_id;
      if (!doctorId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Select a doctor before starting arrival.' });
      }
      const departmentId = department_id || appt.department_id;
      const specialtyId =
        specialty_id !== undefined ? specialty_id || null : appt.specialty_id || null;
      if (!departmentId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Department is required.' });
      }
      await assertDepartment(client, req.tenantId, departmentId);
      await assertSpecialty(client, req.tenantId, specialtyId, departmentId);
      await assertDoctorInDepartment(client, req.tenantId, doctorId, departmentId);

      const active = await client.query(
        `SELECT id FROM encounters WHERE uhid = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
        [appt.uhid, req.tenantId]
      );
      if (active.rows.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Patient already has an active medical encounter.' });
      }

      const encRes = await client.query(
        `INSERT INTO encounters
           (tenant_id, uhid, encounter_type, status, primary_doctor_id, department_id, specialty_id, visit_status, appointment_id, chief_complaint)
         VALUES ($1, $2, 'OPD', 'ACTIVE', $3, $4, $5, 'ARRIVING', $6, $7)
         RETURNING id`,
        [
          req.tenantId,
          appt.uhid,
          doctorId,
          departmentId,
          specialtyId,
          appt.id,
          appt.reason || null,
        ]
      );
      const encounterId = encRes.rows[0].id;

      await client.query(
        `INSERT INTO bills (tenant_id, encounter_id, uhid, total_amount, paid_amount)
         VALUES ($1, $2, $3, 0.00, 0.00)`,
        [req.tenantId, encounterId, appt.uhid]
      );

      await client.query(
        `UPDATE appointments
         SET status = 'ARRIVED',
             doctor_id = $1,
             department_id = $2,
             specialty_id = $3,
             encounter_id = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $5`,
        [doctorId, departmentId, specialtyId, encounterId, appt.id]
      );

      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'ARRIVAL_STARTED',
        'OPD',
        { appointmentId: appt.id, encounterId, uhid: appt.uhid, doctorId },
        req
      );
      broadcast('ENCOUNTER_CREATED', { encounterId, uhid: appt.uhid, visit_status: 'ARRIVING' }, req.tenantId);
      res.status(201).json({
        encounterId,
        appointmentId: appt.id,
        resumed: false,
        message: 'Arrival started. Collect OPD fees and vitals, then send to the doctor queue.',
      });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/arrival/complete',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const {
      doctor_id,
      vitals,
      vitals_skipped,
      vitals_skip_reason,
      vitals_used_defaults,
      billing_skipped,
      billing_skip_reason,
    } = req.body || {};

    if (billing_skipped) {
      if (!BILLING_SKIP_REASONS.includes(billing_skip_reason)) {
        return res.status(400).json({
          error: 'Select a billing skip reason (bridge_down, staff_discretion, or collect_later).',
        });
      }
    }
    if (vitals_skipped) {
      if (!VITALS_SKIP_REASONS.includes(vitals_skip_reason)) {
        return res.status(400).json({
          error: 'Select a vitals skip reason (deferred_to_consult or staff_discretion).',
        });
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query(
        `SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!apptRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Appointment not found' });
      }
      const appt = apptRes.rows[0];
      if (!appt.encounter_id) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Start arrival before completing it.' });
      }
      if (appt.status === 'CHECKED_IN') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Patient is already in the doctor waiting queue.' });
      }

      const encRes = await client.query(
        `SELECT * FROM encounters WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [appt.encounter_id, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Arrival encounter not found.' });
      }
      const enc = encRes.rows[0];
      if (enc.visit_status !== 'ARRIVING') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Cannot complete arrival from visit status ${enc.visit_status}.`,
        });
      }

      const doctorId = doctor_id || appt.doctor_id || enc.primary_doctor_id;
      if (!doctorId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Doctor is required to send the patient to the queue.' });
      }
      await assertDoctorInDepartment(
        client,
        req.tenantId,
        doctorId,
        appt.department_id || enc.department_id
      );

      if (!vitals_skipped && vitals && typeof vitals === 'object') {
        const { weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2 } = vitals;
        await client.query(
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
            enc.id,
            weight_kg != null && weight_kg !== '' ? Number(weight_kg) : null,
            temp_c != null && temp_c !== '' ? Number(temp_c) : null,
            pulse_bpm != null && pulse_bpm !== '' ? Number(pulse_bpm) : null,
            bp_systolic != null && bp_systolic !== '' ? Number(bp_systolic) : null,
            bp_diastolic != null && bp_diastolic !== '' ? Number(bp_diastolic) : null,
            spo2 != null && spo2 !== '' ? Number(spo2) : null,
            req.userId,
          ]
        );
      }

      await client.query(
        `UPDATE encounters SET
           visit_status = 'WAITING',
           primary_doctor_id = $1
         WHERE id = $2`,
        [doctorId, enc.id]
      );

      await client.query(
        `UPDATE appointments SET
           status = 'CHECKED_IN',
           doctor_id = $1,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [doctorId, appt.id]
      );

      await client.query('COMMIT');

      if (billing_skipped) {
        await auditLog(
          req.userId,
          'ARRIVAL_BILLING_SKIPPED',
          'OPD',
          {
            reason: billing_skip_reason,
            appointment_id: appt.id,
            encounter_id: enc.id,
            uhid: appt.uhid,
          },
          req
        );
      }
      if (vitals_skipped) {
        await auditLog(
          req.userId,
          'ARRIVAL_VITALS_SKIPPED',
          'OPD',
          {
            reason: vitals_skip_reason,
            appointment_id: appt.id,
            encounter_id: enc.id,
            uhid: appt.uhid,
          },
          req
        );
      } else if (vitals && typeof vitals === 'object') {
        await auditLog(
          req.userId,
          'ARRIVAL_VITALS_RECORDED',
          'OPD',
          {
            appointment_id: appt.id,
            encounter_id: enc.id,
            uhid: appt.uhid,
            used_defaults: Boolean(vitals_used_defaults),
            vitals,
          },
          req
        );
      }

      await auditLog(
        req.userId,
        'ARRIVAL_COMPLETED',
        'OPD',
        {
          appointmentId: appt.id,
          encounterId: enc.id,
          uhid: appt.uhid,
          doctorId,
          billing_skipped: Boolean(billing_skipped),
          vitals_skipped: Boolean(vitals_skipped),
        },
        req
      );

      broadcast('APPOINTMENT_CHECKED_IN', { appointmentId: appt.id, encounterId: enc.id }, req.tenantId);
      broadcast(
        'ENCOUNTER_UPDATED',
        { encounterId: enc.id, visit_status: 'WAITING', uhid: appt.uhid },
        req.tenantId
      );

      res.json({
        encounterId: enc.id,
        appointmentId: appt.id,
        message: 'Patient arrived and added to the doctor waiting queue.',
      });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);

module.exports = router;
