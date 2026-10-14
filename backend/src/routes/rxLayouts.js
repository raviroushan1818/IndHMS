const express = require('express');
const multer = require('multer');
const path = require('path');
const { randomUUID } = require('crypto');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { saveLabFile, deleteStoredFile } = require('../utils/objectStorage');
const { templateByKey, normalizeConfig, TEMPLATES, WIDTHS } = require('../data/rxLayoutTemplates');
const { ensureTenantLayouts, resolveLayout, fileAsDataUrl, loadHospital, loadDoctorProfile } = require('../services/rxService');

const router = express.Router();
router.use(requireAuth, requireTenant);

const ADMIN = requireRoles('hospital_admin');
const READ = requireRoles('hospital_admin', 'doctor', 'nurse', 'reception');

const letterheadUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    /^image\/(jpeg|png|webp)$/.test(file.mimetype)
      ? cb(null, true)
      : cb(new Error('Letterhead must be a PNG, JPEG or WebP image (export your PDF letterhead as an image at 300 dpi).')),
}).single('letterhead');

const SCOPES = ['HOSPITAL', 'DEPARTMENT', 'DOCTOR'];

function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.round(n * 10) / 10));
}

const HEX = /^#[0-9a-f]{3,8}$/i;
function sanitizeSectionStyle(st) {
  const x = st && typeof st === 'object' ? st : {};
  const out = {};
  if (x.font_pt != null && x.font_pt !== '') out.font_pt = clampNum(x.font_pt, 5, 24, 9);
  if (x.space_before_mm) out.space_before_mm = clampNum(x.space_before_mm, 0, 60, 0);
  if (x.space_after_mm) out.space_after_mm = clampNum(x.space_after_mm, 0, 60, 0);
  if (['center', 'right'].includes(x.align)) out.align = x.align;
  if (HEX.test(String(x.color || ''))) out.color = x.color;
  if (HEX.test(String(x.label_color || ''))) out.label_color = x.label_color;
  if (x.label_bold === false) out.label_bold = false;
  if (x.value_bold) out.value_bold = true;
  if (x.box) out.box = true;
  return out;
}

/** Validate & clamp an incoming config so a bad save can never break printing. */
function sanitizeConfig(raw) {
  const c = normalizeConfig(raw);
  c.margins_mm = {
    top: clampNum(c.margins_mm.top, 0, 150, 18),
    bottom: clampNum(c.margins_mm.bottom, 0, 120, 16),
    left: clampNum(c.margins_mm.left, 0, 60, 14),
    right: clampNum(c.margins_mm.right, 0, 60, 14),
  };
  c.offset_mm = { x: clampNum(c.offset_mm.x, -20, 20, 0), y: clampNum(c.offset_mm.y, -20, 20, 0) };
  if (c.page.size === 'CUSTOM') {
    c.page.width_mm = clampNum(c.page.width_mm, 70, 450, 210);
    c.page.height_mm = clampNum(c.page.height_mm, 90, 600, 297);
  }
  c.page.orientation = c.page.orientation === 'landscape' ? 'landscape' : 'portrait';
  c.typography.base_pt = clampNum(c.typography.base_pt, 6, 16, 9.5);
  c.typography.line_height = clampNum(c.typography.line_height, 1, 2.2, 1.35);
  for (const k of ['heading_color', 'accent_color']) {
    if (!/^#[0-9a-f]{3,8}$/i.test(String(c.typography[k] || ''))) c.typography[k] = '#1d4e89';
  }
  for (const k of ['print_mode', 'digital_mode']) {
    if (!['PREPRINTED', 'LETTERHEAD', 'BUILT_IN'].includes(c.header[k])) c.header[k] = 'BUILT_IN';
  }
  c.print_style = c.print_style === 'BLANK' ? 'BLANK' : 'FILLED';
  c.section_heights = c.section_heights === 'fixed' ? 'fixed' : 'auto';
  c.sections = c.sections.map((s) => ({
    ...s,
    label: String(s.label || '').slice(0, 80),
    group_title: String(s.group_title || '').slice(0, 80),
    column: 'full',
    width: WIDTHS[s.width] ? s.width : 'full',
    cols: s.cols ? clampNum(s.cols, 1, 8, 1) : 0,
    label_position: ['auto', 'inline', 'above'].includes(s.label_position) ? s.label_position : 'auto',
    min_height_mm: clampNum(s.min_height_mm, 0, 200, 0),
    style: sanitizeSectionStyle(s.style),
    field_labels: Object.fromEntries(
      Object.entries(s.field_labels && typeof s.field_labels === 'object' ? s.field_labels : {})
        .filter(([k, v]) => /^[a-z_]{1,40}$/.test(k) && typeof v === 'string' && v.trim())
        .map(([k, v]) => [k, v.trim().slice(0, 60)])
    ),
    visible: s.visible !== false,
  }));
  c.spacing = {
    section_gap_mm: clampNum(c.spacing.section_gap_mm, 0, 20, 1.8),
    column_gap_mm: clampNum(c.spacing.column_gap_mm, 0, 30, 6),
    field_gap_x_mm: clampNum(c.spacing.field_gap_x_mm, 0, 20, 4),
    field_gap_y_mm: clampNum(c.spacing.field_gap_y_mm, 0, 10, 1),
    label_gap_mm: clampNum(c.spacing.label_gap_mm, 0, 10, 1.5),
  };
  const fz = c.free_zone && typeof c.free_zone === 'object' ? c.free_zone : null;
  c.free_zone = fz
    ? {
        enabled: Boolean(fz.enabled),
        height_mm: clampNum(fz.height_mm, 5, 250, 40),
        items: (Array.isArray(fz.items) ? fz.items : [])
          .filter((it) => it && /^[a-z_]+(\.[a-z_]+)?$/.test(String(it.field || '')) && String(it.field).length <= 40)
          .slice(0, 120)
          .map((it) => {
            const o = {
              id: String(it.id || '').replace(/[^a-z0-9]/gi, '').slice(0, 24) || Math.random().toString(36).slice(2, 10),
              field: it.field,
              x_mm: clampNum(it.x_mm, 0, 400, 0),
              y_mm: clampNum(it.y_mm, 0, 250, 0),
              w_mm: clampNum(it.w_mm, 3, 400, 40),
            };
            if (it.h_mm != null && it.h_mm !== '') o.h_mm = clampNum(it.h_mm, 2, 250, 6);
            if (it.font_pt != null && it.font_pt !== '') o.font_pt = clampNum(it.font_pt, 5, 24, 9);
            if (typeof it.label === 'string') o.label = it.label.slice(0, 60);
            if (typeof it.text === 'string') o.text = it.text.slice(0, 300);
            if (it.show_label === false) o.show_label = false;
            if (it.label_above) o.label_above = true;
            if (it.bold) o.bold = true;
            if (['center', 'right'].includes(it.align)) o.align = it.align;
            if (HEX.test(String(it.color || ''))) o.color = it.color;
            return o;
          }),
      }
    : { enabled: false, height_mm: 40, items: [] };
  for (const k of ['title', 'tagline']) c.header[k] = String(c.header[k] || '').slice(0, 120);
  c.footer.text = String(c.footer.text || '').slice(0, 400);
  return c;
}

async function loadLayout(tenantId, id) {
  const r = await pool.query(`SELECT * FROM rx_layouts WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
  if (!r.rows.length) {
    const err = new Error('Layout not found');
    err.status = 404;
    throw err;
  }
  return r.rows[0];
}

function view(row) {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    department_id: row.department_id,
    doctor_id: row.doctor_id,
    department_name: row.department_name,
    doctor_name: row.doctor_name,
    is_default: row.is_default,
    is_active: row.is_active,
    template_key: row.template_key,
    has_letterhead: Boolean(row.letterhead_path),
    version: row.version,
    updated_at: row.updated_at,
    updated_by_name: row.updated_by_name,
    config: normalizeConfig(row.config),
  };
}

router.get(
  '/',
  READ,
  asyncHandler(async (req, res) => {
    await ensureTenantLayouts(req.tenantId, req.userId);
    const r = await pool.query(
      `SELECT l.*, d.name AS department_name, u.full_name AS doctor_name, ub.full_name AS updated_by_name
       FROM rx_layouts l
       LEFT JOIN hospital_departments d ON d.id = l.department_id
       LEFT JOIN users u ON u.id = l.doctor_id
       LEFT JOIN users ub ON ub.id = l.updated_by
       WHERE l.tenant_id = $1 AND l.is_active
       ORDER BY CASE l.scope WHEN 'HOSPITAL' THEN 0 WHEN 'DEPARTMENT' THEN 1 ELSE 2 END, l.is_default DESC, l.name`,
      [req.tenantId]
    );
    res.json(r.rows.map(view));
  })
);

router.get(
  '/resolve',
  READ,
  asyncHandler(async (req, res) => {
    const l = await resolveLayout(req.tenantId, {
      doctorId: req.query.doctor_id || req.userId,
      departmentId: req.query.department_id,
    });
    res.json(l ? view(l) : null);
  })
);

/** Sample data so the designer preview looks like a real prescription. */
router.get(
  '/sample-data',
  READ,
  asyncHandler(async (req, res) => {
    const hospital = await loadHospital(req.tenantId);
    const doctor = (await loadDoctorProfile(req.tenantId, req.query.doctor_id || req.userId, true)) || {
      name: 'Dr. Ananya Sharma', qualifications: 'MBBS, MD (Medicine)', designation: 'Consultant Physician', registration_no: 'DMC/R/12345',
    };
    const today = new Date();
    const follow = new Date(today.getTime() + 7 * 86400000);
    res.json({
      sample: true,
      rx: { id: 'sample', rx_no: 'RX-2026-000123', version: 1, status: 'SIGNED', language: 'hi', signed_at: today.toISOString(), print_count: 0, verify_token: 'sample' },
      hospital,
      doctor,
      patient: { name: 'Rani Devi', uhid: 'ISS-2026-00028', gender: 'Female', age: '34 y', phone: '98XXXXXX21', care_of: 'W/o Ramesh Kumar', address: '12, Civil Lines, Lucknow, UP 226001', abha: '91-1234-5678-9012', photo: null },
      encounter: { visit_no: 'OP-2026-000457', date: today.toISOString(), department: 'General Medicine', type: 'OPD' },
      vitals: { weight: '58 kg', bp: '128/82 mmHg', pulse: '88 /min', spo2: '98%', temp: '38.4 °C', lmp: '2026-09-22' },
      case_sheet: {
        pallor: 'Absent', edema: 'Absent', icterus: 'Absent', cyanosis: 'Absent', clubbing: 'Absent', tongue: 'Moist, coated',
        pa: 'Soft, non-tender, no organomegaly', cns: 'Conscious, oriented', cvs: 'S1 S2 heard, no murmur', chest: 'B/L air entry equal, no added sounds', local: '',
        pmh: 'Hypothyroid on treatment (3 years)', past_medication: 'Levothyroxine 50 mcg OD', family_history: 'Father — Type 2 diabetes', investigations_note: 'CBC, Dengue NS1, Widal advised',
      },
      complaints: ['Fever for 3 days', 'Body ache', 'Headache'],
      diagnoses: [{ code: 'A90', label: 'Dengue fever (suspected)', is_primary: true }, { code: 'R50.9', label: 'Fever, unspecified' }],
      investigations: ['Complete Blood Count', 'Dengue NS1 Antigen', 'Widal Test'],
      allergies: [{ allergen: 'Sulfa drugs', reaction: 'Rash', severity: 'MODERATE' }],
      items: [
        { drug_name: 'Paracetamol 650mg Tab', generic: 'Paracetamol', form: 'TAB', strength: '650 mg', dose: '1 tab', frequency: '1-1-1', timing: 'AF', duration_text: '5 days', quantity: '15', instructions: 'If fever > 100°F', instructions_local: 'सुबह 1 - दोपहर 1 - रात 1, खाने के बाद, 5 दिन तक' },
        { drug_name: 'Pantoprazole 40mg Tab', generic: 'Pantoprazole', form: 'TAB', strength: '40 mg', dose: '1 tab', frequency: 'OD', timing: 'BF', duration_text: '5 days', quantity: '5', instructions: '', instructions_local: 'दिन में एक बार, खाने से पहले, 5 दिन तक' },
        { drug_name: 'ORS Sachet', generic: 'Oral Rehydration Salts', form: 'SACHET', strength: '21 g', dose: '1 sachet in 1 L water', frequency: 'SOS', timing: 'ANY', duration_text: '3 days', quantity: '6', instructions: 'Sip through the day', instructions_local: 'ज़रूरत पड़ने पर, 3 दिन तक' },
      ],
      care_advice: 'Plenty of oral fluids. Tepid sponging if temperature above 100°F. Avoid NSAIDs (ibuprofen, aspirin). Return immediately if bleeding, severe abdominal pain or drowsiness.',
      diet_instructions: 'Light, home-cooked diet. Coconut water, soups, fruit juices. Avoid oily and outside food.',
      extra_notes: 'Fitness certificate issued for 3 days.',
      follow_up_at: follow.toISOString().slice(0, 10),
    });
  })
);

router.get(
  '/:id',
  READ,
  asyncHandler(async (req, res) => {
    const row = await loadLayout(req.tenantId, req.params.id);
    res.json({ ...view(row), letterhead: await fileAsDataUrl(row.letterhead_path, row.letterhead_mime) });
  })
);

async function assertScopeTarget(tenantId, scope, departmentId, doctorId) {
  if (scope === 'DEPARTMENT') {
    const d = await pool.query(`SELECT 1 FROM hospital_departments WHERE id = $1 AND tenant_id = $2`, [departmentId, tenantId]);
    if (!d.rows.length) throw Object.assign(new Error('Choose a valid department for this layout.'), { status: 400 });
  }
  if (scope === 'DOCTOR') {
    const d = await pool.query(
      `SELECT 1 FROM user_tenant_roles WHERE user_id = $1 AND tenant_id = $2 AND role = 'doctor' AND status = 'active'`,
      [doctorId, tenantId]
    );
    if (!d.rows.length) throw Object.assign(new Error('Choose an active doctor for this layout.'), { status: 400 });
  }
}

async function clearOtherDefaults(client, tenantId, id, scope, departmentId, doctorId) {
  await client.query(
    `UPDATE rx_layouts SET is_default = FALSE
     WHERE tenant_id = $1 AND id <> $2 AND scope = $3
       AND COALESCE(department_id::text, '') = COALESCE($4::text, '')
       AND COALESCE(doctor_id::text, '') = COALESCE($5::text, '')`,
    [tenantId, id, scope, departmentId || null, doctorId || null]
  );
}

router.post(
  '/',
  ADMIN,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const tpl = templateByKey(b.template_key);
    const scope = SCOPES.includes(b.scope) ? b.scope : 'HOSPITAL';
    const departmentId = scope === 'DEPARTMENT' ? b.department_id : null;
    const doctorId = scope === 'DOCTOR' ? b.doctor_id : null;
    await assertScopeTarget(req.tenantId, scope, departmentId, doctorId);
    let baseConfig = tpl.config;
    if (b.copy_from) baseConfig = (await loadLayout(req.tenantId, b.copy_from)).config;
    const config = sanitizeConfig(b.config || baseConfig);
    const client = await pool.connect();
    let row;
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO rx_layouts (tenant_id, name, scope, department_id, doctor_id, is_default, template_key, config, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $9) RETURNING *`,
        [req.tenantId, String(b.name || tpl.name).slice(0, 160), scope, departmentId, doctorId, Boolean(b.is_default), tpl.key, JSON.stringify(config), req.userId]
      );
      row = ins.rows[0];
      if (row.is_default) await clearOtherDefaults(client, req.tenantId, row.id, scope, departmentId, doctorId);
      await client.query(
        `INSERT INTO rx_layout_versions (tenant_id, layout_id, version, name, config, saved_by) VALUES ($1, $2, 1, $3, $4::jsonb, $5)`,
        [req.tenantId, row.id, row.name, JSON.stringify(config), req.userId]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await auditLog(req.userId, 'RX_LAYOUT_CREATED', 'HOSPITAL_ADMIN', { id: row.id, template: tpl.key }, req);
    res.status(201).json(view(row));
  })
);

router.put(
  '/:id',
  ADMIN,
  asyncHandler(async (req, res) => {
    const cur = await loadLayout(req.tenantId, req.params.id);
    const b = req.body || {};
    const scope = SCOPES.includes(b.scope) ? b.scope : cur.scope;
    const departmentId = scope === 'DEPARTMENT' ? (b.department_id !== undefined ? b.department_id : cur.department_id) : null;
    const doctorId = scope === 'DOCTOR' ? (b.doctor_id !== undefined ? b.doctor_id : cur.doctor_id) : null;
    await assertScopeTarget(req.tenantId, scope, departmentId, doctorId);
    const config = b.config ? sanitizeConfig(b.config) : normalizeConfig(cur.config);
    const isDefault = b.is_default !== undefined ? Boolean(b.is_default) : cur.is_default;
    const name = b.name ? String(b.name).slice(0, 160) : cur.name;
    const client = await pool.connect();
    let row;
    try {
      await client.query('BEGIN');
      const upd = await client.query(
        `UPDATE rx_layouts SET name = $1, scope = $2, department_id = $3, doctor_id = $4, is_default = $5, config = $6::jsonb,
           version = version + 1, updated_by = $7, updated_at = CURRENT_TIMESTAMP
         WHERE id = $8 RETURNING *`,
        [name, scope, departmentId, doctorId, isDefault, JSON.stringify(config), req.userId, cur.id]
      );
      row = upd.rows[0];
      if (isDefault) await clearOtherDefaults(client, req.tenantId, row.id, scope, departmentId, doctorId);
      await client.query(
        `INSERT INTO rx_layout_versions (tenant_id, layout_id, version, name, config, saved_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [req.tenantId, row.id, row.version, name, JSON.stringify(config), req.userId]
      );
      await client.query(
        `DELETE FROM rx_layout_versions WHERE layout_id = $1 AND version <= $2 - 30`,
        [row.id, row.version]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await auditLog(req.userId, 'RX_LAYOUT_SAVED', 'HOSPITAL_ADMIN', { id: row.id, version: row.version }, req);
    res.json(view(row));
  })
);

router.get(
  '/:id/versions',
  ADMIN,
  asyncHandler(async (req, res) => {
    await loadLayout(req.tenantId, req.params.id);
    const r = await pool.query(
      `SELECT v.version, v.name, v.saved_at, u.full_name AS saved_by_name
       FROM rx_layout_versions v LEFT JOIN users u ON u.id = v.saved_by
       WHERE v.layout_id = $1 ORDER BY v.version DESC`,
      [req.params.id]
    );
    res.json(r.rows);
  })
);

router.post(
  '/:id/versions/:version/restore',
  ADMIN,
  asyncHandler(async (req, res) => {
    const cur = await loadLayout(req.tenantId, req.params.id);
    const v = await pool.query(`SELECT config FROM rx_layout_versions WHERE layout_id = $1 AND version = $2`, [cur.id, Number(req.params.version)]);
    if (!v.rows.length) return res.status(404).json({ error: 'Version not found' });
    const upd = await pool.query(
      `UPDATE rx_layouts SET config = $1::jsonb, version = version + 1, updated_by = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 RETURNING *`,
      [JSON.stringify(v.rows[0].config), req.userId, cur.id]
    );
    await pool.query(
      `INSERT INTO rx_layout_versions (tenant_id, layout_id, version, name, config, saved_by) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [req.tenantId, cur.id, upd.rows[0].version, `Restored v${req.params.version}`, JSON.stringify(v.rows[0].config), req.userId]
    );
    await auditLog(req.userId, 'RX_LAYOUT_RESTORED', 'HOSPITAL_ADMIN', { id: cur.id, from_version: Number(req.params.version) }, req);
    res.json(view(upd.rows[0]));
  })
);

router.delete(
  '/:id',
  ADMIN,
  asyncHandler(async (req, res) => {
    const cur = await loadLayout(req.tenantId, req.params.id);
    const others = await pool.query(`SELECT COUNT(*)::int AS c FROM rx_layouts WHERE tenant_id = $1 AND is_active AND id <> $2`, [req.tenantId, cur.id]);
    if (!others.rows[0].c) return res.status(400).json({ error: 'Keep at least one prescription layout.' });
    await pool.query(`UPDATE rx_layouts SET is_active = FALSE, is_default = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [cur.id]);
    await auditLog(req.userId, 'RX_LAYOUT_ARCHIVED', 'HOSPITAL_ADMIN', { id: cur.id }, req);
    res.json({ ok: true });
  })
);

router.post(
  '/:id/letterhead',
  ADMIN,
  (req, res, next) => letterheadUpload(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next())),
  asyncHandler(async (req, res) => {
    const cur = await loadLayout(req.tenantId, req.params.id);
    if (!req.file) return res.status(400).json({ error: 'Choose a letterhead image.' });
    const stored = await saveLabFile({
      objectKey: `rx/${req.tenantId}/letterheads/${cur.id}-${randomUUID()}${path.extname(req.file.originalname || '') || '.png'}`,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname || 'letterhead.png',
    });
    await pool.query(
      `UPDATE rx_layouts SET letterhead_path = $1, letterhead_mime = $2, updated_by = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4`,
      [stored, req.file.mimetype, req.userId, cur.id]
    );
    if (cur.letterhead_path) deleteStoredFile(cur.letterhead_path).catch(() => {});
    await auditLog(req.userId, 'RX_LETTERHEAD_UPLOADED', 'HOSPITAL_ADMIN', { id: cur.id }, req);
    res.json({ ok: true, letterhead: `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}` });
  })
);

router.delete(
  '/:id/letterhead',
  ADMIN,
  asyncHandler(async (req, res) => {
    const cur = await loadLayout(req.tenantId, req.params.id);
    await pool.query(`UPDATE rx_layouts SET letterhead_path = NULL, letterhead_mime = NULL WHERE id = $1`, [cur.id]);
    if (cur.letterhead_path) deleteStoredFile(cur.letterhead_path).catch(() => {});
    res.json({ ok: true });
  })
);

module.exports = { router, TEMPLATES };
