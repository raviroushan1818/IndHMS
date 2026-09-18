const { pool } = require('../db');
const { verifyAccessToken } = require('../services/authService');

function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const claims = verifyAccessToken(token);
    req.user = claims;
    req.userId = claims.sub;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireSuperadmin(req, res, next) {
  if (!req.user?.is_superadmin) {
    return res.status(403).json({ error: 'Superadmin access required' });
  }
  next();
}

async function requireTenant(req, res, next) {
  try {
    if (req.user?.is_superadmin && req.headers['x-tenant-id']) {
      req.tenantId = req.headers['x-tenant-id'];
      req.roles = ['hospital_admin'];
      return next();
    }

    const tenantId = req.headers['x-tenant-id'] || req.user?.tenant_id;
    if (!tenantId) {
      return res.status(400).json({ error: 'X-Tenant-Id header required' });
    }

    const mem = await pool.query(
      `SELECT role, status FROM user_tenant_roles
       WHERE user_id = $1 AND tenant_id = $2 AND status = 'active'`,
      [req.userId, tenantId]
    );
    if (!mem.rows.length && !req.user?.is_superadmin) {
      return res.status(403).json({ error: 'No access to this hospital' });
    }

    const tenant = await pool.query('SELECT id, status FROM tenants WHERE id = $1', [tenantId]);
    if (!tenant.rows.length) {
      return res.status(404).json({ error: 'Hospital not found' });
    }
    if (tenant.rows[0].status === 'suspended' && !req.user?.is_superadmin) {
      return res.status(403).json({ error: 'Hospital is suspended' });
    }

    req.tenantId = tenantId;
    req.roles = mem.rows.map((r) => r.role);
    if (req.user?.is_superadmin && !req.roles.length) {
      req.roles = ['hospital_admin'];
    }
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Tenant authorization failed' });
  }
}

function requireRoles(...allowed) {
  return (req, res, next) => {
    if (req.user?.is_superadmin) return next();
    const roles = req.roles || [];
    if (roles.some((r) => allowed.includes(r))) return next();
    return res.status(403).json({ error: 'Insufficient role permissions' });
  };
}

function optionalAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (token) {
      req.user = verifyAccessToken(token);
      req.userId = req.user.sub;
    }
  } catch {
    /* ignore */
  }
  next();
}

module.exports = {
  requireAuth,
  requireSuperadmin,
  requireTenant,
  requireRoles,
  optionalAuth,
};
