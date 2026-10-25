/**
 * Appointment housekeeping, run every minute from server.js:
 *  - queue reminders (per hospital offsets, e.g. 24 h and 2 h before)
 *  - deliver due outbox messages
 *  - mark yesterday's unattended appointments as NO_SHOW
 *  - expire online requests whose slot has passed
 *
 * A Postgres session advisory lock makes sure only one API instance runs a tick.
 */
const { pool } = require('../db');
const { resolveSettings } = require('../services/appointmentSettings');
const { notifyAppointment, dispatchDue } = require('../services/messaging');
const { broadcast } = require('../utils/broadcast');

const LOCK_KEY = 'indhms:appointment-jobs';
const TICK_MS = 60 * 1000;

async function queueReminders(tenant) {
  const settings = resolveSettings(tenant.config);
  if (!settings.reminders.enabled || settings.reminders.events.REMINDER === false) return 0;
  let queued = 0;
  for (const hours of settings.reminders.offsets_hours) {
    // Only appointments booked before the reminder window opened, so a booking made
    // an hour ahead doesn't also get a "24 hours to go" message.
    const due = await pool.query(
      `SELECT a.id FROM appointments a
       WHERE a.tenant_id = $1 AND a.status = 'SCHEDULED'
         AND a.scheduled_at > now()
         AND a.scheduled_at <= now() + make_interval(hours => $2)
         AND COALESCE(a.booked_at, now()) < a.scheduled_at - make_interval(hours => $2)
         AND NOT EXISTS (
           SELECT 1 FROM message_outbox m
           WHERE m.tenant_id = a.tenant_id AND m.dedupe_key LIKE $3 || a.id::text || ':%'
         )
       LIMIT 500`,
      [tenant.id, hours, `REMINDER:${hours}h:`]
    );
    for (const row of due.rows) {
      await notifyAppointment(tenant.id, row.id, 'REMINDER', { dedupe: `REMINDER:${hours}h:${row.id}` });
      queued += 1;
    }
  }
  return queued;
}

async function markNoShows(tenant) {
  const settings = resolveSettings(tenant.config);
  if (!settings.auto_no_show) return 0;
  const r = await pool.query(
    `UPDATE appointments SET status = 'NO_SHOW', updated_at = CURRENT_TIMESTAMP
     WHERE tenant_id = $1 AND status = 'SCHEDULED' AND encounter_id IS NULL
       AND (scheduled_at AT TIME ZONE $2)::date < (now() AT TIME ZONE $2)::date
     RETURNING id`,
    [tenant.id, settings.timezone]
  );
  if (r.rows.length) {
    await pool.query(
      `INSERT INTO appointment_events (tenant_id, appointment_id, event, details)
       SELECT $1, id, 'NO_SHOW', '{"auto":true}'::jsonb FROM unnest($2::uuid[]) AS id`,
      [tenant.id, r.rows.map((x) => x.id)]
    );
    broadcast('APPOINTMENTS_UPDATED', { reason: 'auto_no_show', count: r.rows.length }, tenant.id);
  }
  return r.rows.length;
}

async function expireRequests() {
  const r = await pool.query(
    `UPDATE online_booking_requests SET status = 'EXPIRED', decided_at = now()
     WHERE status = 'PENDING' AND scheduled_at < now()
     RETURNING tenant_id`
  );
  for (const tenantId of new Set(r.rows.map((x) => x.tenant_id))) {
    broadcast('ONLINE_REQUESTS_UPDATED', { reason: 'expired' }, tenantId);
  }
  return r.rows.length;
}

async function tick() {
  const client = await pool.connect();
  let locked = false;
  try {
    const lock = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [LOCK_KEY]);
    locked = lock.rows[0].ok;
    if (!locked) return;
    const tenants = await pool.query(`SELECT id, config FROM tenants WHERE status <> 'suspended'`);
    for (const tenant of tenants.rows) {
      try {
        await markNoShows(tenant);
        await queueReminders(tenant);
      } catch (e) {
        console.warn(`Appointment jobs failed for tenant ${tenant.id}:`, e.message);
      }
    }
    await expireRequests();
    await dispatchDue();
  } catch (e) {
    console.warn('Appointment jobs tick failed:', e.message);
  } finally {
    if (locked) await client.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}

let timer = null;

function startAppointmentJobs() {
  if (timer || process.env.APPOINTMENT_JOBS === 'off') return;
  timer = setInterval(tick, TICK_MS);
  timer.unref();
  setTimeout(tick, 15000).unref();
}

module.exports = { startAppointmentJobs, tick };
