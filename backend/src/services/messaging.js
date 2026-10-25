/**
 * Patient messaging (WhatsApp / SMS) through a durable outbox.
 *
 * Every message is written to message_outbox first. Channels that are not configured
 * yet are recorded as SKIPPED, so admins can see exactly what would have been sent
 * and nothing is lost when a provider is connected later. The background job
 * (jobs/appointmentJobs.js) delivers QUEUED rows with retries.
 */
const { pool } = require('../db');
const {
  resolveSettings,
  channelConfig,
  isChannelReady,
  DEFAULT_TEMPLATES,
} = require('./appointmentSettings');

const MAX_ATTEMPTS = 3;
const CHANNELS = ['WHATSAPP', 'SMS'];

/** Indian numbers default to +91; returns digits only with country code, or null. */
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return null;
}

function renderTemplate(text, vars) {
  return String(text || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : ''));
}

function formatWhen(instant, tz) {
  const d = new Date(instant);
  return {
    date: d.toLocaleDateString('en-IN', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit' }),
  };
}

function doctorLabel(name) {
  if (!name) return 'the doctor';
  return /^dr\.?\s/i.test(name) ? name : `Dr. ${name}`;
}

/* ---------- provider adapters ---------- */

async function postJson(url, body, headers) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || data?.raw || res.statusText;
    throw new Error(`HTTP ${res.status}: ${msg}`);
  }
  return data;
}

const ADAPTERS = {
  /** WhatsApp Cloud API. Business-initiated messages must use an approved template. */
  meta_cloud: async (cfg, msg) => {
    const tpl = cfg.templates?.[msg.event];
    const version = cfg.api_version || 'v20.0';
    const url = `https://graph.facebook.com/${version}/${encodeURIComponent(cfg.phone_number_id)}/messages`;
    const body = tpl?.id
      ? {
          messaging_product: 'whatsapp',
          to: msg.recipient,
          type: 'template',
          template: {
            name: tpl.id,
            language: { code: tpl.language || 'en' },
            components: tpl.params?.length
              ? [{ type: 'body', parameters: tpl.params.map((p) => ({ type: 'text', text: String(msg.vars?.[p] ?? '') })) }]
              : [],
          },
        }
      : { messaging_product: 'whatsapp', to: msg.recipient, type: 'text', text: { body: msg.body } };
    const data = await postJson(url, body, { Authorization: `Bearer ${cfg.access_token}` });
    return data?.messages?.[0]?.id || null;
  },

  /** MSG91 Flow API. India requires a DLT-approved template id per event. */
  msg91: async (cfg, msg) => {
    const tpl = cfg.templates?.[msg.event];
    if (!tpl?.id) throw new Error(`No DLT template id mapped for ${msg.event}`);
    const recipient = { mobiles: msg.recipient };
    (tpl.params || []).forEach((p, i) => {
      recipient[`var${i + 1}`] = String(msg.vars?.[p] ?? '');
    });
    const data = await postJson(
      'https://control.msg91.com/api/v5/flow',
      { template_id: tpl.id, sender: cfg.sender_id, short_url: '0', recipients: [recipient] },
      { authkey: cfg.auth_key }
    );
    if (data?.type === 'error') throw new Error(data.message || 'MSG91 rejected the message');
    return data?.request_id || data?.message || null;
  },
};

/* ---------- enqueue ---------- */

async function loadTenant(db, tenantId) {
  const t = await db.query('SELECT name, config FROM tenants WHERE id = $1', [tenantId]);
  return t.rows[0] || { name: 'Hospital', config: {} };
}

/**
 * Write one outbox row per channel. Returns the rows created.
 * @param {object} p
 * @param {string} p.event     BOOKED | RESCHEDULED | CANCELLED | REMINDER | ONLINE_RECEIVED | ONLINE_REJECTED
 * @param {string} p.phone
 * @param {object} p.vars      template variables
 * @param {string} [p.dedupe]  idempotency key suffix (per channel)
 */
async function enqueue(db, tenantId, { event, phone, vars, appointmentId = null, requestId = null, dedupe = null, sendAfter = null, tenant = null }) {
  const t = tenant || (await loadTenant(db, tenantId));
  const settings = resolveSettings(t.config);
  const r = settings.reminders;
  if (!r.enabled || r.events?.[event] === false) return [];
  const recipient = normalizePhone(phone);
  const allVars = { hospital_name: t.name, ...vars };
  const body = renderTemplate(r.templates[event] || DEFAULT_TEMPLATES[event], allVars);
  const rows = [];
  for (const channel of r.channels.length ? r.channels : CHANNELS) {
    const ready = isChannelReady(channelConfig(t.config, channel));
    const status = !recipient ? 'SKIPPED' : ready ? 'QUEUED' : 'SKIPPED';
    const lastError = !recipient ? 'Patient has no valid mobile number' : ready ? null : `${channel} not configured`;
    const ins = await db.query(
      `INSERT INTO message_outbox
         (tenant_id, appointment_id, request_id, event, channel, recipient, body, payload, status, last_error, dedupe_key, send_after)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, now()))
       ON CONFLICT (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING id, status`,
      [
        tenantId,
        appointmentId,
        requestId,
        event,
        channel,
        recipient || String(phone || '').slice(0, 40) || '—',
        body,
        JSON.stringify({ vars: allVars }),
        status,
        lastError,
        dedupe ? `${dedupe}:${channel}` : null,
        sendAfter,
      ]
    );
    if (ins.rows[0]) rows.push(ins.rows[0]);
  }
  return rows;
}

/** Template variables for an appointment row (joined with patient / doctor / department). */
async function appointmentVars(db, appointmentId, tz) {
  const r = await db.query(
    `SELECT a.id, a.scheduled_at, a.token_no, a.uhid, s.booking_mode,
            p.full_name AS patient_name, p.phone_number,
            u.full_name AS doctor_name, d.name AS department
     FROM appointments a
     JOIN patients p ON p.uhid = a.uhid AND p.tenant_id = a.tenant_id
     LEFT JOIN users u ON u.id = a.doctor_id
     LEFT JOIN hospital_departments d ON d.id = a.department_id
     LEFT JOIN doctor_schedules s ON s.id = a.schedule_id
     WHERE a.id = $1`,
    [appointmentId]
  );
  const a = r.rows[0];
  if (!a) return null;
  const when = formatWhen(a.scheduled_at, tz);
  return {
    phone: a.phone_number,
    vars: {
      patient_name: a.patient_name,
      doctor_name: doctorLabel(a.doctor_name),
      department: a.department || '',
      date: when.date,
      time: a.booking_mode === 'TOKEN' ? `${when.time} (approx.)` : when.time,
      token: a.token_no || '',
      token_line: a.token_no && a.booking_mode === 'TOKEN' ? ` Your token number is ${a.token_no}.` : '',
      reference: `APT-${String(a.id).slice(0, 8).toUpperCase()}`,
      uhid: a.uhid,
    },
  };
}

/** Fire-and-forget helper for route handlers; messaging must never fail a booking. */
async function notifyAppointment(tenantId, appointmentId, event, { dedupe = null, sendAfter = null } = {}) {
  try {
    const tenant = await loadTenant(pool, tenantId);
    const settings = resolveSettings(tenant.config);
    if (!settings.reminders.enabled) return;
    const info = await appointmentVars(pool, appointmentId, settings.timezone);
    if (!info) return;
    await enqueue(pool, tenantId, {
      event,
      phone: info.phone,
      vars: info.vars,
      appointmentId,
      dedupe: dedupe || `${event}:${appointmentId}`,
      sendAfter,
      tenant,
    });
  } catch (e) {
    console.warn(`Messaging enqueue failed (${event}):`, e.message);
  }
}

/* ---------- delivery ---------- */

async function deliver(tenantConfig, row) {
  const cfg = channelConfig(tenantConfig, row.channel);
  if (!isChannelReady(cfg)) return { status: 'SKIPPED', error: `${row.channel} not configured` };
  const adapter = ADAPTERS[cfg.provider];
  if (!adapter) return { status: 'SKIPPED', error: `No adapter for ${cfg.provider}` };
  const ref = await adapter(cfg, {
    event: row.event,
    recipient: row.recipient,
    body: row.body,
    vars: row.payload?.vars || {},
  });
  return { status: 'SENT', ref };
}

/** Deliver due QUEUED messages. Safe to run from several processes (SKIP LOCKED). */
async function dispatchDue(limit = 20) {
  const client = await pool.connect();
  let sent = 0;
  try {
    await client.query('BEGIN');
    const due = await client.query(
      `SELECT m.*, t.config AS tenant_config
       FROM message_outbox m JOIN tenants t ON t.id = m.tenant_id
       WHERE m.status = 'QUEUED' AND m.send_after <= now()
       ORDER BY m.send_after
       LIMIT $1
       FOR UPDATE OF m SKIP LOCKED`,
      [limit]
    );
    for (const row of due.rows) {
      try {
        const result = await deliver(row.tenant_config, row);
        await client.query(
          `UPDATE message_outbox SET status = $1, provider_ref = $2, last_error = $3, attempts = attempts + 1,
             sent_at = CASE WHEN $1 = 'SENT' THEN now() ELSE sent_at END
           WHERE id = $4`,
          [result.status, result.ref || null, result.error || null, row.id]
        );
        if (result.status === 'SENT') sent += 1;
      } catch (e) {
        const attempts = row.attempts + 1;
        await client.query(
          `UPDATE message_outbox SET attempts = $1, last_error = $2,
             status = CASE WHEN $1 >= $3 THEN 'FAILED' ELSE 'QUEUED' END,
             send_after = now() + make_interval(mins => $1 * 5)
           WHERE id = $4`,
          [attempts, String(e.message).slice(0, 500), MAX_ATTEMPTS, row.id]
        );
      }
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return sent;
}

/** Send immediately (OTP). Throws when no channel can deliver. */
async function sendNow(tenantId, { event, phone, vars }) {
  const tenant = await loadTenant(pool, tenantId);
  const settings = resolveSettings(tenant.config);
  const recipient = normalizePhone(phone);
  if (!recipient) throw Object.assign(new Error('Enter a valid mobile number.'), { status: 400 });
  const body = renderTemplate(settings.reminders.templates[event] || DEFAULT_TEMPLATES[event], {
    hospital_name: tenant.name,
    ...vars,
  });
  let lastError = null;
  for (const channel of ['SMS', 'WHATSAPP']) {
    const cfg = channelConfig(tenant.config, channel);
    if (!isChannelReady(cfg)) continue;
    try {
      await ADAPTERS[cfg.provider](cfg, { event, recipient, body, vars });
      return channel;
    } catch (e) {
      lastError = e;
    }
  }
  throw Object.assign(new Error(lastError ? 'Could not send the verification code. Try again shortly.' : 'Messaging is not configured.'), {
    status: 503,
  });
}

/** Admin "send test message" for one channel; returns the provider reference. */
async function sendTest(tenantId, channel, phone) {
  const tenant = await loadTenant(pool, tenantId);
  const cfg = channelConfig(tenant.config, channel);
  if (!isChannelReady(cfg)) throw Object.assign(new Error(`${channel} is not configured yet.`), { status: 400 });
  const recipient = normalizePhone(phone);
  if (!recipient) throw Object.assign(new Error('Enter a valid mobile number.'), { status: 400 });
  const vars = { hospital_name: tenant.name, patient_name: 'Test', doctor_name: 'Dr. Test', date: 'today', time: 'now' };
  try {
    return await ADAPTERS[cfg.provider](cfg, {
      event: 'REMINDER',
      recipient,
      body: `Test message from ${tenant.name} (IndHMS). Messaging is working.`,
      vars,
    });
  } catch (e) {
    throw Object.assign(new Error(`Provider error: ${e.message}`), { status: 502 });
  }
}

function anyChannelReady(tenantConfig) {
  return CHANNELS.some((c) => isChannelReady(channelConfig(tenantConfig, c)));
}

module.exports = {
  normalizePhone,
  renderTemplate,
  formatWhen,
  doctorLabel,
  enqueue,
  notifyAppointment,
  dispatchDue,
  sendNow,
  sendTest,
  anyChannelReady,
  loadTenant,
};
