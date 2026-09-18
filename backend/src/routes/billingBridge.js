const express = require('express');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const bridge = require('../services/billingBridge');
const sync = require('../services/billingSync');
const config = require('../config');
const { pool } = require('../db');
const { auditLog } = require('../utils/audit');

const router = express.Router();

router.get(
  '/link',
  requireAuth,
  requireTenant,
  // Sanitized status only (no secrets). Reception/doctors need this for the Billing tab.
  requireRoles('hospital_admin', 'billing', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const link = await bridge.getLink(req.tenantId);
    res.json({
      link: bridge.sanitizeLink(link),
      defaults: {
        apiUrl: config.billing.apiUrl,
        embedUrl: config.billing.embedUrl,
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
    const { client_id, api_key, embed_url, webhook_secret, enabled } = req.body || {};
    if (!client_id) return res.status(400).json({ error: 'Billing Client ID is required' });
    const saved = await bridge.saveLink(req.tenantId, {
      clientId: client_id,
      apiKey: api_key,
      embedUrl: embed_url,
      webhookSecret: webhook_secret,
      enabled,
    });
    await auditLog(req.userId, 'BILLING_LINK_SAVED', 'BILLING', { client_id }, req);
    res.json({ link: saved });
  })
);

router.post(
  '/link/test',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const result = await bridge.testConnection(req.tenantId);
    res.json(result);
  })
);

router.post(
  '/sync/masters',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'billing'),
  asyncHandler(async (req, res) => {
    const result = await sync.syncMasterItems(req.tenantId);
    res.json(result);
  })
);

router.post(
  '/sync/encounter/:encounterId',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'billing', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const result = await sync.syncEncounterInvoice(
      req.tenantId,
      req.params.encounterId,
      req.userId,
      req.roles || []
    );
    res.json(result);
  })
);

router.post(
  '/sync/encounter/:encounterId/refresh',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'billing', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const invoice = await sync.refreshEncounterFromBilling(
      req.tenantId,
      req.params.encounterId
    );
    const bill = await pool.query(
      `SELECT * FROM bills WHERE encounter_id = $1 AND tenant_id = $2`,
      [req.params.encounterId, req.tenantId]
    );
    const doc = await pool.query(
      `SELECT * FROM encounter_billing_docs WHERE encounter_id = $1 AND tenant_id = $2`,
      [req.params.encounterId, req.tenantId]
    );
    res.json({
      invoice,
      bill: bill.rows[0] || null,
      billing_doc: doc.rows[0] || null,
    });
  })
);

router.get(
  '/sso-url',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'billing', 'reception'),
  asyncHandler(async (req, res) => {
    const link = await bridge.getLink(req.tenantId);
    if (!link?.enabled) {
      return res.status(400).json({ error: 'Billing SaaS is not linked.' });
    }
    const encounterId = String(req.query.encounter_id || '').trim();
    const redirect = encounterId
      ? `/app/bills?externalRef=${encodeURIComponent(encounterId)}`
      : '/app/bills';
    const rolePriority = [
      'hospital_admin',
      'billing',
      'reception',
      'doctor',
      'nurse',
      'lab',
      'pharmacy',
    ];
    const roles = req.roles || [];
    const primaryRole =
      rolePriority.find((r) => roles.includes(r)) || roles[0] || 'billing';
    const token = bridge.signSsoToken(link, {
      email: req.user?.email || 'hms-bridge@system.local',
      name: req.user?.name || req.user?.full_name || req.user?.email,
      role: primaryRole,
      userId: req.userId,
      redirect,
    });
    const embedBase = (link.embed_url || config.billing.embedUrl || '').replace(/\/$/, '');
    const url = `${embedBase}/hms-sso?token=${encodeURIComponent(token)}`;
    res.json({ url, embed_url: embedBase });
  })
);

router.get(
  '/docs/:encounterId',
  requireAuth,
  requireTenant,
  requireRoles('hospital_admin', 'billing', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const doc = await pool.query(
      `SELECT * FROM encounter_billing_docs WHERE encounter_id = $1 AND tenant_id = $2`,
      [req.params.encounterId, req.tenantId]
    );
    res.json(doc.rows[0] || null);
  })
);

/** Public to billing SaaS (HMAC). No IndHMS session. */
router.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    const clientId = String(req.headers['x-billing-client-id'] || '').trim().toUpperCase();
    const signature = String(req.headers['x-billing-signature'] || '');
    const linkRow = await pool.query(
      `SELECT * FROM tenant_billing_links WHERE upper(client_id) = $1 LIMIT 1`,
      [clientId]
    );
    const link = linkRow.rows[0];
    if (!link?.webhook_secret) {
      return res.status(401).json({ error: 'Unknown billing client' });
    }
    const raw = JSON.stringify(req.body || {});
    if (!bridge.verifyWebhookSignature(raw, signature, link.webhook_secret)) {
      return res.status(401).json({ error: 'Invalid signature' });
    }
    const body = req.body || {};
    const encounterId = body.externalRef;
    if (encounterId) {
      await bridge.mirrorPaymentToBill(link.tenant_id, encounterId, {
        id: body.invoiceId,
        billNo: body.billNo,
        status: body.status,
        paymentStatus: body.paymentStatus,
        grandTotal: body.grandTotal,
        amountPaid: body.amountPaid,
      });
    }
    res.json({ ok: true });
  })
);

module.exports = router;
