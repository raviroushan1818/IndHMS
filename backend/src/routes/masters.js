const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const {
  MASTER_DRUGS,
  MASTER_DIAGNOSES,
  MASTER_TESTS,
  MASTER_EQUIPMENT,
  MASTER_STORE_ITEMS,
  MASTER_SERVICES,
  MASTER_COMPLAINTS,
} = require('../data/masters');

const router = express.Router();
router.use(requireAuth, requireTenant);

const BUILTIN = {
  medicine: MASTER_DRUGS.map((d) => ({
    code: d.id,
    name: d.name,
    item_type: 'medicine',
    source: 'builtin',
    meta: d,
  })),
  equipment: MASTER_EQUIPMENT.map((d) => ({
    code: d.id,
    name: d.name,
    item_type: 'equipment',
    source: 'builtin',
    meta: d,
  })),
  store_consumable: MASTER_STORE_ITEMS.filter((d) => d.item_type === 'store_consumable').map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'store_consumable',
    source: 'builtin',
    meta: d,
  })),
  store_linen: MASTER_STORE_ITEMS.filter((d) => d.item_type === 'store_linen').map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'store_linen',
    source: 'builtin',
    meta: d,
  })),
  diagnosis: MASTER_DIAGNOSES.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'diagnosis',
    source: 'builtin',
    meta: d,
  })),
  lab_test: MASTER_TESTS.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'lab_test',
    source: 'builtin',
    meta: d,
  })),
  service: MASTER_SERVICES.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'service',
    source: 'builtin',
    meta: d,
  })),
  complaint: MASTER_COMPLAINTS.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'complaint',
    source: 'builtin',
    meta: d,
  })),
};

async function loadTenantMasters(tenantId, itemType) {
  const res = await pool.query(
    `SELECT id, item_type, code, name, meta, is_active, 'hospital' as source
     FROM hospital_masters
     WHERE tenant_id = $1 AND ($2::text IS NULL OR item_type = $2)
     ORDER BY item_type, name`,
    [tenantId, itemType || null]
  );
  return res.rows;
}

function mergeCatalogue(itemType, tenantRows) {
  const builtin = BUILTIN[itemType] || [];
  const overrides = new Map(
    tenantRows.filter((r) => r.item_type === itemType).map((r) => [r.code.toLowerCase(), r])
  );
  const merged = [];
  for (const b of builtin) {
    const o = overrides.get(b.code.toLowerCase());
    if (o) {
      if (o.is_active !== false) {
        merged.push({
          ...b,
          ...o,
          source: 'hospital',
          meta: { ...(b.meta || {}), ...(o.meta || {}) },
        });
      }
      overrides.delete(b.code.toLowerCase());
    } else {
      merged.push(b);
    }
  }
  for (const o of overrides.values()) {
    if (o.is_active !== false) merged.push(o);
  }
  return merged;
}

/** Unified suggest for medicines + equipment */
function medicineView(row) {
  const meta = row.meta || {};
  return {
    id: row.code,
    name: row.name,
    generic: meta.generic || row.name,
    route: meta.route || (row.item_type === 'equipment' ? 'Issue' : 'Oral'),
    frequency: meta.frequency || 'OD',
    defaultDays: meta.defaultDays || 1,
    unit: meta.unit || 'Nos',
    form: meta.form || null,
    strength: meta.strength || null,
    drugClass: meta.drugClass || null,
    schedule: meta.schedule || null,
    mg: meta.mg != null ? Number(meta.mg) : undefined,
    mgPerKg: meta.mgPerKg != null ? Number(meta.mgPerKg) : undefined,
    mgPerMl: meta.mgPerMl != null ? Number(meta.mgPerMl) : undefined,
    maxMgPerDay: meta.maxMgPerDay != null ? Number(meta.maxMgPerDay) : undefined,
    category: row.item_type === 'equipment' ? 'equipment' : 'medicine',
    source: row.source,
    price: meta.price != null ? Number(meta.price) : undefined,
  };
}

/** Rank: name prefix > generic prefix > word prefix > all tokens present. -1 = no match. */
function rankMedicine(d, q) {
  if (!q) return 3;
  const name = d.name.toLowerCase();
  const generic = String(d.generic).toLowerCase();
  const hay = `${name} ${generic} ${String(d.strength || '').toLowerCase()} ${d.id.toLowerCase()}`;
  const tokens = q.split(/\s+/).filter(Boolean);
  if (!tokens.every((t) => hay.includes(t))) return -1;
  const first = tokens[0];
  if (name.startsWith(q)) return 0;
  if (name.startsWith(first)) return 1;
  if (generic.startsWith(first)) return 2;
  if (name.split(/[\s+/-]+/).some((w) => w.startsWith(first))) return 3;
  return 4;
}

async function suggestMedicineItems(tenantId, query, opts = {}) {
  const q = (query || '').toLowerCase().trim();
  const tenantRows = await loadTenantMasters(tenantId, null);
  const medicines = mergeCatalogue('medicine', tenantRows);
  const equipment = opts.medicinesOnly ? [] : mergeCatalogue('equipment', tenantRows);
  return [...medicines, ...equipment]
    .map(medicineView)
    .map((d) => ({ d, r: rankMedicine(d, q) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.d.name.localeCompare(b.d.name))
    .slice(0, opts.limit || 40)
    .map((x) => x.d);
}

/** Full medicine list for safety lookups (by code). */
async function loadMedicineIndex(tenantId) {
  const tenantRows = await loadTenantMasters(tenantId, 'medicine');
  const map = new Map();
  for (const row of mergeCatalogue('medicine', tenantRows)) map.set(row.code, medicineView(row));
  return map;
}

router.get(
  '/',
  requireRoles('hospital_admin', 'doctor', 'pharmacy', 'nurse', 'lab'),
  asyncHandler(async (req, res) => {
    const type = req.query.type || null;
    const tenantRows = await loadTenantMasters(req.tenantId, type);
    if (type) {
      return res.json(mergeCatalogue(type, tenantRows));
    }
    res.json({
      medicine: mergeCatalogue('medicine', tenantRows),
      equipment: mergeCatalogue('equipment', tenantRows),
      store_consumable: mergeCatalogue('store_consumable', tenantRows),
      store_linen: mergeCatalogue('store_linen', tenantRows),
      diagnosis: mergeCatalogue('diagnosis', tenantRows),
      lab_test: mergeCatalogue('lab_test', tenantRows),
      service: mergeCatalogue('service', tenantRows),
      complaint: mergeCatalogue('complaint', tenantRows),
      hospital_only: tenantRows,
    });
  })
);

router.post(
  '/',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const { item_type, code, name, meta } = req.body || {};
    const allowed = ['medicine', 'equipment', 'store_consumable', 'store_linen', 'diagnosis', 'lab_test', 'service', 'complaint'];
    if (!allowed.includes(item_type) || !code || !name) {
      return res.status(400).json({
        error:
          'Provide item_type (medicine|equipment|store_consumable|store_linen|diagnosis|lab_test|service|complaint), code, and name.',
      });
    }
    const roles = req.roles || [];
    const isAdmin = roles.includes('hospital_admin');
    if (roles.includes('lab') && !isAdmin && item_type !== 'lab_test') {
      return res.status(403).json({ error: 'Lab staff can only configure lab test formats.' });
    }
    const cleanCode = String(code).trim();
    const result = await pool.query(
      `INSERT INTO hospital_masters (tenant_id, item_type, code, name, meta)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (tenant_id, item_type, code)
       DO UPDATE SET name = EXCLUDED.name, meta = EXCLUDED.meta, is_active = TRUE, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [req.tenantId, item_type, cleanCode, String(name).trim(), JSON.stringify(meta || {})]
    );
    await auditLog(
      req.userId,
      'UPSERT_MASTER',
      'MASTERS',
      { item_type, code: cleanCode },
      req
    );
    try {
      const bridge = require('../services/billingBridge');
      const price = meta?.price != null ? Number(meta.price) : 0;
      if (['lab_test', 'service', 'medicine', 'equipment', 'store_consumable', 'store_linen'].includes(item_type)) {
        await bridge.upsertItem(req.tenantId, {
          code: `${item_type}:${cleanCode}`,
          name: String(name).trim(),
          rate: price,
          gstRate: 0,
          description: item_type,
        });
      }
    } catch (e) {
      console.warn('Billing item sync skipped:', e.message);
    }
    res.status(201).json(result.rows[0]);
  })
);

/** List hidden hospital overrides so admin can restore them */
router.get(
  '/hidden',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const type = req.query.type || null;
    const roles = req.roles || [];
    if (roles.includes('lab') && !roles.includes('hospital_admin') && type && type !== 'lab_test') {
      return res.status(403).json({ error: 'Lab staff can only view lab test formats.' });
    }
    const rows = await pool.query(
      `SELECT id, item_type, code, name, meta, is_active, 'hospital' as source
       FROM hospital_masters
       WHERE tenant_id = $1 AND is_active = FALSE
         AND ($2::text IS NULL OR item_type = $2)
       ORDER BY item_type, name`,
      [req.tenantId, type]
    );
    res.json(rows.rows);
  })
);

/** Hide a catalogue item (built-in or hospital) from clinical search for this hospital */
router.post(
  '/hide',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const { item_type, code, name } = req.body || {};
    const allowed = ['medicine', 'equipment', 'store_consumable', 'store_linen', 'diagnosis', 'lab_test', 'service', 'complaint'];
    if (!allowed.includes(item_type) || !code) {
      return res.status(400).json({ error: 'Provide item_type and code.' });
    }
    const roles = req.roles || [];
    if (roles.includes('lab') && !roles.includes('hospital_admin') && item_type !== 'lab_test') {
      return res.status(403).json({ error: 'Lab staff can only configure lab test formats.' });
    }
    const cleanCode = String(code).trim();
    const result = await pool.query(
      `INSERT INTO hospital_masters (tenant_id, item_type, code, name, meta, is_active)
       VALUES ($1, $2, $3, $4, '{}'::jsonb, FALSE)
       ON CONFLICT (tenant_id, item_type, code)
       DO UPDATE SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP,
                     name = COALESCE(NULLIF(EXCLUDED.name, ''), hospital_masters.name)
       RETURNING *`,
      [req.tenantId, item_type, cleanCode, String(name || cleanCode).trim()]
    );
    await auditLog(req.userId, 'HIDE_MASTER', 'MASTERS', { item_type, code: cleanCode }, req);
    res.json(result.rows[0]);
  })
);

/** Restore a previously hidden item */
router.post(
  '/restore',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const { item_type, code } = req.body || {};
    if (!item_type || !code) return res.status(400).json({ error: 'Provide item_type and code.' });
    const roles = req.roles || [];
    if (roles.includes('lab') && !roles.includes('hospital_admin') && item_type !== 'lab_test') {
      return res.status(403).json({ error: 'Lab staff can only configure lab test formats.' });
    }
    const result = await pool.query(
      `UPDATE hospital_masters
       SET is_active = TRUE, updated_at = CURRENT_TIMESTAMP
       WHERE tenant_id = $1 AND item_type = $2 AND LOWER(code) = LOWER($3)
       RETURNING *`,
      [req.tenantId, item_type, String(code).trim()]
    );
    if (!result.rows.length) {
      return res.status(404).json({
        error: 'No hospital override to restore. Item already uses built-in defaults.',
      });
    }
    await auditLog(req.userId, 'RESTORE_MASTER', 'MASTERS', { item_type, code }, req);
    res.json(result.rows[0]);
  })
);

router.patch(
  '/:id',
  requireRoles('hospital_admin', 'lab'),
  asyncHandler(async (req, res) => {
    const { name, meta, is_active } = req.body || {};
    const existing = await pool.query(
      `SELECT * FROM hospital_masters WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    if (!existing.rows.length) return res.status(404).json({ error: 'Master item not found' });
    const roles = req.roles || [];
    const isAdmin = roles.includes('hospital_admin');
    if (roles.includes('lab') && !isAdmin && existing.rows[0].item_type !== 'lab_test') {
      return res.status(403).json({ error: 'Lab staff can only configure lab test formats.' });
    }
    const result = await pool.query(
      `UPDATE hospital_masters
       SET name = COALESCE($1, name),
           meta = COALESCE($2::jsonb, meta),
           is_active = COALESCE($3, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND tenant_id = $5
       RETURNING *`,
      [
        name || null,
        meta ? JSON.stringify(meta) : null,
        typeof is_active === 'boolean' ? is_active : null,
        req.params.id,
        req.tenantId,
      ]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Master item not found' });
    try {
      const row = result.rows[0];
      const bridge = require('../services/billingBridge');
      const price = row.meta?.price != null ? Number(row.meta.price) : 0;
      if (['lab_test', 'service', 'medicine', 'equipment', 'store_consumable', 'store_linen'].includes(row.item_type) && row.is_active) {
        await bridge.upsertItem(req.tenantId, {
          code: `${row.item_type}:${row.code}`,
          name: row.name,
          rate: price,
          gstRate: 0,
          description: row.item_type,
        });
      }
    } catch (e) {
      console.warn('Billing item sync skipped:', e.message);
    }
    res.json(result.rows[0]);
  })
);

module.exports = { router, suggestMedicineItems, loadMedicineIndex, mergeCatalogue, loadTenantMasters };
