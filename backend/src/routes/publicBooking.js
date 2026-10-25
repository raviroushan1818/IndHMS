/**
 * Public (no login) online appointment booking: /api/public/booking/:code/...
 *
 * Patients submit a *request* that holds the slot; front office confirms it and
 * links it to a patient record. Only enabled for hospitals that switch it on.
 */
const express = require('express');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { broadcast } = require('../utils/broadcast');
const { nextFormatted } = require('../utils/counters');
const { sendStoredFile } = require('../utils/objectStorage');
const { getRedis } = require('../redis');
const { resolveSettings } = require('../services/appointmentSettings');
const {
  isIsoDate,
  addDays,
  daysBetween,
  localDate,
  loadAvailability,
  lockDoctorDay,
} = require('../services/availability');
const { enqueue, sendNow, anyChannelReady, normalizePhone, formatWhen, doctorLabel } = require('../services/messaging');

const router = express.Router();

const browseLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false });
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Try again in a few minutes.' },
});
const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many booking requests from this network. Try again later.' },
});

const OTP_TTL = 600;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PENDING_PER_PHONE = 3;

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function loadHospital(code) {
  const r = await pool.query(`SELECT id, name, code, status, config FROM tenants WHERE lower(code) = lower($1)`, [
    String(code || '').slice(0, 50),
  ]);
  const t = r.rows[0];
  if (!t || t.status !== 'active') throw httpError(404, 'Hospital not found.');
  const settings = resolveSettings(t.config);
  if (!settings.online.enabled) throw httpError(404, 'Online booking is not available for this hospital.');
  return { ...t, settings, otpRequired: settings.online.require_otp && anyChannelReady(t.config) };
}

async function onlineDoctors(tenantId, ids = null) {
  const r = await pool.query(
    `SELECT u.id, u.full_name,
            array_agg(DISTINCT s.department_id) AS department_ids,
            COALESCE(array_agg(DISTINCT sp.name) FILTER (WHERE sp.name IS NOT NULL), '{}') AS specialties,
            MIN(s.consult_fee) AS consult_fee
     FROM doctor_schedules s
     JOIN users u ON u.id = s.doctor_id AND u.status = 'active'
     JOIN user_tenant_roles utr ON utr.user_id = u.id AND utr.tenant_id = s.tenant_id AND utr.role = 'doctor' AND utr.status = 'active'
     LEFT JOIN doctor_specialties ds ON ds.doctor_id = u.id AND ds.tenant_id = s.tenant_id
     LEFT JOIN hospital_specialties sp ON sp.id = ds.specialty_id AND sp.is_active
     WHERE s.tenant_id = $1 AND s.is_active AND s.online_enabled
       AND (s.valid_to IS NULL OR s.valid_to >= CURRENT_DATE)
       AND ($2::uuid[] IS NULL OR u.id = ANY($2::uuid[]))
     GROUP BY u.id, u.full_name
     ORDER BY u.full_name`,
    [tenantId, ids]
  );
  return r.rows;
}

function hashOtp(tenantId, phone, code) {
  return crypto.createHash('sha256').update(`${tenantId}:${phone}:${code}`).digest('hex');
}

/** Public projection of a day: no counts of other patients, just what's bookable. */
function publicDay(day) {
  return {
    date: day.date,
    available: day.available,
    off: day.off,
    sessions: day.sessions.map((s) => ({
      schedule_id: s.schedule_id,
      label: s.label,
      mode: s.mode,
      department_id: s.department_id,
      start_time: s.start_time,
      end_time: s.end_time,
      status: s.status,
      available: s.available,
      consult_fee: s.consult_fee,
      token: s.mode === 'TOKEN' && s.available > 0 ? s.token : null,
      slots: s.slots.map((sl) => ({ start: sl.start, time: sl.time, status: sl.status === 'OPEN' ? 'OPEN' : 'TAKEN' })),
    })),
  };
}

router.use(browseLimiter);

router.get(
  '/:code',
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    const tz = h.settings.timezone;
    const doctors = await onlineDoctors(h.id);
    const deptIds = [...new Set(doctors.flatMap((d) => d.department_ids))];
    const depts = deptIds.length
      ? await pool.query(
          `SELECT id, name FROM hospital_departments WHERE tenant_id = $1 AND id = ANY($2::uuid[]) AND is_active ORDER BY display_order, name`,
          [h.id, deptIds]
        )
      : { rows: [] };
    res.json({
      hospital: { name: h.name, code: h.code, has_logo: Boolean(h.config?.logo_path) },
      timezone: tz,
      today: localDate(new Date(), tz),
      max_days_ahead: h.settings.online.max_days_ahead,
      require_otp: h.otpRequired,
      instructions: h.settings.online.instructions || '',
      departments: depts.rows,
      doctors: doctors.map((d) => ({
        id: d.id,
        name: doctorLabel(d.full_name),
        department_ids: d.department_ids,
        specialties: d.specialties,
        consult_fee: d.consult_fee != null ? Number(d.consult_fee) : null,
      })),
    });
  })
);

router.get(
  '/:code/logo',
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    const p = h.config?.logo_path;
    if (!p) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=3600');
    await sendStoredFile(res, { storedPath: p, mime: /\.jpe?g$/i.test(p) ? 'image/jpeg' : /\.webp$/i.test(p) ? 'image/webp' : 'image/png' });
  })
);

router.get(
  '/:code/availability',
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    const tz = h.settings.timezone;
    const today = localDate(new Date(), tz);
    const lastDay = addDays(today, h.settings.online.max_days_ahead);
    const from = isIsoDate(req.query.date) && req.query.date >= today ? req.query.date : today;
    if (from > lastDay) return res.json({ doctor_id: req.query.doctor_id, days: [] });
    const days = Math.min(Math.max(1, Number(req.query.days) || 1), 14, daysBetween(from, lastDay) + 1);
    if (!UUID_RE.test(String(req.query.doctor_id || ''))) throw httpError(400, 'Choose a doctor.');
    const doctors = await onlineDoctors(h.id, [req.query.doctor_id]);
    if (!doctors.length) throw httpError(404, 'Doctor not available for online booking.');
    const [avail] = await loadAvailability(pool, h.id, {
      doctorIds: [doctors[0].id],
      from,
      days,
      tz,
      channel: 'ONLINE',
      minLeadMinutes: h.settings.online.min_lead_minutes,
      onlineOnly: true,
    });
    res.json({ doctor_id: doctors[0].id, days: avail.days.map(publicDay) });
  })
);

router.post(
  '/:code/otp',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    if (!h.otpRequired) return res.status(400).json({ error: 'Verification is not required.' });
    const phone = normalizePhone(req.body?.phone);
    if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const redis = await getRedis();
    await redis.set(`bookotp:${h.id}:${phone}`, JSON.stringify({ hash: hashOtp(h.id, phone, code), tries: 0 }), { EX: OTP_TTL });
    await sendNow(h.id, { event: 'OTP', phone, vars: { otp: code } });
    res.json({ ok: true, expires_in: OTP_TTL });
  })
);

async function verifyOtp(h, phone, code) {
  const redis = await getRedis();
  const key = `bookotp:${h.id}:${phone}`;
  const raw = await redis.get(key);
  if (!raw) throw httpError(400, 'The verification code has expired. Request a new one.');
  const data = JSON.parse(raw);
  if (data.tries >= 5) {
    await redis.del(key);
    throw httpError(400, 'Too many wrong codes. Request a new one.');
  }
  if (data.hash !== hashOtp(h.id, phone, String(code || '').trim())) {
    data.tries += 1;
    await redis.set(key, JSON.stringify(data), { KEEPTTL: true });
    throw httpError(400, 'Incorrect verification code.');
  }
  await redis.del(key);
}

router.post(
  '/:code/requests',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    const tz = h.settings.timezone;
    const b = req.body || {};
    if (b.website) return res.status(400).json({ error: 'Invalid submission.' }); // honeypot
    const name = String(b.patient_name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 160) return res.status(400).json({ error: 'Enter the patient’s full name.' });
    const phone = normalizePhone(b.phone);
    if (!phone) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
    const age = b.age_years === '' || b.age_years == null ? null : Math.round(Number(b.age_years));
    if (age != null && (!Number.isFinite(age) || age < 0 || age > 120)) return res.status(400).json({ error: 'Enter a valid age.' });
    const gender = ['Male', 'Female', 'Other'].includes(b.gender) ? b.gender : null;
    const email = b.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) ? String(b.email).slice(0, 160) : null;
    if (!UUID_RE.test(String(b.doctor_id || '')) || !UUID_RE.test(String(b.schedule_id || ''))) {
      return res.status(400).json({ error: 'Choose a doctor and a time.' });
    }
    if (h.otpRequired) await verifyOtp(h, phone, b.otp);

    const doctors = await onlineDoctors(h.id, [b.doctor_id]);
    if (!doctors.length) return res.status(404).json({ error: 'Doctor not available for online booking.' });

    const pending = await pool.query(
      `SELECT COUNT(*)::int AS n FROM online_booking_requests
       WHERE tenant_id = $1 AND right(phone, 10) = right($2, 10) AND status = 'PENDING'`,
      [h.id, phone]
    );
    if (pending.rows[0].n >= MAX_PENDING_PER_PHONE) {
      return res.status(429).json({ error: 'You already have pending requests. Please wait for the hospital to confirm them.' });
    }

    const scheduledAt = b.scheduled_at ? new Date(b.scheduled_at) : null;
    const date = scheduledAt && !Number.isNaN(scheduledAt.getTime()) ? localDate(scheduledAt, tz) : b.date;
    if (!isIsoDate(date)) return res.status(400).json({ error: 'Choose a valid date.' });
    const today = localDate(new Date(), tz);
    if (date < today || daysBetween(today, date) > h.settings.online.max_days_ahead) {
      return res.status(400).json({ error: 'That date is outside the online booking window.' });
    }

    const client = await pool.connect();
    let row;
    let session;
    try {
      await client.query('BEGIN');
      await lockDoctorDay(client, h.id, b.doctor_id, date);
      const [avail] = await loadAvailability(client, h.id, {
        doctorIds: [b.doctor_id],
        from: date,
        days: 1,
        tz,
        channel: 'ONLINE',
        minLeadMinutes: h.settings.online.min_lead_minutes,
        onlineOnly: true,
      });
      session = avail.days[0].sessions.find((s) => s.schedule_id === b.schedule_id);
      if (!session || session.status === 'LEAVE' || session.status === 'HOLIDAY') {
        throw httpError(409, 'The doctor is not available at this time. Please pick another slot.');
      }
      let at;
      if (session.mode === 'SLOT') {
        const slot = scheduledAt && session.slots.find((sl) => Date.parse(sl.start) === scheduledAt.getTime());
        if (!slot || slot.status !== 'OPEN') throw httpError(409, 'Sorry, that slot was just taken. Please pick another.');
        at = new Date(slot.start);
      } else {
        if (session.available <= 0 || !session.token?.estimated_at) throw httpError(409, 'Sorry, this session is fully booked.');
        at = new Date(session.token.estimated_at);
      }
      const reference = await nextFormatted(client, h.id, 'OB');
      const ins = await client.query(
        `INSERT INTO online_booking_requests
           (tenant_id, reference, doctor_id, department_id, schedule_id, scheduled_at, patient_name, phone, gender, age_years,
            email, reason, phone_verified, ip_address)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         RETURNING *`,
        [
          h.id, reference, b.doctor_id, session.department_id, session.schedule_id, at, name, phone, gender, age, email,
          String(b.reason || '').trim().slice(0, 300) || null, h.otpRequired, String(req.ip || '').slice(0, 64),
        ]
      );
      row = ins.rows[0];
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }

    const when = formatWhen(row.scheduled_at, tz);
    const doctorName = doctorLabel(doctors[0].full_name);
    enqueue(pool, h.id, {
      event: 'ONLINE_RECEIVED',
      phone,
      requestId: row.id,
      dedupe: `ONLINE_RECEIVED:${row.id}`,
      vars: { patient_name: name, doctor_name: doctorName, reference: row.reference, ...when },
    }).catch((e) => console.warn('Online request message failed:', e.message));
    broadcast('ONLINE_REQUESTS_UPDATED', { requestId: row.id }, h.id);
    res.status(201).json({
      reference: row.reference,
      status: row.status,
      scheduled_at: row.scheduled_at,
      mode: session.mode,
      doctor_name: doctorName,
      ...when,
    });
  })
);

async function findRequest(h, reference, phone) {
  const p = normalizePhone(phone);
  if (!p) throw httpError(400, 'Enter the mobile number used for booking.');
  const r = await pool.query(
    `SELECT r.*, u.full_name AS doctor_name, d.name AS department_name, a.status AS appointment_status, a.token_no,
            a.scheduled_at AS appointment_at
     FROM online_booking_requests r
     JOIN users u ON u.id = r.doctor_id
     JOIN hospital_departments d ON d.id = r.department_id
     LEFT JOIN appointments a ON a.id = r.appointment_id
     WHERE r.tenant_id = $1 AND upper(r.reference) = upper($2) AND right(r.phone, 10) = right($3, 10)`,
    [h.id, String(reference || '').trim().slice(0, 30), p]
  );
  if (!r.rows.length) throw httpError(404, 'No booking found for this reference and mobile number.');
  return r.rows[0];
}

function publicRequest(r, tz) {
  const at = r.appointment_at || r.scheduled_at;
  let status = r.status;
  if (r.status === 'CONFIRMED' && r.appointment_status === 'CANCELLED') status = 'CANCELLED';
  return {
    reference: r.reference,
    status,
    patient_name: r.patient_name,
    doctor_name: doctorLabel(r.doctor_name),
    department_name: r.department_name,
    scheduled_at: at,
    ...formatWhen(at, tz),
    token_no: r.token_no || null,
    note: r.decision_note || null,
    can_cancel: r.status === 'PENDING' || (r.status === 'CONFIRMED' && r.appointment_status === 'SCHEDULED'),
  };
}

router.get(
  '/:code/requests/:reference',
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    const r = await findRequest(h, req.params.reference, req.query.phone);
    res.json(publicRequest(r, h.settings.timezone));
  })
);

router.post(
  '/:code/requests/:reference/cancel',
  submitLimiter,
  asyncHandler(async (req, res) => {
    const h = await loadHospital(req.params.code);
    const r = await findRequest(h, req.params.reference, req.body?.phone);
    if (r.status === 'PENDING') {
      await pool.query(`UPDATE online_booking_requests SET status = 'CANCELLED', decided_at = now(), decision_note = 'Cancelled by patient' WHERE id = $1`, [r.id]);
    } else if (r.status === 'CONFIRMED' && r.appointment_status === 'SCHEDULED') {
      await pool.query(
        `UPDATE appointments SET status = 'CANCELLED', cancel_reason = 'Cancelled by patient (online)', cancelled_at = now(), updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'SCHEDULED'`,
        [r.appointment_id]
      );
      await pool.query(
        `INSERT INTO appointment_events (tenant_id, appointment_id, event, details) VALUES ($1, $2, 'CANCELLED', '{"by":"patient_online"}'::jsonb)`,
        [h.id, r.appointment_id]
      );
      broadcast('APPOINTMENTS_UPDATED', { appointmentId: r.appointment_id }, h.id);
    } else {
      return res.status(400).json({ error: 'This booking can no longer be cancelled online. Please call the hospital.' });
    }
    broadcast('ONLINE_REQUESTS_UPDATED', { requestId: r.id }, h.id);
    const fresh = await findRequest(h, req.params.reference, req.body?.phone);
    res.json(publicRequest(fresh, h.settings.timezone));
  })
);

module.exports = router;
