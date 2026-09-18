const express = require('express');
const rateLimit = require('express-rate-limit');
const { asyncHandler } = require('../middleware/error');
const { requireAuth } = require('../middleware/auth');
const { pool } = require('../db');
const { getSession, deleteSession } = require('../redis');
const {
  loginWithPassword,
  completeMfa,
  setupMfaStart,
  setupMfaConfirm,
  refreshSession,
  logout,
  acceptInvite,
  requestPasswordReset,
  resetPassword,
  setRefreshCookie,
  clearRefreshCookie,
  issueTokens,
  findOrProvisionSsoUser,
  listUserSessions,
  getMemberships,
} = require('../services/authService');
const { startOidc, handleOidcCallback, ssoConfigured } = require('../services/oidc');
const { auditLog } = require('../utils/audit');
const config = require('../config');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Try again later.' },
});

router.get('/providers', (_req, res) => {
  res.json(ssoConfigured());
});

router.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
    const result = await loginWithPassword(email, password, req);
    if (result.mfaRequired) {
      return res.json({ mfaRequired: true, mfaToken: result.mfaToken });
    }
    if (result.mfaSetupRequired) {
      return res.json({ mfaSetupRequired: true, mfaSetupToken: result.mfaSetupToken });
    }
    setRefreshCookie(res, result.refreshToken);
    res.json({ accessToken: result.accessToken, user: result.claims });
  })
);

router.post(
  '/mfa/verify',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { mfaToken, code } = req.body;
    const result = await completeMfa(mfaToken, code, req);
    setRefreshCookie(res, result.refreshToken);
    res.json({ accessToken: result.accessToken, user: result.claims });
  })
);

router.post(
  '/mfa/setup/start',
  asyncHandler(async (req, res) => {
    const { mfaSetupToken } = req.body;
    let userId = req.userId;
    if (mfaSetupToken) {
      const sess = await getSession(`mfa_setup:${mfaSetupToken}`);
      if (!sess) return res.status(401).json({ error: 'Setup session expired' });
      userId = sess.userId;
    } else if (!userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const data = await setupMfaStart(userId);
    // Do not return raw secret alone without binding — return for enrollment UI
    res.json({ secret: data.secret, qrDataUrl: data.qrDataUrl });
  })
);

router.post(
  '/mfa/setup/confirm',
  asyncHandler(async (req, res) => {
    const { mfaSetupToken, secret, code } = req.body;
    let userId = null;
    if (mfaSetupToken) {
      const sess = await getSession(`mfa_setup:${mfaSetupToken}`);
      if (!sess) return res.status(401).json({ error: 'Setup session expired' });
      userId = sess.userId;
    } else {
      const header = req.headers.authorization || '';
      if (!header.startsWith('Bearer ')) return res.status(401).json({ error: 'Auth required' });
      const { verifyAccessToken } = require('../services/authService');
      userId = verifyAccessToken(header.slice(7)).sub;
    }
    const result = await setupMfaConfirm(userId, secret, code);
    if (mfaSetupToken) await deleteSession(`mfa_setup:${mfaSetupToken}`);
    const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
    const tokens = await issueTokens(userRes.rows[0], req, { mfaOk: true });
    setRefreshCookie(res, tokens.refreshToken);
    await auditLog(userId, 'MFA_ENABLED', 'AUTH', {}, req);
    res.json({
      backupCodes: result.backupCodes,
      accessToken: tokens.accessToken,
      user: tokens.claims,
    });
  })
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const refreshToken = req.cookies?.indhms_refresh;
    if (!refreshToken) return res.status(401).json({ error: 'No refresh session' });
    const result = await refreshSession(refreshToken, req);
    setRefreshCookie(res, result.refreshToken);
    res.json({ accessToken: result.accessToken, user: result.claims });
  })
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    await logout(req.cookies?.indhms_refresh);
    clearRefreshCookie(res);
    res.json({ ok: true });
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userRes = await pool.query(
      `SELECT id, email, full_name, phone, status, is_superadmin, mfa_enabled, last_login_at
       FROM users WHERE id = $1`,
      [req.userId]
    );
    if (!userRes.rows.length) return res.status(404).json({ error: 'User not found' });
    const memberships = await getMemberships(req.userId);
    res.json({ user: userRes.rows[0], memberships });
  })
);

router.post(
  '/accept-invite',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token, password, fullName } = req.body;
    const result = await acceptInvite({ token, password, fullName });
    res.json({ message: 'Invite accepted', ...result });
  })
);

router.post(
  '/forgot-password',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email } = req.body;
    const reset = await requestPasswordReset(email);
    // Never reveal whether the account exists, and never return raw tokens in production.
    const payload = { message: 'If the account exists, a reset link was sent.' };
    if (config.nodeEnv !== 'production' && reset) {
      payload.resetToken = reset.token;
      payload.resetUrl = `${config.appUrl}/reset-password?token=${reset.token}`;
    }
    res.json(payload);
  })
);

router.post(
  '/reset-password',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { token, password } = req.body;
    if (!token || !password || password.length < 10) {
      return res.status(400).json({ error: 'Valid token and password (min 10 chars) required' });
    }
    await resetPassword(token, password);
    res.json({ message: 'Password updated' });
  })
);

router.get(
  '/oidc/:provider/start',
  authLimiter,
  asyncHandler(async (req, res) => {
    const url = await startOidc(req.params.provider);
    res.json({ url });
  })
);

router.get(
  '/oidc/callback',
  asyncHandler(async (req, res) => {
    const profile = await handleOidcCallback(req.query);
    const user = await findOrProvisionSsoUser(profile.email, profile.fullName, profile.provider);
    if (user.status !== 'active') {
      return res.redirect(`${config.appUrl}/login?error=disabled`);
    }
    const tokens = await issueTokens(user, req, { mfaOk: true });
    setRefreshCookie(res, tokens.refreshToken);
    await auditLog(user.id, 'LOGIN_SSO', 'AUTH', { provider: profile.provider }, req);
    const redirect = `${config.appUrl}/auth/callback#access_token=${encodeURIComponent(tokens.accessToken)}`;
    res.redirect(redirect);
  })
);

router.get(
  '/sessions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const sessions = await listUserSessions(req.userId);
    res.json({ sessions });
  })
);

router.delete(
  '/sessions/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const sessions = await listUserSessions(req.userId);
    if (!sessions.find((s) => s.id === req.params.id)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    await deleteSession(req.params.id);
    res.json({ ok: true });
  })
);

module.exports = router;
