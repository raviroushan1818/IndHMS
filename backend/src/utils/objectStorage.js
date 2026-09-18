const fs = require('fs');
const path = require('path');
const { Storage } = require('@google-cloud/storage');

const UPLOAD_ROOT = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'uploads');

function storageBackend() {
  const explicit = String(process.env.STORAGE_BACKEND || '').toLowerCase().trim();
  if (explicit === 'gcs' || explicit === 'local') return explicit;
  return process.env.GCS_BUCKET ? 'gcs' : 'local';
}

function gcsBucketName() {
  return String(process.env.GCS_BUCKET || '').trim();
}

let storageClient;
function getGcs() {
  if (storageClient) return storageClient;
  const opts = {};
  if (process.env.GCS_PROJECT_ID) opts.projectId = process.env.GCS_PROJECT_ID;

  if (process.env.GCS_CREDENTIALS_JSON) {
    try {
      opts.credentials = JSON.parse(process.env.GCS_CREDENTIALS_JSON);
    } catch (err) {
      throw new Error('GCS_CREDENTIALS_JSON is not valid JSON.');
    }
  } else if (process.env.GCS_KEY_FILE || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    opts.keyFilename = process.env.GCS_KEY_FILE || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  }
  // else: Application Default Credentials

  storageClient = new Storage(opts);
  return storageClient;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function parseGcsUri(storedPath) {
  if (!storedPath || !String(storedPath).startsWith('gcs://')) return null;
  const without = String(storedPath).slice('gcs://'.length);
  const slash = without.indexOf('/');
  if (slash <= 0) return null;
  return {
    bucket: without.slice(0, slash),
    objectKey: without.slice(slash + 1),
  };
}

function isGcsPath(storedPath) {
  return Boolean(parseGcsUri(storedPath));
}

function absoluteFromRelative(relativePath) {
  if (!relativePath || isGcsPath(relativePath)) return null;
  const abs = path.resolve(UPLOAD_ROOT, relativePath);
  if (!abs.startsWith(path.resolve(UPLOAD_ROOT))) return null;
  return abs;
}

/**
 * Save a lab attachment buffer.
 * @returns {Promise<string>} stored path for DB (gcs://… or local relative path)
 */
async function saveLabFile({ objectKey, buffer, mime, originalName }) {
  const backend = storageBackend();
  if (backend === 'gcs') {
    const bucketName = gcsBucketName();
    if (!bucketName) {
      throw Object.assign(new Error('GCS_BUCKET is not configured for medical file storage.'), {
        status: 500,
      });
    }
    const bucket = getGcs().bucket(bucketName);
    const file = bucket.file(objectKey);
    await file.save(buffer, {
      resumable: false,
      contentType: mime || 'application/octet-stream',
      metadata: {
        contentType: mime || 'application/octet-stream',
        metadata: {
          originalName: String(originalName || '').slice(0, 180),
          uploadedBy: 'indhms-lab',
        },
      },
    });
    return `gcs://${bucketName}/${objectKey}`;
  }

  // local fallback (dev / migration)
  const abs = path.join(UPLOAD_ROOT, objectKey);
  ensureDir(path.dirname(abs));
  fs.writeFileSync(abs, buffer);
  return objectKey.split(path.sep).join('/');
}

async function deleteStoredFile(storedPath) {
  if (!storedPath) return;
  const gcs = parseGcsUri(storedPath);
  if (gcs) {
    try {
      await getGcs().bucket(gcs.bucket).file(gcs.objectKey).delete({ ignoreNotFound: true });
    } catch {
      /* ignore */
    }
    return;
  }
  const abs = absoluteFromRelative(storedPath);
  if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
}

/**
 * Stream an attachment to an Express response (auth already checked by caller).
 */
async function sendStoredFile(res, { storedPath, mime, downloadName }) {
  const contentType = mime || 'application/octet-stream';
  const filename = downloadName || 'lab-attachment';
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);

  const gcs = parseGcsUri(storedPath);
  if (gcs) {
    const file = getGcs().bucket(gcs.bucket).file(gcs.objectKey);
    const [exists] = await file.exists();
    if (!exists) {
      const err = new Error('Attachment file missing in cloud storage.');
      err.status = 404;
      throw err;
    }
    return new Promise((resolve, reject) => {
      const stream = file.createReadStream();
      stream.on('error', reject);
      res.on('finish', resolve);
      res.on('close', resolve);
      stream.pipe(res);
    });
  }

  const abs = absoluteFromRelative(storedPath);
  if (!abs || !fs.existsSync(abs)) {
    const err = new Error('Attachment file missing on server.');
    err.status = 404;
    throw err;
  }
  return new Promise((resolve, reject) => {
    res.sendFile(abs, (err) => (err ? reject(err) : resolve()));
  });
}

async function readStoredFileBuffer(storedPath) {
  if (!storedPath) return null;
  const gcs = parseGcsUri(storedPath);
  if (gcs) {
    const [buf] = await getGcs().bucket(gcs.bucket).file(gcs.objectKey).download();
    return buf;
  }
  const abs = absoluteFromRelative(storedPath);
  if (!abs || !fs.existsSync(abs)) return null;
  return fs.readFileSync(abs);
}

module.exports = {
  UPLOAD_ROOT,
  storageBackend,
  gcsBucketName,
  saveLabFile,
  deleteStoredFile,
  sendStoredFile,
  readStoredFileBuffer,
  isGcsPath,
  parseGcsUri,
  absoluteFromRelative,
};
