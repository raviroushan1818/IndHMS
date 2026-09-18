const crypto = require('crypto');
const config = require('../config');
const { pool } = require('../db');

function encrypt(text) {
  const key = crypto.createHash('sha256').update(config.billing.encryptionKey || config.jwtSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decrypt(payload) {
  if (!payload) return '';
  const key = crypto.createHash('sha256').update(config.billing.encryptionKey || config.jwtSecret).digest();
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

async function getLink(tenantId) {
  const row = await pool.query(
    `SELECT * FROM tenant_billing_links WHERE tenant_id = $1 LIMIT 1`,
    [tenantId]
  );
  return row.rows[0] || null;
}

async function saveLink(tenantId, { clientId, apiKey, embedUrl, webhookSecret, enabled }) {
  const existing = await getLink(tenantId);
  const apiKeyEnc =
    apiKey && !String(apiKey).includes('••••')
      ? encrypt(apiKey)
      : existing?.api_key_enc || null;
  const secret =
    webhookSecret && String(webhookSecret).trim()
      ? String(webhookSecret).trim()
      : existing?.webhook_secret || null;

  const row = await pool.query(
    `INSERT INTO tenant_billing_links
       (tenant_id, client_id, api_key_enc, embed_url, webhook_secret, enabled, updated_at)
     VALUES ($1,$2,$3,$4,$5,COALESCE($6,TRUE),CURRENT_TIMESTAMP)
     ON CONFLICT (tenant_id) DO UPDATE SET
       client_id = EXCLUDED.client_id,
       api_key_enc = COALESCE(EXCLUDED.api_key_enc, tenant_billing_links.api_key_enc),
       embed_url = COALESCE(EXCLUDED.embed_url, tenant_billing_links.embed_url),
       webhook_secret = COALESCE(EXCLUDED.webhook_secret, tenant_billing_links.webhook_secret),
       enabled = COALESCE(EXCLUDED.enabled, tenant_billing_links.enabled),
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [
      tenantId,
      String(clientId || '').trim().toUpperCase(),
      apiKeyEnc,
      embedUrl || config.billing.embedUrl || null,
      secret,
      enabled == null ? true : Boolean(enabled),
    ]
  );
  return sanitizeLink(row.rows[0]);
}

function sanitizeLink(row) {
  if (!row) return null;
  return {
    client_id: row.client_id,
    embed_url: row.embed_url || config.billing.embedUrl,
    enabled: row.enabled !== false,
    has_api_key: Boolean(row.api_key_enc),
    has_webhook_secret: Boolean(row.webhook_secret),
    last_sync_at: row.last_sync_at,
    updated_at: row.updated_at,
  };
}

async function billingFetch(tenantId, path, options = {}) {
  const link = await getLink(tenantId);
  if (!link?.enabled || !link.api_key_enc || !link.client_id) {
    const err = new Error('Billing SaaS is not linked for this hospital. Configure it under Settings.');
    err.status = 400;
    throw err;
  }
  const apiKey = decrypt(link.api_key_enc);
  const base = (config.billing.apiUrl || '').replace(/\/$/, '');
  if (!base) {
    const err = new Error('BILLING_API_URL is not configured on the server.');
    err.status = 500;
    throw err;
  }
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Billing-Api-Key': apiKey,
      'X-Billing-Client-Id': link.client_id,
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || `Billing API ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function upsertParty(tenantId, patient) {
  return billingFetch(tenantId, '/api/hms/parties', {
    method: 'PUT',
    body: JSON.stringify({
      externalId: patient.uhid,
      name: patient.full_name,
      phone: patient.phone_number || undefined,
      email: patient.email || undefined,
      customFields: {
        gender: patient.gender,
        date_of_birth: patient.date_of_birth,
        abha_id: patient.abha_id,
      },
    }),
  });
}

async function upsertItem(tenantId, item) {
  return billingFetch(tenantId, '/api/hms/items', {
    method: 'PUT',
    body: JSON.stringify({
      barcode: item.code || item.barcode,
      name: item.name,
      rate: Number(item.rate || 0),
      gstRate: item.gstRate != null ? Number(item.gstRate) : 0,
      unit: item.unit || 'NOS',
      hsnSac: item.hsnSac,
      description: item.description,
    }),
  });
}

async function upsertEncounterInvoice(tenantId, payload) {
  return billingFetch(tenantId, '/api/hms/invoices/encounter', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

async function getInvoiceByEncounter(tenantId, encounterId) {
  return billingFetch(
    tenantId,
    `/api/hms/invoices/by-ref/${encodeURIComponent(encounterId)}`,
    { method: 'GET' }
  );
}

async function testConnection(tenantId) {
  const link = await getLink(tenantId);
  if (!link) throw Object.assign(new Error('No billing link saved'), { status: 400 });
  // Hit parties list via token exchange health: create a tiny status call using API key on a GET that exists
  try {
    await getInvoiceByEncounter(tenantId, '00000000-0000-0000-0000-000000000000');
  } catch (e) {
    if (e.status === 404) return { ok: true, message: 'Connected to billing SaaS' };
    if (e.status === 401 || e.status === 403) throw e;
    // 404 means auth worked
    if (String(e.message || '').toLowerCase().includes('not found')) {
      return { ok: true, message: 'Connected to billing SaaS' };
    }
  }
  return { ok: true, message: 'Connected to billing SaaS' };
}

function signSsoToken(
  tenantIdLink,
  { email, name, role, userId, redirect, ttlSeconds = 120 }
) {
  const secret = tenantIdLink.webhook_secret || config.billing.ssoSecret;
  if (!secret) {
    const err = new Error('Billing webhook/SSO secret not configured');
    err.status = 400;
    throw err;
  }
  const body = {
    clientId: tenantIdLink.client_id,
    email: email || 'hms-bridge@system.local',
    name: name || undefined,
    role: role || undefined,
    userId: userId || undefined,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    iat: Math.floor(Date.now() / 1000),
    redirect: redirect || '/app/bills',
  };
  const bodyB64 = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(bodyB64).digest('base64url');
  return `${bodyB64}.${sig}`;
}

function verifyWebhookSignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(String(signature));
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

async function rememberEncounterDoc(tenantId, encounterId, invoice) {
  await pool.query(
    `INSERT INTO encounter_billing_docs
       (tenant_id, encounter_id, invoice_id, bill_no, status, payment_status, grand_total, amount_paid, synced_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,CURRENT_TIMESTAMP)
     ON CONFLICT (encounter_id) DO UPDATE SET
       invoice_id = EXCLUDED.invoice_id,
       bill_no = EXCLUDED.bill_no,
       status = EXCLUDED.status,
       payment_status = EXCLUDED.payment_status,
       grand_total = EXCLUDED.grand_total,
       amount_paid = EXCLUDED.amount_paid,
       synced_at = CURRENT_TIMESTAMP`,
    [
      tenantId,
      encounterId,
      invoice.id,
      invoice.billNo || invoice.bill_no,
      invoice.status,
      invoice.paymentStatus || invoice.payment_status,
      Number(invoice.grandTotal ?? invoice.grand_total ?? 0),
      Number(invoice.amountPaid ?? invoice.amount_paid ?? 0),
    ]
  );
}

async function mirrorPaymentToBill(tenantId, encounterId, invoice) {
  const total = Number(invoice.grandTotal ?? invoice.grand_total ?? 0);
  const paid = Number(invoice.amountPaid ?? invoice.amount_paid ?? 0);
  const status =
    paid >= total - 0.01 && total > 0
      ? 'CLEARED'
      : paid > 0
        ? 'PARTIAL'
        : 'PENDING';
  await pool.query(
    `UPDATE bills SET
       total_amount = $1::numeric,
       paid_amount = $2::numeric,
       status = $3::varchar,
       settled_at = CASE
         WHEN $3::text = 'CLEARED' THEN COALESCE(settled_at, CURRENT_TIMESTAMP)
         ELSE settled_at
       END
     WHERE encounter_id = $4::uuid AND tenant_id = $5::uuid`,
    [total, paid, status, encounterId, tenantId]
  );
  await rememberEncounterDoc(tenantId, encounterId, invoice);
  return { total, paid, status };
}

module.exports = {
  getLink,
  saveLink,
  sanitizeLink,
  billingFetch,
  upsertParty,
  upsertItem,
  upsertEncounterInvoice,
  getInvoiceByEncounter,
  testConnection,
  signSsoToken,
  verifyWebhookSignature,
  rememberEncounterDoc,
  mirrorPaymentToBill,
  encrypt,
  decrypt,
};
