const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const config = require('../config');
const {
  qtyNum,
  recordTransaction,
  issueToEncounter,
} = require('../services/storeInventory');
const { queueEncounterBillingSync } = require('../services/billingSync');

const router = express.Router();
router.use(requireAuth, requireTenant);

const STORE_READ = ['hospital_admin', 'pharmacy', 'nurse', 'doctor', 'billing'];
const STORE_WRITE = ['hospital_admin', 'pharmacy', 'nurse'];
const STORE_ADMIN = ['hospital_admin', 'pharmacy'];
const STORE_REQ_CREATE = ['hospital_admin', 'pharmacy', 'nurse', 'doctor'];

async function assertTenantLocation(client, tenantId, locationId) {
  const row = await client.query(
    `SELECT id, code, name FROM store_locations
     WHERE id = $1::uuid AND tenant_id = $2::uuid AND is_active = TRUE`,
    [locationId, tenantId]
  );
  if (!row.rows.length) {
    const err = new Error('Store location not found for this hospital.');
    err.status = 404;
    throw err;
  }
  return row.rows[0];
}

async function assertTenantItem(client, tenantId, storeItemId) {
  const row = await client.query(
    `SELECT id, code, name, item_type, is_chargeable
     FROM store_items
     WHERE id = $1::uuid AND tenant_id = $2::uuid AND is_active = TRUE`,
    [storeItemId, tenantId]
  );
  if (!row.rows.length) {
    const err = new Error('Store item not found for this hospital.');
    err.status = 404;
    throw err;
  }
  return row.rows[0];
}

async function assertActiveEncounter(client, tenantId, encounterId) {
  const row = await client.query(
    `SELECT id FROM encounters
     WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'ACTIVE'`,
    [encounterId, tenantId]
  );
  if (!row.rows.length) {
    const err = new Error('Active encounter not found for this hospital.');
    err.status = 400;
    throw err;
  }
}

router.get(
  '/locations',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT sl.*, w.name AS ward_name
       FROM store_locations sl
       LEFT JOIN wards w ON w.id = sl.ward_id
       WHERE sl.tenant_id = $1::uuid
       ORDER BY sl.name`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/items',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const q = String(req.query.s || '').trim().toLowerCase();
    const category = String(req.query.category || '').trim().toLowerCase() || null;
    const locationId = req.query.location_id || req.query.location || null;
    const rows = await pool.query(
      `SELECT si.*,
              hm.meta AS master_meta,
              COALESCE(sb.qty_on_hand, 0) AS qty_on_hand
       FROM store_items si
       LEFT JOIN hospital_masters hm ON hm.id = si.master_id
       LEFT JOIN store_stock_balances sb
         ON sb.store_item_id = si.id
        AND sb.tenant_id = si.tenant_id
        AND ($3::uuid IS NULL OR sb.location_id = $3::uuid)
       WHERE si.tenant_id = $1::uuid
         AND si.is_active = TRUE
         AND ($2::text IS NULL OR si.item_type = $2::text)
       ORDER BY si.name`,
      [req.tenantId, category, locationId]
    );
    const filtered = rows.rows.filter((r) => {
      if (!q) return true;
      return (
        String(r.name || '').toLowerCase().includes(q) ||
        String(r.code || '').toLowerCase().includes(q)
      );
    });
    res.json(filtered);
  })
);

router.get(
  '/stock',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const locationId = req.query.location || null;
    const rows = await pool.query(
      `SELECT sb.location_id, sl.name AS location_name, sl.location_type,
              sb.store_item_id, si.code, si.name, si.item_type, si.uom, si.reorder_level, si.is_chargeable,
              sb.qty_on_hand, si.metadata
       FROM store_stock_balances sb
       JOIN store_locations sl ON sl.id = sb.location_id
       JOIN store_items si ON si.id = sb.store_item_id
       WHERE sb.tenant_id = $1::uuid
         AND ($2::uuid IS NULL OR sb.location_id = $2::uuid)
       ORDER BY sl.name, si.name`,
      [req.tenantId, locationId]
    );
    res.json(rows.rows);
  })
);

router.post(
  '/grn',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const locationId = req.body.location_id;
    const vendorName = String(req.body.vendor_name || '').trim() || 'Unknown vendor';
    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
    if (!locationId) return res.status(400).json({ error: 'location_id is required' });
    if (!lines.length) return res.status(400).json({ error: 'At least one line is required' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const txns = [];
      await assertTenantLocation(client, req.tenantId, locationId);
      for (const line of lines) {
        const qty = Math.max(0, qtyNum(line.qty));
        if (!line.store_item_id || qty <= 0) continue;
        await assertTenantItem(client, req.tenantId, line.store_item_id);
        const txn = await recordTransaction(client, {
          tenantId: req.tenantId,
          locationId,
          storeItemId: line.store_item_id,
          transactionType: 'GRN',
          qtyChange: qty,
          referenceType: 'GRN',
          referenceId: String(req.body.reference_no || ''),
          notes: `GRN from ${vendorName}`,
          createdBy: req.userId,
        });
        txns.push(txn);
      }
      await client.query('COMMIT');
      await auditLog(req.userId, 'STORE_GRN', 'STORE', { location_id: locationId, lines: txns.length }, req);
      res.status(201).json({ message: 'Stock received', transactions: txns });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/issues',
  requireRoles(...STORE_WRITE),
  asyncHandler(async (req, res) => {
    const locationId = req.body.location_id;
    const storeItemId = req.body.store_item_id;
    const encounterId = req.body.encounter_id;
    const qty = qtyNum(req.body.qty);
    if (!locationId || !storeItemId || !encounterId) {
      return res.status(400).json({ error: 'location_id, store_item_id and encounter_id are required.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await assertTenantLocation(client, req.tenantId, locationId);
      await assertTenantItem(client, req.tenantId, storeItemId);
      await assertActiveEncounter(client, req.tenantId, encounterId);
      const txn = await issueToEncounter(client, {
        tenantId: req.tenantId,
        locationId,
        storeItemId,
        qty,
        encounterId,
        referenceType: 'DIRECT_ISSUE',
        referenceId: String(req.body.reference_id || ''),
        notes: String(req.body.notes || '').trim() || null,
        createdBy: req.userId,
      });
      await client.query('COMMIT');
      await auditLog(req.userId, 'STORE_ISSUE', 'STORE', { encounter_id: encounterId, store_item_id: storeItemId, qty }, req);
      queueEncounterBillingSync(req.tenantId, encounterId, req.userId, req.roles || []);
      res.status(201).json(txn);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/requisitions',
  requireRoles(...STORE_REQ_CREATE),
  asyncHandler(async (req, res) => {
    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
    if (!lines.length) return res.status(400).json({ error: 'At least one requisition line is required.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (req.body.encounter_id) {
        await assertActiveEncounter(client, req.tenantId, req.body.encounter_id);
      }
      const header = await client.query(
      `INSERT INTO store_requisitions
         (tenant_id, encounter_id, ward_id, requested_by, status, notes)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'REQUESTED', $5::text)
       RETURNING *`,
      [req.tenantId, req.body.encounter_id || null, req.body.ward_id || null, req.userId, String(req.body.notes || '').trim() || null]
    );
    const reqId = header.rows[0].id;
    for (const line of lines) {
      const qty = Math.max(0, qtyNum(line.qty_requested || line.qty));
      if (!line.store_item_id || qty <= 0) continue;
      await assertTenantItem(client, req.tenantId, line.store_item_id);
      await client.query(
        `INSERT INTO store_requisition_lines (requisition_id, store_item_id, qty_requested, qty_issued, notes)
         VALUES ($1::uuid, $2::uuid, $3::numeric, 0, $4::text)`,
        [reqId, line.store_item_id, qty, String(line.notes || '').trim() || null]
      );
    }
      await client.query('COMMIT');
    await auditLog(req.userId, 'STORE_REQUISITION_CREATE', 'STORE', { requisition_id: reqId }, req);
    res.status(201).json(header.rows[0]);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.get(
  '/requisitions',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const status = String(req.query.status || '').toUpperCase() || null;
    const rows = await pool.query(
      `SELECT sr.*, w.name AS ward_name, p.full_name AS requested_by_name
       FROM store_requisitions sr
       LEFT JOIN wards w ON w.id = sr.ward_id
       LEFT JOIN users p ON p.id = sr.requested_by
       WHERE sr.tenant_id = $1::uuid
         AND ($2::text IS NULL OR sr.status = $2::text)
       ORDER BY sr.created_at DESC`,
      [req.tenantId, status]
    );
    res.json(rows.rows);
  })
);

router.patch(
  '/requisitions/:id',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const status = String(req.body.status || '').toUpperCase();
    if (!['APPROVED', 'CANCELLED'].includes(status)) {
      return res.status(400).json({ error: 'Status must be APPROVED or CANCELLED' });
    }
    const row = await pool.query(
      `UPDATE store_requisitions
       SET status = $3::varchar,
           approved_by = CASE WHEN $3 = 'APPROVED' THEN $4::uuid ELSE approved_by END,
           approved_at = CASE WHEN $3 = 'APPROVED' THEN CURRENT_TIMESTAMP ELSE approved_at END
       WHERE id = $1::uuid AND tenant_id = $2::uuid
         AND status = 'REQUESTED'
       RETURNING *`,
      [req.params.id, req.tenantId, status, req.userId]
    );
    if (!row.rows.length) return res.status(400).json({ error: 'Only REQUESTED requisitions can be approved/cancelled.' });
    await auditLog(req.userId, 'STORE_REQUISITION_STATUS', 'STORE', { requisition_id: req.params.id, status }, req);
    res.json(row.rows[0]);
  })
);

router.post(
  '/requisitions/:id/issue',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const locationId = req.body.location_id;
    if (!locationId) return res.status(400).json({ error: 'location_id is required' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const header = await client.query(
        `SELECT * FROM store_requisitions WHERE id = $1::uuid AND tenant_id = $2::uuid FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!header.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Requisition not found' });
      }
      const reqRow = header.rows[0];
      if (reqRow.status !== 'APPROVED') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Requisition must be APPROVED before issue.' });
      }
      await assertTenantLocation(client, req.tenantId, locationId);
      const lines = await client.query(
        `SELECT * FROM store_requisition_lines WHERE requisition_id = $1::uuid`,
        [req.params.id]
      );
      const txns = [];
      for (const ln of lines.rows) {
        const pending = Number(ln.qty_requested) - Number(ln.qty_issued || 0);
        if (pending <= 0) continue;
        await assertTenantItem(client, req.tenantId, ln.store_item_id);
        const txn = await issueToEncounter(client, {
          tenantId: req.tenantId,
          locationId,
          storeItemId: ln.store_item_id,
          qty: pending,
          encounterId: reqRow.encounter_id,
          requisitionId: req.params.id,
          referenceType: 'REQUISITION',
          referenceId: req.params.id,
          notes: String(req.body.notes || '').trim() || null,
          createdBy: req.userId,
        });
        await client.query(
          `UPDATE store_requisition_lines
           SET qty_issued = qty_requested
           WHERE id = $1::uuid`,
          [ln.id]
        );
        txns.push(txn);
      }
      await client.query(
        `UPDATE store_requisitions
         SET status = 'ISSUED', issued_by = $3::uuid, issued_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        [req.params.id, req.tenantId, req.userId]
      );
      await client.query('COMMIT');
      await auditLog(req.userId, 'STORE_REQUISITION_ISSUE', 'STORE', { requisition_id: req.params.id, issued: txns.length }, req);
      if (reqRow.encounter_id) {
        queueEncounterBillingSync(req.tenantId, reqRow.encounter_id, req.userId, req.roles || []);
      }
      res.json({ message: 'Requisition issued', transactions: txns });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/adjustments',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const locationId = req.body.location_id;
    const storeItemId = req.body.store_item_id;
    const qty = qtyNum(req.body.qty_change);
    const reason = String(req.body.reason || '').trim();
    if (!locationId || !storeItemId || !qty || !reason) {
      return res.status(400).json({ error: 'location_id, store_item_id, qty_change and reason are required.' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await assertTenantLocation(client, req.tenantId, locationId);
      await assertTenantItem(client, req.tenantId, storeItemId);
      const txn = await recordTransaction(client, {
        tenantId: req.tenantId,
        locationId,
        storeItemId,
        transactionType: 'ADJUST',
        qtyChange: qty,
        referenceType: 'ADJUSTMENT',
        referenceId: String(req.body.reference_id || ''),
        notes: reason,
        createdBy: req.userId,
        allowNegative: config.store.allowNegative,
      });
      await client.query('COMMIT');
      await auditLog(req.userId, 'STORE_ADJUST', 'STORE', { location_id: locationId, store_item_id: storeItemId, qty_change: qty }, req);
      res.status(201).json(txn);
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
