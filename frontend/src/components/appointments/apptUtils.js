/** Shared helpers for the appointments module. All times render in the hospital timezone. */

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export const STATUS_META = {
  SCHEDULED: { label: 'Booked', tone: 'info' },
  ARRIVED: { label: 'Arriving', tone: 'warning' },
  CHECKED_IN: { label: 'In queue', tone: 'primary' },
  COMPLETED: { label: 'Seen', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'muted' },
  NO_SHOW: { label: 'No-show', tone: 'danger' },
};

export const SOURCE_LABEL = {
  FRONT_DESK: 'Front desk',
  WALK_IN: 'Walk-in',
  PHONE: 'Phone',
  FOLLOW_UP: 'Follow-up',
  ONLINE: 'Online',
};

export const VISIT_TYPE_LABEL = { NEW: 'New visit', FOLLOW_UP: 'Follow-up', REVIEW: 'Review' };

export const EVENT_LABEL = {
  BOOKED: 'Booked',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'Marked no-show',
  ARRIVED: 'Arrival started',
  CHECKED_IN: 'Sent to doctor queue',
  SCHEDULED: 'Set to booked',
  COMPLETED: 'Completed',
};

export function pad(n) {
  return String(n).padStart(2, '0');
}

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

/** Monday of the week containing dateStr. */
export function startOfWeek(dateStr) {
  const wd = weekdayOf(dateStr);
  return addDays(dateStr, wd === 0 ? -6 : 1 - wd);
}

export function fmtTime(iso, tz) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
}

export function fmtDate(dateOrIso, tz, opts = {}) {
  if (!dateOrIso) return '—';
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(dateOrIso);
  const d = isDateOnly ? new Date(`${dateOrIso}T12:00:00Z`) : new Date(dateOrIso);
  return d.toLocaleDateString('en-IN', {
    timeZone: isDateOnly ? 'UTC' : tz,
    weekday: opts.weekday === false ? undefined : 'short',
    day: '2-digit',
    month: 'short',
    ...(opts.year ? { year: 'numeric' } : {}),
  });
}

export function fmtDateTime(iso, tz) {
  if (!iso) return '—';
  return `${fmtDate(iso, tz)} · ${fmtTime(iso, tz)}`;
}

export function dayLabel(dateStr, today) {
  if (dateStr === today) return 'Today';
  if (dateStr === addDays(today, 1)) return 'Tomorrow';
  if (dateStr === addDays(today, -1)) return 'Yesterday';
  return null;
}

/** "HH:MM:SS" | "HH:MM" → "10:30 AM" */
export function fmtClock(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${pad(m)} ${suffix}`;
}

export function doctorName(name) {
  if (!name) return 'Unassigned';
  return /^dr\.?\s/i.test(name) ? name : `Dr. ${name}`;
}

export function initials(name) {
  return String(name || '?')
    .replace(/^dr\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

export function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

export function errorMessage(e) {
  return e?.data?.error || e?.message || 'Something went wrong.';
}

export function canArrive(a) {
  if (['CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'COMPLETED'].includes(a.status)) return false;
  if (a.encounter_id && a.encounter_visit_status && a.encounter_visit_status !== 'ARRIVING') return false;
  return ['SCHEDULED', 'ARRIVED'].includes(a.status);
}

export function canChange(a) {
  return a.status === 'SCHEDULED' && !a.encounter_id;
}

export function isActive(a) {
  return !['CANCELLED'].includes(a.status);
}
