const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const abdm = require('../services/abdm');

const router = express.Router();

router.get(
  '/link',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'billing', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const link = await abdm.getLink(req.tenantId);
    const tenant = await pool
      .query('SELECT name, code FROM tenants WHERE id = $1', [req.tenantId])
      .then((r) => r.rows[0] || {});
    const payload = {
      intent: 'PROFILE_SHARE',
      hipId: link?.hip_id || '',
      facilityName: tenant.name || '',
      facilityCode: tenant.code || '',
      counterId: 'FRONT-DESK',
    };
    res.json({
      link: abdm.sanitizeLink(link),
      configured: abdm.isConfigured(link),
      hospital: { name: tenant.name || '', code: tenant.code || '' },
      patient_scan_payload: JSON.stringify(payload),
      bridge_url: link?.bridge_url || abdm.defaultBridgeUrl(),
      defaults: {
        environment: 'sandbox',
        bridgeUrl: abdm.defaultBridgeUrl(),
        sandboxHint: 'Use Client ID SBXID_… and secret from sandbox.abdm.gov.in',
      },
    });
  })
);

router.put(
  '/link',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const { environment, client_id, client_secret, hip_id, cm_id, enabled } = req.body || {};
    if (!client_id) return res.status(400).json({ error: 'ABDM Client ID is required' });
    const saved = await abdm.saveLink(req.tenantId, {
      environment,
      clientId: client_id,
      clientSecret: client_secret,
      hipId: hip_id,
      cmId: cm_id,
      enabled,
    });
    await auditLog(req.userId, 'ABDM_LINK_SAVED', 'ABDM', { client_id, environment: saved.environment }, req);
    res.json({ link: saved });
  })
);

router.post(
  '/link/test',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    try {
      const result = await abdm.testConnection(req.tenantId);
      res.json(result);
    } catch (e) {
      const status = e.status || 502;
      return res.status(status).json({
        error: e.code || 'ABDM_SESSION_FAILED',
        message: e.message,
        details: e.details || undefined,
      });
    }
  })
);

router.post(
  '/share',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    try {
      const profile = await abdm.shareProfile(req.tenantId, {
        shareToken: req.body?.share_token || req.body?.token,
        abhaId: req.body?.abha_id,
        qrPayload: req.body?.qr_payload,
      });
      res.json(profile);
    } catch (e) {
      const status = e.status || 502;
      return res.status(status).json({
        error: e.code || 'ABDM_SHARE_FAILED',
        message: e.message,
        details: e.details || undefined,
      });
    }
  })
);

function sendAbdmError(res, e, code) {
  const status = e.status || 502;
  return res.status(status).json({
    error: e.code || code,
    message: e.message,
    details: e.details || undefined,
  });
}

router.post(
  '/consent/request',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    try {
      const data = await abdm.requestConsent(req.tenantId, {
        abhaId: req.body?.abha_id,
        purpose: req.body?.purpose,
      });
      res.json(data);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_CONSENT_FAILED');
    }
  })
);

router.post(
  '/m1/enrol/otp',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    try {
      const data = await abdm.requestEnrolOtp(req.tenantId, {
        aadhaar: req.body?.aadhaar,
        consent: Boolean(req.body?.consent),
      });
      await auditLog(req.userId, 'ABDM_ENROL_OTP', 'ABDM', { step: 'otp_sent' }, req);
      res.json(data);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_OTP_FAILED');
    }
  })
);

router.post(
  '/m1/enrol/verify',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    try {
      const profile = await abdm.enrolByAadhaar(req.tenantId, {
        txnId: req.body?.txn_id,
        otp: req.body?.otp,
        mobile: req.body?.mobile,
      });
      await auditLog(
        req.userId,
        'ABDM_ENROL_CREATED',
        'ABDM',
        {
          abha_id: profile.abha_id || '',
          abha_number: profile.abha_number || '',
          is_new: Boolean(profile.is_new),
        },
        req
      );
      res.json(profile);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_ENROL_FAILED');
    }
  })
);

router.post(
  '/m1/verify/otp',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    try {
      const data = await abdm.requestVerifyOtp(req.tenantId, {
        hint: req.body?.hint,
        loginId: req.body?.login_id,
        consent: Boolean(req.body?.consent),
      });
      await auditLog(req.userId, 'ABDM_VERIFY_OTP', 'ABDM', { hint: data.hint }, req);
      res.json(data);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_VERIFY_OTP_FAILED');
    }
  })
);

router.post(
  '/m1/verify/confirm',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    try {
      const profile = await abdm.confirmVerifyOtp(req.tenantId, {
        txnId: req.body?.txn_id,
        otp: req.body?.otp,
        hint: req.body?.hint,
      });
      await auditLog(
        req.userId,
        'ABDM_VERIFY_OK',
        'ABDM',
        { abha_id: profile.abha_id || '', abha_number: profile.abha_number || '' },
        req
      );
      res.json(profile);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_VERIFY_FAILED');
    }
  })
);

router.post(
  '/bridge/register-url',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    try {
      const result = await abdm.registerBridgeUrl(req.tenantId, { url: req.body?.url });
      await auditLog(
        req.userId,
        'ABDM_BRIDGE_URL',
        'ABDM',
        { bridge_url: result.bridge_url },
        req
      );
      res.json(result);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_BRIDGE_URL_FAILED');
    }
  })
);

router.post(
  '/bridge/register-hip',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    try {
      const result = await abdm.registerHipService(req.tenantId, {
        hipId: req.body?.hip_id,
        name: req.body?.name,
        alias: req.body?.alias,
      });
      await auditLog(
        req.userId,
        'ABDM_HIP_SERVICE',
        'ABDM',
        { hip_id: result.service?.id },
        req
      );
      res.json(result);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_HIP_SERVICE_FAILED');
    }
  })
);

router.get(
  '/bridge/services',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    try {
      const result = await abdm.getBridgeServices(req.tenantId);
      res.json(result);
    } catch (e) {
      return sendAbdmError(res, e, 'ABDM_GET_SERVICES_FAILED');
    }
  })
);

router.get(
  '/bridge/events',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const events = await abdm.listRecentBridgeEvents(req.tenantId, req.query?.limit);
    res.json({ events });
  })
);

module.exports = router;
