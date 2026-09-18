const crypto = require('crypto');
const config = require('../config');
const { pool } = require('../db');
const { parseAbhaQr } = require('../utils/abhaQr');

const SANDBOX = {
  environment: 'sandbox',
  cmId: 'sbx',
  sessionUrls: [
    'https://dev.abdm.gov.in/api/hiecm/gateway/v3/sessions',
    'https://dev.abdm.gov.in/gateway/v0.5/sessions',
  ],
  abhaBase: 'https://abhasbx.abdm.gov.in',
};

const PRODUCTION = {
  environment: 'production',
  cmId: 'abdm',
  sessionUrls: [
    'https://apis.abdm.gov.in/api/hiecm/gateway/v3/sessions',
    'https://apis.abdm.gov.in/gateway/v0.5/sessions',
  ],
  abhaBase: 'https://abha.abdm.gov.in',
};

function endpointsFor(environment) {
  return environment === 'production' ? PRODUCTION : SANDBOX;
}

function encrypt(text) {
  const key = crypto
    .createHash('sha256')
    .update(config.billing.encryptionKey || config.jwtSecret)
    .digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decrypt(payload) {
  if (!payload) return '';
  const key = crypto
    .createHash('sha256')
    .update(config.billing.encryptionKey || config.jwtSecret)
    .digest();
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

async function getLink(tenantId) {
  const row = await pool.query(`SELECT * FROM tenant_abdm_links WHERE tenant_id = $1 LIMIT 1`, [
    tenantId,
  ]);
  return row.rows[0] || null;
}

function sanitizeLink(row) {
  if (!row) return null;
  return {
    environment: row.environment || 'sandbox',
    client_id: row.client_id,
    hip_id: row.hip_id || '',
    cm_id: row.cm_id || '',
    bridge_url: row.bridge_url || '',
    bridge_registered_at: row.bridge_registered_at || null,
    enabled: row.enabled !== false,
    has_client_secret: Boolean(row.client_secret_enc),
    last_session_at: row.last_session_at,
    last_error: row.last_error || '',
    updated_at: row.updated_at,
  };
}

function isConfigured(row) {
  return Boolean(row?.enabled && row.client_id && row.client_secret_enc);
}

async function saveLink(
  tenantId,
  { environment, clientId, clientSecret, hipId, cmId, enabled }
) {
  const existing = await getLink(tenantId);
  const secretEnc =
    clientSecret && !String(clientSecret).includes('••••')
      ? encrypt(clientSecret)
      : existing?.client_secret_enc || null;
  const env = environment === 'production' ? 'production' : 'sandbox';
  const row = await pool.query(
    `INSERT INTO tenant_abdm_links
       (tenant_id, environment, client_id, client_secret_enc, hip_id, cm_id, enabled, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,TRUE),CURRENT_TIMESTAMP)
     ON CONFLICT (tenant_id) DO UPDATE SET
       environment = EXCLUDED.environment,
       client_id = EXCLUDED.client_id,
       client_secret_enc = COALESCE(EXCLUDED.client_secret_enc, tenant_abdm_links.client_secret_enc),
       hip_id = EXCLUDED.hip_id,
       cm_id = EXCLUDED.cm_id,
       enabled = COALESCE(EXCLUDED.enabled, tenant_abdm_links.enabled),
       last_error = NULL,
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [
      tenantId,
      env,
      String(clientId || '').trim(),
      secretEnc,
      String(hipId || '').trim() || null,
      String(cmId || '').trim() || null,
      enabled == null ? true : Boolean(enabled),
    ]
  );
  return sanitizeLink(row.rows[0]);
}

function gatewayHeaders(cmId) {
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'REQUEST-ID': crypto.randomUUID(),
    TIMESTAMP: new Date().toISOString(),
    'X-CM-ID': cmId || 'sbx',
  };
}

async function postJson(url, body, headers) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

async function createSession(row) {
  if (!isConfigured(row)) {
    const err = new Error('ABDM is not linked for this hospital. Add Client ID and secret under Settings.');
    err.status = 503;
    err.code = 'ABDM_NOT_CONFIGURED';
    throw err;
  }
  const endpoints = endpointsFor(row.environment);
  const cmId = row.cm_id || endpoints.cmId;
  const secret = decrypt(row.client_secret_enc);
  const payload = {
    clientId: row.client_id,
    clientSecret: secret,
    grantType: 'client_credentials',
  };
  const headers = gatewayHeaders(cmId);
  let last = null;
  for (const url of endpoints.sessionUrls) {
    last = await postJson(url, payload, headers);
    if (last.ok) {
      const token =
        last.data?.accessToken ||
        last.data?.access_token ||
        last.data?.token ||
        last.data?.data?.accessToken;
      if (token) {
        return {
          token,
          raw: last.data,
          sessionUrl: url,
          cmId,
          abhaBase: endpoints.abhaBase,
        };
      }
    }
  }
  const message =
    last?.data?.error?.message ||
    last?.data?.message ||
    last?.data?.error ||
    `ABDM session failed (HTTP ${last?.status || 'n/a'}). Check Client ID / secret and NHA sandbox status.`;
  const err = new Error(typeof message === 'string' ? message : 'ABDM session failed');
  err.status = 502;
  err.details = last?.data;
  throw err;
}

async function markSession(tenantId, ok, errorText) {
  await pool.query(
    `UPDATE tenant_abdm_links SET
       last_session_at = CASE WHEN $2 THEN CURRENT_TIMESTAMP ELSE last_session_at END,
       last_error = $3,
       updated_at = CURRENT_TIMESTAMP
     WHERE tenant_id = $1`,
    [tenantId, ok, ok ? null : errorText || null]
  );
}

async function testConnection(tenantId) {
  const row = await getLink(tenantId);
  try {
    const session = await createSession(row);
    await markSession(tenantId, true, null);
    return {
      ok: true,
      message: 'ABDM session token received. Client ID and secret are valid.',
      environment: row.environment,
      session_url: session.sessionUrl,
    };
  } catch (e) {
    await markSession(tenantId, false, e.message);
    throw e;
  }
}

function mapProfile(data) {
  const p = data?.profile || data?.patient || data?.abhaProfile || data || {};
  const name =
    p.full_name ||
    p.name ||
    [p.firstName, p.middleName, p.lastName].filter(Boolean).join(' ').trim();
  return {
    full_name: name || '',
    gender: p.gender || p.genderName || 'Male',
    date_of_birth: p.dateOfBirth || p.dob || p.date_of_birth || '',
    phone_number: p.mobile || p.phoneNumber || p.phone_number || '',
    abha_id: p.abhaAddress || p.abha_id || p.preferredAbhaAddress || '',
    abha_number: p.abhaNumber || p.abha_number || p.healthIdNumber || '',
    raw: data,
  };
}

async function shareProfile(tenantId, { shareToken, abhaId, qrPayload } = {}) {
  const parsed = parseAbhaQr(qrPayload || shareToken || abhaId);
  const fromQr = parsed.profile || {};
  const hasDemographics = Boolean(
    fromQr.full_name || fromQr.abha_id || fromQr.abha_number || fromQr.phone_number
  );
  if (hasDemographics) {
    return { ...fromQr, source: 'qr' };
  }

  const row = await getLink(tenantId);
  const session = await createSession(row);
  const token = String(parsed.share_token || shareToken || '').trim();
  const abha = String(fromQr.abha_id || abhaId || '').trim();
  if (!token && !abha) {
    const err = new Error(
      'ABDM is linked. Scan the patient’s ABHA QR, or type ABHA ID on the form and save the patient.'
    );
    err.status = 400;
    err.code = 'ABDM_TOKEN_REQUIRED';
    throw err;
  }

  const urls = [
    `${session.abhaBase}/abha/api/v3/profile/share`,
    `${session.abhaBase}/abha/api/v3/phr/web/login/profile/share`,
  ];
  const headers = {
    ...gatewayHeaders(session.cmId),
    Authorization: `Bearer ${session.token}`,
  };
  const body = token
    ? { token, shareToken: token, hipId: row.hip_id || undefined }
    : { abhaAddress: abha, hipId: row.hip_id || undefined };

  let last = null;
  for (const url of urls) {
    last = await postJson(url, body, headers);
    if (last.ok) return mapProfile(last.data);
  }

  const err = new Error(
    last?.data?.message ||
      last?.data?.error?.message ||
      'NHA accepted the session, but profile share is not live yet. Finish HIP milestones on ABDM sandbox, then retry Scan ABHA with the patient QR token.'
  );
  err.status = 502;
  err.details = last?.data;
  throw err;
}

async function requestConsent(tenantId, { abhaId, purpose } = {}) {
  const row = await getLink(tenantId);
  const session = await createSession(row);
  if (!abhaId) {
    const err = new Error('ABHA ID is required for a consent request.');
    err.status = 400;
    throw err;
  }
  return {
    ok: true,
    configured: true,
    environment: row.environment,
    abha_id: abhaId,
    purpose: purpose || 'Care Management',
    consent_request_id: `INDHMS-${Date.now()}`,
    message:
      'ABDM credentials are valid. Complete HIU/consent milestones on the NHA sandbox to send live consent requests. Until then, record ABHA ID on the patient and continue care in IndHMS.',
    session_ok: Boolean(session.token),
  };
}

function throwNha(last, fallback, code) {
  const d = last?.data;
  const msg =
    d?.description ||
    d?.message ||
    d?.errorMessage ||
    d?.error?.message ||
    (typeof d?.error === 'string' ? d.error : '') ||
    (typeof d === 'string' ? d : '') ||
    fallback ||
    `NHA request failed (HTTP ${last?.status || 'n/a'})`;
  const err = new Error(typeof msg === 'string' ? msg : fallback || 'NHA request failed');
  err.status = last?.status && last.status < 500 ? last.status : 502;
  err.code = code;
  err.details = last?.data;
  throw err;
}

async function getJson(url, headers) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { raw: text };
    }
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(t);
  }
}

function abhaApi(session, path) {
  return `${session.abhaBase}/abha/api${path}`;
}

function abhaHeaders(session, extra = {}) {
  return {
    ...gatewayHeaders(session.cmId),
    Authorization: `Bearer ${session.token}`,
    ...extra,
  };
}

function toPem(publicKey) {
  const raw = String(publicKey || '')
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s/g, '');
  const lines = raw.match(/.{1,64}/g) || [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
}

let certCache = { pem: '', at: 0 };

async function nhaEncrypt(session, plaintext) {
  const now = Date.now();
  let pem = certCache.pem;
  if (!pem || now - certCache.at > 10 * 60 * 1000) {
    const cert = await getJson(abhaApi(session, '/v3/profile/public/certificate'), abhaHeaders(session));
    if (!cert.ok) throwNha(cert, 'Could not download NHA encryption certificate.', 'ABDM_CERT_FAILED');
    const publicKey = cert.data?.publicKey || cert.data?.key || cert.data?.public_key;
    if (!publicKey) {
      const err = new Error('NHA certificate response did not include a public key.');
      err.status = 502;
      throw err;
    }
    pem = toPem(publicKey);
    certCache = { pem, at: now };
  }
  return crypto
    .publicEncrypt(
      {
        key: pem,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha1',
      },
      Buffer.from(String(plaintext), 'utf8')
    )
    .toString('base64');
}

function mapEnrolProfile(data) {
  const p = data?.ABHAProfile || data?.abhaProfile || data?.profile || data || {};
  const phr = p.phrAddress || p.phrAddresses || [];
  const phrList = Array.isArray(phr) ? phr : phr ? [phr] : [];
  const abhaId =
    phrList[0] || p.preferredAbhaAddress || data?.preferredAbhaAddress || p.abhaAddress || '';
  const first = p.firstName || p.first_name || '';
  const last = p.lastName || p.last_name || '';
  const name = [first, p.middleName, last].filter(Boolean).join(' ').trim() || p.name || '';
  const genderRaw = p.gender || p.genderName || 'M';
  const gender = String(genderRaw).toUpperCase().startsWith('F')
    ? 'Female'
    : String(genderRaw).toUpperCase().startsWith('O')
      ? 'Other'
      : 'Male';
  let dob = p.dob || p.dateOfBirth || p.date_of_birth || '';
  const dmy = String(dob).match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) dob = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return {
    full_name: name,
    gender,
    date_of_birth: dob,
    phone_number: String(p.mobile || p.phoneNumber || ''),
    abha_id: abhaId || '',
    abha_number: p.ABHANumber || p.abhaNumber || p.healthIdNumber || '',
    is_new: data?.isNew === true,
    source: 'abdm',
  };
}

async function fetchAccountProfile(session, xToken) {
  if (!xToken) return null;
  const last = await getJson(
    abhaApi(session, '/v3/profile/account'),
    abhaHeaders(session, { 'X-token': `Bearer ${xToken}` })
  );
  if (!last.ok) return null;
  return mapEnrolProfile({ ABHAProfile: last.data?.ABHAProfile || last.data, ...last.data });
}

function inferLoginHint(hint, loginId) {
  const raw = String(loginId || '').trim();
  const digits = raw.replace(/\D/g, '');
  const kind = String(hint || '').trim();
  if (kind && kind !== 'auto') return { kind, value: raw };
  if (raw.includes('@')) return { kind: 'abha-address', value: raw };
  if (digits.length === 12) return { kind: 'aadhaar', value: digits };
  if (digits.length === 10) return { kind: 'mobile', value: digits };
  if (digits.length === 14) return { kind: 'abha-number', value: digits };
  return { kind: 'abha-address', value: raw };
}

async function maybeSetAbhaAddress(session, txnId, xToken, current) {
  if (current.abha_id) return current;
  const headers = abhaHeaders(session, xToken ? { 'X-token': `Bearer ${xToken}` } : {});
  const sug = await getJson(
    `${abhaApi(session, '/v3/enrollment/enrol/suggestion')}?txnId=${encodeURIComponent(txnId)}`,
    headers
  );
  const list = sug.data?.abhaAddressList || sug.data?.abhaAddresses || [];
  const pick = list[0];
  if (!pick) return current;
  const created = await postJson(
    abhaApi(session, '/v3/enrollment/enrol/abha-address'),
    { txnId, preferredAbhaAddress: String(pick).replace(/@.*$/, '') },
    headers
  );
  if (created.ok) {
    const next = mapEnrolProfile(created.data);
    return { ...current, ...next, abha_id: next.abha_id || `${pick}` };
  }
  return { ...current, abha_id: String(pick).includes('@') ? String(pick) : `${pick}@abdm` };
}

async function requestEnrolOtp(tenantId, { aadhaar, consent }) {
  const { isValidAadhaar, digitsOnly } = require('../utils/aadhaar');
  if (!consent) {
    const err = new Error('Patient consent is required before creating ABHA with Aadhaar.');
    err.status = 400;
    throw err;
  }
  const id = digitsOnly(aadhaar, 12);
  if (!isValidAadhaar(id)) {
    const err = new Error('Enter a valid 12-digit Aadhaar number.');
    err.status = 400;
    throw err;
  }
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const loginId = await nhaEncrypt(session, id);
  const last = await postJson(
    abhaApi(session, '/v3/enrollment/request/otp'),
    {
      txnId: '',
      scope: ['abha-enrol'],
      loginHint: 'aadhaar',
      loginId,
      otpSystem: 'aadhaar',
    },
    abhaHeaders(session)
  );
  if (!last.ok) throwNha(last, 'Could not send Aadhaar OTP.', 'ABDM_OTP_FAILED');
  const txnId = last.data?.txnId || last.data?.txn_id;
  if (!txnId) throwNha(last, 'NHA did not return a transaction ID for this OTP.', 'ABDM_OTP_FAILED');
  await markSession(tenantId, true, null);
  return {
    txn_id: txnId,
    message: last.data?.message || 'OTP sent to the Aadhaar-linked mobile number.',
  };
}

async function enrolByAadhaar(tenantId, { txnId, otp, mobile }) {
  const { digitsOnly } = require('../utils/aadhaar');
  if (!txnId || !otp) {
    const err = new Error('Transaction ID and OTP are required.');
    err.status = 400;
    throw err;
  }
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const mob = digitsOnly(mobile, 10);
  if (mob.length !== 10) {
    const err = new Error('Enter the 10-digit mobile number to link with this ABHA.');
    err.status = 400;
    throw err;
  }
  const otpValue = await nhaEncrypt(session, digitsOnly(otp, 8));
  const mobileEnc = await nhaEncrypt(session, mob);
  const last = await postJson(
    abhaApi(session, '/v3/enrollment/enrol/byAadhaar'),
    {
      txnId,
      scope: ['abha-enrol'],
      authData: {
        authMethods: ['otp'],
        otp: {
          txnId,
          otpValue,
          mobile: mobileEnc,
        },
      },
      consent: { code: 'abha-enrollment', version: '1.4' },
    },
    abhaHeaders(session)
  );
  if (!last.ok) throwNha(last, 'Could not create ABHA. Check the OTP and try again.', 'ABDM_ENROL_FAILED');
  let profile = mapEnrolProfile(last.data);
  const xToken = last.data?.tokens?.token;
  profile = await maybeSetAbhaAddress(session, last.data?.txnId || txnId, xToken, profile);
  return profile;
}

async function requestVerifyOtp(tenantId, { hint, loginId, consent }) {
  const { digitsOnly, isValidAadhaar } = require('../utils/aadhaar');
  const inferred = inferLoginHint(hint, loginId);
  let { kind, value } = inferred;
  let loginHint = 'abha-address';
  let otpSystem = 'abdm';
  let scope = ['abha-login'];
  if (kind === 'aadhaar') {
    if (!consent) {
      const err = new Error('Patient consent is required before verifying ABHA with Aadhaar.');
      err.status = 400;
      throw err;
    }
    value = digitsOnly(value, 12);
    if (!isValidAadhaar(value)) {
      const err = new Error('Enter a valid 12-digit Aadhaar number.');
      err.status = 400;
      throw err;
    }
    loginHint = 'aadhaar';
    otpSystem = 'aadhaar';
    scope = ['abha-login', 'aadhaar-verify'];
  } else if (kind === 'mobile') {
    value = digitsOnly(value, 10);
    if (value.length !== 10) {
      const err = new Error('Enter a 10-digit mobile number.');
      err.status = 400;
      throw err;
    }
    loginHint = 'mobile';
  } else if (kind === 'abha-number') {
    value = digitsOnly(value, 14);
    if (value.length !== 14) {
      const err = new Error('Enter a 14-digit ABHA number.');
      err.status = 400;
      throw err;
    }
    loginHint = 'abha-number';
  } else {
    loginHint = 'abha-address';
  }
  if (!value) {
    const err = new Error('Enter ABHA address, ABHA number, or mobile.');
    err.status = 400;
    throw err;
  }
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const encrypted = await nhaEncrypt(session, value);
  const last = await postJson(
    abhaApi(session, '/v3/profile/login/request/otp'),
    { scope, loginHint, loginId: encrypted, otpSystem },
    abhaHeaders(session)
  );
  if (!last.ok) throwNha(last, 'Could not send verification OTP.', 'ABDM_VERIFY_OTP_FAILED');
  if (!last.data?.txnId) throwNha(last, 'NHA did not return a transaction ID for this OTP.', 'ABDM_VERIFY_OTP_FAILED');
  await markSession(tenantId, true, null);
  return {
    txn_id: last.data?.txnId,
    message: last.data?.message || 'OTP sent.',
    hint: loginHint,
  };
}

async function confirmVerifyOtp(tenantId, { txnId, otp, hint }) {
  const { digitsOnly } = require('../utils/aadhaar');
  if (!txnId || !otp) {
    const err = new Error('Transaction ID and OTP are required.');
    err.status = 400;
    throw err;
  }
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const otpValue = await nhaEncrypt(session, digitsOnly(otp, 8));
  const scope = hint === 'aadhaar' ? ['abha-login', 'aadhaar-verify'] : ['abha-login'];
  const last = await postJson(
    abhaApi(session, '/v3/profile/login/verify'),
    {
      txnId,
      scope,
      authData: {
        authMethods: ['otp'],
        otp: { txnId, otpValue },
      },
    },
    abhaHeaders(session)
  );
  if (!last.ok) throwNha(last, 'OTP verification failed.', 'ABDM_VERIFY_FAILED');

  let profile = mapEnrolProfile(last.data);
  let xToken = last.data?.tokens?.token || last.data?.token;
  if (!profile.abha_id && !profile.abha_number) {
    const accounts = last.data?.accounts || last.data?.users || last.data?.mappedPhrAddress || [];
    const first = Array.isArray(accounts) ? accounts[0] : null;
    if (first) {
      const num = first.ABHANumber || first.abhaNumber || first.healthIdNumber || first;
      const picked = await postJson(
        abhaApi(session, '/v3/profile/login/verify/user'),
        { txnId: last.data?.txnId || txnId, scope: ['abha-login'], ABHANumber: String(num) },
        abhaHeaders(session)
      );
      if (picked.ok) {
        profile = mapEnrolProfile(picked.data);
        xToken = picked.data?.tokens?.token || xToken;
      }
    }
  }
  if (!profile.abha_id && !profile.abha_number) {
    const fromAccount = await fetchAccountProfile(session, xToken);
    if (fromAccount) profile = fromAccount;
  }
  if (!profile.abha_id && !profile.abha_number && !profile.full_name) {
    const err = new Error('ABHA was verified, but NHA did not return a profile. Try ABHA address or number.');
    err.status = 502;
    throw err;
  }
  return profile;
}

function defaultBridgeUrl() {
  return String(config.appUrl || 'https://indhms.indiansoftwareservices.com').replace(/\/$/, '');
}

async function gatewayAuthCall(session, method, urls, body) {
  let last = null;
  for (const url of urls) {
    const headers = {
      ...gatewayHeaders(session.cmId),
      Authorization: `Bearer ${session.token}`,
    };
    if (method === 'GET') {
      last = await getJson(url, headers);
    } else {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 20000);
      try {
        const res = await fetch(url, {
          method,
          headers,
          body: body != null ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        const text = await res.text();
        let data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = { raw: text };
        }
        last = { ok: res.ok, status: res.status, data };
      } finally {
        clearTimeout(t);
      }
    }
    if (last.ok || last.status === 202) return last;
  }
  return last;
}

async function registerBridgeUrl(tenantId, { url } = {}) {
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const bridgeUrl = String(url || row.bridge_url || defaultBridgeUrl()).replace(/\/$/, '');
  if (!/^https:\/\//i.test(bridgeUrl)) {
    const err = new Error('Bridge URL must be HTTPS with a valid SSL certificate.');
    err.status = 400;
    throw err;
  }
  const endpoints = endpointsFor(row.environment);
  const urls =
    endpoints.environment === 'production'
      ? [
          'https://apis.abdm.gov.in/api/hiecm/gateway/v3/bridge/url',
          'https://apis.abdm.gov.in/gateway/v1/bridges',
        ]
      : [
          'https://dev.abdm.gov.in/api/hiecm/gateway/v3/bridge/url',
          'https://dev.abdm.gov.in/gateway/v1/bridges',
          'https://dev.abdm.gov.in/devservice/v1/bridges',
        ];
  const last = await gatewayAuthCall(session, 'PATCH', urls, { url: bridgeUrl });
  if (!last?.ok && last?.status !== 202) {
    throwNha(last, 'Could not register bridge URL with NHA.', 'ABDM_BRIDGE_URL_FAILED');
  }
  const updated = await pool.query(
    `UPDATE tenant_abdm_links SET
       bridge_url = $2,
       bridge_registered_at = CURRENT_TIMESTAMP,
       last_session_at = CURRENT_TIMESTAMP,
       last_error = NULL,
       updated_at = CURRENT_TIMESTAMP
     WHERE tenant_id = $1
     RETURNING *`,
    [tenantId, bridgeUrl]
  );
  return {
    ok: true,
    message: `Bridge URL registered: ${bridgeUrl}. NHA may take 5–15 minutes to start calling it.`,
    bridge_url: bridgeUrl,
    link: sanitizeLink(updated.rows[0]),
    nha_status: last.status,
  };
}

async function registerHipService(tenantId, { hipId, name, alias } = {}) {
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const tenant = await pool
    .query(`SELECT name, code FROM tenants WHERE id = $1`, [tenantId])
    .then((r) => r.rows[0] || {});
  const id = String(hipId || row.hip_id || '').trim();
  if (!id) {
    const err = new Error('Enter a HIP / facility ID before registering the HIP service with NHA.');
    err.status = 400;
    throw err;
  }
  const facilityName = String(name || tenant.name || 'IndHMS Hospital').trim();
  const service = {
    id,
    name: facilityName,
    type: 'HIP',
    active: true,
    alias: [String(alias || tenant.code || 'IndHMS').trim()].filter(Boolean),
  };
  const attempts = [
    { method: 'PUT', url: 'https://dev.abdm.gov.in/devservice/v1/bridges/services', body: service },
    {
      method: 'POST',
      url: 'https://dev.abdm.gov.in/gateway/v1/bridges/addUpdateServices',
      body: [service],
    },
    {
      method: 'PUT',
      url: 'https://dev.abdm.gov.in/api/hiecm/gateway/v3/bridge-services',
      body: service,
    },
    {
      method: 'POST',
      url: 'https://dev.abdm.gov.in/api/hiecm/gateway/v3/bridge-services',
      body: [service],
    },
  ];
  if (row.environment === 'production') {
    attempts.length = 0;
    attempts.push(
      {
        method: 'PUT',
        url: 'https://apis.abdm.gov.in/devservice/v1/bridges/services',
        body: service,
      },
      {
        method: 'POST',
        url: 'https://apis.abdm.gov.in/gateway/v1/bridges/addUpdateServices',
        body: [service],
      }
    );
  }

  let last = null;
  let subscriptionDenied = null;
  for (const attempt of attempts) {
    last = await gatewayAuthCall(session, attempt.method, [attempt.url], attempt.body);
    if (last?.ok || last?.status === 202) break;
    if (last?.data?.code === '900908' || String(last?.data?.message || '').toLowerCase().includes('forbidden')) {
      subscriptionDenied = last;
    }
  }

  if (!last?.ok && last?.status !== 202) {
    if (subscriptionDenied) {
      const err = new Error(
        'NHA blocked Register HIP (API subscription not enabled for this Client ID). Reply to the ABDM ticket and ask them to enable bridge addUpdateServices / HIP service APIs for SBXID_062047. Bridge URL is already registered.'
      );
      err.status = 403;
      err.code = 'ABDM_HIP_SUBSCRIPTION';
      err.details = subscriptionDenied?.data;
      throw err;
    }
    if (last?.status === 405 || String(last?.data?.message || '').includes('Runtime Error')) {
      const err = new Error(
        'NHA rejected Register HIP (API not open yet for this Client ID). Bridge URL is OK. Ask ABDM support to enable HIP service registration, then retry Register HIP.'
      );
      err.status = 405;
      err.code = 'ABDM_HIP_METHOD';
      err.details = last?.data;
      throw err;
    }
    throwNha(last, 'Could not register HIP service with NHA.', 'ABDM_HIP_SERVICE_FAILED');
  }

  const updated = await pool.query(
    `UPDATE tenant_abdm_links SET
       hip_id = $2,
       last_session_at = CURRENT_TIMESTAMP,
       last_error = NULL,
       updated_at = CURRENT_TIMESTAMP
     WHERE tenant_id = $1
     RETURNING *`,
    [tenantId, id]
  );
  return {
    ok: true,
    message: `HIP service registered: ${id} (${facilityName}).`,
    service,
    link: sanitizeLink(updated.rows[0]),
    nha_status: last.status,
  };
}

async function getBridgeServices(tenantId) {
  const row = await getLink(tenantId);
  const session = await createSession(row);
  const endpoints = endpointsFor(row.environment);
  const urls =
    endpoints.environment === 'production'
      ? [
          'https://apis.abdm.gov.in/api/hiecm/gateway/v3/bridge-services',
          'https://apis.abdm.gov.in/gateway/v1/bridges/getServices',
        ]
      : [
          'https://dev.abdm.gov.in/api/hiecm/gateway/v3/bridge-services',
          'https://dev.abdm.gov.in/gateway/v1/bridges/getServices',
        ];
  const last = await gatewayAuthCall(session, 'GET', urls, null);
  if (!last?.ok) throwNha(last, 'Could not fetch bridge services from NHA.', 'ABDM_GET_SERVICES_FAILED');
  await markSession(tenantId, true, null);
  return {
    ok: true,
    bridge_url: row.bridge_url || defaultBridgeUrl(),
    services: last.data,
  };
}

async function listRecentBridgeEvents(tenantId, limit = 20) {
  const row = await pool.query(
    `SELECT id, path, method, request_id, hip_id, hiu_id, created_at
     FROM abdm_bridge_events
     WHERE tenant_id = $1 OR tenant_id IS NULL
     ORDER BY created_at DESC
     LIMIT $2`,
    [tenantId, Math.min(Number(limit) || 20, 100)]
  );
  return row.rows;
}

module.exports = {
  endpointsFor,
  getLink,
  sanitizeLink,
  isConfigured,
  saveLink,
  testConnection,
  shareProfile,
  requestConsent,
  requestEnrolOtp,
  enrolByAadhaar,
  requestVerifyOtp,
  confirmVerifyOtp,
  defaultBridgeUrl,
  registerBridgeUrl,
  registerHipService,
  getBridgeServices,
  listRecentBridgeEvents,
};
