const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { MASTER_DIAGNOSES, MASTER_TESTS } = require('../data/masters');
const { suggestMedicineItems, loadTenantMasters, mergeCatalogue } = require('./masters');

const router = express.Router();
router.use(requireAuth, requireTenant);

router.get('/drugs/suggest', requireRoles('hospital_admin', 'doctor', 'pharmacy', 'nurse'), asyncHandler(async (req, res) => {
  const items = await suggestMedicineItems(req.tenantId, req.query.q || '');
  res.json(items);
}));

/** Quick-add hospital medicine so ward PRN can keep a permanent formulary record */
router.post(
  '/drugs',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Medicine name is required.' });
    const unit = String(req.body?.unit || req.body?.dose_unit || 'Nos').trim() || 'Nos';
    const form = String(req.body?.form || 'TABLET').trim() || 'TABLET';
    const route = String(req.body?.route || 'Oral').trim() || 'Oral';
    const codeRaw = String(req.body?.code || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '');
    const code =
      codeRaw ||
      `MED-${name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 24)}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const meta = {
      generic: name,
      unit,
      form,
      route,
      price: req.body?.price != null ? Number(req.body.price) : 0,
    };
    const result = await pool.query(
      `INSERT INTO hospital_masters (tenant_id, item_type, code, name, meta)
       VALUES ($1, 'medicine', $2, $3, $4::jsonb)
       ON CONFLICT (tenant_id, item_type, code)
       DO UPDATE SET name = EXCLUDED.name, meta = hospital_masters.meta || EXCLUDED.meta,
                     is_active = TRUE, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [req.tenantId, code, name, JSON.stringify(meta)]
    );
    await auditLog(req.userId, 'UPSERT_MASTER', 'MASTERS', { item_type: 'medicine', code }, req);
    const row = result.rows[0];
    res.status(201).json({
      id: row.code,
      code: row.code,
      name: row.name,
      unit: meta.unit,
      form: meta.form,
      route: meta.route,
      category: 'medicine',
      source: 'hospital',
    });
  })
);

router.get('/diagnoses/suggest', requireRoles('hospital_admin', 'doctor'), asyncHandler(async (req, res) => {
  const query = (req.query.q || '').toLowerCase();
  const tenantRows = await loadTenantMasters(req.tenantId, 'diagnosis');
  const merged = mergeCatalogue('diagnosis', tenantRows);
  const builtinFallback = MASTER_DIAGNOSES.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'diagnosis',
    meta: d,
  }));
  const list = merged.length ? merged : builtinFallback;
  res.json(
    list
      .filter((d) => d.code.toLowerCase().includes(query) || d.name.toLowerCase().includes(query))
      .map((d) => ({ code: d.code, name: d.name }))
  );
}));

router.get('/tests/suggest', requireRoles('hospital_admin', 'doctor', 'lab'), asyncHandler(async (req, res) => {
  const query = (req.query.q || '').toLowerCase();
  const tenantRows = await loadTenantMasters(req.tenantId, 'lab_test');
  const merged = mergeCatalogue('lab_test', tenantRows);
  const builtinFallback = MASTER_TESTS.map((d) => ({
    code: d.code,
    name: d.name,
    item_type: 'lab_test',
    meta: d,
  }));
  const list = merged.length ? merged : builtinFallback;
  res.json(
    list
      .filter((t) => t.code.toLowerCase().includes(query) || t.name.toLowerCase().includes(query))
      .map((t) => ({ code: t.code, name: t.name, price: t.meta?.price }))
  );
}));

module.exports = router;
