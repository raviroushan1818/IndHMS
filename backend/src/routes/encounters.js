const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { assertDepartment, assertSpecialty, assertDoctorInDepartment } = require('../services/taxonomy');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get(
  '/active',
  requireRoles('hospital_admin', 'reception', 'doctor', 'nurse', 'lab', 'billing', 'pharmacy'),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT e.*, p.full_name, p.gender, p.phone_number,
              d.name AS department_name, s.name AS specialty_name
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid
       LEFT JOIN hospital_departments d ON d.id = e.department_id
       LEFT JOIN hospital_specialties s ON s.id = e.specialty_id
       WHERE e.tenant_id = $1 AND e.status = 'ACTIVE'
       ORDER BY e.admitted_at DESC`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

router.post(
  '/',
  requireRoles('hospital_admin', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const { uhid, encounter_type, bed_id, doctor_id, department_id, specialty_id } = req.body;
    const patient = await pool.query(
      'SELECT uhid FROM patients WHERE uhid = $1 AND tenant_id = $2',
      [uhid, req.tenantId]
    );
    if (!patient.rows.length) return res.status(404).json({ error: 'Patient not found' });

    const active = await pool.query(
      "SELECT id FROM encounters WHERE uhid = $1 AND tenant_id = $2 AND status = 'ACTIVE'",
      [uhid, req.tenantId]
    );
    if (active.rows.length) {
      return res.status(400).json({ error: 'Patient already has an active medical encounter' });
    }

    if (!department_id) {
      return res.status(400).json({ error: 'department_id is required.' });
    }

    let primaryDoctorId = null;
    if (doctor_id) {
      const doc = await pool.query(
        `SELECT 1 FROM user_tenant_roles
         WHERE user_id = $1 AND tenant_id = $2 AND role = 'doctor' AND status = 'active'`,
        [doctor_id, req.tenantId]
      );
      if (!doc.rows.length) {
        return res.status(400).json({ error: 'Selected doctor is not active for this hospital.' });
      }
      await assertDoctorInDepartment(pool, req.tenantId, doctor_id, department_id);
      primaryDoctorId = doctor_id;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await assertDepartment(client, req.tenantId, department_id);
      await assertSpecialty(client, req.tenantId, specialty_id || null, department_id);
      const encRes = await client.query(
        `INSERT INTO encounters
           (tenant_id, uhid, encounter_type, status, primary_doctor_id, department_id, specialty_id, visit_status)
         VALUES ($1, $2, $3, 'ACTIVE', $4, $5, $6, $7) RETURNING id`,
        [
          req.tenantId,
          uhid,
          encounter_type,
          primaryDoctorId,
          department_id,
          specialty_id || null,
          encounter_type === 'OPD' || encounter_type === 'EMERGENCY' ? 'WAITING' : 'IN_CONSULT',
        ]
      );
      const encounterId = encRes.rows[0].id;
      await client.query(
        `INSERT INTO bills (tenant_id, encounter_id, uhid, total_amount, paid_amount) VALUES ($1, $2, $3, 0.00, 0.00)`,
        [req.tenantId, encounterId, uhid]
      );

      if ((encounter_type === 'IPD' || encounter_type === 'EMERGENCY') && bed_id) {
        const bedRes = await client.query(
          `SELECT b.status FROM beds b JOIN wards w ON w.id = b.ward_id
           WHERE b.id = $1 AND w.tenant_id = $2 FOR UPDATE`,
          [bed_id, req.tenantId]
        );
        if (!bedRes.rows.length || bedRes.rows[0].status !== 'VACANT') {
          throw Object.assign(new Error('Bed is not vacant or does not exist'), { status: 400 });
        }
        await client.query("UPDATE beds SET status = 'OCCUPIED' WHERE id = $1", [bed_id]);
        await client.query(`INSERT INTO bed_allocations (encounter_id, bed_id) VALUES ($1, $2)`, [
          encounterId,
          bed_id,
        ]);
      }
      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'ADMIT_PATIENT',
        'EMR',
        { uhid, encounter_type, encounterId, doctor_id: primaryDoctorId },
        req
      );
      broadcast('BED_STATUS_CHANGED', {}, req.tenantId);
      broadcast('ENCOUNTER_CREATED', { encounterId, uhid }, req.tenantId);
      try {
        const { syncPatientParty } = require('../services/billingSync');
        await syncPatientParty(req.tenantId, uhid);
      } catch (e) {
        console.warn('Billing party sync on admit skipped:', e.message);
      }
      res.status(201).json({ encounterId, message: 'Admission created successfully' });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);

/**
 * Doctor / reception: convert an active OPD (or bed-less Emergency) visit into
 * IPD or Emergency admission on the same encounter, allocating a vacant bed.
 */
router.post(
  '/:id/refer-admit',
  requireRoles('hospital_admin', 'doctor', 'reception'),
  asyncHandler(async (req, res) => {
    const targetType = String(req.body.encounter_type || '').trim().toUpperCase();
    const bedId = req.body.bed_id;
    const reason = String(req.body.reason || '').trim() || null;
    if (!['IPD', 'EMERGENCY'].includes(targetType)) {
      return res.status(400).json({ error: 'Choose IPD or EMERGENCY.' });
    }
    if (!bedId) {
      return res.status(400).json({ error: 'Select a vacant bed.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const encRes = await client.query(
        `SELECT e.*, ba.bed_id AS current_bed_id
         FROM encounters e
         LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
         WHERE e.id = $1 AND e.tenant_id = $2 AND e.status = 'ACTIVE'
         FOR UPDATE OF e`,
        [req.params.id, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Active visit not found.' });
      }
      const enc = encRes.rows[0];
      const fromType = enc.encounter_type;

      if (fromType === 'IPD' && targetType === 'IPD' && enc.current_bed_id) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Patient is already admitted to IPD. Use Bed Board → Transfer to change beds.',
        });
      }
      if (fromType === 'EMERGENCY' && targetType === 'EMERGENCY' && enc.current_bed_id) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Patient is already in Emergency with a bed. Use Bed Board → Transfer to move them.',
        });
      }
      if (fromType === 'IPD' && targetType === 'EMERGENCY') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Use Bed Board → Transfer to move an IPD patient to Emergency.',
        });
      }

      const bedRes = await client.query(
        `SELECT b.id, b.status, b.bed_number, w.name AS ward_name, w.type AS ward_type
         FROM beds b
         JOIN wards w ON w.id = b.ward_id
         WHERE b.id = $1 AND w.tenant_id = $2
         FOR UPDATE OF b`,
        [bedId, req.tenantId]
      );
      if (!bedRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Bed not found.' });
      }
      if (bedRes.rows[0].status !== 'VACANT') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Selected bed is not vacant.' });
      }
      if (enc.current_bed_id && String(enc.current_bed_id) === String(bedId)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Patient is already on this bed.' });
      }

      if (enc.current_bed_id) {
        await client.query("UPDATE beds SET status = 'PENDING_CLEANING' WHERE id = $1", [
          enc.current_bed_id,
        ]);
        await client.query(
          `UPDATE bed_allocations SET released_at = CURRENT_TIMESTAMP
           WHERE encounter_id = $1 AND bed_id = $2 AND released_at IS NULL`,
          [enc.id, enc.current_bed_id]
        );
      }

      await client.query("UPDATE beds SET status = 'OCCUPIED' WHERE id = $1::uuid", [bedId]);
      await client.query(
        `INSERT INTO bed_allocations (encounter_id, bed_id, allocated_at)
         VALUES ($1::uuid, $2::uuid, CURRENT_TIMESTAMP)`,
        [enc.id, bedId]
      );

      await client.query(
        `UPDATE encounters SET
           encounter_type = $2::varchar,
           visit_status = CASE WHEN $2::text = 'IPD' THEN 'IN_CONSULT' ELSE visit_status END,
           primary_doctor_id = COALESCE(primary_doctor_id, $3::uuid)
         WHERE id = $1::uuid`,
        [enc.id, targetType, req.userId]
      );

      await client.query(
        `INSERT INTO transfers (
           tenant_id, encounter_id, from_dept, to_dept, from_bed_id, to_bed_id,
           initiated_by, executed_by, executed_at
         ) VALUES (
           $1::uuid, $2::uuid, $3::varchar, $4::varchar, $5::uuid, $6::uuid,
           $7::uuid, $7::uuid, CURRENT_TIMESTAMP
         )`,
        [
          req.tenantId,
          enc.id,
          fromType,
          targetType,
          enc.current_bed_id || null,
          bedId,
          req.userId,
        ]
      );

      if (reason) {
        const note = `[Refer to ${targetType}] ${reason}`;
        await client.query(
          `UPDATE encounters SET clinical_notes =
             CASE
               WHEN clinical_notes IS NULL OR BTRIM(clinical_notes) = '' THEN $2::text
               ELSE clinical_notes || E'\\n' || $2::text
             END
           WHERE id = $1::uuid`,
          [enc.id, note]
        );
      }

      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'REFER_ADMIT',
        'EMR',
        {
          encounter_id: enc.id,
          from: fromType,
          to: targetType,
          bed_id: bedId,
          reason,
        },
        req
      );
      broadcast('BED_STATUS_CHANGED', {}, req.tenantId);
      broadcast('ENCOUNTER_UPDATED', { encounterId: enc.id, encounter_type: targetType }, req.tenantId);

      const bed = bedRes.rows[0];
      res.json({
        encounter_id: enc.id,
        encounter_type: targetType,
        bed_id: bedId,
        bed_label: `${bed.ward_name} / ${bed.bed_number}`,
        message:
          targetType === 'EMERGENCY'
            ? `Patient referred to Emergency (${bed.ward_name} · ${bed.bed_number}).`
            : `Patient referred to IPD (${bed.ward_name} · ${bed.bed_number}).`,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

/**
 * Bed-to-bed / care-setting transfer for an already-admitted patient.
 * Destination ward type drives encounter_type (EMERGENCY ward → EMERGENCY, else IPD).
 */
router.post(
  '/:id/transfer',
  requireRoles('hospital_admin', 'doctor', 'nurse', 'reception'),
  asyncHandler(async (req, res) => {
    const toBedId = req.body.to_bed_id || req.body.bed_id;
    const reason = String(req.body.reason || '').trim();
    if (!toBedId) {
      return res.status(400).json({ error: 'Select a destination bed.' });
    }
    if (!reason) {
      return res.status(400).json({ error: 'Transfer reason is required.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const encRes = await client.query(
        `SELECT e.*, ba.bed_id AS current_bed_id,
                bw.name AS from_ward_name, bw.type AS from_ward_type,
                fb.bed_number AS from_bed_number
         FROM encounters e
         LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
         LEFT JOIN beds fb ON fb.id = ba.bed_id
         LEFT JOIN wards bw ON bw.id = fb.ward_id
         WHERE e.id = $1 AND e.tenant_id = $2 AND e.status = 'ACTIVE'
         FOR UPDATE OF e`,
        [req.params.id, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Active admission not found.' });
      }
      const enc = encRes.rows[0];
      if (!enc.current_bed_id) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Patient has no bed yet. Use Refer to IPD / Emergency or Front Desk admit first.',
        });
      }
      if (String(enc.current_bed_id) === String(toBedId)) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Patient is already on this bed.' });
      }

      const bedRes = await client.query(
        `SELECT b.id, b.status, b.bed_number, w.name AS ward_name, w.type AS ward_type
         FROM beds b
         JOIN wards w ON w.id = b.ward_id
         WHERE b.id = $1 AND w.tenant_id = $2
         FOR UPDATE OF b`,
        [toBedId, req.tenantId]
      );
      if (!bedRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Destination bed not found.' });
      }
      const toBed = bedRes.rows[0];
      if (toBed.status !== 'VACANT') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Destination bed is not vacant.' });
      }

      const wardType = String(toBed.ward_type || 'GENERAL').toUpperCase();
      const newEncounterType = wardType === 'EMERGENCY' ? 'EMERGENCY' : 'IPD';
      const fromDept = enc.from_ward_type || enc.encounter_type || 'IPD';

      await client.query("UPDATE beds SET status = 'PENDING_CLEANING' WHERE id = $1", [
        enc.current_bed_id,
      ]);
      await client.query(
        `UPDATE bed_allocations SET released_at = CURRENT_TIMESTAMP
         WHERE encounter_id = $1 AND bed_id = $2 AND released_at IS NULL`,
        [enc.id, enc.current_bed_id]
      );

      await client.query("UPDATE beds SET status = 'OCCUPIED' WHERE id = $1::uuid", [toBedId]);
      await client.query(
        `INSERT INTO bed_allocations (encounter_id, bed_id, allocated_at)
         VALUES ($1::uuid, $2::uuid, CURRENT_TIMESTAMP)`,
        [enc.id, toBedId]
      );

      await client.query(
        `UPDATE encounters SET
           encounter_type = $2::varchar,
           visit_status = CASE WHEN $2::text = 'IPD' THEN COALESCE(visit_status, 'IN_CONSULT') ELSE visit_status END,
           clinical_notes = CASE
             WHEN clinical_notes IS NULL OR BTRIM(clinical_notes) = '' THEN $3::text
             ELSE clinical_notes || E'\\n' || $3::text
           END
         WHERE id = $1::uuid`,
        [
          enc.id,
          newEncounterType,
          `[Transfer ${fromDept} → ${wardType}] ${reason}`,
        ]
      );

      await client.query(
        `INSERT INTO transfers (
           tenant_id, encounter_id, from_dept, to_dept, from_bed_id, to_bed_id,
           initiated_by, executed_by, executed_at
         ) VALUES (
           $1::uuid, $2::uuid, $3::varchar, $4::varchar, $5::uuid, $6::uuid,
           $7::uuid, $7::uuid, CURRENT_TIMESTAMP
         )`,
        [
          req.tenantId,
          enc.id,
          fromDept,
          wardType,
          enc.current_bed_id,
          toBedId,
          req.userId,
        ]
      );

      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'TRANSFER_PATIENT',
        'EMR',
        {
          encounter_id: enc.id,
          from_bed_id: enc.current_bed_id,
          to_bed_id: toBedId,
          from_ward_type: fromDept,
          to_ward_type: wardType,
          encounter_type: newEncounterType,
          reason,
        },
        req
      );
      broadcast('BED_STATUS_CHANGED', {}, req.tenantId);
      broadcast('ENCOUNTER_UPDATED', { encounterId: enc.id, encounter_type: newEncounterType }, req.tenantId);

      const fromLabel = enc.from_ward_name
        ? `${enc.from_ward_name} · ${enc.from_bed_number}`
        : 'previous bed';
      const toLabel = `${toBed.ward_name} · ${toBed.bed_number}`;
      res.json({
        encounter_id: enc.id,
        encounter_type: newEncounterType,
        from_bed_id: enc.current_bed_id,
        to_bed_id: toBedId,
        to_ward_type: wardType,
        bed_label: toLabel,
        message: `Transferred ${fromLabel} → ${toLabel} (${wardType}).`,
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
  '/:id/discharge',
  requireRoles('hospital_admin', 'doctor', 'billing', 'reception'),
  asyncHandler(async (req, res) => {
    const ALLOWED = new Set(['Normal Discharge', 'DAMA', 'LAMA', 'Death', 'Referred']);
    const dType = req.body.discharge_type || 'Normal Discharge';
    if (!ALLOWED.has(dType)) {
      return res.status(400).json({
        error: 'Invalid discharge type. Use Normal Discharge, DAMA, LAMA, Death, or Referred.',
      });
    }
    if (dType !== 'Death') {
      try {
        const { refreshEncounterFromBilling } = require('../services/billingSync');
        await refreshEncounterFromBilling(req.tenantId, req.params.id);
      } catch (e) {
        console.warn('Billing refresh before discharge skipped:', e.message);
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const encRes = await client.query(
        "SELECT * FROM encounters WHERE id = $1 AND tenant_id = $2 AND status = 'ACTIVE' FOR UPDATE",
        [req.params.id, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({
          error: 'Active admission not found. Refresh the patient list and try again.',
        });
      }

      if (dType !== 'Death') {
        const billRes = await client.query(
          'SELECT total_amount, paid_amount FROM bills WHERE encounter_id = $1 AND tenant_id = $2 FOR UPDATE',
          [req.params.id, req.tenantId]
        );
        if (billRes.rows.length) {
          const total = parseFloat(billRes.rows[0].total_amount);
          const paid = parseFloat(billRes.rows[0].paid_amount);
          if (total > paid) {
            const due = (total - paid).toFixed(2);
            await client.query('ROLLBACK');
            return res.status(403).json({
              error: `Discharge blocked: outstanding hospital dues of ₹${due}. Clear payment in the Billing workspace first.`,
            });
          }
        }
      }

      await client.query(
        `UPDATE encounters SET
           status = 'DISCHARGED',
           discharged_at = CURRENT_TIMESTAMP,
           visit_status = 'COMPLETED',
           discharge_type = $2
         WHERE id = $1`,
        [req.params.id, dType]
      );
      const allocRes = await client.query(
        'SELECT bed_id FROM bed_allocations WHERE encounter_id = $1 AND released_at IS NULL FOR UPDATE',
        [req.params.id]
      );
      if (allocRes.rows.length) {
        const bedId = allocRes.rows[0].bed_id;
        await client.query("UPDATE beds SET status = 'PENDING_CLEANING' WHERE id = $1", [bedId]);
        await client.query(
          'UPDATE bed_allocations SET released_at = CURRENT_TIMESTAMP WHERE encounter_id = $1 AND bed_id = $2 AND released_at IS NULL',
          [req.params.id, bedId]
        );
      }
      await client.query('COMMIT');
      await auditLog(req.userId, 'DISCHARGE_PATIENT', 'EMR', { encounter_id: req.params.id, discharge_type: dType }, req);
      broadcast('BED_STATUS_CHANGED', {}, req.tenantId);
      broadcast('PATIENT_DISCHARGED', { encounter_id: req.params.id, type: dType }, req.tenantId);
      res.json({ message: 'Patient successfully discharged' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/transfers/initiate',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const { encounter_id, from_dept, to_dept, from_bed_id, to_bed_id } = req.body;
    const enc = await pool.query(
      'SELECT id FROM encounters WHERE id = $1 AND tenant_id = $2',
      [encounter_id, req.tenantId]
    );
    if (!enc.rows.length) return res.status(404).json({ error: 'Encounter not found' });
    const resTransfer = await pool.query(
      `INSERT INTO transfers (tenant_id, encounter_id, from_dept, to_dept, from_bed_id, to_bed_id, initiated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [req.tenantId, encounter_id, from_dept, to_dept, from_bed_id || null, to_bed_id || null, req.userId]
    );
    broadcast('TRANSFER_INITIATED', { transferId: resTransfer.rows[0].id, encounter_id }, req.tenantId);
    res.status(201).json({ transferId: resTransfer.rows[0].id, message: 'Transfer initiated' });
  })
);

router.post(
  '/transfers/execute',
  requireRoles('hospital_admin', 'nurse', 'doctor'),
  asyncHandler(async (req, res) => {
    const { transfer_id } = req.body;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const transRes = await client.query(
        'SELECT * FROM transfers WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [transfer_id, req.tenantId]
      );
      if (!transRes.rows.length) return res.status(404).json({ error: 'Transfer not found' });
      const transfer = transRes.rows[0];
      if (transfer.executed_at) return res.status(400).json({ error: 'Transfer already executed' });

      if (transfer.from_bed_id) {
        await client.query("UPDATE beds SET status = 'PENDING_CLEANING' WHERE id = $1", [transfer.from_bed_id]);
        await client.query(
          'UPDATE bed_allocations SET released_at = CURRENT_TIMESTAMP WHERE encounter_id = $1 AND bed_id = $2 AND released_at IS NULL',
          [transfer.encounter_id, transfer.from_bed_id]
        );
      }
      if (transfer.to_bed_id) {
        const bedRes = await client.query('SELECT status FROM beds WHERE id = $1 FOR UPDATE', [
          transfer.to_bed_id,
        ]);
        if (!bedRes.rows.length || bedRes.rows[0].status !== 'VACANT') {
          throw Object.assign(new Error('Target bed is not vacant'), { status: 400 });
        }
        await client.query("UPDATE beds SET status = 'OCCUPIED' WHERE id = $1", [transfer.to_bed_id]);
        await client.query(
          'INSERT INTO bed_allocations (encounter_id, bed_id, allocated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)',
          [transfer.encounter_id, transfer.to_bed_id]
        );
      }
      await client.query(
        'UPDATE transfers SET executed_by = $1, executed_at = CURRENT_TIMESTAMP WHERE id = $2',
        [req.userId, transfer_id]
      );
      if (transfer.to_dept === 'IPD' || transfer.to_dept === 'EMERGENCY') {
        await client.query('UPDATE encounters SET encounter_type = $2 WHERE id = $1', [
          transfer.encounter_id,
          transfer.to_dept,
        ]);
      }
      await client.query('COMMIT');
      await auditLog(req.userId, 'EXECUTE_TRANSFER', 'EMR', { transfer_id }, req);
      broadcast('BED_STATUS_CHANGED', {}, req.tenantId);
      res.json({ message: 'Transfer executed successfully' });
    } catch (err) {
      await client.query('ROLLBACK');
      res.status(err.status || 400).json({ error: err.message });
    } finally {
      client.release();
    }
  })
);

module.exports = router;
