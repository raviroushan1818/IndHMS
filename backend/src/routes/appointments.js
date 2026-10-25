const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { nextCounter } = require('../utils/counters');
const {
  listDepartments,
  listSpecialties,
  assertDepartment,
  assertSpecialty,
  assertDoctorInDepartment,
} = require('../services/taxonomy');
const {
  resolveSettings,
  sanitizeSettingsInput,
  maskedMessaging,
  applyMessagingInput,
  PROVIDERS,
  DEFAULT_TEMPLATES,
} = require('../services/appointmentSettings');
const {
  isIsoDate,
  addDays,
  daysBetween,
  zonedToUtc,
  localDate,
  loadAvailability,
  lockDoctorDay,
} = require('../services/availability');
const { notifyAppointment, enqueue, sendTest, loadTenant, formatWhen, doctorLabel } = require('../services/messaging');

const router = express.Router();
router.use(requireAuth, requireTenant);

const STAFF = ['hospital_admin', 'reception', 'doctor', 'billing', 'nurse'];
const BOOKERS = ['hospital_admin', 'reception', 'doctor'];
const FRONT_OFFICE = ['hospital_admin', 'reception'];
const SOURCES = ['FRONT_DESK', 'WALK_IN', 'PHONE', 'FOLLOW_UP', 'ONLINE'];
const VISIT_TYPES = ['NEW', 'FOLLOW_UP', 'REVIEW'];
const ACTIVE_STATUSES = ['SCHEDULED', 'ARRIVED', 'CHECKED_IN'];

const SLOT_MESSAGES = {
  FULL: 'This slot has just been taken. Pick another time.',
  RESERVED: 'The remaining slots in this session are held for walk-ins.',
  UNAVAILABLE: 'This slot is not available for this kind of booking.',
  PAST: 'That slot has already started.',
  BLOCKED: 'The doctor is unavailable at this time.',
};

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, extra });
}

function isAdmin(req) {
  return Boolean(req.user?.is_superadmin) || (req.roles || []).includes('hospital_admin');
}

async function getTenant(db, tenantId) {
  const t = await db.query('SELECT id, name, code, config FROM tenants WHERE id = $1', [tenantId]);
  const row = t.rows[0] || { config: {} };
  return { ...row, settings: resolveSettings(row.config) };
}

async function logEvent(db, tenantId, appointmentId, event, details, actorId) {
  await db.query(
    `INSERT INTO appointment_events (tenant_id, appointment_id, event, details, actor_id) VALUES ($1, $2, $3, $4, $5)`,
    [tenantId, appointmentId, event, JSON.stringify(details || {}), actorId || null]
  );
}

function tokenCounterKey(doctorOrDept, date, scheduleId) {
  const h = crypto.createHash('sha1').update(`${doctorOrDept}:${scheduleId || '-'}`).digest('hex').slice(0, 16);
  return `apt:${date}:${h}`;
}

function clampDays(v, max = 31) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(1, Math.round(n))) : 1;
}

async function activeDoctors(db, tenantId, { departmentId = null, ids = null } = {}) {
  const r = await db.query(
    `SELECT DISTINCT u.id, u.full_name
     FROM user_tenant_roles utr
     JOIN users u ON u.id = utr.user_id
     LEFT JOIN doctor_departments dd ON dd.doctor_id = u.id AND dd.tenant_id = utr.tenant_id
     WHERE utr.tenant_id = $1 AND utr.role = 'doctor' AND utr.status = 'active' AND u.status = 'active'
       AND ($2::uuid IS NULL OR dd.department_id = $2::uuid)
       AND ($3::uuid[] IS NULL OR u.id = ANY($3::uuid[]))
     ORDER BY u.full_name`,
    [tenantId, departmentId, ids]
  );
  return r.rows;
}

const LIST_SELECT = `
  SELECT a.*,
         p.full_name, p.gender, p.phone_number, p.date_of_birth,
         p.care_of, p.govt_id_type, p.govt_id_number,
         p.address_line1, p.address_line2, p.city, p.state, p.pincode,
         u.full_name AS doctor_name,
         d.name AS department_name,
         sp.name AS specialty_name,
         s.booking_mode, s.label AS session_label, s.room,
         e.visit_status AS encounter_visit_status
  FROM appointments a
  JOIN patients p ON p.uhid = a.uhid AND p.tenant_id = a.tenant_id
  LEFT JOIN users u ON u.id = a.doctor_id
  LEFT JOIN hospital_departments d ON d.id = a.department_id
  LEFT JOIN hospital_specialties sp ON sp.id = a.specialty_id
  LEFT JOIN doctor_schedules s ON s.id = a.schedule_id
  LEFT JOIN encounters e ON e.id = a.encounter_id`;

/* =====================================================================
 * Booking core — every create / reschedule / online confirmation goes
 * through here so availability rules are enforced in one place.
 * ===================================================================== */

function pickWalkInSession(sessions, now) {
  const nowMs = now.getTime();
  const usable = sessions.filter((s) => !['LEAVE', 'HOLIDAY'].includes(s.status));
  const running = usable.filter((s) => Date.parse(s.start) <= nowMs && Date.parse(s.end) > nowMs);
  const upcoming = usable.filter((s) => Date.parse(s.start) > nowMs);
  return (
    running.find((s) => s.available > 0) ||
    upcoming.find((s) => s.available > 0) ||
    running[0] ||
    upcoming[0] ||
    null
  );
}

/**
 * @returns {{ appointment: object, overbooked: boolean }}
 */
async function bookInTx(client, ctx, input) {
  const { tenantId, userId, settings } = ctx;
  const now = ctx.now || new Date();
  const tz = settings.timezone;
  const source = SOURCES.includes(input.booking_source) ? input.booking_source : 'FRONT_DESK';
  const visitType = VISIT_TYPES.includes(input.visit_type)
    ? input.visit_type
    : source === 'FOLLOW_UP'
      ? 'FOLLOW_UP'
      : 'NEW';
  const overbook = Boolean(input.overbook);
  const isWalkIn = source === 'WALK_IN';

  if (!input.uhid) throw httpError(400, 'Select a patient.');
  if (!input.department_id) throw httpError(400, 'Department is required.');
  const patient = await client.query('SELECT uhid, full_name FROM patients WHERE uhid = $1 AND tenant_id = $2', [
    input.uhid,
    tenantId,
  ]);
  if (!patient.rows.length) throw httpError(404, 'Patient not found.');
  await assertDepartment(client, tenantId, input.department_id);
  await assertSpecialty(client, tenantId, input.specialty_id || null, input.department_id);

  const doctorId = input.doctor_id || null;
  if (doctorId) {
    const doc = await client.query(
      `SELECT 1 FROM user_tenant_roles WHERE user_id = $1 AND tenant_id = $2 AND role = 'doctor' AND status = 'active'`,
      [doctorId, tenantId]
    );
    if (!doc.rows.length) throw httpError(400, 'Selected doctor is not active for this hospital.');
    await assertDoctorInDepartment(client, tenantId, doctorId, input.department_id);
  }

  let scheduledAt = input.scheduled_at ? new Date(input.scheduled_at) : null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) throw httpError(400, 'Invalid appointment time.');
  if (!scheduledAt && !isWalkIn && !(input.schedule_id && isIsoDate(input.date))) {
    throw httpError(400, 'Pick a slot for the appointment.');
  }
  const today = localDate(now, tz);
  const date = scheduledAt ? localDate(scheduledAt, tz) : isWalkIn ? today : input.date;
  if (date < today) throw httpError(400, 'Appointments cannot be booked in the past.');

  let scheduleId = null;
  let durationMin = Math.min(240, Math.max(5, Number(input.duration_min) || 15));
  let isOverbook = false;

  if (doctorId) {
    await lockDoctorDay(client, tenantId, doctorId, date);
    const [avail] = await loadAvailability(client, tenantId, {
      doctorIds: [doctorId],
      from: date,
      days: 1,
      tz,
      channel: isWalkIn ? 'WALK_IN' : 'STAFF',
      now,
    });

    if (!avail.has_schedule) {
      if (!settings.allow_unscheduled && !overbook && !isWalkIn) {
        throw httpError(400, 'This doctor has no OPD schedule yet. Add availability first, or book as an overbook.', {
          code: 'NO_SCHEDULE',
        });
      }
      if (!scheduledAt) scheduledAt = now;
      if (!isWalkIn && !overbook) {
        const end = new Date(scheduledAt.getTime() + durationMin * 60000);
        const clash = await client.query(
          `SELECT 1 FROM appointments
           WHERE tenant_id = $1 AND doctor_id = $2 AND status = ANY($5::text[])
             AND scheduled_at < $4 AND scheduled_at + make_interval(mins => duration_min) > $3
           LIMIT 1`,
          [tenantId, doctorId, scheduledAt, end, ['SCHEDULED', 'ARRIVED']]
        );
        if (clash.rows.length) {
          throw httpError(409, 'The doctor already has an appointment at this time.', { code: 'SLOT_FULL' });
        }
      }
    } else {
      const { sessions } = avail.days[0];
      let session = null;
      if (input.schedule_id) session = sessions.find((s) => s.schedule_id === input.schedule_id) || null;
      else if (scheduledAt) {
        session =
          sessions.find((s) => scheduledAt.getTime() >= Date.parse(s.start) && scheduledAt.getTime() < Date.parse(s.end)) ||
          null;
      } else if (isWalkIn) session = pickWalkInSession(sessions, now);

      if (!session) {
        if (isWalkIn) {
          scheduledAt = scheduledAt || now;
          isOverbook = true;
        } else if (overbook && scheduledAt) {
          isOverbook = true;
        } else {
          throw httpError(409, 'The doctor is not available at this time. Pick a slot from the schedule.', {
            code: 'OUTSIDE_SCHEDULE',
          });
        }
      } else {
        if (['LEAVE', 'HOLIDAY'].includes(session.status)) {
          throw httpError(
            409,
            session.status === 'HOLIDAY'
              ? `The hospital is closed on this day${session.reason ? ` (${session.reason})` : ''}.`
              : `The doctor is on leave on this day${session.reason ? ` (${session.reason})` : ''}.`,
            { code: 'ON_LEAVE' }
          );
        }
        scheduleId = session.schedule_id;
        durationMin = session.slot_minutes;
        if (!overbook && !isWalkIn && daysBetween(today, date) > session.booking_window_days) {
          throw httpError(400, `Bookings for this session open ${session.booking_window_days} days in advance.`, {
            code: 'WINDOW',
          });
        }

        if (session.mode === 'SLOT') {
          if (isWalkIn && !scheduledAt) {
            const open = session.slots.find((sl) => sl.status === 'OPEN');
            if (open) scheduledAt = new Date(open.start);
            else {
              scheduledAt = now;
              isOverbook = true;
            }
          } else {
            const slot = session.slots.find((sl) => Date.parse(sl.start) === scheduledAt.getTime());
            if (!slot) throw httpError(400, 'That time is not a valid slot for this session.', { code: 'INVALID_SLOT' });
            if (slot.status !== 'OPEN') {
              const overridable = ['FULL', 'RESERVED', 'UNAVAILABLE'].includes(slot.status) || (isWalkIn && slot.status === 'PAST');
              if ((overbook || isWalkIn) && overridable) isOverbook = true;
              else throw httpError(409, SLOT_MESSAGES[slot.status] || 'Slot unavailable.', { code: `SLOT_${slot.status}` });
            }
          }
        } else {
          if (session.status === 'CLOSED' && !isWalkIn && !overbook) {
            throw httpError(409, 'This session is already over.', { code: 'SESSION_CLOSED' });
          }
          if (session.available <= 0 || session.status === 'CLOSED') {
            if (overbook || isWalkIn) isOverbook = true;
            else throw httpError(409, 'All tokens for this session are taken.', { code: 'SESSION_FULL' });
          }
          const sessionOver = Date.parse(session.end) <= now.getTime();
          scheduledAt =
            isWalkIn && sessionOver
              ? now
              : session.token?.estimated_at && !isOverbook
                ? new Date(session.token.estimated_at)
                : scheduledAt || new Date(Math.max(now.getTime(), Date.parse(session.start)));
        }
      }
    }
  } else if (!scheduledAt) {
    scheduledAt = now;
  }

  if (!isWalkIn && !overbook && scheduledAt.getTime() < now.getTime() - 5 * 60000) {
    throw httpError(400, 'That time has already passed.');
  }

  if (doctorId) {
    const dayStart = zonedToUtc(date, 0, tz);
    const dayEnd = zonedToUtc(addDays(date, 1), 0, tz);
    const dup = await client.query(
      `SELECT id FROM appointments
       WHERE tenant_id = $1 AND uhid = $2 AND doctor_id = $3 AND status = ANY($4::text[])
         AND scheduled_at >= $5 AND scheduled_at < $6
       LIMIT 1`,
      [tenantId, input.uhid, doctorId, ACTIVE_STATUSES, dayStart, dayEnd]
    );
    if (dup.rows.length) {
      throw httpError(409, `${patient.rows[0].full_name} already has an appointment with this doctor on this day.`, {
        code: 'DUPLICATE',
        appointment_id: dup.rows[0].id,
      });
    }
  }

  const tokenNo = await nextCounter(client, tenantId, tokenCounterKey(doctorId || input.department_id, date, scheduleId));
  const inserted = await client.query(
    `INSERT INTO appointments
       (tenant_id, uhid, doctor_id, department_id, specialty_id, scheduled_at, duration_min, reason, notes, status,
        created_by, schedule_id, token_no, booking_source, visit_type, is_overbook, rescheduled_from, source_encounter_id, booked_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'SCHEDULED',$10,$11,$12,$13,$14,$15,$16,$17, now())
     RETURNING *`,
    [
      tenantId,
      input.uhid,
      doctorId,
      input.department_id,
      input.specialty_id || null,
      scheduledAt,
      durationMin,
      String(input.reason || '').trim().slice(0, 500) || null,
      String(input.notes || '').trim().slice(0, 1000) || null,
      userId,
      scheduleId,
      tokenNo,
      source,
      visitType,
      isOverbook,
      input.rescheduled_from || null,
      input.source_encounter_id || null,
    ]
  );
  const appt = inserted.rows[0];
  await logEvent(
    client,
    tenantId,
    appt.id,
    'BOOKED',
    { source, overbook: isOverbook, rescheduled_from: input.rescheduled_from || null },
    userId
  );
  return { appointment: appt, overbooked: isOverbook };
}

/** Next few open slots for the same doctor, offered when a booking is refused. */
async function suggestAlternatives(tenantId, doctorId, fromDate, tz, limit = 4) {
  if (!doctorId || !isIsoDate(fromDate)) return [];
  const [avail] = await loadAvailability(pool, tenantId, { doctorIds: [doctorId], from: fromDate, days: 14, tz });
  const out = [];
  for (const day of avail?.days || []) {
    for (const s of day.sessions) {
      if (s.mode === 'SLOT') {
        for (const sl of s.slots) {
          if (sl.status === 'OPEN') out.push({ date: day.date, schedule_id: s.schedule_id, scheduled_at: sl.start, time: sl.time, mode: 'SLOT' });
          if (out.length >= limit) return out;
        }
      } else if (s.available > 0) {
        out.push({ date: day.date, schedule_id: s.schedule_id, scheduled_at: s.token?.estimated_at, time: s.start_time, mode: 'TOKEN', token: s.token?.next });
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

async function runBooking(req, res, input, { notifyEvent = 'BOOKED', before = null, after = null } = {}) {
  const tenant = await getTenant(pool, req.tenantId);
  const client = await pool.connect();
  let result;
  try {
    await client.query('BEGIN');
    const ctxExtra = before ? await before(client, tenant) : {};
    result = await bookInTx(client, { tenantId: req.tenantId, userId: req.userId, settings: tenant.settings }, { ...input, ...ctxExtra });
    if (after) await after(client, result, tenant);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (!e.status) throw e;
    const body = { error: e.message, ...(e.extra || {}) };
    if (e.status === 409 && input.doctor_id && e.extra?.code !== 'DUPLICATE') {
      const from = input.scheduled_at ? localDate(new Date(input.scheduled_at), tenant.settings.timezone) : input.date;
      body.alternatives = await suggestAlternatives(req.tenantId, input.doctor_id, from, tenant.settings.timezone).catch(() => []);
    }
    res.status(e.status).json(body);
    return null;
  } finally {
    client.release();
  }
  const appt = result.appointment;
  if (notifyEvent && appt.booking_source !== 'WALK_IN') notifyAppointment(req.tenantId, appt.id, notifyEvent);
  broadcast('APPOINTMENT_BOOKED', { appointmentId: appt.id, uhid: appt.uhid, doctorId: appt.doctor_id }, req.tenantId);
  return { ...result, tenant };
}

/* =====================================================================
 * Read endpoints
 * ===================================================================== */

router.get(
  '/meta',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const tz = tenant.settings.timezone;
    const [departments, doctors, pending] = await Promise.all([
      listDepartments(pool, req.tenantId),
      pool.query(
        `SELECT u.id, u.full_name,
                COALESCE(array_agg(DISTINCT dd.department_id) FILTER (WHERE dd.department_id IS NOT NULL), '{}') AS department_ids,
                EXISTS (SELECT 1 FROM doctor_schedules s WHERE s.tenant_id = utr.tenant_id AND s.doctor_id = u.id AND s.is_active) AS has_schedule
         FROM user_tenant_roles utr
         JOIN users u ON u.id = utr.user_id
         LEFT JOIN doctor_departments dd ON dd.doctor_id = u.id AND dd.tenant_id = utr.tenant_id
         WHERE utr.tenant_id = $1 AND utr.role = 'doctor' AND utr.status = 'active' AND u.status = 'active'
         GROUP BY u.id, u.full_name, utr.tenant_id
         ORDER BY u.full_name`,
        [req.tenantId]
      ),
      pool.query(`SELECT COUNT(*)::int AS n FROM online_booking_requests WHERE tenant_id = $1 AND status = 'PENDING'`, [
        req.tenantId,
      ]),
    ]);
    const roles = req.roles || [];
    res.json({
      timezone: tz,
      today: localDate(new Date(), tz),
      now: new Date().toISOString(),
      hospital: { name: tenant.name, code: tenant.code },
      settings: {
        allow_unscheduled: tenant.settings.allow_unscheduled,
        booking_window_days: tenant.settings.booking_window_days,
        online_enabled: tenant.settings.online.enabled,
        reminders_enabled: tenant.settings.reminders.enabled,
      },
      online_url: `${config.appUrl.replace(/\/$/, '')}/book/${encodeURIComponent(tenant.code || '')}`,
      departments,
      doctors: doctors.rows,
      pending_online: pending.rows[0].n,
      me: {
        id: req.userId,
        roles,
        is_admin: isAdmin(req),
        is_doctor: roles.includes('doctor'),
        can_book: isAdmin(req) || roles.some((r) => BOOKERS.includes(r)),
        front_office: isAdmin(req) || roles.includes('reception'),
      },
    });
  })
);

router.get(
  '/',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const tz = tenant.settings.timezone;
    const today = localDate(new Date(), tz);
    const from = isIsoDate(req.query.from) ? req.query.from : isIsoDate(req.query.date) ? req.query.date : today;
    const to = isIsoDate(req.query.to) ? req.query.to : from;
    if (daysBetween(from, to) > 62 || to < from) return res.status(400).json({ error: 'Choose a range of up to 62 days.' });
    const q = String(req.query.q || '').trim();
    const rows = await pool.query(
      `${LIST_SELECT}
       WHERE a.tenant_id = $1
         AND a.scheduled_at >= $2 AND a.scheduled_at < $3
         AND ($4::uuid IS NULL OR a.doctor_id = $4)
         AND ($5::text IS NULL OR a.status = $5)
         AND ($6::uuid IS NULL OR a.department_id = $6)
         AND ($7::uuid IS NULL OR a.specialty_id = $7)
         AND ($8::text IS NULL OR a.uhid = $8)
         AND ($9::text = '' OR p.full_name ILIKE '%' || $9 || '%' OR a.uhid ILIKE '%' || $9 || '%' OR p.phone_number ILIKE '%' || $9 || '%')
       ORDER BY a.scheduled_at ASC, a.token_no ASC
       LIMIT 2000`,
      [
        req.tenantId,
        zonedToUtc(from, 0, tz),
        zonedToUtc(addDays(to, 1), 0, tz),
        req.query.doctor_id || null,
        req.query.status || null,
        req.query.department_id || null,
        req.query.specialty_id || null,
        req.query.uhid || null,
        q,
      ]
    );
    res.json(rows.rows);
  })
);

router.get(
  '/taxonomy',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      const departmentId = req.query.department_id || null;
      const [departments, specialties] = await Promise.all([
        listDepartments(client, req.tenantId),
        listSpecialties(client, req.tenantId, { departmentId }),
      ]);
      res.json({ departments, specialties });
    } finally {
      client.release();
    }
  })
);

router.get(
  '/doctors',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const departmentId = req.query.department_id || null;
    const specialtyId = req.query.specialty_id || null;
    const rows = await pool.query(
      `SELECT DISTINCT u.id, u.full_name, u.email
       FROM user_tenant_roles utr
       JOIN users u ON u.id = utr.user_id
       LEFT JOIN doctor_departments dd ON dd.doctor_id = u.id AND dd.tenant_id = utr.tenant_id
       LEFT JOIN doctor_specialties ds ON ds.doctor_id = u.id AND ds.tenant_id = utr.tenant_id
       WHERE utr.tenant_id = $1
         AND utr.role = 'doctor'
         AND utr.status = 'active'
         AND u.status = 'active'
         AND ($2::uuid IS NULL OR dd.department_id = $2::uuid)
         AND ($3::uuid IS NULL OR ds.specialty_id = $3::uuid)
       ORDER BY u.full_name`,
      [req.tenantId, departmentId, specialtyId]
    );
    res.json(rows.rows);
  })
);

/**
 * Slot / token availability for one or more doctors.
 * ?doctor_id=a,b | ?department_id=…  &date=YYYY-MM-DD &days=1..31 &channel=STAFF|WALK_IN
 */
router.get(
  '/availability',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const tz = tenant.settings.timezone;
    const date = isIsoDate(req.query.date) ? req.query.date : localDate(new Date(), tz);
    const days = clampDays(req.query.days);
    const channel = req.query.channel === 'WALK_IN' ? 'WALK_IN' : 'STAFF';
    const ids = String(req.query.doctor_id || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const doctors = await activeDoctors(pool, req.tenantId, {
      departmentId: ids.length ? null : req.query.department_id || null,
      ids: ids.length ? ids : null,
    });
    const avail = await loadAvailability(pool, req.tenantId, {
      doctorIds: doctors.map((d) => d.id),
      from: date,
      days,
      tz,
      channel,
    });
    const names = Object.fromEntries(doctors.map((d) => [d.id, d.full_name]));
    res.json({
      timezone: tz,
      from: date,
      days,
      doctors: avail.map((a) => ({ ...a, doctor_name: names[a.doctor_id] })),
    });
  })
);

/** Earliest open slot in a department (or for one doctor), scanning up to 30 days. */
router.get(
  '/next-available',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const tz = tenant.settings.timezone;
    const doctors = await activeDoctors(pool, req.tenantId, {
      departmentId: req.query.doctor_id ? null : req.query.department_id || null,
      ids: req.query.doctor_id ? [req.query.doctor_id] : null,
    });
    const today = localDate(new Date(), tz);
    let from = isIsoDate(req.query.from) && req.query.from > today ? req.query.from : today;
    const results = [];
    for (let week = 0; week < 5 && doctors.length; week += 1) {
      const avail = await loadAvailability(pool, req.tenantId, { doctorIds: doctors.map((d) => d.id), from, days: 7, tz });
      for (const doc of avail) {
        if (results.some((r) => r.doctor_id === doc.doctor_id)) continue;
        for (const day of doc.days) {
          const session = day.sessions.find((s) => s.available > 0);
          if (!session) continue;
          const slot = session.mode === 'SLOT' ? session.slots.find((sl) => sl.status === 'OPEN') : null;
          results.push({
            doctor_id: doc.doctor_id,
            doctor_name: doctors.find((d) => d.id === doc.doctor_id)?.full_name,
            date: day.date,
            schedule_id: session.schedule_id,
            mode: session.mode,
            scheduled_at: slot ? slot.start : session.token?.estimated_at,
            time: slot ? slot.time : session.start_time,
            token: session.mode === 'TOKEN' ? session.token?.next : null,
          });
          break;
        }
      }
      if (results.length === doctors.length) break;
      from = addDays(from, 7);
    }
    results.sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
    res.json(results);
  })
);

/** Follow-up dates set by doctors that have no booking yet. */
router.get(
  '/follow-ups',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const tz = tenant.settings.timezone;
    const today = localDate(new Date(), tz);
    const from = isIsoDate(req.query.from) ? req.query.from : addDays(today, -7);
    const to = isIsoDate(req.query.to) ? req.query.to : addDays(today, 14);
    const r = await pool.query(
      `SELECT e.id AS encounter_id, e.uhid, e.follow_up_at::date::text AS follow_up_date,
              e.primary_doctor_id AS doctor_id, e.department_id, e.specialty_id,
              p.full_name, p.phone_number, p.gender, p.date_of_birth,
              u.full_name AS doctor_name, d.name AS department_name
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid AND p.tenant_id = e.tenant_id
       LEFT JOIN users u ON u.id = e.primary_doctor_id
       LEFT JOIN hospital_departments d ON d.id = e.department_id
       WHERE e.tenant_id = $1 AND e.follow_up_at IS NOT NULL
         AND e.follow_up_at::date BETWEEN $2::date AND $3::date
         AND ($5::uuid IS NULL OR e.primary_doctor_id = $5::uuid)
         AND NOT EXISTS (
           SELECT 1 FROM appointments a
           WHERE a.tenant_id = e.tenant_id AND a.uhid = e.uhid AND a.status <> 'CANCELLED'
             AND a.id IS DISTINCT FROM e.appointment_id
             AND (a.source_encounter_id = e.id
                  OR (a.scheduled_at AT TIME ZONE $4)::date BETWEEN e.follow_up_at::date - 7 AND e.follow_up_at::date + 14)
         )
       ORDER BY e.follow_up_at ASC
       LIMIT 300`,
      [req.tenantId, from, to, tz, req.query.doctor_id || null]
    );
    res.json(r.rows.map((x) => ({ ...x, overdue: x.follow_up_date < today })));
  })
);

/** Per-doctor volume, utilisation and no-show rate for a date range. */
router.get(
  '/stats',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const tz = tenant.settings.timezone;
    const today = localDate(new Date(), tz);
    const from = isIsoDate(req.query.from) ? req.query.from : addDays(today, -29);
    const to = isIsoDate(req.query.to) ? req.query.to : today;
    const days = daysBetween(from, to) + 1;
    if (days < 1 || days > 62) return res.status(400).json({ error: 'Choose a range of up to 62 days.' });
    const r = await pool.query(
      `SELECT a.doctor_id, COALESCE(u.full_name, 'Unassigned') AS doctor_name,
              COUNT(*) FILTER (WHERE a.status <> 'CANCELLED')::int AS booked,
              COUNT(*) FILTER (WHERE a.encounter_id IS NOT NULL OR a.status IN ('CHECKED_IN', 'COMPLETED'))::int AS seen,
              COUNT(*) FILTER (WHERE a.status = 'NO_SHOW')::int AS no_show,
              COUNT(*) FILTER (WHERE a.status = 'CANCELLED')::int AS cancelled,
              COUNT(*) FILTER (WHERE a.booking_source = 'ONLINE' AND a.status <> 'CANCELLED')::int AS online,
              COUNT(*) FILTER (WHERE a.booking_source = 'WALK_IN' AND a.status <> 'CANCELLED')::int AS walk_in,
              COUNT(*) FILTER (WHERE a.is_overbook AND a.status <> 'CANCELLED')::int AS overbooked
       FROM appointments a LEFT JOIN users u ON u.id = a.doctor_id
       WHERE a.tenant_id = $1 AND a.scheduled_at >= $2 AND a.scheduled_at < $3
       GROUP BY a.doctor_id, u.full_name
       ORDER BY booked DESC`,
      [req.tenantId, zonedToUtc(from, 0, tz), zonedToUtc(addDays(to, 1), 0, tz)]
    );
    const doctorIds = r.rows.map((x) => x.doctor_id).filter(Boolean);
    const avail = await loadAvailability(pool, req.tenantId, { doctorIds, from, days, tz });
    const capacity = Object.fromEntries(
      avail.map((a) => [a.doctor_id, a.days.reduce((sum, d) => sum + d.sessions.reduce((s2, s) => s2 + s.capacity, 0), 0)])
    );
    const doctors = r.rows.map((x) => {
      const cap = x.doctor_id ? capacity[x.doctor_id] || 0 : 0;
      const attended = x.seen + x.no_show;
      return {
        ...x,
        capacity: cap,
        utilisation_pct: cap ? Math.round((Math.min(x.booked, cap) / cap) * 100) : null,
        no_show_pct: attended ? Math.round((x.no_show / attended) * 100) : null,
      };
    });
    const sum = (k) => doctors.reduce((s, d) => s + (d[k] || 0), 0);
    const attended = sum('seen') + sum('no_show');
    res.json({
      from,
      to,
      totals: {
        booked: sum('booked'),
        seen: sum('seen'),
        no_show: sum('no_show'),
        cancelled: sum('cancelled'),
        online: sum('online'),
        walk_in: sum('walk_in'),
        no_show_pct: attended ? Math.round((sum('no_show') / attended) * 100) : null,
      },
      doctors,
    });
  })
);

/* =====================================================================
 * Booking endpoints
 * ===================================================================== */

router.post(
  '/',
  requireRoles(...BOOKERS),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const done = await runBooking(req, res, body);
    if (!done) return;
    const appt = done.appointment;
    await auditLog(req.userId, 'BOOK_APPOINTMENT', 'OPD', { appointmentId: appt.id, uhid: appt.uhid, overbook: done.overbooked }, req);
    res.status(201).json({ ...appt, overbooked: done.overbooked });
  })
);

/** Bulk actions after a leave: cancel, or move to another doctor at the same time. */
router.post(
  '/bulk',
  requireRoles(...FRONT_OFFICE),
  asyncHandler(async (req, res) => {
    const { ids, action, doctor_id: targetDoctor, reason } = req.body || {};
    if (!Array.isArray(ids) || !ids.length || ids.length > 200) return res.status(400).json({ error: 'Select up to 200 appointments.' });
    if (!['CANCEL', 'REASSIGN'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
    if (action === 'REASSIGN' && !targetDoctor) return res.status(400).json({ error: 'Choose the doctor to move bookings to.' });
    const tenant = await getTenant(pool, req.tenantId);
    const done = [];
    const failed = [];
    for (const id of ids) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const cur = await client.query(`SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [id, req.tenantId]);
        const old = cur.rows[0];
        if (!old) throw httpError(404, 'Not found');
        if (old.status !== 'SCHEDULED') throw httpError(400, `Status is ${old.status}`);
        const note = String(reason || '').trim() || (action === 'CANCEL' ? 'Doctor unavailable' : 'Moved to another doctor');
        await client.query(
          `UPDATE appointments SET status = 'CANCELLED', cancel_reason = $1, cancelled_by = $2, cancelled_at = now(), updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [action === 'CANCEL' ? note : `Reassigned: ${note}`, req.userId, id]
        );
        let newId = null;
        if (action === 'REASSIGN') {
          const r = await bookInTx(client, { tenantId: req.tenantId, userId: req.userId, settings: tenant.settings }, {
            uhid: old.uhid,
            doctor_id: targetDoctor,
            department_id: old.department_id,
            specialty_id: old.specialty_id,
            scheduled_at: old.scheduled_at,
            booking_source: old.booking_source === 'WALK_IN' ? 'FRONT_DESK' : old.booking_source,
            visit_type: old.visit_type,
            reason: old.reason,
            notes: old.notes,
            rescheduled_from: old.id,
            source_encounter_id: old.source_encounter_id,
            overbook: Boolean(req.body.overbook),
          });
          newId = r.appointment.id;
        }
        await logEvent(client, req.tenantId, id, action === 'CANCEL' ? 'CANCELLED' : 'RESCHEDULED', { reason: note, to: newId, bulk: true }, req.userId);
        await client.query('COMMIT');
        done.push({ id, new_id: newId });
        notifyAppointment(req.tenantId, newId || id, newId ? 'RESCHEDULED' : 'CANCELLED');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        failed.push({ id, error: e.message });
      } finally {
        client.release();
      }
    }
    await auditLog(req.userId, `APPOINTMENTS_BULK_${action}`, 'OPD', { count: done.length, failed: failed.length }, req);
    broadcast('APPOINTMENTS_UPDATED', { reason: 'bulk' }, req.tenantId);
    res.json({ done, failed });
  })
);

/* =====================================================================
 * Online booking requests (from the public booking page)
 * ===================================================================== */

router.get(
  '/online-requests',
  requireRoles(...FRONT_OFFICE),
  asyncHandler(async (req, res) => {
    const status = ['PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'EXPIRED'].includes(req.query.status) ? req.query.status : null;
    const r = await pool.query(
      `SELECT r.*, u.full_name AS doctor_name, d.name AS department_name, db.full_name AS decided_by_name,
              (SELECT COALESCE(json_agg(m ORDER BY m.full_name), '[]')
               FROM (SELECT p.uhid, p.full_name, p.gender, p.date_of_birth, p.phone_number
                     FROM patients p
                     WHERE p.tenant_id = r.tenant_id
                       AND right(regexp_replace(COALESCE(p.phone_number, ''), '\\D', '', 'g'), 10) = right(r.phone, 10)
                     LIMIT 6) m) AS matches
       FROM online_booking_requests r
       JOIN users u ON u.id = r.doctor_id
       JOIN hospital_departments d ON d.id = r.department_id
       LEFT JOIN users db ON db.id = r.decided_by
       WHERE r.tenant_id = $1 AND ($2::text IS NULL OR r.status = $2)
       ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.scheduled_at ASC
       LIMIT 300`,
      [req.tenantId, status]
    );
    res.json(r.rows);
  })
);

router.post(
  '/online-requests/:id/confirm',
  requireRoles(...FRONT_OFFICE),
  asyncHandler(async (req, res) => {
    const { uhid, overbook } = req.body || {};
    if (!uhid) return res.status(400).json({ error: 'Link the request to a patient (existing or newly registered).' });
    const cur = await pool.query('SELECT * FROM online_booking_requests WHERE id = $1 AND tenant_id = $2', [req.params.id, req.tenantId]);
    const request = cur.rows[0];
    if (!request) return res.status(404).json({ error: 'Request not found.' });
    if (request.status !== 'PENDING') return res.status(400).json({ error: `This request is already ${request.status.toLowerCase()}.` });

    const done = await runBooking(
      req,
      res,
      {
        uhid,
        doctor_id: request.doctor_id,
        department_id: request.department_id,
        schedule_id: request.schedule_id,
        scheduled_at: request.scheduled_at,
        booking_source: 'ONLINE',
        reason: request.reason,
        overbook,
      },
      {
        // Release the request's own hold before re-checking capacity.
        before: async (client) => {
          const lock = await client.query(
            `UPDATE online_booking_requests SET status = 'CONFIRMED', uhid = $1, decided_by = $2, decided_at = now()
             WHERE id = $3 AND status = 'PENDING' RETURNING id`,
            [uhid, req.userId, request.id]
          );
          if (!lock.rows.length) throw httpError(409, 'Someone else has already handled this request.');
          return {};
        },
        after: async (client, result) => {
          await client.query('UPDATE online_booking_requests SET appointment_id = $1 WHERE id = $2', [result.appointment.id, request.id]);
        },
      }
    );
    if (!done) return;
    await auditLog(req.userId, 'ONLINE_REQUEST_CONFIRMED', 'OPD', { requestId: request.id, appointmentId: done.appointment.id, uhid }, req);
    broadcast('ONLINE_REQUESTS_UPDATED', { requestId: request.id }, req.tenantId);
    res.json({ ...done.appointment, overbooked: done.overbooked });
  })
);

router.post(
  '/online-requests/:id/reject',
  requireRoles(...FRONT_OFFICE),
  asyncHandler(async (req, res) => {
    const note = String(req.body?.note || '').trim().slice(0, 300);
    const r = await pool.query(
      `UPDATE online_booking_requests SET status = 'REJECTED', decision_note = $1, decided_by = $2, decided_at = now()
       WHERE id = $3 AND tenant_id = $4 AND status = 'PENDING'
       RETURNING *`,
      [note || null, req.userId, req.params.id, req.tenantId]
    );
    if (!r.rows.length) return res.status(400).json({ error: 'Request is not pending.' });
    const reqRow = r.rows[0];
    try {
      const tenant = await loadTenant(pool, req.tenantId);
      const tz = resolveSettings(tenant.config).timezone;
      const doc = await pool.query('SELECT full_name FROM users WHERE id = $1', [reqRow.doctor_id]);
      const when = formatWhen(reqRow.scheduled_at, tz);
      await enqueue(pool, req.tenantId, {
        event: 'ONLINE_REJECTED',
        phone: reqRow.phone,
        requestId: reqRow.id,
        dedupe: `ONLINE_REJECTED:${reqRow.id}`,
        tenant,
        vars: {
          patient_name: reqRow.patient_name,
          doctor_name: doctorLabel(doc.rows[0]?.full_name),
          reference: reqRow.reference,
          note: note || 'Please call the hospital to book another time.',
          ...when,
        },
      });
    } catch (e) {
      console.warn('Reject notification failed:', e.message);
    }
    await auditLog(req.userId, 'ONLINE_REQUEST_REJECTED', 'OPD', { requestId: reqRow.id }, req);
    broadcast('ONLINE_REQUESTS_UPDATED', { requestId: reqRow.id }, req.tenantId);
    res.json(reqRow);
  })
);

/* =====================================================================
 * Settings, messaging & outbox
 * ===================================================================== */

router.get(
  '/settings',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    res.json({
      settings: tenant.settings,
      default_templates: DEFAULT_TEMPLATES,
      messaging: isAdmin(req) ? maskedMessaging(tenant.config) : null,
      providers: Object.fromEntries(
        Object.entries(PROVIDERS).map(([ch, list]) => [
          ch,
          Object.entries(list).map(([id, p]) => ({ id, label: p.label, fields: p.fields, secret: p.secret })),
        ])
      ),
      online_url: `${config.appUrl.replace(/\/$/, '')}/book/${encodeURIComponent(tenant.code || '')}`,
    });
  })
);

router.patch(
  '/settings',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const tenant = await getTenant(pool, req.tenantId);
    const next = sanitizeSettingsInput(req.body || {}, tenant.settings);
    await pool.query(
      `UPDATE tenants SET config = jsonb_set(COALESCE(config, '{}'::jsonb), '{appointments}', $1::jsonb), updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [JSON.stringify(next), req.tenantId]
    );
    await auditLog(req.userId, 'APPOINTMENT_SETTINGS_UPDATED', 'APPOINTMENTS', { keys: Object.keys(req.body || {}) }, req);
    const updated = await getTenant(pool, req.tenantId);
    res.json({ settings: updated.settings });
  })
);

router.put(
  '/messaging/:channel',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const channel = String(req.params.channel || '').toUpperCase();
    if (!PROVIDERS[channel]) return res.status(400).json({ error: 'Unknown channel.' });
    const tenant = await getTenant(pool, req.tenantId);
    const messaging = applyMessagingInput(tenant.config, channel, req.body || {});
    await pool.query(
      `UPDATE tenants SET config = jsonb_set(COALESCE(config, '{}'::jsonb), '{messaging}', $1::jsonb), updated_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [JSON.stringify(messaging), req.tenantId]
    );
    await auditLog(req.userId, 'MESSAGING_CONFIG_UPDATED', 'APPOINTMENTS', { channel, provider: req.body?.provider }, req);
    const updated = await getTenant(pool, req.tenantId);
    res.json(maskedMessaging(updated.config));
  })
);

router.post(
  '/messaging/test',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const channel = String(req.body?.channel || '').toUpperCase();
    if (!PROVIDERS[channel]) return res.status(400).json({ error: 'Unknown channel.' });
    const ref = await sendTest(req.tenantId, channel, req.body?.phone);
    res.json({ ok: true, provider_ref: ref });
  })
);

router.get(
  '/outbox',
  requireRoles(...FRONT_OFFICE),
  asyncHandler(async (req, res) => {
    const status = ['QUEUED', 'SENT', 'FAILED', 'SKIPPED'].includes(req.query.status) ? req.query.status : null;
    const r = await pool.query(
      `SELECT m.id, m.appointment_id, m.request_id, m.event, m.channel, m.recipient, m.body, m.status, m.attempts,
              m.last_error, m.send_after, m.sent_at, m.created_at, p.full_name AS patient_name
       FROM message_outbox m
       LEFT JOIN appointments a ON a.id = m.appointment_id
       LEFT JOIN patients p ON p.uhid = a.uhid AND p.tenant_id = a.tenant_id
       WHERE m.tenant_id = $1 AND ($2::text IS NULL OR m.status = $2)
       ORDER BY m.created_at DESC
       LIMIT 300`,
      [req.tenantId, status]
    );
    res.json(r.rows);
  })
);

router.post(
  '/outbox/:id/retry',
  requireRoles('hospital_admin'),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `UPDATE message_outbox SET status = 'QUEUED', attempts = 0, last_error = NULL, send_after = now()
       WHERE id = $1 AND tenant_id = $2 AND status IN ('FAILED', 'SKIPPED') RETURNING id`,
      [req.params.id, req.tenantId]
    );
    if (!r.rows.length) return res.status(400).json({ error: 'Only failed or skipped messages can be retried.' });
    res.json({ ok: true });
  })
);

/* =====================================================================
 * Single appointment
 * ===================================================================== */

router.get(
  '/:id',
  requireRoles(...STAFF),
  asyncHandler(async (req, res) => {
    const r = await pool.query(`${LIST_SELECT} WHERE a.id = $1::uuid AND a.tenant_id = $2`, [req.params.id, req.tenantId]);
    if (!r.rows.length) return res.status(404).json({ error: 'Appointment not found' });
    const events = await pool.query(
      `SELECT ev.event, ev.details, ev.created_at, u.full_name AS actor_name
       FROM appointment_events ev LEFT JOIN users u ON u.id = ev.actor_id
       WHERE ev.appointment_id = $1 ORDER BY ev.created_at`,
      [req.params.id]
    );
    const messages = await pool.query(
      `SELECT event, channel, status, last_error, sent_at, created_at FROM message_outbox
       WHERE appointment_id = $1 ORDER BY created_at`,
      [req.params.id]
    );
    res.json({ ...r.rows[0], events: events.rows, messages: messages.rows });
  })
);

router.patch(
  '/:id',
  requireRoles('hospital_admin', 'reception', 'doctor'),
  asyncHandler(async (req, res) => {
    const { status, reason, notes, visit_type: visitType, scheduled_at: scheduledAt, doctor_id: doctorId } = req.body || {};
    if (scheduledAt || doctorId) {
      return res.status(400).json({ error: 'Use reschedule to change the time or doctor.' });
    }
    const allowed = ['SCHEDULED', 'ARRIVED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'COMPLETED'];
    if (status && !allowed.includes(status)) return res.status(400).json({ error: 'Invalid appointment status.' });
    if (visitType && !VISIT_TYPES.includes(visitType)) return res.status(400).json({ error: 'Invalid visit type.' });
    const updated = await pool.query(
      `UPDATE appointments SET
         status = COALESCE($1, status),
         reason = COALESCE($2, reason),
         notes = COALESCE($3, notes),
         visit_type = COALESCE($4, visit_type),
         cancelled_at = CASE WHEN $1 = 'CANCELLED' THEN now() ELSE cancelled_at END,
         cancelled_by = CASE WHEN $1 = 'CANCELLED' THEN $7::uuid ELSE cancelled_by END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $5 AND tenant_id = $6
       RETURNING *`,
      [status || null, reason ?? null, notes ?? null, visitType || null, req.params.id, req.tenantId, req.userId]
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Appointment not found' });
    if (status) await logEvent(pool, req.tenantId, req.params.id, status, { via: 'patch' }, req.userId);
    broadcast('APPOINTMENTS_UPDATED', { appointmentId: req.params.id }, req.tenantId);
    res.json(updated.rows[0]);
  })
);

router.post(
  '/:id/cancel',
  requireRoles(...BOOKERS),
  asyncHandler(async (req, res) => {
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (reason.length < 3) return res.status(400).json({ error: 'Enter a cancellation reason.' });
    const cur = await pool.query('SELECT status, encounter_id, doctor_id FROM appointments WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.tenantId,
    ]);
    const appt = cur.rows[0];
    if (!appt) return res.status(404).json({ error: 'Appointment not found' });
    const roles = req.roles || [];
    if (!isAdmin(req) && !roles.includes('reception') && appt.doctor_id !== req.userId) {
      return res.status(403).json({ error: 'Doctors can only cancel their own appointments.' });
    }
    if (!['SCHEDULED', 'ARRIVED'].includes(appt.status) || appt.encounter_id) {
      return res.status(400).json({ error: 'Only appointments that have not started a visit can be cancelled.' });
    }
    await pool.query(
      `UPDATE appointments SET status = 'CANCELLED', cancel_reason = $1, cancelled_by = $2, cancelled_at = now(), updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [reason, req.userId, req.params.id]
    );
    await logEvent(pool, req.tenantId, req.params.id, 'CANCELLED', { reason }, req.userId);
    if (req.body?.notify !== false) notifyAppointment(req.tenantId, req.params.id, 'CANCELLED');
    await auditLog(req.userId, 'APPOINTMENT_CANCELLED', 'OPD', { appointmentId: req.params.id, reason }, req);
    broadcast('APPOINTMENTS_UPDATED', { appointmentId: req.params.id }, req.tenantId);
    res.json({ ok: true });
  })
);

router.post(
  '/:id/no-show',
  requireRoles(...FRONT_OFFICE, 'doctor'),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `UPDATE appointments SET status = 'NO_SHOW', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND tenant_id = $2 AND status = 'SCHEDULED' AND encounter_id IS NULL
       RETURNING id`,
      [req.params.id, req.tenantId]
    );
    if (!r.rows.length) return res.status(400).json({ error: 'Only scheduled appointments can be marked as no-show.' });
    await logEvent(pool, req.tenantId, req.params.id, 'NO_SHOW', {}, req.userId);
    broadcast('APPOINTMENTS_UPDATED', { appointmentId: req.params.id }, req.tenantId);
    res.json({ ok: true });
  })
);

router.post(
  '/:id/reschedule',
  requireRoles(...BOOKERS),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const cur = await pool.query('SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2', [req.params.id, req.tenantId]);
    const old = cur.rows[0];
    if (!old) return res.status(404).json({ error: 'Appointment not found' });
    if (old.status !== 'SCHEDULED' || old.encounter_id) {
      return res.status(400).json({ error: 'Only scheduled appointments (patient not yet arrived) can be rescheduled.' });
    }
    const reason = String(body.reason || '').trim().slice(0, 300) || 'Rescheduled';
    const input = {
      uhid: old.uhid,
      doctor_id: body.doctor_id !== undefined ? body.doctor_id || null : old.doctor_id,
      department_id: body.department_id || old.department_id,
      specialty_id: body.specialty_id !== undefined ? body.specialty_id || null : old.specialty_id,
      schedule_id: body.schedule_id || null,
      scheduled_at: body.scheduled_at || null,
      date: body.date,
      booking_source: old.booking_source === 'WALK_IN' ? 'FRONT_DESK' : old.booking_source,
      visit_type: old.visit_type,
      reason: old.reason,
      notes: old.notes,
      rescheduled_from: old.id,
      source_encounter_id: old.source_encounter_id,
      overbook: body.overbook,
    };
    const done = await runBooking(req, res, input, {
      notifyEvent: body.notify === false ? null : 'RESCHEDULED',
      before: async (client) => {
        const r = await client.query(
          `UPDATE appointments SET status = 'CANCELLED', cancel_reason = $1, cancelled_by = $2, cancelled_at = now(), updated_at = CURRENT_TIMESTAMP
           WHERE id = $3 AND status = 'SCHEDULED' RETURNING id`,
          [`Rescheduled: ${reason}`, req.userId, old.id]
        );
        if (!r.rows.length) throw httpError(409, 'This appointment changed meanwhile. Refresh and try again.');
        return {};
      },
      after: async (client, result) => {
        await logEvent(client, req.tenantId, old.id, 'RESCHEDULED', { reason, to: result.appointment.id }, req.userId);
      },
    });
    if (!done) return;
    await auditLog(req.userId, 'APPOINTMENT_RESCHEDULED', 'OPD', { from: old.id, to: done.appointment.id, reason }, req);
    res.json({ ...done.appointment, overbooked: done.overbooked });
  })
);

router.post(
  '/:id/check-in',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query(
        `SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!apptRes.rows.length) {
        return res.status(404).json({ error: 'Appointment not found' });
      }
      const appt = apptRes.rows[0];
      if (['CANCELLED', 'NO_SHOW', 'COMPLETED', 'CHECKED_IN'].includes(appt.status)) {
        return res.status(400).json({
          error: `Cannot check in appointment with status ${appt.status}.`,
        });
      }
      if (appt.encounter_id) {
        return res.status(400).json({ error: 'Appointment already linked to an encounter.' });
      }

      const active = await client.query(
        `SELECT id FROM encounters WHERE uhid = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
        [appt.uhid, req.tenantId]
      );
      if (active.rows.length) {
        return res.status(400).json({ error: 'Patient already has an active medical encounter.' });
      }

      const encRes = await client.query(
        `INSERT INTO encounters
           (tenant_id, uhid, encounter_type, status, primary_doctor_id, department_id, specialty_id, visit_status, appointment_id, chief_complaint)
         VALUES ($1, $2, 'OPD', 'ACTIVE', $3, $4, $5, 'WAITING', $6, $7)
         RETURNING id`,
        [
          req.tenantId,
          appt.uhid,
          appt.doctor_id || req.userId,
          appt.department_id,
          appt.specialty_id || null,
          appt.id,
          appt.reason || null,
        ]
      );
      const encounterId = encRes.rows[0].id;

      await client.query(
        `INSERT INTO bills (tenant_id, encounter_id, uhid, total_amount, paid_amount)
         VALUES ($1, $2, $3, 0.00, 0.00)`,
        [req.tenantId, encounterId, appt.uhid]
      );

      await client.query(
        `UPDATE appointments
         SET status = 'CHECKED_IN', encounter_id = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [encounterId, appt.id]
      );

      await client.query('COMMIT');
      await logEvent(pool, req.tenantId, appt.id, 'CHECKED_IN', { encounterId }, req.userId);
      await auditLog(
        req.userId,
        'APPOINTMENT_CHECKIN',
        'OPD',
        { appointmentId: appt.id, encounterId, uhid: appt.uhid },
        req
      );
      broadcast('ENCOUNTER_CREATED', { encounterId, uhid: appt.uhid }, req.tenantId);
      broadcast('APPOINTMENT_CHECKED_IN', { appointmentId: appt.id, encounterId }, req.tenantId);
      res.status(201).json({
        encounterId,
        appointmentId: appt.id,
        message: 'Patient checked in and added to the doctor waiting queue.',
      });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);

const BILLING_SKIP_REASONS = ['bridge_down', 'staff_discretion', 'collect_later'];
const VITALS_SKIP_REASONS = ['deferred_to_consult', 'staff_discretion'];

router.post(
  '/:id/arrival/start',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const { doctor_id, department_id, specialty_id } = req.body || {};
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query(
        `SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!apptRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Appointment not found' });
      }
      const appt = apptRes.rows[0];
      if (['CANCELLED', 'NO_SHOW', 'COMPLETED', 'CHECKED_IN'].includes(appt.status)) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Cannot start arrival for appointment with status ${appt.status}.`,
        });
      }

      // Resume in-progress arrival
      if (appt.encounter_id) {
        const enc = await client.query(
          `SELECT id, visit_status, primary_doctor_id, department_id, specialty_id
           FROM encounters WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [appt.encounter_id, req.tenantId]
        );
        if (!enc.rows.length) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Linked encounter not found.' });
        }
        if (enc.rows[0].visit_status !== 'ARRIVING') {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Appointment already linked to an active visit.' });
        }
        let doctorId = doctor_id || appt.doctor_id || enc.rows[0].primary_doctor_id;
        let departmentId = department_id || appt.department_id || enc.rows[0].department_id;
        let specialtyId =
          specialty_id !== undefined ? specialty_id || null : appt.specialty_id || enc.rows[0].specialty_id;
        if (!doctorId) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: 'Select a doctor before starting arrival.' });
        }
        if (departmentId) await assertDepartment(client, req.tenantId, departmentId);
        if (specialtyId) await assertSpecialty(client, req.tenantId, specialtyId, departmentId);
        await assertDoctorInDepartment(client, req.tenantId, doctorId, departmentId);

        await client.query(
          `UPDATE appointments SET
             status = 'ARRIVED',
             doctor_id = $1,
             department_id = COALESCE($2, department_id),
             specialty_id = $3,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [doctorId, departmentId || null, specialtyId, appt.id]
        );
        await client.query(
          `UPDATE encounters SET
             primary_doctor_id = $1,
             department_id = COALESCE($2, department_id),
             specialty_id = $3
           WHERE id = $4`,
          [doctorId, departmentId || null, specialtyId, appt.encounter_id]
        );
        await client.query('COMMIT');
        return res.json({
          encounterId: appt.encounter_id,
          appointmentId: appt.id,
          resumed: true,
          message: 'Arrival already in progress — continue billing and vitals.',
        });
      }

      const doctorId = doctor_id || appt.doctor_id;
      if (!doctorId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Select a doctor before starting arrival.' });
      }
      const departmentId = department_id || appt.department_id;
      const specialtyId =
        specialty_id !== undefined ? specialty_id || null : appt.specialty_id || null;
      if (!departmentId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Department is required.' });
      }
      await assertDepartment(client, req.tenantId, departmentId);
      await assertSpecialty(client, req.tenantId, specialtyId, departmentId);
      await assertDoctorInDepartment(client, req.tenantId, doctorId, departmentId);

      const active = await client.query(
        `SELECT id FROM encounters WHERE uhid = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
        [appt.uhid, req.tenantId]
      );
      if (active.rows.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Patient already has an active medical encounter.' });
      }

      const encRes = await client.query(
        `INSERT INTO encounters
           (tenant_id, uhid, encounter_type, status, primary_doctor_id, department_id, specialty_id, visit_status, appointment_id, chief_complaint)
         VALUES ($1, $2, 'OPD', 'ACTIVE', $3, $4, $5, 'ARRIVING', $6, $7)
         RETURNING id`,
        [
          req.tenantId,
          appt.uhid,
          doctorId,
          departmentId,
          specialtyId,
          appt.id,
          appt.reason || null,
        ]
      );
      const encounterId = encRes.rows[0].id;

      await client.query(
        `INSERT INTO bills (tenant_id, encounter_id, uhid, total_amount, paid_amount)
         VALUES ($1, $2, $3, 0.00, 0.00)`,
        [req.tenantId, encounterId, appt.uhid]
      );

      await client.query(
        `UPDATE appointments
         SET status = 'ARRIVED',
             doctor_id = $1,
             department_id = $2,
             specialty_id = $3,
             encounter_id = $4,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $5`,
        [doctorId, departmentId, specialtyId, encounterId, appt.id]
      );

      await client.query('COMMIT');
      await logEvent(pool, req.tenantId, appt.id, 'ARRIVED', { encounterId, doctorId }, req.userId);
      await auditLog(
        req.userId,
        'ARRIVAL_STARTED',
        'OPD',
        { appointmentId: appt.id, encounterId, uhid: appt.uhid, doctorId },
        req
      );
      broadcast('ENCOUNTER_CREATED', { encounterId, uhid: appt.uhid, visit_status: 'ARRIVING' }, req.tenantId);
      res.status(201).json({
        encounterId,
        appointmentId: appt.id,
        resumed: false,
        message: 'Arrival started. Collect OPD fees and vitals, then send to the doctor queue.',
      });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/arrival/complete',
  requireRoles('hospital_admin', 'reception'),
  asyncHandler(async (req, res) => {
    const {
      doctor_id,
      vitals,
      vitals_skipped,
      vitals_skip_reason,
      vitals_used_defaults,
      billing_skipped,
      billing_skip_reason,
    } = req.body || {};

    if (billing_skipped) {
      if (!BILLING_SKIP_REASONS.includes(billing_skip_reason)) {
        return res.status(400).json({
          error: 'Select a billing skip reason (bridge_down, staff_discretion, or collect_later).',
        });
      }
    }
    if (vitals_skipped) {
      if (!VITALS_SKIP_REASONS.includes(vitals_skip_reason)) {
        return res.status(400).json({
          error: 'Select a vitals skip reason (deferred_to_consult or staff_discretion).',
        });
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const apptRes = await client.query(
        `SELECT * FROM appointments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [req.params.id, req.tenantId]
      );
      if (!apptRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Appointment not found' });
      }
      const appt = apptRes.rows[0];
      if (!appt.encounter_id) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Start arrival before completing it.' });
      }
      if (appt.status === 'CHECKED_IN') {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Patient is already in the doctor waiting queue.' });
      }

      const encRes = await client.query(
        `SELECT * FROM encounters WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [appt.encounter_id, req.tenantId]
      );
      if (!encRes.rows.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Arrival encounter not found.' });
      }
      const enc = encRes.rows[0];
      if (enc.visit_status !== 'ARRIVING') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Cannot complete arrival from visit status ${enc.visit_status}.`,
        });
      }

      const doctorId = doctor_id || appt.doctor_id || enc.primary_doctor_id;
      if (!doctorId) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Doctor is required to send the patient to the queue.' });
      }
      await assertDoctorInDepartment(
        client,
        req.tenantId,
        doctorId,
        appt.department_id || enc.department_id
      );

      if (!vitals_skipped && vitals && typeof vitals === 'object') {
        const { weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2 } = vitals;
        await client.query(
          `INSERT INTO visit_vitals
             (tenant_id, encounter_id, weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2, recorded_by, recorded_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CURRENT_TIMESTAMP)
           ON CONFLICT (encounter_id) DO UPDATE SET
             weight_kg = EXCLUDED.weight_kg,
             temp_c = EXCLUDED.temp_c,
             pulse_bpm = EXCLUDED.pulse_bpm,
             bp_systolic = EXCLUDED.bp_systolic,
             bp_diastolic = EXCLUDED.bp_diastolic,
             spo2 = EXCLUDED.spo2,
             recorded_by = EXCLUDED.recorded_by,
             recorded_at = CURRENT_TIMESTAMP`,
          [
            req.tenantId,
            enc.id,
            weight_kg != null && weight_kg !== '' ? Number(weight_kg) : null,
            temp_c != null && temp_c !== '' ? Number(temp_c) : null,
            pulse_bpm != null && pulse_bpm !== '' ? Number(pulse_bpm) : null,
            bp_systolic != null && bp_systolic !== '' ? Number(bp_systolic) : null,
            bp_diastolic != null && bp_diastolic !== '' ? Number(bp_diastolic) : null,
            spo2 != null && spo2 !== '' ? Number(spo2) : null,
            req.userId,
          ]
        );
      }

      await client.query(
        `UPDATE encounters SET
           visit_status = 'WAITING',
           primary_doctor_id = $1
         WHERE id = $2`,
        [doctorId, enc.id]
      );

      await client.query(
        `UPDATE appointments SET
           status = 'CHECKED_IN',
           doctor_id = $1,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [doctorId, appt.id]
      );

      await client.query('COMMIT');
      await logEvent(pool, req.tenantId, appt.id, 'CHECKED_IN', { encounterId: enc.id, doctorId }, req.userId);

      if (billing_skipped) {
        await auditLog(
          req.userId,
          'ARRIVAL_BILLING_SKIPPED',
          'OPD',
          {
            reason: billing_skip_reason,
            appointment_id: appt.id,
            encounter_id: enc.id,
            uhid: appt.uhid,
          },
          req
        );
      }
      if (vitals_skipped) {
        await auditLog(
          req.userId,
          'ARRIVAL_VITALS_SKIPPED',
          'OPD',
          {
            reason: vitals_skip_reason,
            appointment_id: appt.id,
            encounter_id: enc.id,
            uhid: appt.uhid,
          },
          req
        );
      } else if (vitals && typeof vitals === 'object') {
        await auditLog(
          req.userId,
          'ARRIVAL_VITALS_RECORDED',
          'OPD',
          {
            appointment_id: appt.id,
            encounter_id: enc.id,
            uhid: appt.uhid,
            used_defaults: Boolean(vitals_used_defaults),
            vitals,
          },
          req
        );
      }

      await auditLog(
        req.userId,
        'ARRIVAL_COMPLETED',
        'OPD',
        {
          appointmentId: appt.id,
          encounterId: enc.id,
          uhid: appt.uhid,
          doctorId,
          billing_skipped: Boolean(billing_skipped),
          vitals_skipped: Boolean(vitals_skipped),
        },
        req
      );

      broadcast('APPOINTMENT_CHECKED_IN', { appointmentId: appt.id, encounterId: enc.id }, req.tenantId);
      broadcast(
        'ENCOUNTER_UPDATED',
        { encounterId: enc.id, visit_status: 'WAITING', uhid: appt.uhid },
        req.tenantId
      );

      res.json({
        encounterId: enc.id,
        appointmentId: appt.id,
        message: 'Patient arrived and added to the doctor waiting queue.',
      });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(e.status || 400).json({ error: e.message });
    } finally {
      client.release();
    }
  })
);


module.exports = router;
