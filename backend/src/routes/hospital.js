const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant } = require('../middleware/auth');

const router = express.Router();

router.get(
  '/summary',
  requireAuth,
  requireTenant,
  asyncHandler(async (req, res) => {
    const tid = req.tenantId;
    const [vacant, active, labs, unpaid] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int as c FROM beds b JOIN wards w ON w.id = b.ward_id
         WHERE w.tenant_id = $1 AND b.status = 'VACANT'`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as c FROM encounters WHERE tenant_id = $1 AND status = 'ACTIVE'`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as c FROM lab_orders WHERE tenant_id = $1 AND status IN ('ORDERED','ACCEPTED')`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as c FROM bills WHERE tenant_id = $1 AND status != 'CLEARED'`,
        [tid]
      ),
    ]);
    const tenant = await pool.query('SELECT id, name, code, status FROM tenants WHERE id = $1', [tid]);
    res.json({
      hospital: tenant.rows[0],
      vacantBeds: vacant.rows[0].c,
      activeEncounters: active.rows[0].c,
      pendingLabs: labs.rows[0].c,
      unpaidBills: unpaid.rows[0].c,
    });
  })
);

module.exports = router;
