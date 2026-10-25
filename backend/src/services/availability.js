/**
 * Doctor availability engine.
 *
 * Slots are never stored: they are generated from weekly sessions (doctor_schedules),
 * minus date exceptions (leave / holiday / block), minus capacity already held by
 * appointments and pending online requests. All wall-clock maths happens in the
 * hospital's timezone; everything returned is an ISO instant plus a local HH:MM label.
 */

const CHANNELS = ['STAFF', 'WALK_IN', 'ONLINE'];

/* ---------- time helpers (pure) ---------- */

function parseTimeToMin(t) {
  if (t == null || t === '') return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59) return null;
  return h * 60 + min;
}

function minToTime(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/** 0 = Sunday … 6 = Saturday, for a calendar date (timezone independent). */
function weekdayOf(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

const dtfCache = new Map();
function partsFormatter(tz) {
  if (!dtfCache.has(tz)) {
    dtfCache.set(
      tz,
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    );
  }
  return dtfCache.get(tz);
}

function zonedParts(instant, tz) {
  const p = {};
  for (const { type, value } of partsFormatter(tz).formatToParts(new Date(instant))) p[type] = value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    seconds: Number(p.second),
  };
}

function tzOffsetMs(tz, utcMs) {
  const p = zonedParts(utcMs, tz);
  const asUtc = Date.parse(`${p.date}T00:00:00Z`) + p.minutes * 60000 + p.seconds * 1000;
  return asUtc - (utcMs - (utcMs % 1000));
}

/** Wall-clock (date + minutes after midnight) in `tz` → Date instant. */
function zonedToUtc(dateStr, minutes, tz) {
  const naive = Date.parse(`${dateStr}T00:00:00Z`) + minutes * 60000;
  let utc = naive - tzOffsetMs(tz, naive);
  const second = tzOffsetMs(tz, utc);
  if (naive - second !== utc) utc = naive - second;
  return new Date(utc);
}

function localDate(instant, tz) {
  return zonedParts(instant, tz).date;
}

function localMinutes(instant, tz) {
  return zonedParts(instant, tz).minutes;
}

/* ---------- session building (pure) ---------- */

function scheduleAppliesOn(s, dateStr) {
  if (s.is_active === false) return false;
  const from = s.valid_from ? String(s.valid_from).slice(0, 10) : null;
  const to = s.valid_to ? String(s.valid_to).slice(0, 10) : null;
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return (s.weekdays || []).map(Number).includes(weekdayOf(dateStr));
}

function exceptionAppliesOn(e, dateStr, doctorId) {
  const from = String(e.date_from).slice(0, 10);
  const to = String(e.date_to).slice(0, 10);
  if (dateStr < from || dateStr > to) return false;
  return !e.doctor_id || e.doctor_id === doctorId;
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Minutes of the session that are not blocked, as [start, end) windows.
 */
function freeWindows(startMin, endMin, blocks) {
  let windows = [[startMin, endMin]];
  for (const [bs, be] of blocks) {
    const next = [];
    for (const [ws, we] of windows) {
      if (!overlaps(ws, we, bs, be)) {
        next.push([ws, we]);
        continue;
      }
      if (bs > ws) next.push([ws, bs]);
      if (be < we) next.push([be, we]);
    }
    windows = next;
  }
  return windows;
}

/** Minute (local) at which the n-th consult (0-based) of a token session is expected to start. */
function tokenEstimate(windows, slotMinutes, index) {
  let remaining = index;
  for (const [ws, we] of windows) {
    const fits = Math.floor((we - ws) / slotMinutes);
    if (remaining < fits) return ws + remaining * slotMinutes;
    remaining -= fits;
  }
  return null;
}

/**
 * Build the bookable sessions for one doctor on one date.
 *
 * @param {object} p
 * @param {string} p.date              YYYY-MM-DD (hospital local)
 * @param {string} p.tz                IANA timezone
 * @param {object[]} p.schedules       this doctor's doctor_schedules rows
 * @param {object[]} p.exceptions      exceptions for this doctor or hospital-wide
 * @param {object[]} p.holds           capacity holders: { id, schedule_id, scheduled_at, source, uhid }
 * @param {Date}   p.now
 * @param {string} p.channel           STAFF | WALK_IN | ONLINE
 * @param {number} [p.minLeadMinutes]  online: earliest bookable offset from now
 */
function buildSessions({ date, tz, doctorId, schedules, exceptions, holds, now, channel = 'STAFF', minLeadMinutes = 0 }) {
  const nowMs = new Date(now).getTime();
  const earliestMs = channel === 'ONLINE' ? nowMs + minLeadMinutes * 60000 : nowMs;
  const todays = (exceptions || []).filter((e) => exceptionAppliesOn(e, date, doctorId));
  const fullDay = todays.find((e) => e.start_time == null);
  const blocks = todays
    .filter((e) => e.start_time != null)
    .map((e) => [parseTimeToMin(e.start_time), parseTimeToMin(e.end_time), e]);

  const dayHolds = (holds || []).filter((h) => localDate(h.scheduled_at, tz) === date);
  const sessions = [];

  const applicable = (schedules || [])
    .filter((s) => scheduleAppliesOn(s, date))
    .sort((a, b) => parseTimeToMin(a.start_time) - parseTimeToMin(b.start_time));

  for (const s of applicable) {
    const startMin = parseTimeToMin(s.start_time);
    const endMin = parseTimeToMin(s.end_time);
    const slotMinutes = Math.max(3, Number(s.slot_minutes) || 15);
    const mode = s.booking_mode === 'TOKEN' ? 'TOKEN' : 'SLOT';
    const sessionHolds = dayHolds.filter((h) => {
      if (h.schedule_id) return h.schedule_id === s.id;
      const m = localMinutes(h.scheduled_at, tz);
      return m >= startMin && m < endMin;
    });
    const walkinHeld = sessionHolds.filter((h) => h.source === 'WALK_IN').length;
    const onlineHeld = sessionHolds.filter((h) => h.source === 'ONLINE').length;
    const advanceHeld = sessionHolds.length - walkinHeld;

    const base = {
      schedule_id: s.id,
      doctor_id: doctorId,
      department_id: s.department_id,
      label: s.label || null,
      room: s.room || null,
      mode,
      slot_minutes: slotMinutes,
      consult_fee: s.consult_fee != null ? Number(s.consult_fee) : null,
      start: zonedToUtc(date, startMin, tz).toISOString(),
      end: zonedToUtc(date, endMin, tz).toISOString(),
      start_time: minToTime(startMin),
      end_time: minToTime(endMin),
      booked: sessionHolds.length,
      walkin_reserve: Number(s.walkin_reserve) || 0,
      online_enabled: s.online_enabled !== false,
      booking_window_days: Number(s.booking_window_days) || 30,
    };

    if (fullDay) {
      sessions.push({
        ...base,
        status: fullDay.kind === 'HOLIDAY' ? 'HOLIDAY' : 'LEAVE',
        reason: fullDay.reason || null,
        capacity: 0,
        available: 0,
        slots: [],
      });
      continue;
    }

    const sessionBlocks = blocks.filter(([bs, be]) => overlaps(startMin, endMin, bs, be));
    const windows = freeWindows(startMin, endMin, sessionBlocks.map(([bs, be]) => [bs, be]));
    const sessionEndMs = zonedToUtc(date, endMin, tz).getTime();

    let capacity;
    let slots = [];
    let token = null;

    if (mode === 'SLOT') {
      const perSlot = Math.max(1, Number(s.capacity_per_slot) || 1);
      for (let t = startMin; t + slotMinutes <= endMin; t += slotMinutes) {
        const slotStart = zonedToUtc(date, t, tz);
        const slotEnd = zonedToUtc(date, t + slotMinutes, tz);
        const blockedBy = sessionBlocks.find(([bs, be]) => overlaps(t, t + slotMinutes, bs, be));
        const booked = sessionHolds.filter((h) => {
          const m = localMinutes(h.scheduled_at, tz);
          return m >= t && m < t + slotMinutes;
        }).length;
        slots.push({
          start: slotStart.toISOString(),
          end: slotEnd.toISOString(),
          time: minToTime(t),
          capacity: blockedBy ? 0 : perSlot,
          booked,
          blocked: Boolean(blockedBy),
          block_reason: blockedBy ? blockedBy[2].reason || blockedBy[2].kind : null,
        });
      }
      capacity = slots.reduce((sum, sl) => sum + sl.capacity, 0);
    } else {
      const total = Number(s.session_capacity) || Math.floor((endMin - startMin) / slotMinutes);
      const freeMinutes = windows.reduce((sum, [ws, we]) => sum + (we - ws), 0);
      capacity = sessionBlocks.length ? Math.floor((total * freeMinutes) / (endMin - startMin)) : total;
      const nextIndex = sessionHolds.length;
      const estMin = tokenEstimate(windows, slotMinutes, nextIndex);
      let est = estMin != null ? zonedToUtc(date, estMin, tz) : null;
      if (est && est.getTime() < nowMs && nowMs < sessionEndMs) est = new Date(nowMs);
      token = { next: nextIndex + 1, estimated_at: est ? est.toISOString() : null };
    }

    const advanceCap = Math.max(0, capacity - base.walkin_reserve);
    const onlineQuota = s.online_quota != null ? Number(s.online_quota) : null;
    const reserveReached = channel !== 'WALK_IN' && advanceHeld >= advanceCap;
    const onlineClosed =
      channel === 'ONLINE' && (!base.online_enabled || (onlineQuota != null && onlineHeld >= onlineQuota));

    if (mode === 'SLOT') {
      slots = slots.map((sl) => {
        const startMs = Date.parse(sl.start);
        const endMs = Date.parse(sl.end);
        let status = 'OPEN';
        if (sl.blocked) status = 'BLOCKED';
        else if (channel === 'WALK_IN' ? endMs <= nowMs : startMs < earliestMs) status = 'PAST';
        else if (sl.booked >= sl.capacity) status = 'FULL';
        else if (onlineClosed) status = 'UNAVAILABLE';
        else if (reserveReached) status = 'RESERVED';
        return { ...sl, available: Math.max(0, sl.capacity - sl.booked), status };
      });
    }

    const sessionOver = channel === 'WALK_IN' ? sessionEndMs <= nowMs : sessionEndMs <= earliestMs;
    let available;
    let status;
    if (mode === 'SLOT') {
      available = slots.filter((sl) => sl.status === 'OPEN').reduce((sum, sl) => sum + sl.available, 0);
      status = sessionOver ? 'CLOSED' : available > 0 ? 'OPEN' : onlineClosed ? 'UNAVAILABLE' : 'FULL';
    } else {
      const left = Math.max(0, capacity - sessionHolds.length);
      const tokenTooLate =
        channel === 'ONLINE' && token.estimated_at && Date.parse(token.estimated_at) < earliestMs;
      available = sessionOver || onlineClosed || reserveReached || tokenTooLate ? 0 : left;
      status = sessionOver
        ? 'CLOSED'
        : onlineClosed
          ? 'UNAVAILABLE'
          : available > 0
            ? 'OPEN'
            : left > 0 && reserveReached
              ? 'RESERVED'
              : 'FULL';
    }

    sessions.push({
      ...base,
      status,
      reason: null,
      blocks: sessionBlocks.map(([bs, be, e]) => ({
        start_time: minToTime(bs),
        end_time: minToTime(be),
        kind: e.kind,
        reason: e.reason || null,
      })),
      capacity,
      available,
      slots,
      token,
    });
  }

  return {
    date,
    doctor_id: doctorId,
    off: fullDay && !applicable.length ? { kind: fullDay.kind, reason: fullDay.reason || null } : null,
    sessions,
    available: sessions.reduce((sum, s) => sum + s.available, 0),
  };
}

/* ---------- database loader ---------- */

const HOLD_EXCLUDED = ['CANCELLED'];

// DATE columns are cast to text: node-pg would otherwise turn them into local-midnight Dates.
const SCHEDULE_COLS = `id, tenant_id, doctor_id, department_id, specialty_id, label, weekdays, start_time, end_time,
  booking_mode, slot_minutes, capacity_per_slot, session_capacity, walkin_reserve, online_enabled, online_quota,
  booking_window_days, room, consult_fee, valid_from::text AS valid_from, valid_to::text AS valid_to, is_active,
  created_at, updated_at`;
const EXCEPTION_COLS = `id, tenant_id, doctor_id, kind, date_from::text AS date_from, date_to::text AS date_to,
  start_time, end_time, reason, created_by, created_at`;

async function loadAvailability(db, tenantId, opts) {
  const {
    doctorIds,
    from,
    days = 1,
    tz,
    channel = 'STAFF',
    now = new Date(),
    minLeadMinutes = 0,
    onlineOnly = false,
  } = opts;
  if (!doctorIds?.length) return [];
  const to = addDays(from, days - 1);

  // A pool can run these in parallel; a transaction client must run them one at a time.
  const run = typeof db.release === 'function'
    ? async (queries) => {
        const out = [];
        for (const q of queries) out.push(await q());
        return out;
      }
    : (queries) => Promise.all(queries.map((q) => q()));
  const [schedules, exceptions, appts, requests] = await run([
    () => db.query(
      `SELECT ${SCHEDULE_COLS} FROM doctor_schedules
       WHERE tenant_id = $1 AND doctor_id = ANY($2::uuid[]) AND is_active = TRUE
         AND valid_from <= $4::date AND (valid_to IS NULL OR valid_to >= $3::date)
         AND ($5::boolean = FALSE OR online_enabled = TRUE)`,
      [tenantId, doctorIds, from, to, onlineOnly]
    ),
    () => db.query(
      `SELECT ${EXCEPTION_COLS} FROM schedule_exceptions
       WHERE tenant_id = $1 AND (doctor_id IS NULL OR doctor_id = ANY($2::uuid[]))
         AND date_from <= $4::date AND date_to >= $3::date`,
      [tenantId, doctorIds, from, to]
    ),
    () => db.query(
      `SELECT id, doctor_id, schedule_id, scheduled_at, booking_source AS source, uhid
       FROM appointments
       WHERE tenant_id = $1 AND doctor_id = ANY($2::uuid[])
         AND status <> ALL($5::text[])
         AND scheduled_at >= $3 AND scheduled_at < $4`,
      [
        tenantId,
        doctorIds,
        zonedToUtc(from, 0, tz),
        zonedToUtc(addDays(to, 1), 0, tz),
        HOLD_EXCLUDED,
      ]
    ),
    () => db.query(
      `SELECT id, doctor_id, schedule_id, scheduled_at, 'ONLINE' AS source, NULL AS uhid
       FROM online_booking_requests
       WHERE tenant_id = $1 AND doctor_id = ANY($2::uuid[]) AND status = 'PENDING'
         AND scheduled_at >= $3 AND scheduled_at < $4`,
      [tenantId, doctorIds, zonedToUtc(from, 0, tz), zonedToUtc(addDays(to, 1), 0, tz)]
    ),
  ]);

  const holds = [...appts.rows, ...requests.rows];
  const out = [];
  for (const doctorId of doctorIds) {
    const docSchedules = schedules.rows.filter((s) => s.doctor_id === doctorId);
    const docHolds = holds.filter((h) => h.doctor_id === doctorId);
    const daysOut = [];
    for (let i = 0; i < days; i += 1) {
      daysOut.push(
        buildSessions({
          date: addDays(from, i),
          tz,
          doctorId,
          schedules: docSchedules,
          exceptions: exceptions.rows,
          holds: docHolds,
          now,
          channel,
          minLeadMinutes,
        })
      );
    }
    out.push({ doctor_id: doctorId, has_schedule: docSchedules.length > 0, days: daysOut });
  }
  return out;
}

/** Serialise all bookings for one doctor-day (call inside a transaction). */
async function lockDoctorDay(client, tenantId, doctorId, dateStr) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`appt:${tenantId}:${doctorId}:${dateStr}`]);
}

module.exports = {
  CHANNELS,
  SCHEDULE_COLS,
  EXCEPTION_COLS,
  parseTimeToMin,
  minToTime,
  isIsoDate,
  addDays,
  daysBetween,
  weekdayOf,
  zonedToUtc,
  localDate,
  localMinutes,
  buildSessions,
  loadAvailability,
  lockDoctorDay,
};
