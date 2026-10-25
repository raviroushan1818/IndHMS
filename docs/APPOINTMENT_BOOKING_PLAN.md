# IndHMS — Appointment Booking & Doctor Availability Plan

Status: implemented · 2026-10-25 (see "12. Delivered" at the end)

## 0. Where we are today

Most of the "after booking" flow is done. What's missing is the "before booking" side: availability, slots and rules.

**Already built (keep and build on it)**
- `appointments` table (`db.js`): uhid, doctor, department, specialty, `scheduled_at`, `duration_min`, `reason`, status `SCHEDULED → ARRIVED → CHECKED_IN → COMPLETED / CANCELLED / NO_SHOW`, `encounter_id`.
- `routes/appointments.js`: list by day, create, patch, `check-in`, and `arrival/start` / `arrival/complete`. Arrival creates the OPD encounter and bill, records vitals, and sends the patient to the doctor queue.
- `FrontDeskPanel.jsx`: "Book appointment" (free date-time input), "Walk-in", and today's list with Patient Arrival.
- Realtime `broadcast('APPOINTMENT_*')`, audit log, department/specialty taxonomy, `tenant_counters`.
- OT already has a working overlap check (`findConflicts` in `routes/ot.js`) that we can reuse.

**Gaps**
1. **No doctor availability model.** There are no OPD timings, sessions, slot length, capacity, leave or holidays. Reception can book any doctor at 3 a.m. on a Sunday.
2. **No double-booking protection.** Two receptionists can book the same doctor at the same minute, and the server accepts any `scheduled_at`.
3. **No slot picker.** Staff type a time instead of picking from what's free.
4. **No reschedule or cancel workflow.** `PATCH` overwrites the time with no history, no reason and no record of who did it.
5. **No token numbers.** Indian OPDs mostly run on tokens, not exact times.
6. **Follow-up isn't connected.** The doctor sets `follow_up_at` on the Rx/encounter, but nothing books it.
7. **Doctors can't see their upcoming bookings.** Doctor Station only shows the live queue.
8. **No reminders or confirmations** (SMS/WhatsApp). No provider is integrated yet.
9. **Timezone bug.** `scheduled_at` is `TIMESTAMP` (no zone). The frontend sends `toISOString()` (UTC), and `GET /` filters with `scheduled_at::date = $date`. An IST appointment between 00:00 and 05:29 shows on the previous day, and "today" is computed in UTC on the server.
10. `components/visit/AppointmentsPanel.jsx` is dead code (not imported anywhere).

Guiding rules: **the server is the source of truth for availability** (the UI never decides what's free), **front desk speed** (book in under 15 seconds), **walk-ins never blocked** (overbook with a flag, never refuse a patient at the counter), and **every change is audited**.

---

## 1. Concepts

| Term | Meaning |
|---|---|
| **Schedule (session)** | A weekly recurring OPD block for a doctor, e.g. *Dr. Sharma · Cardiology · Mon/Wed/Fri · 10:00–13:00 · Room 4*. A doctor can have several (morning and evening OPD). |
| **Booking mode** | Set per session. `SLOT` gives fixed times (10:00, 10:15…). `TOKEN` sets only a session capacity (e.g. 40 patients) and patients get token #1…#40 with an estimated time. |
| **Slot** | Generated from the session: start, end, capacity (usually 1, more if group or parallel consults) and booked count. Slots are **not stored**. They're computed on the fly. |
| **Exception** | A date-specific override: `LEAVE` (doctor away, full day or part day), `HOLIDAY` (hospital-wide), `BLOCK` (meeting, surgery), `EXTRA_SESSION` (special Sunday camp). |
| **Walk-in quota** | Slots or tokens per session kept back from advance booking, so walk-ins always have room. |

---

## 2. Data model (`db.js`, idempotent `CREATE/ALTER … IF NOT EXISTS` like the rest)

### 2.1 New tables

```sql
CREATE TABLE IF NOT EXISTS doctor_schedules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES hospital_departments(id) ON DELETE CASCADE,
  specialty_id UUID REFERENCES hospital_specialties(id) ON DELETE SET NULL,
  label VARCHAR(60),                       -- "Morning OPD"
  weekdays SMALLINT[] NOT NULL,            -- 0=Sun … 6=Sat
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  booking_mode VARCHAR(10) NOT NULL DEFAULT 'SLOT',   -- SLOT | TOKEN
  slot_minutes INT NOT NULL DEFAULT 15,
  capacity_per_slot INT NOT NULL DEFAULT 1,           -- SLOT mode
  session_capacity INT,                               -- TOKEN mode
  walkin_reserve INT NOT NULL DEFAULT 0,              -- slots/tokens held for walk-ins
  booking_window_days INT NOT NULL DEFAULT 30,        -- how far ahead
  room VARCHAR(60),
  consult_fee DECIMAL(10,2),                          -- overrides tariffs.opd_consult
  valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
  valid_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  CHECK (end_time > start_time)
);

CREATE TABLE IF NOT EXISTS schedule_exceptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  doctor_id UUID REFERENCES users(id) ON DELETE CASCADE,   -- NULL = whole hospital (holiday)
  kind VARCHAR(20) NOT NULL,          -- LEAVE | HOLIDAY | BLOCK | EXTRA_SESSION
  date_from DATE NOT NULL,
  date_to DATE NOT NULL,
  start_time TIME,                    -- NULL = full day
  end_time TIME,
  extra JSONB,                        -- EXTRA_SESSION: dept, slot_minutes, capacity…
  reason TEXT,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS appointment_events (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  event VARCHAR(30) NOT NULL,         -- BOOKED | RESCHEDULED | CANCELLED | NO_SHOW | ARRIVED | REMINDER_SENT …
  from_value JSONB, to_value JSONB, reason TEXT,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
```

### 2.2 `appointments`: new columns

| Column | Purpose |
|---|---|
| `schedule_id UUID` | Session the booking belongs to (NULL for overbook or legacy rows) |
| `token_no INT` | Per doctor, per day, per session. Uses `utils/counters.js` with key `appt:<doctor>:<date>:<schedule>` |
| `booking_source VARCHAR(20)` | `FRONT_DESK` · `WALK_IN` · `PHONE` · `FOLLOW_UP` · `ONLINE` |
| `visit_type VARCHAR(20)` | `NEW` · `FOLLOW_UP` · `REVIEW` (later drives fee and default slot length) |
| `is_overbook BOOLEAN` | Booked beyond capacity by staff decision |
| `cancel_reason TEXT`, `cancelled_by UUID`, `cancelled_at` | |
| `rescheduled_from UUID` | Previous appointment id. A reschedule = cancel + new row, so history is kept |
| `source_encounter_id UUID` | For follow-ups: the visit that asked for it |
| `reminder_sent_at TIMESTAMPTZ` | |

Indexes: `(tenant_id, doctor_id, scheduled_at)` and `(tenant_id, uhid, scheduled_at)`.

### 2.3 Timezone fix (do this first)
- Store the hospital timezone in `tenants.config.timezone` (default `Asia/Kolkata`).
- Migrate: `ALTER TABLE appointments ALTER COLUMN scheduled_at TYPE TIMESTAMPTZ USING scheduled_at AT TIME ZONE 'UTC'`. Current values are UTC wall-clock because the frontend sends ISO strings. **Verify on a copy of production data first.**
- All "which day" filters become `(scheduled_at AT TIME ZONE $tz)::date = $date`.

---

## 3. Availability engine: `backend/src/services/availability.js`

A pure function for slot generation (easy to unit-test) plus a thin DB loader.

```
getAvailability(tenantId, { doctorId?, departmentId?, from, to, forWalkIn? })
 → [{ doctorId, date, scheduleId, mode, room,
      slots: [{ start, end, capacity, booked, status: OPEN|FULL|PAST|BLOCKED|RESERVED }],
      tokens?: { capacity, issued, nextToken, estStart } }]
```

Steps for each doctor and date in the range:
1. Pick active `doctor_schedules` whose weekday matches and whose `valid_from/valid_to` covers the date.
2. Add `EXTRA_SESSION` exceptions. Remove `HOLIDAY`, `LEAVE` and `BLOCK` (full-day or time-range).
3. Cut each session into `slot_minutes` slots (SLOT mode), or one bucket (TOKEN mode).
4. Count non-cancelled appointments per slot (one query for the whole range).
5. Mark slots in the past as `PAST`. Hold back `walkin_reserve` (`RESERVED` unless `forWalkIn`).

**Booking validation** (`POST /api/appointments`), all inside one transaction:
- `SELECT pg_advisory_xact_lock(hashtext(tenant||doctor||date))`. This serialises bookings for one doctor-day, so two counters can't take the last slot. It's simpler than a unique index and works for capacity > 1 and tokens.
- Re-run availability for that one slot. If it's full, return `409 { error, alternatives: next 3 open slots }`.
- Reject a booking if the same patient already has a booking with the same doctor that day, or one at an overlapping time with any doctor (same idea as OT `findConflicts`).
- `is_overbook: true` bypasses the capacity check. Only `hospital_admin`/`reception` may use it, and it's audited.
- Assign `token_no`, then write an `appointment_events` row `BOOKED`.

Walk-ins: book into the current or next open slot or token automatically. If the session is full, overbook with a flag. A walk-in is never refused.

---

## 4. API changes

| Method & path | Who | Notes |
|---|---|---|
| `GET /api/schedules?doctor_id` | admin, reception, doctor | Weekly sessions |
| `POST/PUT/DELETE /api/schedules/:id` | admin (+ doctor for own, if `config.doctors_edit_own_schedule`) | Rejects overlapping sessions for the same doctor. Editing warns about future bookings outside the new hours |
| `GET/POST/DELETE /api/schedules/exceptions` | same | **Response lists the affected appointments** so they can be rescheduled |
| `GET /api/appointments/availability?doctor_id\|department_id&from&to` | admin, reception, doctor | Engine output; drives the slot picker and the date-strip counts |
| `GET /api/appointments/next-available?department_id` | same | "Earliest any doctor" |
| `GET /api/appointments/calendar?from&to&doctor_id` | same | Week/day grid data |
| `GET /api/appointments?…&uhid=` | existing | Add `uhid`, `from/to` and timezone-correct date filtering |
| `POST /api/appointments` | existing | + slot validation, token, source, visit_type, overbook |
| `POST /api/appointments/:id/reschedule` | admin, reception | `{ scheduled_at, doctor_id?, reason }` → new row + `rescheduled_from`; old row → `CANCELLED` (reason "Rescheduled") |
| `POST /api/appointments/:id/cancel` | admin, reception, doctor (own) | Reason required |
| `POST /api/appointments/bulk-reschedule` | admin, reception | Used after a leave: move all bookings to another doctor or date, or cancel and notify |
| `PATCH /api/appointments/:id` | existing | **Stop allowing time/doctor changes here.** Status and notes only |

Background job (`backend/src/jobs/appointments.js`, started from `server.js`, guarded by a Redis lock so only one instance runs):
- Every 15 min: `SCHEDULED` bookings older than session end + grace → `NO_SHOW` (grace in tenant config).
- Every 15 min: send due reminders (phase 3).

Every write still calls `auditLog` and `broadcast('APPOINTMENT_*')`, and adds `APPOINTMENT_RESCHEDULED`, `APPOINTMENT_CANCELLED` and `SCHEDULE_CHANGED` events.

---

## 5. Frontend

### 5.1 New **Appointments** tab (`clinicalNav.js`)
Remove `appointments` from `LEGACY_TAB_MAP` and add it as a module under *Patient Access*. Roles: `hospital_admin`, `reception`, `billing` (view), `doctor` (own only).

**Booking drawer** (also opened from Front Desk):
1. Patient: search by UHID/phone/name, or quick-register (reuse the Front Desk patient form).
2. Department → doctor (or **"Any available doctor"**).
3. **Date strip** for the next 14 days showing free counts (`Mon 27 · 12 free`). Leave and holidays are greyed out with a reason tooltip.
4. **Slot grid** grouped by session: green open, amber nearly full, red full, striped reserved for walk-ins, grey past. TOKEN mode shows "Token #18 · est. 11:40".
5. Visit type, reason, source, then **Confirm**. Show a printable or shareable slip (token, doctor, room, time).

On a 409 the drawer shows the alternatives the server returned.

**Day board**: one column per doctor, time rows, cards coloured by status, and a doctor/department filter. Click a card to Arrive (existing `PatientArrivalModal`), Reschedule, Cancel or mark No-show. Phase 2: drag a card to reschedule.

**Week view** per doctor, and a **list view** for printing or exporting the day's list.

### 5.2 Manage availability (Admin → **Doctor Schedules**, beside Staff/Masters)
- Pick a doctor to see a weekly grid of their sessions. Add or edit a session (days, times, mode, slot length, capacity, walk-in reserve, room, fee, valid from/to) and **copy to other doctors**.
- **Leaves & holidays** calendar: add leave (full or partial day) and hospital holidays. Saving shows **"7 booked patients affected"** with *Reassign to Dr. X* / *Move to date* / *Cancel & notify*, using `bulk-reschedule`.
- A **preview** of generated slots for any date before saving.

### 5.3 Front Desk
- Replace the free `datetime-local` with the slot picker (or open the booking drawer).
- **Walk-in** auto-assigns the next slot or token and shows the token number in the toast.
- Today's list shows token numbers, and a late or overbooked badge.

### 5.4 Doctor Station
- A **"Today's schedule"** strip: booked, arrived, waiting, no-show counts, plus the next patients.
- Follow-up date on the Rx gets a **"Book follow-up"** button (opens the drawer pre-filled with doctor, patient and date, `visit_type=FOLLOW_UP`, `source_encounter_id`).
- "My leave" quick action (if the tenant allows doctors to self-manage).

### 5.5 Clean-up
- Delete `components/visit/AppointmentsPanel.jsx` (unused).
- Update `USER_MANUAL.md` and add tour steps (`tourSteps.js`) for the new tab and the schedule editor.

---

## 6. Notifications (phase 3, needs a provider decision)
No SMS/WhatsApp integration exists today. Add `services/notify/` with a provider interface (`sendSms`, `sendWhatsApp`) and one adapter (MSG91 / Gupshup / WhatsApp Cloud API; templates must be DLT-registered in India). Triggers: booking confirmation, reminder (24 h and 2 h before, configurable), reschedule/cancel, doctor-on-leave notice. Opt-out flag on the patient. All sends go to `appointment_events`.

## 7. Online patient self-booking (phase 4, optional)
A public page `/{hospital-code}/book`: pick department/doctor/slot, verify the phone by OTP, then match or create the patient by phone. Only `ONLINE`-eligible capacity is offered (per-session `online_quota`). Rate-limited (`express-rate-limit` is already present). Optional advance payment if a gateway is added later.

## 8. Reports (phase 3)
Doctor utilisation (booked ÷ capacity), no-show rate by doctor and department, average wait (arrival → consult start from encounter timestamps), booking source mix, cancellations with reasons.

---

## 9. Phasing

| Phase | Scope | Outcome |
|---|---|---|
| **1 · Core** | Timezone fix · `doctor_schedules` + `schedule_exceptions` · availability engine + unit tests · slot-validated booking with advisory lock · reschedule/cancel endpoints + `appointment_events` · Admin Doctor Schedules UI · slot picker in Front Desk | No more double bookings; bookings only inside real OPD hours |
| **2 · Workflow** | Appointments tab (day board, week view, booking drawer) · token mode · walk-in reserve · leave impact + bulk reschedule · auto no-show job · Doctor Station schedule strip + "Book follow-up" | Full front-office scheduling |
| **3 · Engagement** | SMS/WhatsApp confirmations and reminders · reports · drag-to-reschedule · printable token slip | Fewer no-shows, management visibility |
| **4 · Self-service** | Online booking page with OTP · online quota · optional prepayment | Patients book themselves |

Existing rows keep working: legacy appointments have `schedule_id = NULL` and still show and arrive normally.

## 10. Testing
- `services/availability.test.js` (`node --test`, already in `package.json`): weekday matching, validity windows, partial-day leave, holidays, extra sessions, past slots, walk-in reserve, token capacity, and the timezone date boundary (00:30 IST).
- Concurrency test: 10 parallel bookings for the last slot → exactly 1 succeeds, 9 get 409.
- Manual: leave on a day with bookings → bulk reassign → arrival flow still works end to end.

## 11. Decisions (agreed 2026-10-25)
1. **Slot type is configurable per session.** Time slots (any length) or token queue.
2. **Doctors edit their own schedule and leave.** Reception can add leave for any doctor. Admins manage everything, including hospital holidays.
3. **WhatsApp + SMS reminders: framework now, providers configured later.** Messages go to the outbox as *Skipped* until a channel is connected. Adapters ship for WhatsApp Cloud API (Meta) and MSG91 (DLT flow).
4. **Online booking: yes.** Public page `/book/<hospital-code>`. Requests hold the slot and front office confirms. OTP verification becomes available once a provider is connected. No prepayment.
5. **Overbooking:** allowed for front office with explicit confirmation and an *Overbook* flag. Walk-ins are never refused.

## 12. Delivered

| Area | Where |
|---|---|
| Schema + migration (`scheduled_at` → `TIMESTAMPTZ`, schedules, exceptions, events, online requests, outbox) | `backend/src/db.js` |
| Availability engine + unit tests | `backend/src/services/availability.js`, `availability.test.js` |
| Settings / messaging / outbox | `backend/src/services/appointmentSettings.js`, `messaging.js` |
| Jobs: reminders, outbox delivery, auto no-show, request expiry (Postgres advisory lock, `APPOINTMENT_JOBS=off` disables) | `backend/src/jobs/appointmentJobs.js` |
| APIs | `routes/appointments.js` (booking, reschedule, cancel, bulk, follow-ups, stats, online requests, settings, outbox), `routes/schedules.js`, `routes/publicBooking.js` |
| Staff UI (Appointments tab) | `frontend/src/components/appointments/*` |
| Front Desk integration (slot picker, walk-in tokens, reschedule/cancel with reason) | `frontend/src/components/visit/FrontDeskPanel.jsx` |
| Public booking page | `frontend/src/pages/booking/*` |

Not built yet: drag-to-reschedule on the day board, advance payment for online bookings, printable token slip.
