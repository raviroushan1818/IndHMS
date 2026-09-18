const path = require('path');
const multer = require('multer');
const { randomUUID } = require('crypto');
const {
  saveLabFile,
  deleteStoredFile,
  sendStoredFile,
  storageBackend,
} = require('./objectStorage');

const MAX_BYTES = Number(process.env.UPLOAD_MAX_BYTES) || 10 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function safeOriginalName(name) {
  return String(name || 'attachment')
    .replace(/[^\w.\-()+ ]+/g, '_')
    .slice(0, 180);
}

function fileFilter(req, file, cb) {
  if (!ALLOWED_MIME.has(file.mimetype)) {
    return cb(new Error('Only PDF or image files (JPEG, PNG, WebP, GIF) are allowed.'));
  }
  cb(null, true);
}

/** Memory storage — files go to GCS (or local) after the request, not kept as permanent disk multer files. */
const labAttachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1 },
  fileFilter,
}).single('attachment');

function buildLabObjectKey(tenantId, orderId, originalName) {
  const ext = path.extname(originalName || '').slice(0, 12) || '';
  return `lab/${tenantId || 'unknown'}/${orderId || 'order'}/${randomUUID()}${ext}`;
}

/**
 * Persist uploaded multer file to configured storage.
 * Returns { path, mime, name } for DB columns.
 */
async function persistLabAttachment(req) {
  if (!req.file) return null;
  const objectKey = buildLabObjectKey(req.tenantId, req.params.id, req.file.originalname);
  const storedPath = await saveLabFile({
    objectKey,
    buffer: req.file.buffer,
    mime: req.file.mimetype,
    originalName: req.file.originalname,
  });
  return {
    path: storedPath,
    mime: req.file.mimetype,
    name: safeOriginalName(req.file.originalname),
  };
}

async function removeAttachmentQuiet(storedPath) {
  try {
    await deleteStoredFile(storedPath);
  } catch {
    /* ignore */
  }
}

module.exports = {
  MAX_BYTES,
  labAttachmentUpload,
  safeOriginalName,
  persistLabAttachment,
  removeAttachmentQuiet,
  sendStoredFile,
  storageBackend,
};
