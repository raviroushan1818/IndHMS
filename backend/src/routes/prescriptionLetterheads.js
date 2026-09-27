const express = require('express');
const path = require('path');
const { randomUUID } = require('crypto');
const multer = require('multer');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { saveLabFile, sendStoredFile, parseGcsUri } = require('../utils/objectStorage');
const { renderPdfFirstPageToPng } = require('../utils/pdfToImage');

const router = express.Router();
router.use(requireAuth, requireTenant);

const letterheadUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/^(application\/pdf|image\/(jpeg|png))$/.test(file.mimetype)) {
      return cb(new Error('Letterhead must be a PDF, JPEG, or PNG file.'));
    }
    cb(null, true);
  },
}).single('letterhead');

function tenantOwnsLetterheadPath(tenantId, storedPath) {
  if (!storedPath) return false;
  const needle = `rx-letterheads/${tenantId}/`;
  const gcs = parseGcsUri(storedPath);
  if (gcs) return gcs.objectKey.includes(needle);
  return String(storedPath).includes(needle);
}

function publicLetterhead(row) {
  return {
    id: row.id,
    name: row.name,
    pageWidthPt: Number(row.page_width_pt),
    pageHeightPt: Number(row.page_height_pt),
    previewUrl: `/api/prescription-letterheads/${row.id}/preview`,
    createdAt: row.created_at,
  };
}

/** List active letterheads for the tenant, newest first. */
router.get(
  '/',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT id, name, page_width_pt, page_height_pt, created_at
         FROM prescription_letterheads
        WHERE tenant_id = $1 AND is_active = TRUE
        ORDER BY created_at DESC`,
      [req.tenantId]
    );
    res.json(rows.rows.map(publicLetterhead));
  })
);

/** Upload a letterhead (PDF or image). PDFs are rasterized once, here, to a
 *  background PNG so every future print stays fast. */
router.post(
  '/',
  requireRoles('hospital_admin'),
  (req, res, next) => {
    letterheadUpload(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
      next();
    });
  },
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose a letterhead PDF or image to upload.' });
    const name = String(req.body.name || req.file.originalname || 'Letterhead').slice(0, 255);

    let imageBuffer;
    let pageWidthPt = 595.28;
    let pageHeightPt = 841.89;

    if (req.file.mimetype === 'application/pdf') {
      try {
        const rendered = await renderPdfFirstPageToPng(req.file.buffer, { dpi: 200 });
        imageBuffer = rendered.buffer;
        pageWidthPt = rendered.widthPt;
        pageHeightPt = rendered.heightPt;
      } catch (err) {
        return res.status(400).json({ error: 'Could not read that PDF. Please check the file and try again.' });
      }
    } else {
      imageBuffer = req.file.buffer;
    }

    const id = randomUUID();
    const originalExt = path.extname(req.file.originalname || '').slice(0, 12) || '.pdf';
    const originalKey = `rx-letterheads/${req.tenantId}/${id}/original${originalExt}`;
    const imageKey = `rx-letterheads/${req.tenantId}/${id}/background.png`;

    const originalPath = await saveLabFile({
      objectKey: originalKey,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname,
    });
    const imagePath = await saveLabFile({
      objectKey: imageKey,
      buffer: imageBuffer,
      mime: 'image/png',
      originalName: 'background.png',
    });

    const inserted = await pool.query(
      `INSERT INTO prescription_letterheads
         (id, tenant_id, name, original_mime, original_path, image_path, page_width_pt, page_height_pt, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, name, page_width_pt, page_height_pt, created_at`,
      [id, req.tenantId, name, req.file.mimetype, originalPath, imagePath, pageWidthPt, pageHeightPt, req.userId]
    );

    await auditLog(req.userId, 'UPLOAD_RX_LETTERHEAD', 'MASTERS', { letterheadId: id }, req);
    res.status(201).json(publicLetterhead(inserted.rows[0]));
  })
);

/** Stream the rasterized background PNG (tenant-scoped) for the admin
 *  preview/position-editor and (indirectly, via image_path) for printing. */
router.get(
  '/:id/preview',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const row = await pool.query(
      `SELECT image_path FROM prescription_letterheads WHERE id = $1 AND tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    if (!row.rows.length || !tenantOwnsLetterheadPath(req.tenantId, row.rows[0].image_path)) {
      return res.status(404).json({ error: 'Letterhead not found.' });
    }
    await sendStoredFile(res, {
      storedPath: row.rows[0].image_path,
      mime: 'image/png',
      downloadName: 'letterhead.png',
    });
  })
);

/** Soft-delete a letterhead. Templates that still reference it keep working
 *  (the stored image isn't removed) but it drops out of the picker. */
router.delete(
  '/:id',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const inUse = await pool.query(
      `SELECT id, name FROM prescription_templates
        WHERE tenant_id = $1 AND is_active = TRUE
          AND (layout->'letterhead'->>'letterheadId') = $2`,
      [req.tenantId, req.params.id]
    );
    if (inUse.rows.length) {
      return res.status(409).json({
        error: `In use by template(s): ${inUse.rows.map((r) => r.name).join(', ')}. Unassign it there first.`,
      });
    }
    const updated = await pool.query(
      `UPDATE prescription_letterheads SET is_active = FALSE, updated_at = now()
        WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, req.tenantId]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Letterhead not found.' });
    await auditLog(req.userId, 'DELETE_RX_LETTERHEAD', 'MASTERS', { letterheadId: req.params.id }, req);
    res.json({ ok: true });
  })
);

module.exports = router;
