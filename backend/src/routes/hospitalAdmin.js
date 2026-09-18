const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { createInvite, ROLES } = require('../services/authService');
const { auditLog } = require('../utils/audit');
const config = require('../config');
const { getTariffMap, ensureTariffs, DEFAULT_TARIFFS } = require('../services/tariffs');
const { listDepartments, listSpecialties, assertDepartment, assertSpecialty } = require('../services/taxonomy');
const { randomUUID } = require('crypto');
const path = require('path');
const multer = require('multer');
const { saveLabFile, deleteStoredFile } = require('../utils/objectStorage');

const router = express.Router();

router.use(requireAuth, requireTenant, requireRoles('hospital_admin'));

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.mimetype)) {
      return cb(new Error('Logo must be a JPEG, PNG, WebP, or GIF image.'));
    }
    cb(null, true);
  },
}).single('logo');

router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    const tid = req.tenantId;
    const [beds, enc, labs, bills, staff] = await Promise.all([
      pool.query(
        `SELECT b.status, COUNT(*)::int as count FROM beds b
         JOIN wards w ON w.id = b.ward_id WHERE w.tenant_id = $1 GROUP BY b.status`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as count FROM encounters WHERE tenant_id = $1 AND status = 'ACTIVE'`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as count FROM lab_orders WHERE tenant_id = $1 AND status IN ('ORDERED','ACCEPTED')`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as count FROM bills WHERE tenant_id = $1 AND status != 'CLEARED'`,
        [tid]
      ),
      pool.query(
        `SELECT COUNT(*)::int as count FROM user_tenant_roles WHERE tenant_id = $1 AND status = 'active'`,
        [tid]
      ),
    ]);
    res.json({
      beds: beds.rows,
      activeEncounters: enc.rows[0].count,
      pendingLabs: labs.rows[0].count,
      openBills: bills.rows[0].count,
      staff: staff.rows[0].count,
    });
  })
);

router.get(
  '/staff',
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.phone, u.status as user_status, u.mfa_enabled,
              utr.id as membership_id, utr.role, utr.status as membership_status, utr.accepted_at
       FROM user_tenant_roles utr
       JOIN users u ON u.id = utr.user_id
       WHERE utr.tenant_id = $1
       ORDER BY u.full_name`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

router.post(
  '/staff/invite',
  asyncHandler(async (req, res) => {
    const { email, role } = req.body;
    if (!email || !ROLES.includes(role)) {
      return res.status(400).json({ error: 'Valid email and role required' });
    }
    const invite = await createInvite({
      email,
      tenantId: req.tenantId,
      role,
      invitedBy: req.userId,
    });
    await auditLog(req.userId, 'INVITE_STAFF', 'HOSPITAL_ADMIN', { email, role }, req);
    res.status(201).json({
      email,
      role,
      inviteUrl: `${config.appUrl}/accept-invite?token=${invite.token}`,
      expiresAt: invite.expiresAt,
    });
  })
);

router.patch(
  '/staff/:membershipId',
  asyncHandler(async (req, res) => {
    const { role, status } = req.body;
    const updated = await pool.query(
      `UPDATE user_tenant_roles SET
         role = COALESCE($1, role),
         status = COALESCE($2, status)
       WHERE id = $3 AND tenant_id = $4 RETURNING *`,
      [role || null, status || null, req.params.membershipId, req.tenantId]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Membership not found' });
    await auditLog(
      req.userId,
      'UPDATE_STAFF',
      'HOSPITAL_ADMIN',
      { membershipId: req.params.membershipId, role, status },
      req
    );
    res.json(updated.rows[0]);
  })
);

router.get(
  '/settings',
  asyncHandler(async (req, res) => {
    const t = await pool.query('SELECT id, name, code, license_number, status, config FROM tenants WHERE id = $1', [
      req.tenantId,
    ]);
    res.json(t.rows[0]);
  })
);

router.patch(
  '/settings',
  asyncHandler(async (req, res) => {
    const { config: cfg, license_number } = req.body;
    let nextConfig = null;
    if (cfg && typeof cfg === 'object') {
      const cur = await pool.query(`SELECT config FROM tenants WHERE id = $1`, [req.tenantId]);
      nextConfig = { ...(cur.rows[0]?.config || {}), ...cfg };
    }
    const updated = await pool.query(
      `UPDATE tenants SET
         config = COALESCE($1, config),
         license_number = COALESCE($2, license_number),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 RETURNING id, name, code, license_number, status, config`,
      [nextConfig ? JSON.stringify(nextConfig) : null, license_number || null, req.tenantId]
    );
    await auditLog(req.userId, 'UPDATE_SETTINGS', 'HOSPITAL_ADMIN', { license_number }, req);
    res.json(updated.rows[0]);
  })
);

router.post(
  '/settings/logo',
  (req, res, next) => {
    logoUpload(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
      next();
    });
  },
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose a logo image to upload.' });
    const cur = await pool.query(`SELECT config FROM tenants WHERE id = $1`, [req.tenantId]);
    const config = { ...(cur.rows[0]?.config || {}) };
    if (config.logo_path) {
      try {
        await deleteStoredFile(config.logo_path);
      } catch {
        /* ignore */
      }
    }
    const ext = path.extname(req.file.originalname || '').slice(0, 12) || '.png';
    const objectKey = `branding/${req.tenantId}/logo-${randomUUID()}${ext}`;
    const storedPath = await saveLabFile({
      objectKey,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname,
    });
    config.logo_path = storedPath;
    const updated = await pool.query(
      `UPDATE tenants SET config = $1::jsonb, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 RETURNING id, name, code, license_number, status, config`,
      [JSON.stringify(config), req.tenantId]
    );
    await auditLog(req.userId, 'UPDATE_HOSPITAL_LOGO', 'HOSPITAL_ADMIN', {}, req);
    res.json(updated.rows[0]);
  })
);

router.delete(
  '/settings/logo',
  asyncHandler(async (req, res) => {
    const cur = await pool.query(`SELECT config FROM tenants WHERE id = $1`, [req.tenantId]);
    const config = { ...(cur.rows[0]?.config || {}) };
    if (config.logo_path) {
      try {
        await deleteStoredFile(config.logo_path);
      } catch {
        /* ignore */
      }
    }
    delete config.logo_path;
    const updated = await pool.query(
      `UPDATE tenants SET config = $1::jsonb, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 RETURNING id, name, code, license_number, status, config`,
      [JSON.stringify(config), req.tenantId]
    );
    res.json(updated.rows[0]);
  })
);

router.get('/roles', (_req, res) => res.json(ROLES));

router.get(
  '/tariffs',
  asyncHandler(async (req, res) => {
    const map = await getTariffMap(req.tenantId);
    res.json({
      tariffs: map,
      labels: {
        lab_default: 'Default lab test (INR) when item has no price',
        prescription_base: 'Prescription writing / pharmacy base fee (INR)',
        medicine_default: 'Default medicine unit price (INR)',
        equipment_default: 'Default equipment / consumable price (INR)',
        opd_consult: 'Default OPD consultation fee (INR)',
        service_default: 'Default OPD service / procedure fee (INR)',
        bed_day_GENERAL: 'General ward — per bed day (INR)',
        bed_day_ICU: 'ICU — per bed day (INR)',
        bed_day_EMERGENCY: 'Emergency — per bed day (INR)',
        bed_day_OT_RECOVERY: 'OT recovery — per bed day (INR)',
        bed_day_DEFAULT: 'Fallback bed day rate (INR)',
      },
      defaults: DEFAULT_TARIFFS,
    });
  })
);

router.put(
  '/tariffs',
  asyncHandler(async (req, res) => {
    const body = req.body?.tariffs || req.body || {};
    await ensureTariffs(req.tenantId);
    for (const [key, amount] of Object.entries(body)) {
      const n = Number(amount);
      if (Number.isNaN(n) || n < 0) continue;
      await pool.query(
        `INSERT INTO billing_tariffs (tenant_id, tariff_key, amount)
         VALUES ($1, $2, $3)
         ON CONFLICT (tenant_id, tariff_key)
         DO UPDATE SET amount = EXCLUDED.amount, updated_at = CURRENT_TIMESTAMP`,
        [req.tenantId, key, n]
      );
    }
    await auditLog(req.userId, 'UPDATE_TARIFFS', 'BILLING', { keys: Object.keys(body) }, req);
    res.json({ tariffs: await getTariffMap(req.tenantId) });
  })
);

router.get(
  '/taxonomy',
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      const [departments, specialties] = await Promise.all([
        listDepartments(client, req.tenantId, { includeInactive: true }),
        listSpecialties(client, req.tenantId, { includeInactive: true }),
      ]);
      res.json({ departments, specialties });
    } finally {
      client.release();
    }
  })
);

router.post(
  '/taxonomy/departments',
  asyncHandler(async (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const displayOrder = Number(req.body?.display_order || 0);
    if (!code || !name) return res.status(400).json({ error: 'Department code and name are required.' });
    const row = await pool.query(
      `INSERT INTO hospital_departments (tenant_id, code, name, display_order, is_active)
       VALUES ($1::uuid, $2::varchar, $3::varchar, $4::int, TRUE)
       ON CONFLICT (tenant_id, code)
       DO UPDATE SET name = EXCLUDED.name, display_order = EXCLUDED.display_order, is_active = TRUE, updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [req.tenantId, code, name, Number.isFinite(displayOrder) ? displayOrder : 0]
    );
    await auditLog(req.userId, 'DEPARTMENT_UPSERT', 'HOSPITAL_ADMIN', { department_id: row.rows[0].id }, req);
    res.status(201).json(row.rows[0]);
  })
);

router.patch(
  '/taxonomy/departments/:id',
  asyncHandler(async (req, res) => {
    const { name, code, display_order, is_active } = req.body || {};
    const row = await pool.query(
      `UPDATE hospital_departments
       SET name = COALESCE($3::varchar, name),
           code = COALESCE($4::varchar, code),
           display_order = COALESCE($5::int, display_order),
           is_active = COALESCE($6::boolean, is_active),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1::uuid AND tenant_id = $2::uuid
       RETURNING *`,
      [
        req.params.id,
        req.tenantId,
        name ? String(name).trim() : null,
        code ? String(code).trim().toUpperCase() : null,
        display_order != null ? Number(display_order) : null,
        typeof is_active === 'boolean' ? is_active : null,
      ]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Department not found.' });
    await auditLog(req.userId, 'DEPARTMENT_UPDATE', 'HOSPITAL_ADMIN', { department_id: req.params.id }, req);
    res.json(row.rows[0]);
  })
);

router.post(
  '/taxonomy/specialties',
  asyncHandler(async (req, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const departmentId = req.body?.department_id || null;
    const displayOrder = Number(req.body?.display_order || 0);
    if (!code || !name) return res.status(400).json({ error: 'Specialty code and name are required.' });
    const client = await pool.connect();
    try {
      if (departmentId) await assertDepartment(client, req.tenantId, departmentId);
      const row = await client.query(
        `INSERT INTO hospital_specialties (tenant_id, department_id, code, name, display_order, is_active)
         VALUES ($1::uuid, $2::uuid, $3::varchar, $4::varchar, $5::int, TRUE)
         ON CONFLICT (tenant_id, code)
         DO UPDATE SET department_id = EXCLUDED.department_id, name = EXCLUDED.name,
                       display_order = EXCLUDED.display_order, is_active = TRUE, updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [req.tenantId, departmentId, code, name, Number.isFinite(displayOrder) ? displayOrder : 0]
      );
      await auditLog(req.userId, 'SPECIALTY_UPSERT', 'HOSPITAL_ADMIN', { specialty_id: row.rows[0].id }, req);
      res.status(201).json(row.rows[0]);
    } finally {
      client.release();
    }
  })
);

router.patch(
  '/taxonomy/specialties/:id',
  asyncHandler(async (req, res) => {
    const { name, code, department_id, display_order, is_active } = req.body || {};
    const client = await pool.connect();
    try {
      if (department_id) await assertDepartment(client, req.tenantId, department_id);
      const row = await client.query(
        `UPDATE hospital_specialties
         SET name = COALESCE($3::varchar, name),
             code = COALESCE($4::varchar, code),
             department_id = COALESCE($5::uuid, department_id),
             display_order = COALESCE($6::int, display_order),
             is_active = COALESCE($7::boolean, is_active),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid AND tenant_id = $2::uuid
         RETURNING *`,
        [
          req.params.id,
          req.tenantId,
          name ? String(name).trim() : null,
          code ? String(code).trim().toUpperCase() : null,
          department_id || null,
          display_order != null ? Number(display_order) : null,
          typeof is_active === 'boolean' ? is_active : null,
        ]
      );
      if (!row.rows.length) return res.status(404).json({ error: 'Specialty not found.' });
      await auditLog(req.userId, 'SPECIALTY_UPDATE', 'HOSPITAL_ADMIN', { specialty_id: req.params.id }, req);
      res.json(row.rows[0]);
    } finally {
      client.release();
    }
  })
);

router.get(
  '/taxonomy/doctors',
  asyncHandler(async (req, res) => {
    const rows = await pool.query(
      `SELECT DISTINCT u.id, u.full_name, u.email
       FROM user_tenant_roles utr
       JOIN users u ON u.id = utr.user_id
       WHERE utr.tenant_id = $1::uuid
         AND utr.role = 'doctor'
         AND utr.status = 'active'
         AND u.status = 'active'
       ORDER BY u.full_name`,
      [req.tenantId]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/taxonomy/doctors/:doctorId/mappings',
  asyncHandler(async (req, res) => {
    const [departments, specialties] = await Promise.all([
      pool.query(
        `SELECT dd.department_id, dd.is_primary, d.name, d.code
         FROM doctor_departments dd
         JOIN hospital_departments d ON d.id = dd.department_id
         WHERE dd.tenant_id = $1::uuid AND dd.doctor_id = $2::uuid
         ORDER BY dd.is_primary DESC, d.display_order, d.name`,
        [req.tenantId, req.params.doctorId]
      ),
      pool.query(
        `SELECT ds.specialty_id, s.name, s.code, s.department_id
         FROM doctor_specialties ds
         JOIN hospital_specialties s ON s.id = ds.specialty_id
         WHERE ds.tenant_id = $1::uuid AND ds.doctor_id = $2::uuid
         ORDER BY s.display_order, s.name`,
        [req.tenantId, req.params.doctorId]
      ),
    ]);
    res.json({ departments: departments.rows, specialties: specialties.rows });
  })
);

router.put(
  '/taxonomy/doctors/:doctorId/mappings',
  asyncHandler(async (req, res) => {
    const doctorId = req.params.doctorId;
    const departmentIds = Array.isArray(req.body?.department_ids) ? req.body.department_ids : [];
    const specialtyIds = Array.isArray(req.body?.specialty_ids) ? req.body.specialty_ids : [];
    const primaryDepartmentId = req.body?.primary_department_id || null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const doc = await client.query(
        `SELECT 1 FROM user_tenant_roles
         WHERE tenant_id = $1::uuid AND user_id = $2::uuid
           AND role = 'doctor' AND status = 'active'`,
        [req.tenantId, doctorId]
      );
      if (!doc.rows.length) return res.status(400).json({ error: 'Doctor is not active for this hospital.' });

      await client.query(`DELETE FROM doctor_departments WHERE tenant_id = $1::uuid AND doctor_id = $2::uuid`, [
        req.tenantId,
        doctorId,
      ]);
      await client.query(`DELETE FROM doctor_specialties WHERE tenant_id = $1::uuid AND doctor_id = $2::uuid`, [
        req.tenantId,
        doctorId,
      ]);
      for (const departmentId of departmentIds) {
        await assertDepartment(client, req.tenantId, departmentId);
        await client.query(
          `INSERT INTO doctor_departments (tenant_id, doctor_id, department_id, is_primary)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4::boolean)
           ON CONFLICT (tenant_id, doctor_id, department_id)
           DO UPDATE SET is_primary = EXCLUDED.is_primary`,
          [req.tenantId, doctorId, departmentId, primaryDepartmentId ? String(primaryDepartmentId) === String(departmentId) : false]
        );
      }
      for (const specialtyId of specialtyIds) {
        await assertSpecialty(client, req.tenantId, specialtyId, null);
        await client.query(
          `INSERT INTO doctor_specialties (tenant_id, doctor_id, specialty_id)
           VALUES ($1::uuid, $2::uuid, $3::uuid)
           ON CONFLICT (tenant_id, doctor_id, specialty_id) DO NOTHING`,
          [req.tenantId, doctorId, specialtyId]
        );
      }
      await client.query('COMMIT');
      await auditLog(req.userId, 'DOCTOR_TAXONOMY_MAP', 'HOSPITAL_ADMIN', { doctor_id: doctorId }, req);
      res.json({ ok: true });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
