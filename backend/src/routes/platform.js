const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireSuperadmin } = require('../middleware/auth');
const { createInvite, ROLES } = require('../services/authService');
const { auditLog } = require('../utils/audit');
const config = require('../config');

const router = express.Router();

router.use(requireAuth, requireSuperadmin);

router.get(
  '/dashboard',
  asyncHandler(async (_req, res) => {
    const [hospitals, users, activeEnc] = await Promise.all([
      pool.query(`SELECT status, COUNT(*)::int as count FROM tenants GROUP BY status`),
      pool.query(`SELECT COUNT(*)::int as count FROM users`),
      pool.query(`SELECT COUNT(*)::int as count FROM encounters WHERE status = 'ACTIVE'`),
    ]);
    res.json({
      hospitals: hospitals.rows,
      users: users.rows[0].count,
      activeEncounters: activeEnc.rows[0].count,
    });
  })
);

router.get(
  '/hospitals',
  asyncHandler(async (req, res) => {
    const q = req.query.q ? `%${req.query.q}%` : '%';
    const rows = await pool.query(
      `SELECT t.*,
        (SELECT COUNT(*)::int FROM user_tenant_roles utr WHERE utr.tenant_id = t.id AND utr.status = 'active') as staff_count,
        (SELECT COUNT(*)::int FROM patients p WHERE p.tenant_id = t.id) as patient_count
       FROM tenants t
       WHERE t.name ILIKE $1 OR t.code ILIKE $1
       ORDER BY t.created_at DESC`,
      [q]
    );
    res.json(rows.rows);
  })
);

router.post(
  '/hospitals',
  asyncHandler(async (req, res) => {
    const { name, code, license_number, admin_email, admin_name, status } = req.body;
    if (!name || !code || !admin_email) {
      return res.status(400).json({ error: 'name, code, and admin_email are required' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const tenantRes = await client.query(
        `INSERT INTO tenants (name, code, license_number, status, config)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [
          name,
          code.toUpperCase(),
          license_number || null,
          status || 'trial',
          JSON.stringify({
            modules: { reception: true, wards: true, doctor: true, lab: true, billing: true },
            mfa_policy: { enforce_admins: true, enforce_clinical: false },
            allowed_sso_domains: [],
          }),
        ]
      );
      const tenant = tenantRes.rows[0];
      const invite = await createInvite({
        email: admin_email,
        tenantId: tenant.id,
        role: 'hospital_admin',
        invitedBy: req.userId,
      });
      await client.query('COMMIT');
      await auditLog(
        req.userId,
        'CREATE_HOSPITAL',
        'PLATFORM',
        { tenantId: tenant.id, code: tenant.code, admin_email },
        req,
        tenant.id
      );
      res.status(201).json({
        hospital: tenant,
        invite: {
          email: admin_email,
          inviteUrl: `${config.appUrl}/accept-invite?token=${invite.token}`,
          expiresAt: invite.expiresAt,
          adminName: admin_name || null,
        },
      });
    } catch (e) {
      await client.query('ROLLBACK');
      if (e.code === '23505') return res.status(409).json({ error: 'Hospital code already exists' });
      throw e;
    } finally {
      client.release();
    }
  })
);

router.get(
  '/hospitals/:id',
  asyncHandler(async (req, res) => {
    const t = await pool.query('SELECT * FROM tenants WHERE id = $1', [req.params.id]);
    if (!t.rows.length) return res.status(404).json({ error: 'Not found' });
    const staff = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.status, utr.role, utr.status as membership_status
       FROM user_tenant_roles utr
       JOIN users u ON u.id = utr.user_id
       WHERE utr.tenant_id = $1
       ORDER BY u.full_name`,
      [req.params.id]
    );
    res.json({ hospital: t.rows[0], staff: staff.rows });
  })
);

router.patch(
  '/hospitals/:id',
  asyncHandler(async (req, res) => {
    const { name, license_number, status, config } = req.body;
    const updated = await pool.query(
      `UPDATE tenants SET
         name = COALESCE($1, name),
         license_number = COALESCE($2, license_number),
         status = COALESCE($3, status),
         config = COALESCE($4, config),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 RETURNING *`,
      [
        name || null,
        license_number || null,
        status || null,
        config ? JSON.stringify(config) : null,
        req.params.id,
      ]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Not found' });
    await auditLog(
      req.userId,
      'UPDATE_HOSPITAL',
      'PLATFORM',
      { tenantId: req.params.id, status, name },
      req,
      req.params.id
    );
    res.json(updated.rows[0]);
  })
);

router.post(
  '/hospitals/:id/suspend',
  asyncHandler(async (req, res) => {
    const reason = req.body.reason || 'Suspended by platform';
    const updated = await pool.query(
      `UPDATE tenants SET status = 'suspended', updated_at = CURRENT_TIMESTAMP,
         config = config || jsonb_build_object('suspend_reason', $2::text)
       WHERE id = $1 RETURNING *`,
      [req.params.id, reason]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Not found' });
    await auditLog(req.userId, 'SUSPEND_HOSPITAL', 'PLATFORM', { reason }, req, req.params.id);
    res.json(updated.rows[0]);
  })
);

router.post(
  '/hospitals/:id/activate',
  asyncHandler(async (req, res) => {
    const updated = await pool.query(
      `UPDATE tenants SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Not found' });
    await auditLog(req.userId, 'ACTIVATE_HOSPITAL', 'PLATFORM', {}, req, req.params.id);
    res.json(updated.rows[0]);
  })
);

router.post(
  '/hospitals/:id/invites',
  asyncHandler(async (req, res) => {
    const { email, role } = req.body;
    if (!email || !role || !ROLES.includes(role)) {
      return res.status(400).json({ error: 'Valid email and role required' });
    }
    const invite = await createInvite({
      email,
      tenantId: req.params.id,
      role,
      invitedBy: req.userId,
    });
    await auditLog(
      req.userId,
      'INVITE_STAFF',
      'PLATFORM',
      { email, role },
      req,
      req.params.id
    );
    res.status(201).json({
      email,
      role,
      inviteUrl: `${config.appUrl}/accept-invite?token=${invite.token}`,
      expiresAt: invite.expiresAt,
    });
  })
);

router.get(
  '/audit',
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT a.*, u.email as user_email, t.name as tenant_name
       FROM audit_trails a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN tenants t ON t.id = a.tenant_id
       WHERE a.module = 'PLATFORM' OR a.action ILIKE '%HOSPITAL%'
       ORDER BY a.timestamp DESC LIMIT 100`
    );
    res.json(rows.rows);
  })
);

router.get('/roles', (_req, res) => res.json(ROLES));

module.exports = router;
