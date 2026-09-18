const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { recordTransaction } = require('../services/storeInventory');
const { queueEncounterBillingSync } = require('../services/billingSync');
const config = require('../config');

const router = express.Router();
router.use(requireAuth, requireTenant);

const PHARM_ROLES = ['hospital_admin', 'pharmacy', 'nurse'];

async function findPharmacyStoreLocation(client, tenantId) {
  const row = await client.query(
    `SELECT id FROM store_locations
     WHERE tenant_id = $1::uuid AND code = 'PHARM' AND is_active = TRUE
     LIMIT 1`,
    [tenantId]
  );
  return row.rows[0]?.id || null;
}

async function ensureStoreItemFromPrescriptionLine(client, tenantId, line, fallbackName = '') {
  const code = String(line?.drug_id || line?.id || line?.code || '').trim();
  if (!code) return null;
  const existing = await client.query(
    `SELECT id FROM store_items WHERE tenant_id = $1::uuid AND lower(code) = lower($2) LIMIT 1`,
    [tenantId, code]
  );
  if (existing.rows.length) return existing.rows[0].id;

  const inferredType = String(line?.category || '').toLowerCase() === 'equipment' ? 'store_consumable' : 'medicine';
  const unit = line?.unit || (inferredType === 'medicine' ? 'Tab' : 'Nos');
  const name = String(line?.name || fallbackName || code).trim();
  const master = await client.query(
    `SELECT id, item_type, name, meta
     FROM hospital_masters
     WHERE tenant_id = $1::uuid AND lower(code) = lower($2)
       AND item_type IN ('medicine','equipment','store_consumable','store_linen')
     LIMIT 1`,
    [tenantId, code]
  );
  const masterRow = master.rows[0] || null;
  const itemType = masterRow?.item_type || inferredType;
  const inserted = await client.query(
    `INSERT INTO store_items
       (tenant_id, master_id, item_type, code, name, uom, reorder_level, is_chargeable, track_batch, metadata, is_active)
     VALUES ($1::uuid, $2::uuid, $3::varchar, $4::varchar, $5::varchar, $6::varchar, 0, TRUE, FALSE, $7::jsonb, TRUE)
     ON CONFLICT (tenant_id, code)
     DO UPDATE SET
       item_type = EXCLUDED.item_type,
       name = EXCLUDED.name,
       uom = EXCLUDED.uom,
       updated_at = CURRENT_TIMESTAMP
     RETURNING id`,
    [
      tenantId,
      masterRow?.id || null,
      itemType,
      code,
      masterRow?.name || name,
      masterRow?.meta?.unit || unit,
      JSON.stringify({ source: 'pharmacy_dispense' }),
    ]
  );
  return inserted.rows[0].id;
}

router.get(
  '/queue',
  requireRoles(...PHARM_ROLES),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT p.id, p.uhid, p.items, p.clinical_notes, p.status, p.created_at,
              pt.full_name as patient_name, e.encounter_type, e.id as encounter_id,
              u.full_name as doctor_name
       FROM prescriptions p
       JOIN patients pt ON pt.uhid = p.uhid
       JOIN encounters e ON e.id = p.encounter_id
       LEFT JOIN users u ON u.id = p.doctor_id
       WHERE p.tenant_id = $1 AND p.status IN ('PENDING_DISPENSE', 'PARTIAL')
       ORDER BY p.created_at ASC
       LIMIT 100`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/history',
  requireRoles(...PHARM_ROLES, 'doctor', 'billing'),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT p.id, p.uhid, p.items, p.status, p.created_at, pt.full_name as patient_name
       FROM prescriptions p
       JOIN patients pt ON pt.uhid = p.uhid
       WHERE p.tenant_id = $1
       ORDER BY p.created_at DESC
       LIMIT 50`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

router.post(
  '/:prescriptionId/dispense',
  requireRoles(...PHARM_ROLES),
  asyncHandler(async (req, res) => {
    const { items, proxy_name, proxy_relation } = req.body || {};
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const pres = await client.query(
        `SELECT * FROM prescriptions WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.prescriptionId, req.tenantId]
      );
      if (!pres.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Prescription not found' });
      }
      const prescription = pres.rows[0];
      if (prescription.status === 'DISPENSED') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This prescription is already fully dispensed.' });
      }

      const rxItems = Array.isArray(prescription.items) ? prescription.items : JSON.parse(prescription.items || '[]');
      const toDispense = Array.isArray(items) && items.length
        ? items
        : rxItems.map((it) => ({
            drug_id: it.id || it.drug_id,
            quantity: Number(it.quantity || it.defaultDays || 1),
          }));

      const pharmLocationId = await findPharmacyStoreLocation(client, req.tenantId);
      if (!pharmLocationId) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: 'Pharmacy store location is not configured. Create PHARM store location first.',
        });
      }
      for (const line of toDispense) {
        if (!line.drug_id) continue;
        const src = rxItems.find((it) => String(it.id || it.drug_id || '') === String(line.drug_id || '')) || line;
        await client.query(
          `INSERT INTO pharmacy_dispenses
             (tenant_id, prescription_id, drug_id, quantity_dispensed, proxy_relation, proxy_name, dispensed_by, bill_cleared)
           VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)`,
          [
            req.tenantId,
            prescription.id,
            line.drug_id,
            Math.max(1, parseInt(line.quantity, 10) || 1),
            proxy_relation || null,
            proxy_name || null,
            req.userId,
          ]
        );
        if (pharmLocationId) {
          const storeItemId = await ensureStoreItemFromPrescriptionLine(client, req.tenantId, src, line.drug_id);
          if (storeItemId) {
            await recordTransaction(client, {
              tenantId: req.tenantId,
              locationId: pharmLocationId,
              storeItemId,
              transactionType: 'ISSUE',
              qtyChange: -Math.max(1, parseInt(line.quantity, 10) || 1),
              encounterId: prescription.encounter_id,
              referenceType: 'PHARMACY_DISPENSE',
              referenceId: String(prescription.id),
              notes: `Dispense via prescription ${prescription.id}`,
              createdBy: req.userId,
              allowNegative: config.store.allowNegative,
            });
          }
        }
      }

      await client.query(
        `UPDATE prescriptions SET status = 'DISPENSED' WHERE id = $1 AND tenant_id = $2`,
        [prescription.id, req.tenantId]
      );
      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'PHARMACY_DISPENSE',
        'PHARMACY',
        { prescription_id: prescription.id, uhid: prescription.uhid },
        req
      );
      queueEncounterBillingSync(req.tenantId, prescription.encounter_id, req.userId, req.roles || []);
      broadcast('PRESCRIPTION_DISPENSED', { prescription_id: prescription.id }, req.tenantId);
      res.json({ message: 'Medicines / items dispensed from hospital pharmacy.', status: 'DISPENSED' });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
