const express = require('express');
const path = require('path');
const multer = require('multer');
const { randomUUID } = require('crypto');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const config = require('../config');
const { qtyNum, recordTransaction, issueToEncounter, transferStock, httpError } = require('../services/storeInventory');
const { queueEncounterBillingSync } = require('../services/billingSync');
const { scanBill } = require('../services/storeBillScan');
const { saveLabFile, sendStoredFile } = require('../utils/objectStorage');

const router = express.Router();
router.use(requireAuth, requireTenant);

const STORE_READ = ['hospital_admin', 'pharmacy', 'nurse', 'doctor', 'billing'];
const STORE_WRITE = ['hospital_admin', 'pharmacy', 'nurse'];
const STORE_ADMIN = ['hospital_admin', 'pharmacy'];
const STORE_REQ_CREATE = ['hospital_admin', 'pharmacy', 'nurse', 'doctor'];

const ITEM_TYPES = ['store_consumable', 'store_linen', 'medicine', 'equipment', 'surgical', 'implant', 'general'];

const BILL_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']);
const billUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    BILL_MIME.has(file.mimetype)
      ? cb(null, true)
      : cb(Object.assign(new Error('Upload a photo (JPEG/PNG/WebP/HEIC) or PDF of the bill.'), { status: 400 })),
}).single('bill');

function str(v, max = 255) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function money(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function optNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function isoDateOrNull(v) {
  const s = str(v, 10);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function assertTenantLocation(client, tenantId, locationId) {
  const row = await client.query(
    `SELECT id, code, name FROM store_locations
     WHERE id = $1::uuid AND tenant_id = $2::uuid AND is_active = TRUE`,
    [locationId, tenantId]
  );
  if (!row.rows.length) throw httpError(404, 'Store location not found for this hospital.');
  return row.rows[0];
}

async function assertTenantItem(client, tenantId, storeItemId) {
  const row = await client.query(
    `SELECT id, code, name, item_type, is_chargeable, barcode, gst_rate, hsn_code, mrp
     FROM store_items
     WHERE id = $1::uuid AND tenant_id = $2::uuid AND is_active = TRUE`,
    [storeItemId, tenantId]
  );
  if (!row.rows.length) throw httpError(404, 'Store item not found for this hospital.');
  return row.rows[0];
}

async function assertActiveEncounter(client, tenantId, encounterId) {
  const row = await client.query(
    `SELECT id FROM encounters
     WHERE id = $1::uuid AND tenant_id = $2::uuid AND status = 'ACTIVE'`,
    [encounterId, tenantId]
  );
  if (!row.rows.length) throw httpError(400, 'Active encounter not found for this hospital.');
}

function slugCode(name) {
  const base = String(name || 'item')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base || 'ITEM';
}

async function uniqueItemCode(client, tenantId, name) {
  const base = slugCode(name);
  for (let i = 0; i < 20; i += 1) {
    const code = i === 0 ? base : `${base}-${i + 1}`;
    const hit = await client.query(`SELECT 1 FROM store_items WHERE tenant_id = $1 AND code = $2`, [tenantId, code]);
    if (!hit.rows.length) return code;
  }
  return `${base}-${randomUUID().slice(0, 6).toUpperCase()}`;
}

async function assertBarcodeFree(client, tenantId, barcode, exceptItemId = null) {
  if (!barcode) return;
  const hit = await client.query(
    `SELECT id, name FROM store_items
     WHERE tenant_id = $1 AND lower(barcode) = lower($2) AND is_active = TRUE
       AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [tenantId, barcode, exceptItemId]
  );
  if (hit.rows.length) throw httpError(409, `Barcode ${barcode} is already assigned to “${hit.rows[0].name}”.`);
}

/** Validates and normalises an item payload (create or update). */
function itemFields(body, { partial = false } = {}) {
  const out = {};
  const set = (key, value) => {
    if (!partial || body[key] !== undefined) out[key] = value;
  };
  set('name', str(body.name));
  set('item_type', ITEM_TYPES.includes(body.item_type) ? body.item_type : 'store_consumable');
  set('uom', str(body.uom, 30) || 'Nos');
  set('barcode', str(body.barcode, 120));
  set('hsn_code', str(body.hsn_code, 20));
  set('gst_rate', Math.max(0, Math.min(28, Number(body.gst_rate) || 0)));
  set('manufacturer', str(body.manufacturer, 160));
  set('mrp', optNum(body.mrp));
  set('reorder_level', Math.max(0, Number(body.reorder_level) || 0));
  set('max_level', optNum(body.max_level));
  set('is_chargeable', body.is_chargeable !== false);
  set('track_batch', Boolean(body.track_batch));
  if (!partial || body.price !== undefined) out.price = optNum(body.price);
  if (!partial && !out.name) throw httpError(400, 'Item name is required.');
  if (partial && body.name !== undefined && !out.name) throw httpError(400, 'Item name cannot be empty.');
  return out;
}

async function createItem(client, tenantId, body) {
  const f = itemFields(body);
  await assertBarcodeFree(client, tenantId, f.barcode);
  const code = str(body.code, 100)?.toUpperCase() || (await uniqueItemCode(client, tenantId, f.name));
  const dup = await client.query(`SELECT 1 FROM store_items WHERE tenant_id = $1 AND code = $2`, [tenantId, code]);
  if (dup.rows.length) throw httpError(409, `Item code ${code} already exists.`);
  const metadata = f.price != null ? { price: f.price } : {};
  const row = await client.query(
    `INSERT INTO store_items
       (tenant_id, item_type, code, name, uom, reorder_level, is_chargeable, track_batch, metadata,
        barcode, hsn_code, gst_rate, manufacturer, mrp, max_level, is_active)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,TRUE)
     RETURNING *`,
    [
      tenantId,
      f.item_type,
      code,
      f.name,
      f.uom,
      f.reorder_level,
      f.is_chargeable,
      f.track_batch,
      JSON.stringify(metadata),
      f.barcode,
      f.hsn_code,
      f.gst_rate,
      f.manufacturer,
      f.mrp,
      f.max_level,
    ]
  );
  return row.rows[0];
}

/* ───────────────────────────── Locations & items ───────────────────────────── */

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
              COALESCE(hm.meta->>'price', si.metadata->>'price')::numeric AS price,
              COALESCE(SUM(sb.qty_on_hand), 0) AS qty_on_hand
       FROM store_items si
       LEFT JOIN hospital_masters hm ON hm.id = si.master_id
       LEFT JOIN store_stock_balances sb
         ON sb.store_item_id = si.id
        AND sb.tenant_id = si.tenant_id
        AND ($3::uuid IS NULL OR sb.location_id = $3::uuid)
       WHERE si.tenant_id = $1::uuid
         AND si.is_active = TRUE
         AND ($2::text IS NULL OR si.item_type = $2::text)
       GROUP BY si.id, hm.meta
       ORDER BY si.name`,
      [req.tenantId, category, locationId]
    );
    const filtered = rows.rows.filter((r) => {
      if (!q) return true;
      return (
        String(r.name || '').toLowerCase().includes(q) ||
        String(r.code || '').toLowerCase().includes(q) ||
        String(r.barcode || '').toLowerCase().includes(q) ||
        String(r.manufacturer || '').toLowerCase().includes(q)
      );
    });
    res.json(filtered);
  })
);

/** Exact barcode / item-code lookup for scanners. */
router.get(
  '/items/lookup',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const code = String(req.query.code || '').trim();
    if (!code) return res.status(400).json({ error: 'code is required' });
    const locationId = req.query.location_id || null;
    const rows = await pool.query(
      `SELECT si.*, COALESCE(hm.meta->>'price', si.metadata->>'price')::numeric AS price,
              COALESCE((SELECT SUM(qty_on_hand) FROM store_stock_balances sb
                        WHERE sb.store_item_id = si.id AND sb.tenant_id = si.tenant_id
                          AND ($3::uuid IS NULL OR sb.location_id = $3::uuid)), 0) AS qty_on_hand
       FROM store_items si
       LEFT JOIN hospital_masters hm ON hm.id = si.master_id
       WHERE si.tenant_id = $1::uuid AND si.is_active = TRUE
         AND (lower(si.barcode) = lower($2) OR lower(si.code) = lower($2))
       ORDER BY (lower(si.barcode) = lower($2)) DESC NULLS LAST
       LIMIT 1`,
      [req.tenantId, code, locationId]
    );
    if (!rows.rows.length) return res.status(404).json({ error: `No item with barcode or code “${code}”.` });
    res.json(rows.rows[0]);
  })
);

router.post(
  '/items',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const item = await withTx((client) => createItem(client, req.tenantId, req.body || {}));
    await auditLog(req.userId, 'STORE_ITEM_CREATE', 'STORE', { store_item_id: item.id, code: item.code }, req);
    res.status(201).json(item);
  })
);

router.patch(
  '/items/:id',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const item = await withTx(async (client) => {
      await assertTenantItem(client, req.tenantId, req.params.id);
      const f = itemFields(req.body || {}, { partial: true });
      if (f.barcode !== undefined) await assertBarcodeFree(client, req.tenantId, f.barcode, req.params.id);
      const { price, ...cols } = f;
      const keys = Object.keys(cols);
      const sets = keys.map((k, i) => `${k} = $${i + 3}`);
      const params = [req.params.id, req.tenantId, ...keys.map((k) => cols[k])];
      if (price === null) {
        sets.push(`metadata = metadata - 'price'`);
      } else if (price !== undefined) {
        params.push(price);
        sets.push(`metadata = metadata || jsonb_build_object('price', $${params.length}::numeric)`);
      }
      if (req.body?.is_active === false) sets.push('is_active = FALSE');
      if (!sets.length) throw httpError(400, 'Nothing to update.');
      const row = await client.query(
        `UPDATE store_items SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid AND tenant_id = $2::uuid RETURNING *`,
        params
      );
      return row.rows[0];
    });
    await auditLog(req.userId, 'STORE_ITEM_UPDATE', 'STORE', { store_item_id: item.id }, req);
    res.json(item);
  })
);

/* ───────────────────────────── Dashboard & stock ───────────────────────────── */

router.get(
  '/summary',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const loc = req.query.location_id || null;
    const params = [req.tenantId, loc];
    const [stock, expiry, today, reqs] = await Promise.all([
      pool.query(
        `WITH s AS (
           SELECT si.id, si.reorder_level, si.last_purchase_rate,
                  COALESCE(SUM(sb.qty_on_hand), 0) AS qty,
                  COUNT(sb.id) AS bal_rows
           FROM store_items si
           LEFT JOIN store_stock_balances sb
             ON sb.store_item_id = si.id AND sb.tenant_id = si.tenant_id
            AND ($2::uuid IS NULL OR sb.location_id = $2::uuid)
           WHERE si.tenant_id = $1::uuid AND si.is_active = TRUE
           GROUP BY si.id
         )
         SELECT COUNT(*) AS items,
                COUNT(*) FILTER (WHERE qty > 0) AS in_stock,
                COUNT(*) FILTER (WHERE reorder_level > 0 AND qty <= reorder_level AND qty > 0) AS low_stock,
                COUNT(*) FILTER (WHERE qty <= 0 AND (bal_rows > 0 OR reorder_level > 0)) AS out_of_stock,
                COALESCE(SUM(GREATEST(qty, 0) * COALESCE(last_purchase_rate, 0)), 0) AS stock_value
         FROM s`,
        params
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE expiry_date < CURRENT_DATE) AS expired_batches,
           COALESCE(SUM(qty_on_hand * COALESCE(purchase_rate, 0)) FILTER (WHERE expiry_date < CURRENT_DATE), 0) AS expired_value,
           COUNT(*) FILTER (WHERE expiry_date >= CURRENT_DATE AND expiry_date < CURRENT_DATE + 30) AS expiring_30,
           COUNT(*) FILTER (WHERE expiry_date >= CURRENT_DATE AND expiry_date < CURRENT_DATE + 90) AS expiring_90
         FROM store_batches
         WHERE tenant_id = $1::uuid AND qty_on_hand > 0 AND expiry_date IS NOT NULL
           AND ($2::uuid IS NULL OR location_id = $2::uuid)`,
        params
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE transaction_type = 'ISSUE') AS issues_today,
           COUNT(*) FILTER (WHERE transaction_type = 'GRN') AS receipts_today
         FROM store_transactions
         WHERE tenant_id = $1::uuid AND created_at >= CURRENT_DATE
           AND ($2::uuid IS NULL OR location_id = $2::uuid)`,
        params
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'REQUESTED') AS pending,
                COUNT(*) FILTER (WHERE status = 'APPROVED') AS approved
         FROM store_requisitions WHERE tenant_id = $1::uuid`,
        [req.tenantId]
      ),
    ]);
    const s = stock.rows[0];
    const e = expiry.rows[0];
    const t = today.rows[0];
    const r = reqs.rows[0];
    res.json({
      items: Number(s.items),
      in_stock: Number(s.in_stock),
      low_stock: Number(s.low_stock),
      out_of_stock: Number(s.out_of_stock),
      stock_value: money(s.stock_value),
      expired_batches: Number(e.expired_batches),
      expired_value: money(e.expired_value),
      expiring_30: Number(e.expiring_30),
      expiring_90: Number(e.expiring_90),
      issues_today: Number(t.issues_today),
      receipts_today: Number(t.receipts_today),
      requisitions_pending: Number(r.pending),
      requisitions_approved: Number(r.approved),
    });
  })
);

/** Stock register: every active item with its quantity at the location (or all locations). */
router.get(
  '/stock',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const loc = req.query.location_id || req.query.location || null;
    const rows = await pool.query(
      `SELECT si.id AS store_item_id, si.code, si.name, si.item_type, si.uom, si.barcode, si.hsn_code,
              si.gst_rate, si.manufacturer, si.mrp, si.last_purchase_rate, si.reorder_level, si.max_level,
              si.is_chargeable, si.track_batch, si.metadata,
              COALESCE(hm.meta->>'price', si.metadata->>'price')::numeric AS price,
              COALESCE(bal.qty, 0) AS qty_on_hand,
              bal.locations,
              bt.nearest_expiry, COALESCE(bt.expired_qty, 0) AS expired_qty,
              COALESCE(bt.expiring_qty, 0) AS expiring_qty, COALESCE(bt.batch_count, 0) AS batch_count,
              lt.last_movement_at
       FROM store_items si
       LEFT JOIN hospital_masters hm ON hm.id = si.master_id
       LEFT JOIN LATERAL (
         SELECT SUM(sb.qty_on_hand) AS qty,
                COUNT(*) FILTER (WHERE sb.qty_on_hand <> 0) AS locations
         FROM store_stock_balances sb
         WHERE sb.store_item_id = si.id AND sb.tenant_id = si.tenant_id
           AND ($2::uuid IS NULL OR sb.location_id = $2::uuid)
       ) bal ON TRUE
       LEFT JOIN LATERAL (
         SELECT MIN(b.expiry_date) FILTER (WHERE b.expiry_date >= CURRENT_DATE) AS nearest_expiry,
                SUM(b.qty_on_hand) FILTER (WHERE b.expiry_date < CURRENT_DATE) AS expired_qty,
                SUM(b.qty_on_hand) FILTER (WHERE b.expiry_date >= CURRENT_DATE AND b.expiry_date < CURRENT_DATE + 90) AS expiring_qty,
                COUNT(*) AS batch_count
         FROM store_batches b
         WHERE b.store_item_id = si.id AND b.tenant_id = si.tenant_id AND b.qty_on_hand > 0
           AND ($2::uuid IS NULL OR b.location_id = $2::uuid)
       ) bt ON TRUE
       LEFT JOIN LATERAL (
         SELECT MAX(st.created_at) AS last_movement_at
         FROM store_transactions st
         WHERE st.store_item_id = si.id AND st.tenant_id = si.tenant_id
           AND ($2::uuid IS NULL OR st.location_id = $2::uuid)
       ) lt ON TRUE
       WHERE si.tenant_id = $1::uuid AND si.is_active = TRUE
       ORDER BY si.name`,
      [req.tenantId, loc]
    );
    res.json(
      rows.rows.map((r) => ({
        ...r,
        stock_value: money(Math.max(0, Number(r.qty_on_hand)) * Number(r.last_purchase_rate || 0)),
      }))
    );
  })
);

/** Batch-wise stock for one item, plus the per-location split. */
router.get(
  '/stock/:itemId',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const loc = req.query.location_id || null;
    await assertTenantItem(pool, req.tenantId, req.params.itemId);
    const [batches, locations, ledger] = await Promise.all([
      pool.query(
        `SELECT b.*, sl.name AS location_name, (b.expiry_date < CURRENT_DATE) AS expired
         FROM store_batches b JOIN store_locations sl ON sl.id = b.location_id
         WHERE b.tenant_id = $1 AND b.store_item_id = $2 AND b.qty_on_hand > 0
           AND ($3::uuid IS NULL OR b.location_id = $3::uuid)
         ORDER BY b.expiry_date NULLS LAST, b.created_at`,
        [req.tenantId, req.params.itemId, loc]
      ),
      pool.query(
        `SELECT sb.location_id, sl.name AS location_name, sb.qty_on_hand
         FROM store_stock_balances sb JOIN store_locations sl ON sl.id = sb.location_id
         WHERE sb.tenant_id = $1 AND sb.store_item_id = $2 AND sb.qty_on_hand <> 0
         ORDER BY sl.name`,
        [req.tenantId, req.params.itemId]
      ),
      pool.query(
        `SELECT st.*, sl.name AS location_name, u.full_name AS created_by_name, p.full_name AS patient_name
         FROM store_transactions st
         JOIN store_locations sl ON sl.id = st.location_id
         LEFT JOIN users u ON u.id = st.created_by
         LEFT JOIN encounters e ON e.id = st.encounter_id
         LEFT JOIN patients p ON p.uhid = e.uhid
         WHERE st.tenant_id = $1 AND st.store_item_id = $2
           AND ($3::uuid IS NULL OR st.location_id = $3::uuid)
         ORDER BY st.created_at DESC LIMIT 25`,
        [req.tenantId, req.params.itemId, loc]
      ),
    ]);
    res.json({ batches: batches.rows, locations: locations.rows, ledger: ledger.rows });
  })
);

/** Batches that are expired or expire within `days` (default 90). */
router.get(
  '/expiry',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const days = Math.min(730, Math.max(1, Number(req.query.days) || 90));
    const rows = await pool.query(
      `SELECT b.*, si.name, si.code, si.uom, sl.name AS location_name,
              (b.expiry_date - CURRENT_DATE) AS days_left
       FROM store_batches b
       JOIN store_items si ON si.id = b.store_item_id
       JOIN store_locations sl ON sl.id = b.location_id
       WHERE b.tenant_id = $1 AND b.qty_on_hand > 0 AND b.expiry_date IS NOT NULL
         AND b.expiry_date < CURRENT_DATE + $3::int
         AND ($2::uuid IS NULL OR b.location_id = $2::uuid)
       ORDER BY b.expiry_date`,
      [req.tenantId, req.query.location_id || null, days]
    );
    res.json(rows.rows);
  })
);

/** Stock ledger with filters. */
router.get(
  '/transactions',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
    const type = str(req.query.type, 30)?.toUpperCase() || null;
    const rows = await pool.query(
      `SELECT st.*, si.name AS item_name, si.code AS item_code, si.uom, sl.name AS location_name,
              u.full_name AS created_by_name, p.full_name AS patient_name, e.uhid
       FROM store_transactions st
       JOIN store_items si ON si.id = st.store_item_id
       JOIN store_locations sl ON sl.id = st.location_id
       LEFT JOIN users u ON u.id = st.created_by
       LEFT JOIN encounters e ON e.id = st.encounter_id
       LEFT JOIN patients p ON p.uhid = e.uhid
       WHERE st.tenant_id = $1
         AND ($2::uuid IS NULL OR st.location_id = $2::uuid)
         AND ($3::uuid IS NULL OR st.store_item_id = $3::uuid)
         AND ($4::text IS NULL OR st.transaction_type = $4::text)
         AND ($5::date IS NULL OR st.created_at >= $5::date)
         AND ($6::date IS NULL OR st.created_at < $6::date + 1)
       ORDER BY st.created_at DESC
       LIMIT $7`,
      [
        req.tenantId,
        req.query.location_id || null,
        req.query.item_id || null,
        type,
        isoDateOrNull(req.query.from),
        isoDateOrNull(req.query.to),
        limit,
      ]
    );
    res.json(rows.rows);
  })
);

/* ───────────────────────────── Vendors ───────────────────────────── */

router.get(
  '/vendors',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT v.*,
              (SELECT COUNT(*) FROM store_grns g WHERE g.vendor_id = v.id) AS grn_count,
              (SELECT MAX(g.created_at) FROM store_grns g WHERE g.vendor_id = v.id) AS last_grn_at,
              (SELECT COALESCE(SUM(g.grand_total), 0) FROM store_grns g WHERE g.vendor_id = v.id) AS total_purchases
       FROM store_vendors v
       WHERE v.tenant_id = $1 AND v.is_active = TRUE
       ORDER BY v.name`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

async function upsertVendor(client, tenantId, v) {
  const name = str(v?.name);
  if (!name) return null;
  const gstin = str(v.gstin, 20)?.toUpperCase() || null;
  const row = await client.query(
    `INSERT INTO store_vendors (tenant_id, name, gstin, phone, email, address)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tenant_id, lower(name)) DO UPDATE SET
       gstin = COALESCE(EXCLUDED.gstin, store_vendors.gstin),
       phone = COALESCE(EXCLUDED.phone, store_vendors.phone),
       email = COALESCE(EXCLUDED.email, store_vendors.email),
       address = COALESCE(EXCLUDED.address, store_vendors.address),
       is_active = TRUE,
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [tenantId, name, gstin, str(v.phone, 30), str(v.email, 160), str(v.address, 1000)]
  );
  return row.rows[0];
}

router.post(
  '/vendors',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    if (!str(req.body?.name)) return res.status(400).json({ error: 'Vendor name is required.' });
    const vendor = await withTx((client) => upsertVendor(client, req.tenantId, req.body));
    await auditLog(req.userId, 'STORE_VENDOR_SAVE', 'STORE', { vendor_id: vendor.id }, req);
    res.status(201).json(vendor);
  })
);

/* ───────────────────────────── Bill scan & GRN ───────────────────────────── */

router.post(
  '/grn/scan',
  requireRoles(...STORE_ADMIN),
  (req, res, next) => billUpload(req, res, (err) => (err ? next(Object.assign(err, { status: err.status || 400 })) : next())),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Attach a photo or PDF of the bill.' });
    const [items, vendors] = await Promise.all([
      pool.query(`SELECT id, code, name, barcode FROM store_items WHERE tenant_id = $1 AND is_active = TRUE`, [req.tenantId]),
      pool.query(`SELECT id, name, gstin FROM store_vendors WHERE tenant_id = $1 AND is_active = TRUE`, [req.tenantId]),
    ]);
    const draft = await scanBill({
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      items: items.rows,
      vendors: vendors.rows,
      ctx: { tenantId: req.tenantId, userId: req.userId },
    });

    // Keep the original bill so it can be attached to the GRN for audit.
    let bill = null;
    try {
      const ext = path.extname(req.file.originalname || '').slice(0, 10) || (req.file.mimetype === 'application/pdf' ? '.pdf' : '.jpg');
      const storedPath = await saveLabFile({
        objectKey: `store-bills/${req.tenantId}/${randomUUID()}${ext}`,
        buffer: req.file.buffer,
        mime: req.file.mimetype,
        originalName: req.file.originalname,
      });
      bill = { path: storedPath, mime: req.file.mimetype };
    } catch (e) {
      draft.warnings.push('Bill image could not be archived; the GRN can still be posted.');
    }

    if (draft.invoice_no) {
      const dup = await pool.query(
        `SELECT grn_no, created_at FROM store_grns
         WHERE tenant_id = $1 AND lower(invoice_no) = lower($2)
           AND (lower(vendor_name) = lower($3) OR vendor_id = $4::uuid)
         LIMIT 1`,
        [req.tenantId, draft.invoice_no, draft.vendor?.name || '', draft.vendor_id]
      );
      if (dup.rows.length) {
        draft.duplicate_of = dup.rows[0].grn_no;
        draft.warnings.unshift(`This invoice looks already received as ${dup.rows[0].grn_no}.`);
      }
    }
    await auditLog(req.userId, 'STORE_BILL_SCAN', 'STORE', { lines: draft.lines.length }, req);
    res.json({ ...draft, bill });
  })
);

async function nextGrnNo(client, tenantId) {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`grn:${tenantId}`]);
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const row = await client.query(
    `SELECT COUNT(*) AS n FROM store_grns WHERE tenant_id = $1 AND grn_no LIKE $2`,
    [tenantId, `GRN-${ym}-%`]
  );
  return `GRN-${ym}-${String(Number(row.rows[0].n) + 1).padStart(4, '0')}`;
}

/**
 * Goods receipt. Body:
 * { location_id, vendor_id?, vendor: {name,gstin,...}? | vendor_name?, invoice_no?, invoice_date?,
 *   round_off?, notes?, source?, bill?: {path,mime}, allow_duplicate?,
 *   lines: [{ store_item_id? | new_item?: {...}, qty, free_qty?, rate?, mrp?, discount_pct?, gst_rate?,
 *             batch_no?, expiry_date?, update_price? }] }
 */
router.post(
  '/grn',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const locationId = body.location_id;
    const lines = Array.isArray(body.lines) ? body.lines : [];
    if (!locationId) return res.status(400).json({ error: 'location_id is required' });
    if (!lines.length) return res.status(400).json({ error: 'At least one line is required' });
    const today = new Date().toISOString().slice(0, 10);

    const result = await withTx(async (client) => {
      await assertTenantLocation(client, req.tenantId, locationId);

      let vendor = null;
      if (body.vendor_id) {
        vendor = (
          await client.query(`SELECT * FROM store_vendors WHERE id = $1::uuid AND tenant_id = $2`, [body.vendor_id, req.tenantId])
        ).rows[0];
      }
      if (!vendor) vendor = await upsertVendor(client, req.tenantId, body.vendor || { name: body.vendor_name });
      const vendorName = vendor?.name || str(body.vendor_name) || 'Unknown vendor';
      const invoiceNo = str(body.invoice_no, 80);

      if (invoiceNo && !body.allow_duplicate) {
        const dup = await client.query(
          `SELECT grn_no FROM store_grns
           WHERE tenant_id = $1 AND lower(invoice_no) = lower($2) AND lower(vendor_name) = lower($3) LIMIT 1`,
          [req.tenantId, invoiceNo, vendorName]
        );
        if (dup.rows.length) {
          throw httpError(409, `Invoice ${invoiceNo} from ${vendorName} was already received as ${dup.rows[0].grn_no}.`);
        }
      }

      const billPath = str(body.bill?.path, 1000);
      if (billPath && !billPath.includes(`store-bills/${req.tenantId}/`)) throw httpError(400, 'Invalid bill attachment.');

      const grnNo = await nextGrnNo(client, req.tenantId);
      const header = await client.query(
        `INSERT INTO store_grns
           (tenant_id, grn_no, location_id, vendor_id, vendor_name, invoice_no, invoice_date, source,
            bill_file_path, bill_file_mime, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11,$12) RETURNING *`,
        [
          req.tenantId,
          grnNo,
          locationId,
          vendor?.id || null,
          vendorName,
          invoiceNo,
          isoDateOrNull(body.invoice_date),
          body.source === 'SCAN' ? 'SCAN' : 'MANUAL',
          billPath,
          billPath ? str(body.bill?.mime, 80) : null,
          str(body.notes, 2000),
          req.userId,
        ]
      );
      const grn = header.rows[0];

      let subtotal = 0;
      let discountTotal = 0;
      let taxTotal = 0;
      let posted = 0;
      for (const [idx, line] of lines.entries()) {
        const qty = Math.max(0, qtyNum(line.qty));
        const freeQty = Math.max(0, qtyNum(line.free_qty));
        if (qty + freeQty <= 0) continue;
        const rowLabel = `Line ${idx + 1}`;

        let item;
        if (line.store_item_id) {
          item = await assertTenantItem(client, req.tenantId, line.store_item_id);
        } else if (line.new_item?.name) {
          item = await createItem(client, req.tenantId, {
            ...line.new_item,
            gst_rate: line.new_item.gst_rate ?? line.gst_rate,
            mrp: line.new_item.mrp ?? line.mrp,
            hsn_code: line.new_item.hsn_code ?? line.hsn_code,
            price: line.new_item.price ?? line.mrp,
          });
        } else {
          throw httpError(400, `${rowLabel}: choose an item or create a new one.`);
        }

        const expiry = isoDateOrNull(line.expiry_date);
        if (expiry && expiry < today) throw httpError(400, `${rowLabel} (${item.name}): batch already expired on ${expiry}.`);
        const batchNo = str(line.batch_no, 80);
        const rate = Math.max(0, money(line.rate));
        const mrp = optNum(line.mrp);
        const discPct = Math.max(0, Math.min(100, Number(line.discount_pct) || 0));
        const gst = Math.max(0, Math.min(28, Number(line.gst_rate ?? item.gst_rate) || 0));
        const gross = qty * rate;
        const disc = money((gross * discPct) / 100);
        const taxable = money(gross - disc);
        const tax = money((taxable * gst) / 100);
        const lineTotal = money(taxable + tax);
        const receivedQty = qty + freeQty;
        const unitCost = receivedQty > 0 ? money(taxable / receivedQty) : rate;

        const txn = await recordTransaction(client, {
          tenantId: req.tenantId,
          locationId,
          storeItemId: item.id,
          transactionType: 'GRN',
          qtyChange: receivedQty,
          referenceType: 'GRN',
          referenceId: grnNo,
          notes: `GRN ${grnNo} · ${vendorName}${invoiceNo ? ` · Inv ${invoiceNo}` : ''}`,
          createdBy: req.userId,
          unitCost,
          batch: batchNo ? { batchNo, expiryDate: expiry, purchaseRate: rate, mrp, grnId: grn.id } : null,
        });
        await client.query(
          `INSERT INTO store_grn_lines
             (grn_id, store_item_id, batch_no, expiry_date, qty, free_qty, rate, mrp, discount_pct, gst_rate,
              taxable_amount, tax_amount, line_total, txn_id)
           VALUES ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [grn.id, item.id, batchNo, expiry, qty, freeQty, rate, mrp, discPct, gst, taxable, tax, lineTotal, txn.id]
        );
        // Keep the item master current: last cost, MRP, HSN/GST, barcode; optionally the patient price.
        const barcode = str(line.barcode, 120);
        let setBarcode = null;
        if (barcode && !item.barcode) {
          const used = await client.query(
            `SELECT 1 FROM store_items WHERE tenant_id = $1 AND lower(barcode) = lower($2) AND id <> $3`,
            [req.tenantId, barcode, item.id]
          );
          if (!used.rows.length) setBarcode = barcode;
        }
        await client.query(
          `UPDATE store_items SET
             last_purchase_rate = CASE WHEN $2::numeric > 0 THEN $2::numeric ELSE last_purchase_rate END,
             mrp = COALESCE($3::numeric, mrp),
             hsn_code = COALESCE(hsn_code, $4::varchar),
             gst_rate = CASE WHEN gst_rate = 0 THEN $5::numeric ELSE gst_rate END,
             barcode = COALESCE(barcode, $6::varchar),
             metadata = CASE WHEN $7::boolean AND $3::numeric IS NOT NULL
                             THEN metadata || jsonb_build_object('price', $3::numeric) ELSE metadata END,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $1`,
          [item.id, rate, mrp, str(line.hsn_code, 20), gst, setBarcode, Boolean(line.update_price)]
        );
        subtotal += money(gross);
        discountTotal += disc;
        taxTotal += tax;
        posted += 1;
      }
      if (!posted) throw httpError(400, 'No valid lines to receive (quantity must be greater than zero).');

      const roundOff = money(body.round_off);
      const grand = money(subtotal - discountTotal + taxTotal + roundOff);
      const updated = await client.query(
        `UPDATE store_grns SET subtotal = $2, discount_total = $3, tax_total = $4, round_off = $5, grand_total = $6
         WHERE id = $1 RETURNING *`,
        [grn.id, money(subtotal), money(discountTotal), money(taxTotal), roundOff, grand]
      );
      return { grn: updated.rows[0], lines: posted };
    });

    await auditLog(
      req.userId,
      'STORE_GRN',
      'STORE',
      { grn_no: result.grn.grn_no, location_id: locationId, lines: result.lines, total: result.grn.grand_total },
      req
    );
    res.status(201).json({ message: 'Stock received', ...result });
  })
);

router.get(
  '/grns',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT g.*, sl.name AS location_name, u.full_name AS created_by_name,
              (SELECT COUNT(*) FROM store_grn_lines l WHERE l.grn_id = g.id) AS line_count
       FROM store_grns g
       JOIN store_locations sl ON sl.id = g.location_id
       LEFT JOIN users u ON u.id = g.created_by
       WHERE g.tenant_id = $1
         AND ($2::uuid IS NULL OR g.location_id = $2::uuid)
         AND ($3::uuid IS NULL OR g.vendor_id = $3::uuid)
       ORDER BY g.created_at DESC
       LIMIT $4`,
      [req.tenantId, req.query.location_id || null, req.query.vendor_id || null, Math.min(500, Number(req.query.limit) || 100)]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/grns/:id',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const g = await pool.query(
      `SELECT g.*, sl.name AS location_name, u.full_name AS created_by_name, v.gstin AS vendor_gstin
       FROM store_grns g
       JOIN store_locations sl ON sl.id = g.location_id
       LEFT JOIN users u ON u.id = g.created_by
       LEFT JOIN store_vendors v ON v.id = g.vendor_id
       WHERE g.id = $1::uuid AND g.tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    if (!g.rows.length) return res.status(404).json({ error: 'GRN not found' });
    const lines = await pool.query(
      `SELECT l.*, si.name, si.code, si.uom, si.hsn_code
       FROM store_grn_lines l JOIN store_items si ON si.id = l.store_item_id
       WHERE l.grn_id = $1 ORDER BY si.name`,
      [req.params.id]
    );
    res.json({ ...g.rows[0], lines: lines.rows });
  })
);

router.get(
  '/grns/:id/bill',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const g = await pool.query(
      `SELECT grn_no, bill_file_path, bill_file_mime FROM store_grns WHERE id = $1::uuid AND tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    const row = g.rows[0];
    if (!row?.bill_file_path) return res.status(404).json({ error: 'No bill attached to this GRN.' });
    await sendStoredFile(res, {
      storedPath: row.bill_file_path,
      mime: row.bill_file_mime,
      downloadName: `${row.grn_no}-bill${row.bill_file_mime === 'application/pdf' ? '.pdf' : ''}`,
    });
  })
);

/* ───────────────────────────── Issue, transfer, adjust ───────────────────────────── */

/** Find active patients (encounters) to issue against, by name / UHID / phone. */
router.get(
  '/encounters/search',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const q = String(req.query.s || '').trim();
    if (q.length < 2) return res.json([]);
    const rows = await pool.query(
      `SELECT e.id, e.uhid, e.encounter_type, e.admitted_at, p.full_name, p.gender, p.phone_number, p.date_of_birth,
              b.bed_number, w.name AS ward_name
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid
       LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
       LEFT JOIN beds b ON b.id = ba.bed_id
       LEFT JOIN wards w ON w.id = b.ward_id
       WHERE e.tenant_id = $1 AND e.status = 'ACTIVE'
         AND (p.full_name ILIKE $2 OR e.uhid ILIKE $2 OR p.phone_number ILIKE $2 OR b.bed_number ILIKE $2)
       ORDER BY e.admitted_at DESC
       LIMIT 15`,
      [req.tenantId, `%${q}%`]
    );
    res.json(rows.rows);
  })
);

/**
 * Issue to a patient. Single item (store_item_id, qty) or a cart (lines: [{store_item_id, qty, batch_no?}]).
 * Stock leaves first-expiry-first-out; expired batches are never issued.
 */
router.post(
  '/issues',
  requireRoles(...STORE_WRITE),
  asyncHandler(async (req, res) => {
    const { location_id: locationId, encounter_id: encounterId } = req.body || {};
    const lines = Array.isArray(req.body?.lines)
      ? req.body.lines
      : [{ store_item_id: req.body?.store_item_id, qty: req.body?.qty, batch_no: req.body?.batch_no }];
    if (!locationId || !encounterId || !lines.length || lines.some((l) => !l.store_item_id)) {
      return res.status(400).json({ error: 'location_id, encounter_id and at least one item are required.' });
    }
    const txns = await withTx(async (client) => {
      await assertTenantLocation(client, req.tenantId, locationId);
      await assertActiveEncounter(client, req.tenantId, encounterId);
      const out = [];
      for (const line of lines) {
        const item = await assertTenantItem(client, req.tenantId, line.store_item_id);
        try {
          out.push(
            await issueToEncounter(client, {
              tenantId: req.tenantId,
              locationId,
              storeItemId: item.id,
              qty: qtyNum(line.qty),
              encounterId,
              batchNo: str(line.batch_no, 80),
              referenceType: 'DIRECT_ISSUE',
              referenceId: String(req.body.reference_id || ''),
              notes: str(line.notes || req.body.notes, 1000),
              createdBy: req.userId,
            })
          );
        } catch (e) {
          if (e.status === 400) e.message = `${item.name}: ${e.message}`;
          throw e;
        }
      }
      return out;
    });
    await auditLog(req.userId, 'STORE_ISSUE', 'STORE', { encounter_id: encounterId, lines: txns.length }, req);
    queueEncounterBillingSync(req.tenantId, encounterId, req.userId, req.roles || []);
    // Single-item callers (ward, OT) expect the transaction itself.
    res.status(201).json(Array.isArray(req.body?.lines) ? { message: 'Issued', transactions: txns } : txns[0]);
  })
);

router.post(
  '/transfers',
  requireRoles(...STORE_ADMIN),
  asyncHandler(async (req, res) => {
    const from = req.body?.from_location_id;
    const to = req.body?.to_location_id;
    const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
    if (!from || !to) return res.status(400).json({ error: 'from_location_id and to_location_id are required.' });
    if (from === to) return res.status(400).json({ error: 'Choose two different locations.' });
    if (!lines.length) return res.status(400).json({ error: 'Add at least one item to transfer.' });
    const ref = `TRF-${Date.now().toString(36).toUpperCase()}`;
    const out = await withTx(async (client) => {
      const src = await assertTenantLocation(client, req.tenantId, from);
      const dst = await assertTenantLocation(client, req.tenantId, to);
      const done = [];
      for (const line of lines) {
        const item = await assertTenantItem(client, req.tenantId, line.store_item_id);
        try {
          done.push(
            await transferStock(client, {
              tenantId: req.tenantId,
              fromLocationId: from,
              toLocationId: to,
              storeItemId: item.id,
              qty: line.qty,
              referenceId: ref,
              notes: `${src.name} → ${dst.name}${req.body.notes ? ` · ${String(req.body.notes).slice(0, 300)}` : ''}`,
              createdBy: req.userId,
            })
          );
        } catch (e) {
          if (e.status === 400) e.message = `${item.name}: ${e.message}`;
          throw e;
        }
      }
      return done;
    });
    await auditLog(req.userId, 'STORE_TRANSFER', 'STORE', { from, to, lines: out.length, reference: ref }, req);
    res.status(201).json({ message: 'Transferred', reference: ref, lines: out.length });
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
    const txn = await withTx(async (client) => {
      await assertTenantLocation(client, req.tenantId, locationId);
      await assertTenantItem(client, req.tenantId, storeItemId);
      return recordTransaction(client, {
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
        batchNo: qty < 0 ? str(req.body.batch_no, 80) : null,
        batch: qty > 0 && str(req.body.batch_no, 80)
          ? { batchNo: str(req.body.batch_no, 80), expiryDate: isoDateOrNull(req.body.expiry_date) }
          : null,
        allowExpired: true,
      });
    });
    await auditLog(req.userId, 'STORE_ADJUST', 'STORE', { location_id: locationId, store_item_id: storeItemId, qty_change: qty }, req);
    res.status(201).json(txn);
  })
);

/* ───────────────────────────── Requisitions ───────────────────────────── */

router.post(
  '/requisitions',
  requireRoles(...STORE_REQ_CREATE),
  asyncHandler(async (req, res) => {
    const lines = Array.isArray(req.body.lines) ? req.body.lines : [];
    if (!lines.length) return res.status(400).json({ error: 'At least one requisition line is required.' });
    const header = await withTx(async (client) => {
      if (req.body.encounter_id) {
        await assertActiveEncounter(client, req.tenantId, req.body.encounter_id);
      }
      const h = await client.query(
        `INSERT INTO store_requisitions
           (tenant_id, encounter_id, ward_id, requested_by, status, notes)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'REQUESTED', $5::text)
         RETURNING *`,
        [req.tenantId, req.body.encounter_id || null, req.body.ward_id || null, req.userId, String(req.body.notes || '').trim() || null]
      );
      for (const line of lines) {
        const qty = Math.max(0, qtyNum(line.qty_requested || line.qty));
        if (!line.store_item_id || qty <= 0) continue;
        await assertTenantItem(client, req.tenantId, line.store_item_id);
        await client.query(
          `INSERT INTO store_requisition_lines (requisition_id, store_item_id, qty_requested, qty_issued, notes)
           VALUES ($1::uuid, $2::uuid, $3::numeric, 0, $4::text)`,
          [h.rows[0].id, line.store_item_id, qty, String(line.notes || '').trim() || null]
        );
      }
      return h.rows[0];
    });
    await auditLog(req.userId, 'STORE_REQUISITION_CREATE', 'STORE', { requisition_id: header.id }, req);
    res.status(201).json(header);
  })
);

router.get(
  '/requisitions',
  requireRoles(...STORE_READ),
  asyncHandler(async (req, res) => {
    const status = String(req.query.status || '').toUpperCase() || null;
    const rows = await pool.query(
      `SELECT sr.*, w.name AS ward_name, u.full_name AS requested_by_name,
              p.full_name AS patient_name, e.uhid,
              COALESCE(
                (SELECT json_agg(json_build_object(
                          'id', l.id, 'store_item_id', l.store_item_id, 'name', si.name, 'uom', si.uom,
                          'qty_requested', l.qty_requested, 'qty_issued', l.qty_issued, 'notes', l.notes)
                        ORDER BY si.name)
                 FROM store_requisition_lines l JOIN store_items si ON si.id = l.store_item_id
                 WHERE l.requisition_id = sr.id),
                '[]'::json) AS lines
       FROM store_requisitions sr
       LEFT JOIN wards w ON w.id = sr.ward_id
       LEFT JOIN users u ON u.id = sr.requested_by
       LEFT JOIN encounters e ON e.id = sr.encounter_id
       LEFT JOIN patients p ON p.uhid = e.uhid
       WHERE sr.tenant_id = $1::uuid
         AND ($2::text IS NULL OR sr.status = $2::text)
       ORDER BY sr.created_at DESC
       LIMIT 300`,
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
         AND (status = 'REQUESTED' OR ($3 = 'CANCELLED' AND status = 'APPROVED'))
       RETURNING *`,
      [req.params.id, req.tenantId, status, req.userId]
    );
    if (!row.rows.length) return res.status(400).json({ error: 'This requisition can no longer be changed.' });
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
    const { reqRow, txns } = await withTx(async (client) => {
      const header = await client.query(
        `SELECT * FROM store_requisitions WHERE id = $1::uuid AND tenant_id = $2::uuid FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!header.rows.length) throw httpError(404, 'Requisition not found');
      const r = header.rows[0];
      if (r.status !== 'APPROVED') throw httpError(400, 'Requisition must be APPROVED before issue.');
      await assertTenantLocation(client, req.tenantId, locationId);
      const lines = await client.query(`SELECT * FROM store_requisition_lines WHERE requisition_id = $1::uuid`, [req.params.id]);
      const out = [];
      for (const ln of lines.rows) {
        const pending = Number(ln.qty_requested) - Number(ln.qty_issued || 0);
        if (pending <= 0) continue;
        const item = await assertTenantItem(client, req.tenantId, ln.store_item_id);
        try {
          out.push(
            await issueToEncounter(client, {
              tenantId: req.tenantId,
              locationId,
              storeItemId: ln.store_item_id,
              qty: pending,
              encounterId: r.encounter_id,
              requisitionId: req.params.id,
              referenceType: 'REQUISITION',
              referenceId: req.params.id,
              notes: String(req.body.notes || '').trim() || null,
              createdBy: req.userId,
            })
          );
        } catch (e) {
          if (e.status === 400) e.message = `${item.name}: ${e.message}`;
          throw e;
        }
        await client.query(`UPDATE store_requisition_lines SET qty_issued = qty_requested WHERE id = $1::uuid`, [ln.id]);
      }
      await client.query(
        `UPDATE store_requisitions
         SET status = 'ISSUED', issued_by = $3::uuid, issued_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        [req.params.id, req.tenantId, req.userId]
      );
      return { reqRow: r, txns: out };
    });
    await auditLog(req.userId, 'STORE_REQUISITION_ISSUE', 'STORE', { requisition_id: req.params.id, issued: txns.length }, req);
    if (reqRow.encounter_id) {
      queueEncounterBillingSync(req.tenantId, reqRow.encounter_id, req.userId, req.roles || []);
    }
    res.json({ message: 'Requisition issued', transactions: txns });
  })
);

module.exports = router;
