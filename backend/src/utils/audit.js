const { pool } = require('../db');

async function auditLog(userId, action, moduleName, details, req, tenantId = null) {
  try {
    const ip = req ? req.ip || req.headers['x-forwarded-for'] || '127.0.0.1' : '127.0.0.1';
    const tid = tenantId || (req && req.tenantId) || null;
    await pool.query(
      `INSERT INTO audit_trails (user_id, tenant_id, action, module, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        userId || null,
        tid,
        action,
        moduleName,
        JSON.stringify(details || {}),
        String(ip).split(',')[0].trim(),
      ]
    );
  } catch (err) {
    console.error('Failed to write audit trail:', err.message);
  }
}

module.exports = { auditLog };
