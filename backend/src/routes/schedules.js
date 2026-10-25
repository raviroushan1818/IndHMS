const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { assertDepartment, assertSpecialty, assertDoctorInDepartment } = require('../services/taxonomy');
const { resolveSettings } = require('../services/appointmentSettings');
const {
  SCHEDULE_COLS,
  EXCEPTION_COLS,
  parseTimeToMin,
  minToTime,
  isIsoDate,
  localDate,
  localMinutes,
  zonedToUtc,
  addDays,
  weekdayOf,
} = require('../services/availability');

const router = express.Router();
router.use(requireAuth, requireTenant);

const VIEW = ['hospital_admin', 'reception', 'doctor', 'billing', 'nurse'];
const LEAVE_EDITORS = ['hospital_admin', 'reception', 'doctor'];

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function isAdmin(req) {
  return Boolean(req.user?.is_superadmin) || (req.roles || []).includes('hospital_admin');
}

/** Admins manage everyone; doctors manage their own schedule and leave. */
function assertCanManageSchedule(req, doctorId) {
  if (isAdmin(req)) return;
  if ((req.roles || []).includes('doctor') && doctorId === req.userId) return;
  throw httpError(403, 'You can only change your own schedule.');
}

function assertCanManageLeave(req, doctorId) {
  if (isAdmin(req) || (req.roles || []).includes('reception')) return;
  if ((req.roles || []).includes('doctor') && doctorId === req.userId) return;
  throw httpError(403, 'You can only add leave for yourself.');
}

async function tenantSettings(tenantId) {
  const t = await pool.query('SELECT config FROM tenants WHERE id = $1', [tenantId]);
  return resolveSettings(t.rows[0]?.config);
}

async function assertActiveDoctor(db, tenantId, doctorId) {
  const r = await db.query(
    `SELECT u.full_name FROM user_tenant_roles utr JOIN users u ON u.id = utr.user_id
     WHERE utr.user_id = $1 AND utr.tenant_id = $2 AND utr.role = 'doctor' AND utr.status = 'active'`,
    [doctorId, tenantId]
  );
  if (!r.rows.length) throw httpError(400, 'Doctor is not active for this hospital.');
  return r.rows[0];
}

function int(v, { min, max, fallback = null }) {
  if (v === '' || v == null) return fallback;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Validate and normalise a schedule payload. */
function parseSchedule(body) {
  const weekdays = [...new Set((Array.isArray(body.weekdays) ? body.weekdays : []).map(Number))]
    .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort();
  if (!weekdays.length) throw httpError(400, 'Pick at least one weekday.');
  const startMin = parseTimeToMin(body.start_time);
  const endMin = parseTimeToMin(body.end_time);
  if (startMin == null || endMin == null) throw httpError(400, 'Enter valid start and end times.');
  if (endMin <= startMin) throw httpError(400, 'End time must be after start time.');
  const mode = body.booking_mode === 'TOKEN' ? 'TOKEN' : 'SLOT';
  const slotMinutes = int(body.slot_minutes, { min: 3, max: 240, fallback: 15 });
  if (mode === 'SLOT' && slotMinutes > endMin - startMin) throw httpError(400, 'Slot length is longer than the session.');
  const validFrom = body.valid_from && isIsoDate(body.valid_from) ? body.valid_from : null;
  const validTo = body.valid_to && isIsoDate(body.valid_to) ? body.valid_to : null;
  if (validFrom && validTo && validTo < validFrom) throw httpError(400, '"Valid to" must be on or after "valid from".');
  const sessionCapacity =
    mode === 'TOKEN'
      ? int(body.session_capacity, { min: 1, max: 1000, fallback: Math.floor((endMin - startMin) / slotMinutes) || 1 })
      : null;
  return {
    doctor_id: body.doctor_id,
    department_id: body.department_id,
    specialty_id: body.specialty_id || null,
    label: String(body.label || '').trim().slice(0, 60) || null,
    weekdays,
    start_time: minToTime(startMin),
    end_time: minToTime(endMin),
    booking_mode: mode,
    slot_minutes: slotMinutes,
    capacity_per_slot: int(body.capacity_per_slot, { min: 1, max: 50, fallback: 1 }),
    session_capacity: sessionCapacity,
    walkin_reserve: int(body.walkin_reserve, { min: 0, max: 500, fallback: 0 }),
    online_enabled: body.online_enabled !== false,
    online_quota: int(body.online_quota, { min: 0, max: 1000, fallback: null }),
    booking_window_days: int(body.booking_window_days, { min: 1, max: 365, fallback: 30 }),
    room: String(body.room || '').trim().slice(0, 60) || null,
    consult_fee: body.consult_fee === '' || body.consult_fee == null ? null : Math.max(0, Number(body.consult_fee) || 0),
    valid_from: validFrom,
    valid_to: validTo,
    is_active: body.is_active !== false,
  };
}

/** Another active session of the same doctor overlapping on a shared weekday and date range. */
async function findOverlap(db, tenantId, s, excludeId = null) {
  const r = await db.query(
    `SELECT id, label, start_time, end_time, weekdays FROM doctor_schedules
     WHERE tenant_id = $1 AND doctor_id = $2 AND is_active = TRUE
       AND id::text <> $3
       AND weekdays && $4::smallint[]
       AND start_time < $6::time AND end_time > $5::time
       AND valid_from <= COALESCE($8::date, 'infinity'::date)
       AND COALESCE(valid_to, 'infinity'::date) >= COALESCE($7::date, CURRENT_DATE)
     LIMIT 1`,
    [tenantId, s.doctor_id, excludeId || '', s.weekdays, s.start_time, s.end_time, s.valid_from, s.valid_to]
  );
  return r.rows[0] || null;
}

/**
 * Upcoming SCHEDULED bookings for a doctor that no active session covers any more
 * (after a schedule edit/delete) — the UI asks staff to move them.
 */
async function findUncovered(db, tenantId, doctorId, tz) {
  const [appts, schedules] = await Promise.all([
    db.query(
      `SELECT a.id, a.scheduled_at, a.uhid, p.full_name, p.phone_number
       FROM appointments a JOIN patients p ON p.uhid = a.uhid AND p.tenant_id = a.tenant_id
       WHERE a.tenant_id = $1 AND a.doctor_id = $2 AND a.status = 'SCHEDULED'
         AND a.scheduled_at > now() AND a.is_overbook = FALSE
       ORDER BY a.scheduled_at LIMIT 300`,
      [tenantId, doctorId]
    ),
    db.query(`SELECT ${SCHEDULE_COLS} FROM doctor_schedules WHERE tenant_id = $1 AND doctor_id = $2 AND is_active = TRUE`, [
      tenantId,
      doctorId,
    ]),
  ]);
  if (!schedules.rows.length) return [];
  return appts.rows.filter((a) => {
    const date = localDate(a.scheduled_at, tz);
    const m = localMinutes(a.scheduled_at, tz);
    const wd = weekdayOf(date);
    return !schedules.rows.some(
      (s) =>
        s.weekdays.includes(wd) &&
        (!s.valid_from || s.valid_from <= date) &&
        (!s.valid_to || s.valid_to >= date) &&
        m >= parseTimeToMin(s.start_time) &&
        m < parseTimeToMin(s.end_time)
    );
  });
}

/** SCHEDULED bookings that fall inside a leave / holiday / block. */
async function findAffectedByException(db, tenantId, ex, tz) {
  const r = await db.query(
    `SELECT a.id, a.scheduled_at, a.uhid, a.doctor_id, p.full_name, p.phone_number, u.full_name AS doctor_name
     FROM appointments a
     JOIN patients p ON p.uhid = a.uhid AND p.tenant_id = a.tenant_id
     LEFT JOIN users u ON u.id = a.doctor_id
     WHERE a.tenant_id = $1 AND a.status = 'SCHEDULED'
       AND ($2::uuid IS NULL OR a.doctor_id = $2::uuid)
       AND a.doctor_id IS NOT NULL
       AND a.scheduled_at >= $3 AND a.scheduled_at < $4
     ORDER BY a.scheduled_at`,
    [tenantId, ex.doctor_id || null, zonedToUtc(ex.date_from, 0, tz), zonedToUtc(addDays(ex.date_to, 1), 0, tz)]
  );
  if (ex.start_time == null) return r.rows;
  const s = parseTimeToMin(ex.start_time);
  const e = parseTimeToMin(ex.end_time);
  return r.rows.filter((a) => {
    const m = localMinutes(a.scheduled_at, tz);
    return m >= s && m < e;
  });
}

/* ---------- doctors overview ---------- */

router.get(
  '/doctors',
  requireRoles(...VIEW),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `SELECT u.id, u.full_name, u.email,
              COALESCE(json_agg(DISTINCT jsonb_build_object('id', d.id, 'name', d.name))
                FILTER (WHERE d.id IS NOT NULL), '[]') AS departments,
              (SELECT COUNT(*)::int FROM doctor_schedules s
                WHERE s.tenant_id = utr.tenant_id AND s.doctor_id = u.id AND s.is_active) AS session_count
       FROM user_tenant_roles utr
       JOIN users u ON u.id = utr.user_id
       LEFT JOIN doctor_departments dd ON dd.doctor_id = u.id AND dd.tenant_id = utr.tenant_id
       LEFT JOIN hospital_departments d ON d.id = dd.department_id AND d.is_active
       WHERE utr.tenant_id = $1 AND utr.role = 'doctor' AND utr.status = 'active' AND u.status = 'active'
       GROUP BY u.id, u.full_name, u.email, utr.tenant_id
       ORDER BY u.full_name`,
      [req.tenantId]
    );
    res.json(r.rows);
  })
);

/* ---------- weekly sessions ---------- */

router.get(
  '/',
  requireRoles(...VIEW),
  asyncHandler(async (req, res) => {
    const doctorId = req.query.doctor_id || null;
    const r = await pool.query(
      `SELECT ${SCHEDULE_COLS.split(',').map((c) => `s.${c.trim()}`).join(', ')},
              u.full_name AS doctor_name, d.name AS department_name, sp.name AS specialty_name
       FROM doctor_schedules s
       JOIN users u ON u.id = s.doctor_id
       LEFT JOIN hospital_departments d ON d.id = s.department_id
       LEFT JOIN hospital_specialties sp ON sp.id = s.specialty_id
       WHERE s.tenant_id = $1 AND ($2::uuid IS NULL OR s.doctor_id = $2::uuid)
       ORDER BY u.full_name, s.is_active DESC, s.start_time`,
      [req.tenantId, doctorId]
    );
    res.json(r.rows);
  })
);

router.post(
  '/',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const s = parseSchedule(req.body || {});
    if (!s.doctor_id) throw httpError(400, 'Doctor is required.');
    assertCanManageSchedule(req, s.doctor_id);
    await assertActiveDoctor(pool, req.tenantId, s.doctor_id);
    await assertDepartment(pool, req.tenantId, s.department_id);
    await assertSpecialty(pool, req.tenantId, s.specialty_id, s.department_id);
    await assertDoctorInDepartment(pool, req.tenantId, s.doctor_id, s.department_id);
    const clash = await findOverlap(pool, req.tenantId, s);
    if (clash) {
      throw httpError(
        409,
        `Overlaps an existing session (${clash.label || 'OPD'} ${String(clash.start_time).slice(0, 5)}–${String(clash.end_time).slice(0, 5)}).`
      );
    }
    const r = await pool.query(
      `INSERT INTO doctor_schedules
         (tenant_id, doctor_id, department_id, specialty_id, label, weekdays, start_time, end_time, booking_mode,
          slot_minutes, capacity_per_slot, session_capacity, walkin_reserve, online_enabled, online_quota,
          booking_window_days, room, consult_fee, valid_from, valid_to, is_active, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,COALESCE($19::date, CURRENT_DATE),$20,$21,$22)
       RETURNING ${SCHEDULE_COLS}`,
      [
        req.tenantId, s.doctor_id, s.department_id, s.specialty_id, s.label, s.weekdays, s.start_time, s.end_time,
        s.booking_mode, s.slot_minutes, s.capacity_per_slot, s.session_capacity, s.walkin_reserve, s.online_enabled,
        s.online_quota, s.booking_window_days, s.room, s.consult_fee, s.valid_from, s.valid_to, s.is_active, req.userId,
      ]
    );
    await auditLog(req.userId, 'SCHEDULE_CREATED', 'APPOINTMENTS', { scheduleId: r.rows[0].id, doctorId: s.doctor_id }, req);
    broadcast('SCHEDULE_CHANGED', { doctorId: s.doctor_id }, req.tenantId);
    res.status(201).json(r.rows[0]);
  })
);

router.put(
  '/:id',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const cur = await pool.query(`SELECT ${SCHEDULE_COLS} FROM doctor_schedules WHERE id = $1 AND tenant_id = $2`, [
      req.params.id,
      req.tenantId,
    ]);
    if (!cur.rows.length) throw httpError(404, 'Session not found.');
    assertCanManageSchedule(req, cur.rows[0].doctor_id);
    const s = parseSchedule({ ...cur.rows[0], ...req.body, doctor_id: cur.rows[0].doctor_id });
    await assertDepartment(pool, req.tenantId, s.department_id);
    await assertSpecialty(pool, req.tenantId, s.specialty_id, s.department_id);
    await assertDoctorInDepartment(pool, req.tenantId, s.doctor_id, s.department_id);
    if (s.is_active) {
      const clash = await findOverlap(pool, req.tenantId, s, req.params.id);
      if (clash) throw httpError(409, `Overlaps another session (${String(clash.start_time).slice(0, 5)}–${String(clash.end_time).slice(0, 5)}).`);
    }
    const r = await pool.query(
      `UPDATE doctor_schedules SET
         department_id = $1, specialty_id = $2, label = $3, weekdays = $4, start_time = $5, end_time = $6,
         booking_mode = $7, slot_minutes = $8, capacity_per_slot = $9, session_capacity = $10, walkin_reserve = $11,
         online_enabled = $12, online_quota = $13, booking_window_days = $14, room = $15, consult_fee = $16,
         valid_from = COALESCE($17::date, valid_from), valid_to = $18, is_active = $19, updated_at = now()
       WHERE id = $20 AND tenant_id = $21
       RETURNING ${SCHEDULE_COLS}`,
      [
        s.department_id, s.specialty_id, s.label, s.weekdays, s.start_time, s.end_time, s.booking_mode, s.slot_minutes,
        s.capacity_per_slot, s.session_capacity, s.walkin_reserve, s.online_enabled, s.online_quota,
        s.booking_window_days, s.room, s.consult_fee, s.valid_from, s.valid_to, s.is_active, req.params.id, req.tenantId,
      ]
    );
    const settings = await tenantSettings(req.tenantId);
    const uncovered = await findUncovered(pool, req.tenantId, s.doctor_id, settings.timezone);
    await auditLog(req.userId, 'SCHEDULE_UPDATED', 'APPOINTMENTS', { scheduleId: req.params.id }, req);
    broadcast('SCHEDULE_CHANGED', { doctorId: s.doctor_id }, req.tenantId);
    res.json({ schedule: r.rows[0], uncovered });
  })
);

router.delete(
  '/:id',
  requireRoles('hospital_admin', 'doctor'),
  asyncHandler(async (req, res) => {
    const cur = await pool.query('SELECT doctor_id FROM doctor_schedules WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.tenantId,
    ]);
    if (!cur.rows.length) throw httpError(404, 'Session not found.');
    const doctorId = cur.rows[0].doctor_id;
    assertCanManageSchedule(req, doctorId);
    await pool.query('DELETE FROM doctor_schedules WHERE id = $1 AND tenant_id = $2', [req.params.id, req.tenantId]);
    const settings = await tenantSettings(req.tenantId);
    const uncovered = await findUncovered(pool, req.tenantId, doctorId, settings.timezone);
    await auditLog(req.userId, 'SCHEDULE_DELETED', 'APPOINTMENTS', { scheduleId: req.params.id, doctorId }, req);
    broadcast('SCHEDULE_CHANGED', { doctorId }, req.tenantId);
    res.json({ ok: true, uncovered });
  })
);

/* ---------- leave, holidays, blocks ---------- */

router.get(
  '/exceptions',
  requireRoles(...VIEW),
  asyncHandler(async (req, res) => {
    const doctorId = req.query.doctor_id || null;
    const from = isIsoDate(req.query.from) ? req.query.from : null;
    const to = isIsoDate(req.query.to) ? req.query.to : null;
    const r = await pool.query(
      `SELECT ${EXCEPTION_COLS.split(',').map((c) => `e.${c.trim()}`).join(', ')},
              u.full_name AS doctor_name, cb.full_name AS created_by_name
       FROM schedule_exceptions e
       LEFT JOIN users u ON u.id = e.doctor_id
       LEFT JOIN users cb ON cb.id = e.created_by
       WHERE e.tenant_id = $1
         AND ($2::uuid IS NULL OR e.doctor_id = $2::uuid OR e.doctor_id IS NULL)
         AND ($3::date IS NULL OR e.date_to >= $3::date)
         AND ($4::date IS NULL OR e.date_from <= $4::date)
       ORDER BY e.date_from, e.start_time NULLS FIRST
       LIMIT 500`,
      [req.tenantId, doctorId, from || (to ? null : new Date().toISOString().slice(0, 10)), to]
    );
    res.json(r.rows);
  })
);

router.post(
  '/exceptions/preview',
  requireRoles(...LEAVE_EDITORS),
  asyncHandler(async (req, res) => {
    const ex = parseException(req.body || {});
    const settings = await tenantSettings(req.tenantId);
    res.json({ affected: await findAffectedByException(pool, req.tenantId, ex, settings.timezone) });
  })
);

function parseException(body) {
  const kind = ['LEAVE', 'HOLIDAY', 'BLOCK'].includes(body.kind) ? body.kind : null;
  if (!kind) throw httpError(400, 'Choose leave, block or holiday.');
  if (!isIsoDate(body.date_from)) throw httpError(400, 'Enter a valid start date.');
  const dateTo = isIsoDate(body.date_to) ? body.date_to : body.date_from;
  if (dateTo < body.date_from) throw httpError(400, 'End date must be on or after the start date.');
  const partial = Boolean(body.start_time || body.end_time);
  const s = partial ? parseTimeToMin(body.start_time) : null;
  const e = partial ? parseTimeToMin(body.end_time) : null;
  if (partial && (s == null || e == null || e <= s)) throw httpError(400, 'Enter a valid time range, or leave both times empty for the whole day.');
  if (kind !== 'HOLIDAY' && !body.doctor_id) throw httpError(400, 'Doctor is required.');
  return {
    kind,
    doctor_id: kind === 'HOLIDAY' ? body.doctor_id || null : body.doctor_id,
    date_from: body.date_from,
    date_to: dateTo,
    start_time: partial ? minToTime(s) : null,
    end_time: partial ? minToTime(e) : null,
    reason: String(body.reason || '').trim().slice(0, 300) || null,
  };
}

router.post(
  '/exceptions',
  requireRoles(...LEAVE_EDITORS),
  asyncHandler(async (req, res) => {
    const ex = parseException(req.body || {});
    if (ex.kind === 'HOLIDAY' && !ex.doctor_id) {
      if (!isAdmin(req)) throw httpError(403, 'Only hospital admins can declare holidays.');
    } else {
      assertCanManageLeave(req, ex.doctor_id);
      await assertActiveDoctor(pool, req.tenantId, ex.doctor_id);
    }
    const r = await pool.query(
      `INSERT INTO schedule_exceptions (tenant_id, doctor_id, kind, date_from, date_to, start_time, end_time, reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING ${EXCEPTION_COLS}`,
      [req.tenantId, ex.doctor_id, ex.kind, ex.date_from, ex.date_to, ex.start_time, ex.end_time, ex.reason, req.userId]
    );
    const settings = await tenantSettings(req.tenantId);
    const affected = await findAffectedByException(pool, req.tenantId, ex, settings.timezone);
    await auditLog(req.userId, `SCHEDULE_${ex.kind}_ADDED`, 'APPOINTMENTS', { exceptionId: r.rows[0].id, ...ex }, req);
    broadcast('SCHEDULE_CHANGED', { doctorId: ex.doctor_id }, req.tenantId);
    res.status(201).json({ exception: r.rows[0], affected });
  })
);

router.delete(
  '/exceptions/:id',
  requireRoles(...LEAVE_EDITORS),
  asyncHandler(async (req, res) => {
    const cur = await pool.query('SELECT doctor_id, kind FROM schedule_exceptions WHERE id = $1 AND tenant_id = $2', [
      req.params.id,
      req.tenantId,
    ]);
    if (!cur.rows.length) throw httpError(404, 'Entry not found.');
    const { doctor_id: doctorId } = cur.rows[0];
    if (!doctorId) {
      if (!isAdmin(req)) throw httpError(403, 'Only hospital admins can remove holidays.');
    } else {
      assertCanManageLeave(req, doctorId);
    }
    await pool.query('DELETE FROM schedule_exceptions WHERE id = $1 AND tenant_id = $2', [req.params.id, req.tenantId]);
    await auditLog(req.userId, 'SCHEDULE_EXCEPTION_REMOVED', 'APPOINTMENTS', { exceptionId: req.params.id }, req);
    broadcast('SCHEDULE_CHANGED', { doctorId }, req.tenantId);
    res.json({ ok: true });
  })
);

module.exports = router;
