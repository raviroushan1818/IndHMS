const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildSessions,
  zonedToUtc,
  localDate,
  localMinutes,
  weekdayOf,
  parseTimeToMin,
} = require('./availability');

const TZ = 'Asia/Kolkata';
const DOC = 'doc-1';
// 2026-11-02 is a Monday
const MONDAY = '2026-11-02';
const EARLY = new Date('2026-11-01T00:00:00Z');

function schedule(overrides = {}) {
  return {
    id: 'sch-1',
    doctor_id: DOC,
    department_id: 'dept-1',
    weekdays: [1, 3, 5],
    start_time: '10:00:00',
    end_time: '12:00:00',
    booking_mode: 'SLOT',
    slot_minutes: 15,
    capacity_per_slot: 1,
    walkin_reserve: 0,
    online_enabled: true,
    online_quota: null,
    valid_from: '2026-01-01',
    valid_to: null,
    is_active: true,
    ...overrides,
  };
}

function hold(time, extra = {}) {
  return {
    id: `h-${time}`,
    schedule_id: 'sch-1',
    scheduled_at: zonedToUtc(MONDAY, parseTimeToMin(time), TZ).toISOString(),
    source: 'FRONT_DESK',
    ...extra,
  };
}

function build(extra = {}) {
  return buildSessions({
    date: MONDAY,
    tz: TZ,
    doctorId: DOC,
    schedules: [schedule()],
    exceptions: [],
    holds: [],
    now: EARLY,
    ...extra,
  });
}

test('timezone helpers round-trip IST wall clock', () => {
  const d = zonedToUtc(MONDAY, 10 * 60, TZ);
  assert.equal(d.toISOString(), '2026-11-02T04:30:00.000Z');
  assert.equal(localDate(d, TZ), MONDAY);
  assert.equal(localMinutes(d, TZ), 600);
  // 00:30 IST belongs to the IST date, not the previous UTC date
  const early = zonedToUtc(MONDAY, 30, TZ);
  assert.equal(early.toISOString(), '2026-11-01T19:00:00.000Z');
  assert.equal(localDate(early, TZ), MONDAY);
  assert.equal(weekdayOf(MONDAY), 1);
});

test('timezone helpers handle DST zones', () => {
  // US DST ends 2026-11-01; 09:00 New York is UTC-5 afterwards
  assert.equal(zonedToUtc('2026-11-02', 9 * 60, 'America/New_York').toISOString(), '2026-11-02T14:00:00.000Z');
  assert.equal(zonedToUtc('2026-07-01', 9 * 60, 'America/New_York').toISOString(), '2026-07-01T13:00:00.000Z');
});

test('generates slots only on scheduled weekdays', () => {
  const day = build();
  assert.equal(day.sessions.length, 1);
  assert.equal(day.sessions[0].slots.length, 8);
  assert.equal(day.sessions[0].slots[0].time, '10:00');
  assert.equal(day.sessions[0].slots[7].time, '11:45');
  assert.equal(day.available, 8);

  const tuesday = build({ date: '2026-11-03' });
  assert.equal(tuesday.sessions.length, 0);
});

test('respects validity window and inactive schedules', () => {
  assert.equal(build({ schedules: [schedule({ valid_from: '2026-12-01' })] }).sessions.length, 0);
  assert.equal(build({ schedules: [schedule({ valid_to: '2026-10-31' })] }).sessions.length, 0);
  assert.equal(build({ schedules: [schedule({ is_active: false })] }).sessions.length, 0);
});

test('booked slots become FULL, multi-capacity slots fill up', () => {
  const day = build({ holds: [hold('10:00'), hold('10:20')] });
  const s = day.sessions[0];
  assert.equal(s.slots[0].status, 'FULL');
  assert.equal(s.slots[1].status, 'FULL');
  assert.equal(s.slots[2].status, 'OPEN');
  assert.equal(s.available, 6);

  const multi = build({ schedules: [schedule({ capacity_per_slot: 2 })], holds: [hold('10:00')] });
  assert.equal(multi.sessions[0].slots[0].status, 'OPEN');
  assert.equal(multi.sessions[0].slots[0].available, 1);
});

test('full-day leave and hospital holidays close the session', () => {
  const leave = build({
    exceptions: [{ doctor_id: DOC, kind: 'LEAVE', date_from: MONDAY, date_to: MONDAY, start_time: null, end_time: null, reason: 'Conference' }],
  });
  assert.equal(leave.sessions[0].status, 'LEAVE');
  assert.equal(leave.sessions[0].reason, 'Conference');
  assert.equal(leave.available, 0);

  const holiday = build({
    exceptions: [{ doctor_id: null, kind: 'HOLIDAY', date_from: '2026-11-01', date_to: '2026-11-03', start_time: null, end_time: null }],
  });
  assert.equal(holiday.sessions[0].status, 'HOLIDAY');

  const otherDoctor = build({
    exceptions: [{ doctor_id: 'doc-2', kind: 'LEAVE', date_from: MONDAY, date_to: MONDAY, start_time: null, end_time: null }],
  });
  assert.equal(otherDoctor.sessions[0].status, 'OPEN');
});

test('partial-day block marks overlapping slots BLOCKED', () => {
  const day = build({
    exceptions: [{ doctor_id: DOC, kind: 'BLOCK', date_from: MONDAY, date_to: MONDAY, start_time: '11:00', end_time: '11:30', reason: 'Ward round' }],
  });
  const s = day.sessions[0];
  const blocked = s.slots.filter((sl) => sl.status === 'BLOCKED').map((sl) => sl.time);
  assert.deepEqual(blocked, ['11:00', '11:15']);
  assert.equal(s.capacity, 6);
  assert.equal(s.available, 6);
});

test('past slots are not bookable; walk-ins may use the running slot', () => {
  const now = zonedToUtc(MONDAY, 10 * 60 + 20, TZ);
  const staff = build({ now });
  assert.equal(staff.sessions[0].slots[1].status, 'PAST'); // 10:15 already started
  assert.equal(staff.sessions[0].slots[2].status, 'OPEN');
  const walkIn = build({ now, channel: 'WALK_IN' });
  assert.equal(walkIn.sessions[0].slots[1].status, 'OPEN'); // 10:15–10:30 still running
  assert.equal(walkIn.sessions[0].slots[0].status, 'PAST');
});

test('walk-in reserve holds capacity back from advance booking', () => {
  const sched = schedule({ walkin_reserve: 2 });
  const holds = ['10:00', '10:15', '10:30', '10:45', '11:00', '11:15'].map((t) => hold(t));
  const staff = build({ schedules: [sched], holds });
  assert.equal(staff.sessions[0].available, 0);
  assert.ok(staff.sessions[0].slots.slice(6).every((sl) => sl.status === 'RESERVED'));
  const walkIn = build({ schedules: [sched], holds, channel: 'WALK_IN' });
  assert.equal(walkIn.sessions[0].available, 2);
});

test('online channel honours lead time, quota and online toggle', () => {
  const now = zonedToUtc(MONDAY, 9 * 60, TZ);
  const lead = build({ now, channel: 'ONLINE', minLeadMinutes: 120 });
  assert.equal(lead.sessions[0].slots.find((sl) => sl.time === '10:45').status, 'PAST');
  assert.equal(lead.sessions[0].slots.find((sl) => sl.time === '11:00').status, 'OPEN');

  const quota = build({
    schedules: [schedule({ online_quota: 1 })],
    holds: [hold('10:00', { source: 'ONLINE' })],
    channel: 'ONLINE',
  });
  assert.equal(quota.sessions[0].status, 'UNAVAILABLE');
  assert.equal(quota.sessions[0].available, 0);

  const off = build({ schedules: [schedule({ online_enabled: false })], channel: 'ONLINE' });
  assert.equal(off.available, 0);
});

test('token sessions issue sequential tokens with estimated times', () => {
  const sched = schedule({ booking_mode: 'TOKEN', session_capacity: 3, slot_minutes: 10 });
  const holds = [hold('10:00'), hold('10:10')];
  const s = build({ schedules: [sched], holds }).sessions[0];
  assert.equal(s.mode, 'TOKEN');
  assert.equal(s.capacity, 3);
  assert.equal(s.available, 1);
  assert.equal(s.token.next, 3);
  assert.equal(s.token.estimated_at, zonedToUtc(MONDAY, 10 * 60 + 20, TZ).toISOString());

  const full = build({ schedules: [sched], holds: [...holds, hold('10:20')] }).sessions[0];
  assert.equal(full.status, 'FULL');
});

test('token estimate skips a partial-day block and capacity shrinks', () => {
  const sched = schedule({ booking_mode: 'TOKEN', session_capacity: 12, slot_minutes: 10 });
  const s = build({
    schedules: [sched],
    exceptions: [{ doctor_id: DOC, kind: 'BLOCK', date_from: MONDAY, date_to: MONDAY, start_time: '10:00', end_time: '11:00' }],
  }).sessions[0];
  assert.equal(s.capacity, 6);
  assert.equal(s.token.estimated_at, zonedToUtc(MONDAY, 11 * 60, TZ).toISOString());
});

test('legacy holds without schedule_id count inside the session window', () => {
  const day = build({ holds: [{ ...hold('10:30'), schedule_id: null }, { ...hold('13:00'), schedule_id: null }] });
  assert.equal(day.sessions[0].booked, 1);
  assert.equal(day.sessions[0].slots[2].status, 'FULL');
});

test('multiple sessions per day are sorted by start time', () => {
  const day = build({
    schedules: [
      schedule({ id: 'evening', start_time: '17:00', end_time: '19:00', label: 'Evening' }),
      schedule({ id: 'morning', label: 'Morning' }),
    ],
  });
  assert.deepEqual(day.sessions.map((s) => s.label), ['Morning', 'Evening']);
});
