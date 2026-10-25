/**
 * Per-hospital appointment settings, stored in tenants.config.appointments and
 * tenants.config.messaging. Provider secrets are encrypted at rest and never returned.
 */
const { encrypt, decrypt } = require('../utils/crypto');

const DEFAULT_TZ = 'Asia/Kolkata';

const DEFAULT_TEMPLATES = {
  BOOKED:
    'Dear {patient_name}, your appointment with {doctor_name} ({department}) at {hospital_name} is confirmed for {date} at {time}.{token_line} Ref: {reference}',
  RESCHEDULED:
    'Dear {patient_name}, your appointment with {doctor_name} at {hospital_name} has been moved to {date} at {time}.{token_line}',
  CANCELLED:
    'Dear {patient_name}, your appointment with {doctor_name} at {hospital_name} on {date} at {time} has been cancelled. Please call us to rebook.',
  REMINDER:
    'Reminder: {patient_name}, you have an appointment with {doctor_name} at {hospital_name} on {date} at {time}.{token_line} Please arrive 10 minutes early.',
  ONLINE_RECEIVED:
    'Dear {patient_name}, we received your appointment request ({reference}) with {doctor_name} for {date} at {time}. {hospital_name} will confirm shortly.',
  ONLINE_REJECTED:
    'Dear {patient_name}, {hospital_name} could not confirm your appointment request ({reference}). {note}',
  OTP: '{otp} is your verification code for booking an appointment at {hospital_name}. It is valid for 10 minutes.',
};

const MESSAGE_EVENTS = Object.keys(DEFAULT_TEMPLATES);

const DEFAULTS = {
  timezone: DEFAULT_TZ,
  booking_window_days: 60,
  allow_unscheduled: true,
  auto_no_show: true,
  online: {
    enabled: false,
    require_otp: false,
    min_lead_minutes: 120,
    max_days_ahead: 14,
    instructions: '',
  },
  reminders: {
    enabled: false,
    offsets_hours: [24, 2],
    channels: ['WHATSAPP', 'SMS'],
    events: { BOOKED: true, RESCHEDULED: true, CANCELLED: true, REMINDER: true, ONLINE_RECEIVED: true, ONLINE_REJECTED: true },
    templates: {},
  },
};

const PROVIDERS = {
  WHATSAPP: {
    meta_cloud: {
      label: 'WhatsApp Cloud API (Meta)',
      fields: ['phone_number_id', 'access_token', 'api_version'],
      secret: ['access_token'],
    },
  },
  SMS: {
    msg91: {
      label: 'MSG91 (DLT flow)',
      fields: ['auth_key', 'sender_id'],
      secret: ['auth_key'],
    },
  },
};

function isPlainObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, over) {
  if (!isPlainObject(over)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function resolveSettings(tenantConfig) {
  const s = deepMerge(DEFAULTS, tenantConfig?.appointments || {});
  if (!isValidTimezone(s.timezone)) s.timezone = DEFAULT_TZ;
  s.reminders.templates = { ...DEFAULT_TEMPLATES, ...(s.reminders.templates || {}) };
  return s;
}

/** Normalise an admin PATCH into a safe settings object (unknown keys dropped). */
function sanitizeSettingsInput(input, current) {
  const next = deepMerge(current, {});
  const num = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  if (input.timezone !== undefined) {
    if (!isValidTimezone(input.timezone)) {
      const err = new Error('Unknown timezone.');
      err.status = 400;
      throw err;
    }
    next.timezone = input.timezone;
  }
  if (input.booking_window_days !== undefined) next.booking_window_days = num(input.booking_window_days, 1, 365, 60);
  if (input.allow_unscheduled !== undefined) next.allow_unscheduled = Boolean(input.allow_unscheduled);
  if (input.auto_no_show !== undefined) next.auto_no_show = Boolean(input.auto_no_show);
  if (isPlainObject(input.online)) {
    const o = input.online;
    if (o.enabled !== undefined) next.online.enabled = Boolean(o.enabled);
    if (o.require_otp !== undefined) next.online.require_otp = Boolean(o.require_otp);
    if (o.min_lead_minutes !== undefined) next.online.min_lead_minutes = num(o.min_lead_minutes, 0, 10080, 120);
    if (o.max_days_ahead !== undefined) next.online.max_days_ahead = num(o.max_days_ahead, 1, 180, 14);
    if (o.instructions !== undefined) next.online.instructions = String(o.instructions || '').slice(0, 1000);
  }
  if (isPlainObject(input.reminders)) {
    const r = input.reminders;
    if (r.enabled !== undefined) next.reminders.enabled = Boolean(r.enabled);
    if (Array.isArray(r.offsets_hours)) {
      next.reminders.offsets_hours = [...new Set(r.offsets_hours.map((h) => num(h, 1, 168, 0)).filter(Boolean))]
        .sort((a, b) => b - a)
        .slice(0, 3);
    }
    if (Array.isArray(r.channels)) {
      next.reminders.channels = r.channels.filter((c) => ['WHATSAPP', 'SMS'].includes(c));
    }
    if (isPlainObject(r.events)) {
      next.reminders.events = { ...next.reminders.events };
      for (const ev of MESSAGE_EVENTS) if (r.events[ev] !== undefined) next.reminders.events[ev] = Boolean(r.events[ev]);
    }
    if (isPlainObject(r.templates)) {
      const t = {};
      for (const ev of MESSAGE_EVENTS) {
        const v = r.templates[ev];
        if (typeof v === 'string' && v.trim() && v.trim() !== DEFAULT_TEMPLATES[ev]) t[ev] = v.trim().slice(0, 1000);
      }
      next.reminders.templates = t;
    }
  }
  // Only overrides are stored; defaults are applied at read time.
  next.reminders.templates = Object.fromEntries(
    Object.entries(next.reminders.templates || {}).filter(([ev, v]) => v && v !== DEFAULT_TEMPLATES[ev])
  );
  return next;
}

/* ---------- Messaging channel configuration ---------- */

function channelConfig(tenantConfig, channel) {
  const raw = tenantConfig?.messaging?.[channel.toLowerCase()] || {};
  const providerDef = PROVIDERS[channel]?.[raw.provider];
  const cfg = { enabled: Boolean(raw.enabled), provider: raw.provider || '', templates: raw.templates || {} };
  if (!providerDef) return cfg;
  for (const f of providerDef.fields) {
    if (providerDef.secret.includes(f)) {
      try {
        cfg[f] = raw[`${f}_enc`] ? decrypt(raw[`${f}_enc`]) : '';
      } catch {
        cfg[f] = '';
      }
    } else {
      cfg[f] = raw[f] || '';
    }
  }
  return cfg;
}

function isChannelReady(cfg) {
  if (!cfg?.enabled || !cfg.provider) return false;
  const channel = Object.keys(PROVIDERS).find((c) => PROVIDERS[c][cfg.provider]);
  const def = channel && PROVIDERS[channel][cfg.provider];
  if (!def) return false;
  return def.fields.filter((f) => f !== 'api_version').every((f) => String(cfg[f] || '').trim());
}

/** Public view of messaging config: secrets replaced by a "set" flag. */
function maskedMessaging(tenantConfig) {
  const out = {};
  for (const channel of Object.keys(PROVIDERS)) {
    const raw = tenantConfig?.messaging?.[channel.toLowerCase()] || {};
    const def = PROVIDERS[channel][raw.provider];
    const view = { enabled: Boolean(raw.enabled), provider: raw.provider || '', templates: raw.templates || {} };
    if (def) {
      for (const f of def.fields) {
        if (def.secret.includes(f)) view[`${f}_set`] = Boolean(raw[`${f}_enc`]);
        else view[f] = raw[f] || '';
      }
    }
    view.ready = isChannelReady(channelConfig(tenantConfig, channel));
    out[channel] = view;
  }
  return out;
}

/** Merge an admin update for one channel into tenants.config.messaging. */
function applyMessagingInput(tenantConfig, channel, input) {
  const key = channel.toLowerCase();
  const current = { ...(tenantConfig?.messaging?.[key] || {}) };
  if (input.provider !== undefined) {
    if (input.provider && !PROVIDERS[channel][input.provider]) {
      const err = new Error('Unknown provider.');
      err.status = 400;
      throw err;
    }
    current.provider = input.provider || '';
  }
  if (input.enabled !== undefined) current.enabled = Boolean(input.enabled);
  const def = PROVIDERS[channel][current.provider];
  if (def) {
    for (const f of def.fields) {
      if (input[f] === undefined) continue;
      const v = String(input[f] || '').trim().slice(0, 600);
      if (def.secret.includes(f)) {
        if (v) current[`${f}_enc`] = encrypt(v);
      } else {
        current[f] = v;
      }
    }
  }
  if (isPlainObject(input.templates)) {
    // Provider-side template ids / names per event (WhatsApp template name, DLT template id).
    const t = {};
    for (const ev of MESSAGE_EVENTS) {
      const v = input.templates[ev];
      if (isPlainObject(v)) {
        t[ev] = {
          id: String(v.id || '').trim().slice(0, 120),
          language: String(v.language || '').trim().slice(0, 12),
          params: Array.isArray(v.params) ? v.params.map(String).slice(0, 10) : [],
        };
      }
    }
    current.templates = t;
  }
  return { ...(tenantConfig?.messaging || {}), [key]: current };
}

module.exports = {
  DEFAULT_TZ,
  DEFAULT_TEMPLATES,
  MESSAGE_EVENTS,
  PROVIDERS,
  resolveSettings,
  sanitizeSettingsInput,
  channelConfig,
  isChannelReady,
  maskedMessaging,
  applyMessagingInput,
  isValidTimezone,
};
