const express = require('express');
const { pool } = require('../db');

const router = express.Router();

/** NHA gateway POSTs here. Return 202 quickly; full HIP/HIU handlers come with M2/M3. */
async function ackCallback(req, res) {
  const requestId =
    req.headers['request-id'] ||
    req.headers['REQUEST-ID'] ||
    req.body?.requestId ||
    req.body?.request_id ||
    null;
  const hipId = req.headers['x-hip-id'] || req.headers['X-HIP-ID'] || null;
  const hiuId = req.headers['x-hiu-id'] || req.headers['X-HIU-ID'] || null;
  const path = req.originalUrl || req.url || '/';

  try {
    let tenantId = null;
    if (hipId) {
      const row = await pool.query(
        `SELECT tenant_id FROM tenant_abdm_links WHERE hip_id = $1 LIMIT 1`,
        [String(hipId)]
      );
      tenantId = row.rows[0]?.tenant_id || null;
    }
    await pool.query(
      `INSERT INTO abdm_bridge_events (tenant_id, path, method, request_id, hip_id, hiu_id, body)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        tenantId,
        String(path).slice(0, 500),
        req.method,
        requestId ? String(requestId).slice(0, 80) : null,
        hipId ? String(hipId).slice(0, 80) : null,
        hiuId ? String(hiuId).slice(0, 80) : null,
        req.body && typeof req.body === 'object' ? req.body : null,
      ]
    );
  } catch (err) {
    console.error('ABDM bridge callback log failed:', err.message);
  }

  console.log(
    `[abdm-bridge] ${req.method} ${path} requestId=${requestId || '-'} hip=${hipId || '-'} hiu=${hiuId || '-'}`
  );

  // Acknowledge receipt. Real on-discover / data-push replies land in M2.
  res.status(202).json({
    ok: true,
    status: 'ACK',
    message: 'IndHMS bridge received callback. Full HIP/HIU handlers pending M2/M3.',
    requestId: requestId || undefined,
  });
}

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'indhms-abdm-bridge',
    ready: 'ack-only',
  });
});

router.all('/*', ackCallback);
router.all('/', ackCallback);

module.exports = { router, ackCallback };
