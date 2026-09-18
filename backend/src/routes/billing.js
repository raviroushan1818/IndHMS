const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { calculateEncounterBill } = require('../services/tariffs');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get(
  '/active',
  requireRoles('hospital_admin', 'billing', 'reception'),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT e.id AS encounter_id,
              e.uhid,
              e.encounter_type,
              e.admitted_at,
              e.visit_status,
              p.full_name AS patient_name,
              p.gender,
              p.phone_number,
              COALESCE(b.total_amount, 0) AS total_amount,
              COALESCE(b.paid_amount, 0) AS paid_amount,
              GREATEST(COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0), 0) AS outstanding,
              bed.bed_number,
              w.name AS ward_name
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid AND p.tenant_id = e.tenant_id
       LEFT JOIN bills b ON b.encounter_id = e.id AND b.tenant_id = e.tenant_id
       LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
       LEFT JOIN beds bed ON bed.id = ba.bed_id
       LEFT JOIN wards w ON w.id = bed.ward_id
       WHERE e.tenant_id = $1 AND e.status = 'ACTIVE'
       ORDER BY e.admitted_at DESC`,
      [req.tenantId]
    );

    const enriched = [];
    for (const row of rows.rows) {
      let total = parseFloat(row.total_amount) || 0;
      let paid = parseFloat(row.paid_amount) || 0;
      try {
        const calc = await calculateEncounterBill(req.tenantId, row.encounter_id);
        total = calc.total;
        await pool.query(
          'UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3',
          [calc.total, row.encounter_id, req.tenantId]
        );
      } catch {
        /* keep stored totals if recalc fails */
      }
      const outstanding = Math.max(total - paid, 0);
      const bedLabel = row.bed_number
        ? `${row.ward_name ? `${row.ward_name} / ` : ''}${row.bed_number}`
        : row.encounter_type === 'OPD'
          ? 'OPD'
          : '—';
      enriched.push({
        encounter_id: row.encounter_id,
        uhid: row.uhid,
        patient_name: row.patient_name,
        gender: row.gender,
        phone_number: row.phone_number,
        encounter_type: row.encounter_type,
        admitted_at: row.admitted_at,
        visit_status: row.visit_status,
        total_amount: total,
        paid_amount: paid,
        outstanding,
        bed_label: bedLabel,
        status: outstanding > 0 ? 'PENDING' : 'CLEARED',
      });
    }

    res.json(enriched);
  })
);

router.get(
  '/encounter/:encounterId',
  requireRoles('hospital_admin', 'billing', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const bill = await pool.query(
      'SELECT * FROM bills WHERE encounter_id = $1 AND tenant_id = $2',
      [req.params.encounterId, req.tenantId]
    );
    if (!bill.rows.length) {
      return res.status(404).json({ error: 'No hospital bill found for this admission yet.' });
    }

    const calc = await calculateEncounterBill(req.tenantId, req.params.encounterId);

    await pool.query('UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3', [
      calc.total,
      req.params.encounterId,
      req.tenantId,
    ]);

    res.json({
      id: bill.rows[0].id,
      encounter_id: req.params.encounterId,
      uhid: bill.rows[0].uhid,
      total_amount: calc.total,
      paid_amount: parseFloat(bill.rows[0].paid_amount),
      status: calc.total <= parseFloat(bill.rows[0].paid_amount) ? 'CLEARED' : 'PENDING',
      details: calc.details,
    });
  })
);

router.post(
  '/encounter/:encounterId/pay',
  requireRoles('hospital_admin', 'billing', 'reception'),
  asyncHandler(async (req, res) => {
    const { amount } = req.body;
    const calc = await calculateEncounterBill(req.tenantId, req.params.encounterId);
    await pool.query('UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3', [
      calc.total,
      req.params.encounterId,
      req.tenantId,
    ]);

    const billRes = await pool.query(
      'SELECT total_amount, paid_amount FROM bills WHERE encounter_id = $1 AND tenant_id = $2',
      [req.params.encounterId, req.tenantId]
    );
    if (!billRes.rows.length) return res.status(404).json({ error: 'Hospital bill not found for this admission.' });
    const nextPaid = parseFloat(billRes.rows[0].paid_amount) + parseFloat(amount);
    const nextStatus = nextPaid >= parseFloat(billRes.rows[0].total_amount) ? 'CLEARED' : 'PARTIAL';
    const settledAt = nextStatus === 'CLEARED' ? new Date() : null;
    await pool.query(
      'UPDATE bills SET paid_amount = $1, status = $2, settled_at = COALESCE($3, settled_at) WHERE encounter_id = $4 AND tenant_id = $5',
      [nextPaid, nextStatus, settledAt, req.params.encounterId, req.tenantId]
    );
    await auditLog(req.userId, 'PAY_BILL', 'BILLING', { encounter_id: req.params.encounterId, amount }, req);
    broadcast('BILL_CLEARED', { encounter_id: req.params.encounterId, paid: nextPaid, status: nextStatus }, req.tenantId);
    res.json({ message: 'Payment recorded', status: nextStatus });
  })
);

module.exports = router;
