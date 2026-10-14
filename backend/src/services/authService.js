const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { generateSecret, generateURI, verifySync } = require('otplib');
const QRCode = require('qrcode');
const { pool } = require('../db');
const config = require('../config');
const { encrypt, decrypt, sha256, randomToken } = require('../utils/crypto');
const {
  setSession,
  getSession,
  deleteSession,
  listUserSessions,
  incrLoginFail,
  clearLoginFail,
  getLoginFail,
} = require('../redis');
const { auditLog } = require('../utils/audit');

const ROLES = [
  'hospital_admin',
  'reception',
  'doctor',
  'nurse',
  'lab',
  'billing',
  'pharmacy',
];

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function verifyPassword(password, hash) {
  if (!hash) return false;
  return bcrypt.compare(password, hash);
}

function signAccessToken(payload) {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: config.jwtAccessTtl });
}

function verifyAccessToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

async function getMemberships(userId) {
  const res = await pool.query(
    `SELECT utr.tenant_id, utr.role, utr.status, t.name as tenant_name, t.code as tenant_code, t.status as tenant_status
     FROM user_tenant_roles utr
     JOIN tenants t ON t.id = utr.tenant_id
     WHERE utr.user_id = $1 AND utr.status = 'active'`,
    [userId]
  );
  return res.rows;
}

async function buildAccessClaims(user, opts = {}) {
  const memberships = await getMemberships(user.id);
  const tenantId = opts.tenantId || null;
  let roles = [];
  if (tenantId) {
    roles = memberships.filter((m) => m.tenant_id === tenantId).map((m) => m.role);
  }
  return {
    sub: user.id,
    email: user.email,
    name: user.full_name,
    is_superadmin: !!user.is_superadmin,
    tenant_id: tenantId,
    roles,
    mfa_ok: !!opts.mfaOk,
    memberships: memberships.map((m) => ({
      tenantId: m.tenant_id,
      tenantName: m.tenant_name,
      tenantCode: m.tenant_code,
      role: m.role,
      tenantStatus: m.tenant_status,
    })),
  };
}

async function issueTokens(user, req, opts = {}) {
  const sessionId = randomToken(24);
  const claims = await buildAccessClaims(user, opts);
  const accessToken = signAccessToken(claims);
  await setSession(sessionId, {
    userId: user.id,
    email: user.email,
    createdAt: new Date().toISOString(),
    userAgent: req.headers['user-agent'] || '',
    ip: req.ip,
  });
  return { accessToken, refreshToken: sessionId, claims };
}

function setRefreshCookie(res, refreshToken) {
  res.cookie('indhms_refresh', refreshToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    maxAge: config.refreshTtlSeconds * 1000,
    path: '/api/auth',
  });
}

function clearRefreshCookie(res) {
  res.clearCookie('indhms_refresh', {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth',
  });
}

async function loginWithPassword(email, password, req) {
  const fails = await getLoginFail(email);
  if (fails >= 8) {
    const err = new Error('Too many failed login attempts. Try again later.');
    err.status = 429;
    throw err;
  }

  const userRes = await pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
  if (userRes.rows.length === 0) {
    await incrLoginFail(email);
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }
  const user = userRes.rows[0];
  if (user.status !== 'active') {
    const err = new Error('Account is disabled');
    err.status = 403;
    throw err;
  }
  const ok = await verifyPassword(password, user.password_hash);
  if (!ok) {
    await incrLoginFail(email);
    const err = new Error('Invalid email or password');
    err.status = 401;
    throw err;
  }
  await clearLoginFail(email);

  const enforceAdmins = config.mfaEnforceAdmins;
  const isAdminRole =
    user.is_superadmin ||
    (
      await pool.query(
        `SELECT 1 FROM user_tenant_roles WHERE user_id = $1 AND role = 'hospital_admin' AND status = 'active' LIMIT 1`,
        [user.id]
      )
    ).rows.length > 0;

  const requiresMfa = user.mfa_enabled || (enforceAdmins && isAdminRole);

  if (requiresMfa && user.mfa_enabled) {
    const pending = randomToken(16);
    await setSession(`mfa:${pending}`, { userId: user.id }, 300);
    return { mfaRequired: true, mfaToken: pending };
  }

  if (requiresMfa && !user.mfa_enabled) {
    const pending = randomToken(16);
    await setSession(`mfa_setup:${pending}`, { userId: user.id }, 600);
    return { mfaSetupRequired: true, mfaSetupToken: pending };
  }

  await pool.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);
  await auditLog(user.id, 'LOGIN', 'AUTH', { method: 'password' }, req);
  return issueTokens(user, req, { mfaOk: true });
}

/** TOTP check that never throws on malformed input (allows ±1 step for clock drift). */
function totpValid(code, secret) {
  if (!/^\d{6}$/.test(code) || !secret) return false;
  try {
    return verifySync({ token: code, secret, epochTolerance: 30 }).valid;
  } catch {
    return false;
  }
}

async function completeMfa(mfaToken, code, req) {
  const sess = await getSession(`mfa:${mfaToken}`);
  if (!sess) {
    const err = new Error('MFA session expired');
    err.status = 401;
    throw err;
  }
  const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [sess.userId]);
  if (!userRes.rows.length) {
    const err = new Error('User not found');
    err.status = 404;
    throw err;
  }
  const user = userRes.rows[0];
  const secret = decrypt(user.mfa_secret_enc);
  const clean = String(code || '').replace(/[\s-]/g, '');
  // 6 digits = authenticator app code; anything else is checked as a one-time backup code.
  const valid = totpValid(clean, secret);
  let usedBackup = false;
  if (!valid) {
    const backups = user.mfa_backup_codes || [];
    const idx = clean ? backups.findIndex((h) => h === sha256(clean) || h === sha256(clean.toLowerCase())) : -1;
    if (idx === -1) {
      const attempts = (sess.attempts || 0) + 1;
      if (attempts >= 5) await deleteSession(`mfa:${mfaToken}`);
      else await setSession(`mfa:${mfaToken}`, { ...sess, attempts }, 300);
      await auditLog(user.id, 'LOGIN_MFA_FAILED', 'AUTH', { attempts }, req);
      const err = new Error(attempts >= 5 ? 'Too many wrong codes. Sign in again.' : 'Invalid MFA code');
      err.status = 401;
      throw err;
    }
    backups.splice(idx, 1);
    await pool.query('UPDATE users SET mfa_backup_codes = $1 WHERE id = $2', [
      JSON.stringify(backups),
      user.id,
    ]);
    usedBackup = true;
  }
  await deleteSession(`mfa:${mfaToken}`);
  await pool.query('UPDATE users SET last_login_at = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);
  await auditLog(user.id, 'LOGIN_MFA', 'AUTH', { usedBackup }, req);
  return issueTokens(user, req, { mfaOk: true });
}

async function setupMfaStart(userId) {
  const secret = generateSecret();
  const userRes = await pool.query('SELECT email, full_name FROM users WHERE id = $1', [userId]);
  const email = userRes.rows[0].email;
  const otpauth = generateURI({ issuer: 'IndHMS', label: email, secret });
  const qrDataUrl = await QRCode.toDataURL(otpauth);
  return { secret, qrDataUrl, otpauth };
}

async function setupMfaConfirm(userId, secret, code) {
  if (!secret || !totpValid(String(code || '').replace(/[\s-]/g, ''), secret)) {
    const err = new Error('Invalid MFA code');
    err.status = 400;
    throw err;
  }
  const backups = Array.from({ length: 8 }, () => randomToken(4));
  const hashed = backups.map((c) => sha256(c));
  await pool.query(
    `UPDATE users SET mfa_enabled = TRUE, mfa_secret_enc = $1, mfa_backup_codes = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
    [encrypt(secret), JSON.stringify(hashed), userId]
  );
  return { backupCodes: backups };
}

async function refreshSession(refreshToken, req) {
  const sess = await getSession(refreshToken);
  if (!sess) {
    const err = new Error('Session expired');
    err.status = 401;
    throw err;
  }
  const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [sess.userId]);
  if (!userRes.rows.length || userRes.rows[0].status !== 'active') {
    await deleteSession(refreshToken);
    const err = new Error('User inactive');
    err.status = 401;
    throw err;
  }
  await deleteSession(refreshToken);
  return issueTokens(userRes.rows[0], req, { mfaOk: true, tenantId: null });
}

async function logout(refreshToken) {
  if (refreshToken) await deleteSession(refreshToken);
}

async function createInvite({ email, tenantId, role, isSuperadmin, invitedBy, expiresHours = 72 }) {
  const token = randomToken(24);
  const expires = new Date(Date.now() + expiresHours * 3600 * 1000);
  await pool.query(
    `INSERT INTO invites (email, tenant_id, role, token_hash, is_superadmin, expires_at, invited_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      email.toLowerCase(),
      tenantId || null,
      role || 'hospital_admin',
      sha256(token),
      !!isSuperadmin,
      expires,
      invitedBy || null,
    ]
  );
  return { token, expiresAt: expires };
}

async function acceptInvite({ token, password, fullName }) {
  const invRes = await pool.query(
    `SELECT * FROM invites WHERE token_hash = $1 AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [sha256(token)]
  );
  if (!invRes.rows.length) {
    const err = new Error('Invite invalid or expired');
    err.status = 400;
    throw err;
  }
  const invite = invRes.rows[0];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let userRes = await client.query('SELECT * FROM users WHERE lower(email) = lower($1)', [
      invite.email,
    ]);
    let userId;
    if (userRes.rows.length) {
      userId = userRes.rows[0].id;
      if (password) {
        await client.query('UPDATE users SET password_hash = $1, full_name = COALESCE($2, full_name) WHERE id = $3', [
          await hashPassword(password),
          fullName || null,
          userId,
        ]);
      }
      if (invite.is_superadmin) {
        await client.query('UPDATE users SET is_superadmin = TRUE WHERE id = $1', [userId]);
      }
    } else {
      if (!password) {
        const err = new Error('Password required for new accounts');
        err.status = 400;
        throw err;
      }
      const created = await client.query(
        `INSERT INTO users (email, password_hash, full_name, is_superadmin)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [
          invite.email.toLowerCase(),
          await hashPassword(password),
          fullName || invite.email.split('@')[0],
          invite.is_superadmin,
        ]
      );
      userId = created.rows[0].id;
    }

    if (invite.tenant_id) {
      await client.query(
        `INSERT INTO user_tenant_roles (user_id, tenant_id, role, status, invited_by, accepted_at)
         VALUES ($1, $2, $3, 'active', $4, CURRENT_TIMESTAMP)
         ON CONFLICT (user_id, tenant_id, role) DO UPDATE SET status = 'active', accepted_at = CURRENT_TIMESTAMP`,
        [userId, invite.tenant_id, invite.role, invite.invited_by]
      );
    }

    await client.query('UPDATE invites SET used_at = CURRENT_TIMESTAMP WHERE id = $1', [invite.id]);
    await client.query('COMMIT');
    return { userId, email: invite.email, tenantId: invite.tenant_id, role: invite.role };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function requestPasswordReset(email) {
  const userRes = await pool.query('SELECT id FROM users WHERE lower(email) = lower($1)', [email]);
  if (!userRes.rows.length) return null;
  const token = randomToken(24);
  await pool.query(
    `INSERT INTO password_resets (user_id, token_hash, expires_at)
     VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 hour')`,
    [userRes.rows[0].id, sha256(token)]
  );
  return { token, userId: userRes.rows[0].id };
}

async function resetPassword(token, newPassword) {
  const res = await pool.query(
    `SELECT * FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [sha256(token)]
  );
  if (!res.rows.length) {
    const err = new Error('Reset token invalid or expired');
    err.status = 400;
    throw err;
  }
  const row = res.rows[0];
  await pool.query('UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [
    await hashPassword(newPassword),
    row.user_id,
  ]);
  await pool.query('UPDATE password_resets SET used_at = CURRENT_TIMESTAMP WHERE id = $1', [row.id]);
  return row.user_id;
}

async function findOrProvisionSsoUser(email, fullName, provider) {
  let userRes = await pool.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
  if (userRes.rows.length) {
    return userRes.rows[0];
  }

  const inviteRes = await pool.query(
    `SELECT * FROM invites WHERE lower(email) = lower($1) AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
     ORDER BY created_at DESC LIMIT 1`,
    [email]
  );
  if (!inviteRes.rows.length) {
    // Domain auto-provision: check tenants whose config.allowed_sso_domains includes domain
    const domain = email.split('@')[1]?.toLowerCase();
    const tenants = await pool.query(
      `SELECT id FROM tenants WHERE status = 'active' AND config ? 'allowed_sso_domains'
       AND EXISTS (
         SELECT 1 FROM jsonb_array_elements_text(config->'allowed_sso_domains') d WHERE lower(d) = $1
       ) LIMIT 1`,
      [domain]
    );
    if (!tenants.rows.length) {
      const err = new Error('No invitation found for this SSO account');
      err.status = 403;
      throw err;
    }
    const created = await pool.query(
      `INSERT INTO users (email, full_name, status) VALUES ($1, $2, 'active') RETURNING *`,
      [email.toLowerCase(), fullName || email]
    );
    await pool.query(
      `INSERT INTO user_tenant_roles (user_id, tenant_id, role, status, accepted_at)
       VALUES ($1, $2, 'reception', 'active', CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [created.rows[0].id, tenants.rows[0].id]
    );
    return created.rows[0];
  }

  const invite = inviteRes.rows[0];
  const created = await pool.query(
    `INSERT INTO users (email, full_name, is_superadmin, status)
     VALUES ($1, $2, $3, 'active') RETURNING *`,
    [email.toLowerCase(), fullName || email, invite.is_superadmin]
  );
  const user = created.rows[0];
  if (invite.tenant_id) {
    await pool.query(
      `INSERT INTO user_tenant_roles (user_id, tenant_id, role, status, invited_by, accepted_at)
       VALUES ($1, $2, $3, 'active', $4, CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [user.id, invite.tenant_id, invite.role, invite.invited_by]
    );
  }
  await pool.query('UPDATE invites SET used_at = CURRENT_TIMESTAMP WHERE id = $1', [invite.id]);
  await auditLog(user.id, 'SSO_PROVISION', 'AUTH', { provider }, null);
  return user;
}

module.exports = {
  ROLES,
  hashPassword,
  verifyPassword,
  signAccessToken,
  verifyAccessToken,
  getMemberships,
  buildAccessClaims,
  issueTokens,
  setRefreshCookie,
  clearRefreshCookie,
  loginWithPassword,
  completeMfa,
  setupMfaStart,
  setupMfaConfirm,
  refreshSession,
  logout,
  createInvite,
  acceptInvite,
  requestPasswordReset,
  resetPassword,
  findOrProvisionSsoUser,
  listUserSessions,
  deleteSession,
  getSession,
};
