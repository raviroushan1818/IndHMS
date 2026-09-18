const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');

const router = express.Router();
router.use(requireAuth, requireTenant);

const DEFAULT_MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const CLINICAL = ['hospital_admin', 'nurse', 'doctor'];

router.get(
  '/',
  requireRoles('hospital_admin', 'nurse', 'doctor', 'reception'),
  asyncHandler(async (req, res) => {
    const activeOnly = req.query.active !== '0' && req.query.active !== 'false';
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = await pool.query(
      `SELECT * FROM diet_catalogues
       WHERE tenant_id = $1 ${activeOnly ? 'AND is_active = TRUE' : ''}
       ORDER BY name`,
      [req.tenantId]
    );
    let list = rows.rows;
    if (q) {
      list = list.filter(
        (d) =>
          String(d.name || '')
            .toLowerCase()
            .includes(q) ||
          String(d.code || '')
            .toLowerCase()
            .includes(q) ||
          String(d.description || '')
            .toLowerCase()
            .includes(q)
      );
    }
    res.json(list);
  })
);

router.get(
  '/items',
  requireRoles('hospital_admin', 'nurse', 'doctor', 'reception'),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    const rows = await pool.query(
      `SELECT * FROM diet_menu_items
       WHERE tenant_id = $1 AND is_active = TRUE
       ORDER BY category NULLS LAST, name`,
      [req.tenantId]
    );
    let list = rows.rows;
    if (q) {
      list = list.filter(
        (d) =>
          String(d.name || '')
            .toLowerCase()
            .includes(q) ||
          String(d.code || '')
            .toLowerCase()
            .includes(q) ||
          String(d.category || '')
            .toLowerCase()
            .includes(q)
      );
    }
    res.json(list.slice(0, 40));
  })
);

router.post(
  '/',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const roles = req.roles || [];
    const isAdmin = roles.includes('hospital_admin');
    let code = String(req.body?.code || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'name is required.' });
    const source = String(req.body?.source || (isAdmin ? 'inhouse' : 'custom')).toLowerCase();
    if (!code) {
      const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
      code = `CUSTOM-${slug || Date.now()}`.toUpperCase().replace(/-/g, '_').slice(0, 80);
    }
    if (!isAdmin && source === 'inhouse') {
      return res.status(403).json({ error: 'Only hospital admin can add in-house diet types to masters.' });
    }
    const description = String(req.body?.description || '').trim() || null;
    const meals = Array.isArray(req.body?.meals) && req.body.meals.length ? req.body.meals : DEFAULT_MEALS;
    const row = await pool.query(
      `INSERT INTO diet_catalogues (tenant_id, code, name, description, meals, is_active, source)
       VALUES ($1,$2,$3,$4,$5::jsonb,TRUE,$6)
       ON CONFLICT (tenant_id, code) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         meals = EXCLUDED.meals,
         source = EXCLUDED.source,
         is_active = TRUE,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [req.tenantId, code, name, description, JSON.stringify(meals), source === 'outside' ? 'outside' : source]
    );
    await auditLog(req.userId, 'DIET_CATALOGUE_UPSERT', 'WARD', { code, source }, req);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/items',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Item name is required.' });
    const source = String(req.body?.source || 'outside').toLowerCase() === 'inhouse' ? 'inhouse' : 'outside';
    const roles = req.roles || [];
    if (source === 'inhouse' && !roles.includes('hospital_admin')) {
      return res.status(403).json({ error: 'Only admin can add permanent in-house kitchen items.' });
    }
    let code = String(req.body?.code || '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '_');
    if (!code) {
      code = `ITEM_${Date.now().toString(36).toUpperCase()}`;
    }
    const category = String(req.body?.category || '').trim() || 'other';
    const row = await pool.query(
      `INSERT INTO diet_menu_items (tenant_id, code, name, category, source, is_active)
       VALUES ($1,$2,$3,$4,$5,TRUE)
       ON CONFLICT (tenant_id, code) DO UPDATE SET
         name = EXCLUDED.name,
         category = EXCLUDED.category,
         source = EXCLUDED.source,
         is_active = TRUE
       RETURNING *`,
      [req.tenantId, code, name, category, source]
    );
    res.status(201).json(row.rows[0]);
  })
);

router.patch(
  '/:id',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const existing = await pool.query(
      `SELECT * FROM diet_catalogues WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    if (!existing.rows.length) return res.status(404).json({ error: 'Diet not found.' });
    const cur = existing.rows[0];
    const name = req.body?.name != null ? String(req.body.name).trim() : cur.name;
    const description =
      req.body?.description != null ? String(req.body.description).trim() || null : cur.description;
    const meals =
      Array.isArray(req.body?.meals) && req.body.meals.length ? req.body.meals : cur.meals;
    const is_active = req.body?.is_active != null ? Boolean(req.body.is_active) : cur.is_active;
    const row = await pool.query(
      `UPDATE diet_catalogues
       SET name = $1, description = $2, meals = $3::jsonb, is_active = $4, updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 AND tenant_id = $6 RETURNING *`,
      [name, description, JSON.stringify(meals), is_active, req.params.id, req.tenantId]
    );
    res.json(row.rows[0]);
  })
);

module.exports = router;
