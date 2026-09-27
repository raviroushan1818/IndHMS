const express = require('express');
const path = require('path');
const { randomUUID } = require('crypto');
const multer = require('multer');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const {
  defaultGopalLayout,
  classicSimpleLayout,
  validateLayout,
  slugCode,
} = require('../services/prescriptionTemplateSchema');
const { buildPreviewPdf } = require('../services/prescriptionPdf');
const { saveLabFile, sendStoredFile, parseGcsUri } = require('../utils/objectStorage');
const { SPECIALTY_CATALOG, isValidSpecialtyCode } = require('../data/specialtyCatalog');
const { RX_TEMPLATE_PACKS, getPack } = require('../data/rxTemplatePacks');

const router = express.Router();
router.use(requireAuth, requireTenant);

const diagramUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) {
      return cb(new Error('Diagram must be a JPEG, PNG, WebP, or GIF image.'));
    }
    cb(null, true);
  },
}).single('diagram');

function tenantOwnsDiagramPath(tenantId, storedPath) {
  if (!storedPath) return false;
  const needle = `rx-diagrams/${tenantId}/`;
  const gcs = parseGcsUri(storedPath);
  if (gcs) return gcs.objectKey.includes(needle);
  return String(storedPath).includes(needle);
}

async function ensureDefaultTemplates(tenantId, userId = null) {
  const existing = await pool.query(
    `SELECT id FROM prescription_templates WHERE tenant_id = $1 LIMIT 1`,
    [tenantId]
  );
  if (existing.rows.length) return;

  const gopal = validateLayout(defaultGopalLayout());
  const classic = validateLayout(classicSimpleLayout());
  await pool.query(
    `INSERT INTO prescription_templates
       (tenant_id, code, name, description, layout, is_default, is_active, created_by)
     VALUES
       ($1, 'standard_opd', 'Standard OPD (Gopal-style)', $2, $3::jsonb, TRUE, TRUE, $4),
       ($1, 'classic_simple', 'Classic simple', $5, $6::jsonb, FALSE, TRUE, $4)
     ON CONFLICT (tenant_id, code) DO NOTHING`,
    [
      tenantId,
      'Professional multi-section OPD prescription with blank lines for handwritten clinical exam fields.',
      JSON.stringify(gopal.layout),
      userId,
      'Compact layout similar to the original IndHMS prescription PDF.',
      JSON.stringify(classic.layout),
    ]
  );
}

/** Strip a letterhead reference from a layout if it doesn't belong to this
 *  tenant (deleted, foreign, or never existed) — fail closed, not loud. */
async function sanitizeLetterheadRef(tenantId, layout) {
  if (!layout?.letterhead?.enabled || !layout.letterhead.letterheadId) return layout;
  const row = await pool.query(
    `SELECT id FROM prescription_letterheads WHERE id = $1 AND tenant_id = $2 AND is_active = TRUE`,
    [layout.letterhead.letterheadId, tenantId]
  );
  if (row.rows.length) return layout;
  return { ...layout, letterhead: { enabled: false, letterheadId: null, patientBox: null, vitalsBar: null } };
}

function publicTemplate(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    layout: row.layout,
    is_default: row.is_default,
    is_active: row.is_active,
    specialty_code: row.specialty_code || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** Shared insert used by both POST / and POST /packs/:specialtyCode/import. */
async function insertTemplate(client, tenantId, userId, { name, description, layout, is_default, code, specialtyCode }) {
  const codeVal = String(code || slugCode(name)).slice(0, 80);
  let inserted;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await client.query('SAVEPOINT insert_attempt');
    try {
      inserted = await client.query(
        `INSERT INTO prescription_templates
           (tenant_id, code, name, description, layout, is_default, is_active, created_by, specialty_code)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, TRUE, $7, $8)
         RETURNING *`,
        [
          tenantId,
          attempt === 0 ? codeVal : `${codeVal}_${attempt + 1}`,
          String(name).trim().slice(0, 255),
          description || null,
          JSON.stringify(layout),
          Boolean(is_default),
          userId,
          specialtyCode || null,
        ]
      );
      break;
    } catch (e) {
      await client.query('ROLLBACK TO SAVEPOINT insert_attempt');
      if (e.code !== '23505') throw e;
    }
  }
  return inserted;
}

router.get(
  '/',
  requireRoles('hospital_admin', 'doctor', 'reception', 'nurse', 'pharmacy'),
  asyncHandler(async (req, res) => {
    await ensureDefaultTemplates(req.tenantId, req.userId);
    const rows = await pool.query(
      `SELECT * FROM prescription_templates
       WHERE tenant_id = $1
         AND ($2::boolean = TRUE OR is_active = TRUE)
       ORDER BY is_default DESC, name ASC`,
      [req.tenantId, req.query.all === '1']
    );
    res.json(rows.rows.map(publicTemplate));
  })
);

/** Serve a previously uploaded diagram (tenant-scoped). Must be before /:id */
router.get(
  '/assets',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const storedPath = String(req.query.path || '').trim();
    if (!tenantOwnsDiagramPath(req.tenantId, storedPath)) {
      return res.status(404).json({ error: 'Diagram not found.' });
    }
    await sendStoredFile(res, {
      storedPath,
      mime: 'image/png',
      downloadName: 'diagram.png',
    });
  })
);

/** Upload a body/anatomy diagram image for use in template sections. */
router.post(
  '/assets/diagram',
  requireRoles('hospital_admin'),
  (req, res, next) => {
    diagramUpload(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
      next();
    });
  },
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose a diagram image to upload.' });
    const ext = path.extname(req.file.originalname || '').slice(0, 12) || '.png';
    const objectKey = `rx-diagrams/${req.tenantId}/${randomUUID()}${ext}`;
    const storedPath = await saveLabFile({
      objectKey,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname,
    });
    await auditLog(req.userId, 'UPLOAD_RX_DIAGRAM', 'MASTERS', { path: storedPath }, req);
    res.status(201).json({
      path: storedPath,
      mime: req.file.mimetype,
      name: req.file.originalname,
      url: `/api/prescription-templates/assets?path=${encodeURIComponent(storedPath)}`,
    });
  })
);

/** Full static specialty catalogue, for tagging any template. Must be before /:id */
router.get(
  '/specialty-catalog',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    res.json(SPECIALTY_CATALOG);
  })
);

/** List pre-built specialty template packs (static catalogue). Must be before /:id */
router.get(
  '/packs',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const codes = RX_TEMPLATE_PACKS.map((p) => p.specialtyCode);
    const imported = await pool.query(
      `SELECT DISTINCT specialty_code FROM prescription_templates
       WHERE tenant_id = $1 AND specialty_code = ANY($2::varchar[])`,
      [req.tenantId, codes]
    );
    const importedSet = new Set(imported.rows.map((r) => r.specialty_code));
    const bySpecialty = new Map(SPECIALTY_CATALOG.map((s) => [s.code, s]));
    res.json(
      RX_TEMPLATE_PACKS.map((p) => {
        const specialty = bySpecialty.get(p.specialtyCode);
        return {
          specialtyCode: p.specialtyCode,
          specialtyName: specialty?.name || p.specialtyCode,
          category: specialty?.category || 'Other',
          name: p.name,
          description: p.description,
          alreadyImported: importedSet.has(p.specialtyCode),
        };
      })
    );
  })
);

/** Preview a pack's built-in layout without importing it. Must be before /:id */
router.post(
  '/packs/:specialtyCode/preview',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const pack = getPack(req.params.specialtyCode);
    if (!pack) return res.status(404).json({ error: 'Template pack not found.' });
    const pdf = await buildPreviewPdf(req.tenantId, pack.layout, {});
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="rx-pack-preview.pdf"');
    res.send(pdf.buffer);
  })
);

/** Import a pack into a new, fully-editable tenant template. Must be before /:id */
router.post(
  '/packs/:specialtyCode/import',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const pack = getPack(req.params.specialtyCode);
    if (!pack) return res.status(404).json({ error: 'Template pack not found.' });
    const v = validateLayout(pack.layout);
    if (!v.ok) return res.status(400).json({ error: v.error });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await insertTemplate(client, req.tenantId, req.userId, {
        name: req.body?.name || pack.name,
        description: pack.description,
        layout: v.layout,
        is_default: false,
        code: slugCode(`${pack.specialtyCode}_${Date.now()}`),
        specialtyCode: pack.specialtyCode,
      });
      if (!inserted?.rows?.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Could not import template pack.' });
      }
      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'IMPORT_RX_TEMPLATE_PACK',
        'MASTERS',
        { specialtyCode: pack.specialtyCode, templateId: inserted.rows[0].id },
        req
      );
      res.status(201).json(publicTemplate(inserted.rows[0]));
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.get(
  '/:id',
  requireRoles('hospital_admin', 'doctor', 'reception', 'nurse', 'pharmacy'),
  asyncHandler(async (req, res) => {
    await ensureDefaultTemplates(req.tenantId, req.userId);
    const row = await pool.query(
      `SELECT * FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Template not found' });
    res.json(publicTemplate(row.rows[0]));
  })
);

router.post(
  '/',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    await ensureDefaultTemplates(req.tenantId, req.userId);
    const { name, description, layout, is_default, code, specialty_code } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Template name is required.' });
    }
    if (!isValidSpecialtyCode(specialty_code)) {
      return res.status(400).json({ error: 'Unknown specialty code.' });
    }
    const v = validateLayout(layout || defaultGopalLayout());
    if (!v.ok) return res.status(400).json({ error: v.error });
    v.layout = await sanitizeLetterheadRef(req.tenantId, v.layout);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (is_default) {
        await client.query(
          `UPDATE prescription_templates SET is_default = FALSE WHERE tenant_id = $1`,
          [req.tenantId]
        );
      }
      const inserted = await insertTemplate(client, req.tenantId, req.userId, {
        name,
        description,
        layout: v.layout,
        is_default,
        code,
        specialtyCode: specialty_code,
      });
      if (!inserted?.rows?.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Could not create template (code conflict).' });
      }
      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'CREATE_RX_TEMPLATE',
        'MASTERS',
        { templateId: inserted.rows[0].id },
        req
      );
      res.status(201).json(publicTemplate(inserted.rows[0]));
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

router.put(
  '/:id',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const existing = await pool.query(
      `SELECT * FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!existing.rows.length) return res.status(404).json({ error: 'Template not found' });

    const { name, description, layout, is_default, is_active, code, specialty_code } = req.body || {};
    if (specialty_code !== undefined && !isValidSpecialtyCode(specialty_code)) {
      return res.status(400).json({ error: 'Unknown specialty code.' });
    }
    let nextLayout = existing.rows[0].layout;
    if (layout !== undefined) {
      const v = validateLayout(layout);
      if (!v.ok) return res.status(400).json({ error: v.error });
      nextLayout = await sanitizeLetterheadRef(req.tenantId, v.layout);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (is_default === true) {
        await client.query(
          `UPDATE prescription_templates SET is_default = FALSE WHERE tenant_id = $1 AND id <> $2`,
          [req.tenantId, req.params.id]
        );
      }
      const updated = await client.query(
        `UPDATE prescription_templates SET
           name = COALESCE($1, name),
           description = COALESCE($2, description),
           layout = $3::jsonb,
           code = COALESCE($4, code),
           is_default = COALESCE($5, is_default),
           is_active = COALESCE($6, is_active),
           specialty_code = CASE WHEN $9 THEN $10 ELSE specialty_code END,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $7 AND tenant_id = $8
         RETURNING *`,
        [
          name != null ? String(name).trim().slice(0, 255) : null,
          description !== undefined ? description : null,
          JSON.stringify(nextLayout),
          code ? String(code).slice(0, 80) : null,
          typeof is_default === 'boolean' ? is_default : null,
          typeof is_active === 'boolean' ? is_active : null,
          req.params.id,
          req.tenantId,
          specialty_code !== undefined,
          specialty_code || null,
        ]
      );
      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'UPDATE_RX_TEMPLATE',
        'MASTERS',
        { templateId: req.params.id },
        req
      );
      res.json(publicTemplate(updated.rows[0]));
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') {
        return res.status(400).json({ error: 'Template code already exists.' });
      }
      throw e;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/duplicate',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const row = await pool.query(
      `SELECT * FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Template not found' });
    const src = row.rows[0];
    const base = slugCode(`${src.code}_copy`);
    let inserted;
    for (let i = 0; i < 8; i += 1) {
      const code = i === 0 ? base : `${base}_${i}`;
      try {
        inserted = await pool.query(
          `INSERT INTO prescription_templates
             (tenant_id, code, name, description, layout, is_default, is_active, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, FALSE, TRUE, $6)
           RETURNING *`,
          [
            req.tenantId,
            code,
            `${src.name} (copy)`.slice(0, 255),
            src.description,
            JSON.stringify(src.layout),
            req.userId,
          ]
        );
        break;
      } catch (e) {
        if (e.code !== '23505') throw e;
      }
    }
    if (!inserted?.rows?.length) {
      return res.status(400).json({ error: 'Could not duplicate template.' });
    }
    await auditLog(
      req.userId,
      'DUPLICATE_RX_TEMPLATE',
      'MASTERS',
      { from: req.params.id, to: inserted.rows[0].id },
      req
    );
    res.status(201).json(publicTemplate(inserted.rows[0]));
  })
);

router.post(
  '/preview',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const layout = req.body?.layout;
    if (!layout) return res.status(400).json({ error: 'layout is required' });
    const pdf = await buildPreviewPdf(req.tenantId, layout, {
      encounterId: req.body?.encounter_id || null,
      items: req.body?.items || null,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="prescription-preview.pdf"');
    res.send(pdf.buffer);
  })
);

router.post(
  '/:id/preview',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const row = await pool.query(
      `SELECT layout FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Template not found' });
    const layout = req.body?.layout || row.rows[0].layout;
    const pdf = await buildPreviewPdf(req.tenantId, layout, {
      encounterId: req.body?.encounter_id || null,
      items: req.body?.items || null,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="prescription-preview.pdf"');
    res.send(pdf.buffer);
  })
);

router.delete(
  '/:id',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const row = await pool.query(
      `SELECT * FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Template not found' });
    if (row.rows[0].is_default) {
      return res.status(400).json({
        error: 'Cannot deactivate the default template. Set another template as default first.',
      });
    }
    await pool.query(
      `UPDATE prescription_templates SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    await auditLog(req.userId, 'DEACTIVATE_RX_TEMPLATE', 'MASTERS', { templateId: req.params.id }, req);
    res.json({ message: 'Template deactivated.' });
  })
);

/** Permanently remove a template — only allowed when no prescription references it. */
router.delete(
  '/:id/permanent',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const row = await pool.query(
      `SELECT * FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Template not found' });
    if (row.rows[0].is_default) {
      return res.status(400).json({
        error: 'Cannot delete the default template. Set another template as default first.',
      });
    }
    const usage = await pool.query(
      `SELECT COUNT(*)::int AS n FROM prescriptions WHERE template_id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    const used = usage.rows[0]?.n || 0;
    if (used > 0) {
      return res.status(400).json({
        error: `Cannot delete: ${used} prescription${used === 1 ? '' : 's'} use this template. Deactivate it instead.`,
      });
    }
    await pool.query(
      `DELETE FROM prescription_templates WHERE id = $1::uuid AND tenant_id = $2::uuid`,
      [req.params.id, req.tenantId]
    );
    await auditLog(req.userId, 'DELETE_RX_TEMPLATE', 'MASTERS', { templateId: req.params.id }, req);
    res.json({ message: 'Template deleted.' });
  })
);

module.exports = router;
module.exports.ensureDefaultTemplates = ensureDefaultTemplates;
