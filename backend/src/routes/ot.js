const express = require('express');
const multer = require('multer');
const path = require('path');
const { randomUUID } = require('crypto');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { nextFormatted } = require('../utils/counters');
const { saveLabFile, sendStoredFile } = require('../utils/objectStorage');
const { issueToEncounter, recordTransaction } = require('../services/storeInventory');
const { queueEncounterBillingSync } = require('../services/billingSync');
const { ageYears } = require('../services/rxService');
const C = require('../data/otConstants');

const router = express.Router();
router.use(requireAuth, requireTenant);

const READ = requireRoles('hospital_admin', 'doctor', 'nurse', 'reception', 'billing');
const WRITE = requireRoles('hospital_admin', 'doctor', 'nurse');
const ADMIN = requireRoles('hospital_admin');
const CLINICIAN = requireRoles('hospital_admin', 'doctor');

const consentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    /^(application\/pdf|image\/(jpeg|png|webp))$/.test(file.mimetype) ? cb(null, true) : cb(new Error('Upload a PDF or image of the signed consent.')),
}).single('file');

function httpError(status, message, extra) {
  return Object.assign(new Error(message), { status, ...(extra || {}) });
}

function text(v, max = 2000) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

async function ensureOtMasters(tenantId) {
  const r = await pool.query(`SELECT 1 FROM ot_rooms WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
  if (r.rows.length) return;
  for (const room of C.DEFAULT_ROOMS) {
    await pool.query(
      `INSERT INTO ot_rooms (tenant_id, code, name, room_type, hourly_rate) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
      [tenantId, room.code, room.name, room.room_type, room.hourly_rate]
    );
  }
  for (const [code, name, specialty, mins, anaes, pkg, sFee, aFee] of C.DEFAULT_PROCEDURES) {
    await pool.query(
      `INSERT INTO ot_procedures (tenant_id, code, name, specialty, default_duration_min, anaesthesia_type, package_price, surgeon_fee, anaesthetist_fee, op_note_template)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
      [tenantId, code, name, specialty, mins, anaes, pkg, sFee, aFee, C.DEFAULT_OP_NOTE_TEMPLATE]
    );
  }
}

const CASE_SELECT = `
  SELECT c.*, p.full_name AS patient_name, p.gender, p.date_of_birth, p.phone_number,
         r.name AS room_name, r.code AS room_code,
         s.full_name AS surgeon_name, a.full_name AS anaesthetist_name,
         ons.full_name AS op_note_signed_by_name,
         e.encounter_type, e.status AS encounter_status
  FROM ot_cases c
  JOIN patients p ON p.uhid = c.uhid
  LEFT JOIN ot_rooms r ON r.id = c.room_id
  LEFT JOIN users s ON s.id = c.surgeon_id
  LEFT JOIN users a ON a.id = c.anaesthetist_id
  LEFT JOIN users ons ON ons.id = c.op_note_signed_by
  LEFT JOIN encounters e ON e.id = c.encounter_id`;

function caseView(row) {
  return { ...row, age_years: ageYears(row.date_of_birth) };
}

async function loadCase(tenantId, id) {
  const r = await pool.query(`${CASE_SELECT} WHERE c.id = $1 AND c.tenant_id = $2`, [id, tenantId]);
  if (!r.rows.length) throw httpError(404, 'OT case not found');
  return caseView(r.rows[0]);
}

async function logEvent(client, tenantId, caseId, userId, event, details = {}, fromStatus = null, toStatus = null) {
  await (client || pool).query(
    `INSERT INTO ot_case_events (tenant_id, case_id, event, from_status, to_status, details, user_id)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [tenantId, caseId, event, fromStatus, toStatus, JSON.stringify(details), userId]
  );
}

async function fullCase(tenantId, id) {
  const c = await loadCase(tenantId, id);
  const [items, events, allergies] = await Promise.all([
    pool.query(
      `SELECT i.*, u.full_name AS added_by_name FROM ot_case_items i LEFT JOIN users u ON u.id = i.added_by
       WHERE i.case_id = $1 ORDER BY i.created_at`,
      [id]
    ),
    pool.query(
      `SELECT ev.*, u.full_name AS user_name FROM ot_case_events ev LEFT JOIN users u ON u.id = ev.user_id
       WHERE ev.case_id = $1 ORDER BY ev.created_at`,
      [id]
    ),
    pool.query(`SELECT allergen, reaction, severity FROM patient_allergies WHERE tenant_id = $1 AND uhid = $2 AND is_active`, [tenantId, c.uhid]),
  ]);
  return { ...c, items: items.rows, events: events.rows, allergies: allergies.rows };
}

/** Overlapping bookings for room / surgeon / anaesthetist / patient. */
async function findConflicts(tenantId, { start, end, roomId, surgeonId, anaesthetistId, uhid, excludeId }) {
  const r = await pool.query(
    `SELECT c.id, c.case_no, c.procedure_name, c.scheduled_start, c.scheduled_end, c.room_id, c.surgeon_id, c.anaesthetist_id, c.uhid,
            r.name AS room_name
     FROM ot_cases c LEFT JOIN ot_rooms r ON r.id = c.room_id
     WHERE c.tenant_id = $1 AND c.status NOT IN ('CANCELLED', 'COMPLETED')
       AND c.id::text <> $2
       AND c.scheduled_start < $4 AND c.scheduled_end > $3
       AND (c.room_id::text = $5 OR c.surgeon_id::text = $6 OR c.anaesthetist_id::text = $7 OR c.uhid = $8)`,
    [tenantId, excludeId || '', start, end, roomId || '-', surgeonId || '-', anaesthetistId || '-', uhid || '-']
  );
  return r.rows.map((x) => {
    const what = [];
    if (roomId && x.room_id === roomId) what.push(`room ${x.room_name}`);
    if (surgeonId && x.surgeon_id === surgeonId) what.push('surgeon');
    if (anaesthetistId && x.anaesthetist_id === anaesthetistId) what.push('anaesthetist');
    if (uhid && x.uhid === uhid) what.push('patient');
    return { ...x, clash: what };
  });
}

/* ---------- Reference data & masters ---------- */
router.get(
  '/meta',
  READ,
  asyncHandler(async (req, res) => {
    await ensureOtMasters(req.tenantId);
    const [rooms, procedures, staff] = await Promise.all([
      pool.query(`SELECT * FROM ot_rooms WHERE tenant_id = $1 ORDER BY is_active DESC, code`, [req.tenantId]),
      pool.query(`SELECT * FROM ot_procedures WHERE tenant_id = $1 ORDER BY is_active DESC, specialty, name`, [req.tenantId]),
      pool.query(
        `SELECT DISTINCT u.id, u.full_name, utr.role
         FROM user_tenant_roles utr JOIN users u ON u.id = utr.user_id
         WHERE utr.tenant_id = $1 AND utr.status = 'active' AND u.status = 'active' AND utr.role IN ('doctor', 'nurse')
         ORDER BY u.full_name`,
        [req.tenantId]
      ),
    ]);
    res.json({
      statuses: C.OT_STATUSES,
      anaesthesia_types: C.ANAESTHESIA_TYPES,
      team_roles: C.TEAM_ROLES,
      checklist: C.WHO_CHECKLIST,
      checklist_order: C.CHECKLIST_ORDER,
      aldrete_fields: C.ALDRETE_FIELDS,
      time_markers: C.TIME_MARKERS,
      cancel_reasons: C.CANCEL_REASONS,
      rooms: rooms.rows,
      procedures: procedures.rows,
      doctors: staff.rows.filter((s) => s.role === 'doctor'),
      nurses: staff.rows.filter((s) => s.role === 'nurse'),
    });
  })
);

router.post(
  '/rooms',
  ADMIN,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const code = text(b.code, 40);
    const name = text(b.name, 120);
    if (!code || !name) throw httpError(400, 'Room code and name are required.');
    const r = await pool.query(
      `INSERT INTO ot_rooms (tenant_id, code, name, room_type, equipment, hourly_rate)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name, room_type = EXCLUDED.room_type,
         equipment = EXCLUDED.equipment, hourly_rate = EXCLUDED.hourly_rate, is_active = TRUE
       RETURNING *`,
      [req.tenantId, code.toUpperCase(), name, text(b.room_type, 40) || 'GENERAL', text(b.equipment, 1000), Number(b.hourly_rate) || 0]
    );
    await auditLog(req.userId, 'OT_ROOM_SAVED', 'OT', { code }, req);
    res.status(201).json(r.rows[0]);
  })
);

router.patch(
  '/rooms/:id',
  ADMIN,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const r = await pool.query(
      `UPDATE ot_rooms SET name = COALESCE($3, name), room_type = COALESCE($4, room_type), equipment = COALESCE($5, equipment),
         hourly_rate = COALESCE($6, hourly_rate), is_active = COALESCE($7, is_active)
       WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [req.params.id, req.tenantId, text(b.name, 120), text(b.room_type, 40), text(b.equipment, 1000),
        b.hourly_rate != null ? Number(b.hourly_rate) : null, typeof b.is_active === 'boolean' ? b.is_active : null]
    );
    if (!r.rows.length) throw httpError(404, 'Room not found');
    res.json(r.rows[0]);
  })
);

router.post(
  '/procedures',
  ADMIN,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const name = text(b.name, 255);
    if (!name) throw httpError(400, 'Procedure name is required.');
    const code = (text(b.code, 60) || name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 40)).toUpperCase();
    const r = await pool.query(
      `INSERT INTO ot_procedures (tenant_id, code, name, specialty, default_duration_min, anaesthesia_type, package_price, surgeon_fee, anaesthetist_fee, op_note_template)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name, specialty = EXCLUDED.specialty,
         default_duration_min = EXCLUDED.default_duration_min, anaesthesia_type = EXCLUDED.anaesthesia_type,
         package_price = EXCLUDED.package_price, surgeon_fee = EXCLUDED.surgeon_fee, anaesthetist_fee = EXCLUDED.anaesthetist_fee,
         op_note_template = EXCLUDED.op_note_template, is_active = TRUE
       RETURNING *`,
      [req.tenantId, code, name, text(b.specialty, 120), Math.max(10, Number(b.default_duration_min) || 60),
        C.ANAESTHESIA_TYPES.includes(b.anaesthesia_type) ? b.anaesthesia_type : null,
        Number(b.package_price) || 0, Number(b.surgeon_fee) || 0, Number(b.anaesthetist_fee) || 0,
        text(b.op_note_template, 6000) || C.DEFAULT_OP_NOTE_TEMPLATE]
    );
    await auditLog(req.userId, 'OT_PROCEDURE_SAVED', 'OT', { code }, req);
    res.status(201).json(r.rows[0]);
  })
);

router.patch(
  '/procedures/:id',
  ADMIN,
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `UPDATE ot_procedures SET is_active = COALESCE($3, is_active) WHERE id = $1 AND tenant_id = $2 RETURNING *`,
      [req.params.id, req.tenantId, typeof req.body?.is_active === 'boolean' ? req.body.is_active : null]
    );
    if (!r.rows.length) throw httpError(404, 'Procedure not found');
    res.json(r.rows[0]);
  })
);

/* ---------- Patients (booking search) ---------- */
router.get(
  '/patients',
  READ,
  asyncHandler(async (req, res) => {
    const q = `%${String(req.query.q || '').trim()}%`;
    const r = await pool.query(
      `SELECT p.uhid, p.full_name, p.gender, p.date_of_birth, p.phone_number,
              (SELECT e.id FROM encounters e WHERE e.uhid = p.uhid AND e.tenant_id = p.tenant_id AND e.status = 'ACTIVE'
                ORDER BY e.admitted_at DESC LIMIT 1) AS active_encounter_id,
              (SELECT e.encounter_type FROM encounters e WHERE e.uhid = p.uhid AND e.tenant_id = p.tenant_id AND e.status = 'ACTIVE'
                ORDER BY e.admitted_at DESC LIMIT 1) AS active_encounter_type
       FROM patients p
       WHERE p.tenant_id = $1 AND (p.full_name ILIKE $2 OR p.uhid ILIKE $2 OR p.phone_number ILIKE $2)
       ORDER BY p.created_at DESC LIMIT 15`,
      [req.tenantId, q]
    );
    res.json(r.rows.map((p) => ({ ...p, age_years: ageYears(p.date_of_birth) })));
  })
);

/* ---------- Cases ---------- */
router.get(
  '/cases',
  READ,
  asyncHandler(async (req, res) => {
    const from = req.query.from ? new Date(`${req.query.from}T00:00:00`) : new Date(new Date().setHours(0, 0, 0, 0));
    const to = req.query.to ? new Date(`${req.query.to}T23:59:59`) : new Date(from.getTime() + 86400000 - 1);
    const params = [req.tenantId, from, to];
    let where = `c.tenant_id = $1 AND c.scheduled_start BETWEEN $2 AND $3`;
    if (req.query.status) {
      params.push(String(req.query.status).split(','));
      where += ` AND c.status = ANY($${params.length}::text[])`;
    }
    if (req.query.room_id) {
      params.push(req.query.room_id);
      where += ` AND c.room_id = $${params.length}`;
    }
    if (req.query.q) {
      params.push(`%${req.query.q}%`);
      where += ` AND (p.full_name ILIKE $${params.length} OR c.uhid ILIKE $${params.length} OR c.case_no ILIKE $${params.length} OR c.procedure_name ILIKE $${params.length})`;
    }
    const r = await pool.query(`${CASE_SELECT} WHERE ${where} ORDER BY c.scheduled_start`, params);
    res.json(r.rows.map(caseView));
  })
);

/** Live board: today's cases grouped by room + active (in OT / recovery) from any day. */
router.get(
  '/board',
  READ,
  asyncHandler(async (req, res) => {
    await ensureOtMasters(req.tenantId);
    const day = req.query.date ? new Date(`${req.query.date}T00:00:00`) : new Date(new Date().setHours(0, 0, 0, 0));
    const end = new Date(day.getTime() + 86400000 - 1);
    const [rooms, cases] = await Promise.all([
      pool.query(`SELECT * FROM ot_rooms WHERE tenant_id = $1 AND is_active ORDER BY code`, [req.tenantId]),
      pool.query(
        `${CASE_SELECT} WHERE c.tenant_id = $1 AND (c.scheduled_start BETWEEN $2 AND $3 OR c.status IN ('IN_OT', 'RECOVERY'))
         ORDER BY c.scheduled_start`,
        [req.tenantId, day, end]
      ),
    ]);
    const list = cases.rows.map(caseView);
    const counts = C.OT_STATUSES.reduce((acc, s) => ({ ...acc, [s]: list.filter((c) => c.status === s).length }), {});
    res.json({ date: day, rooms: rooms.rows, cases: list, counts });
  })
);

router.post(
  '/cases/conflicts',
  READ,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const start = new Date(b.scheduled_start);
    const end = new Date(start.getTime() + Math.max(10, Number(b.duration_min) || 60) * 60000);
    if (Number.isNaN(start.getTime())) return res.json({ conflicts: [] });
    res.json({
      conflicts: await findConflicts(req.tenantId, {
        start, end, roomId: b.room_id, surgeonId: b.surgeon_id, anaesthetistId: b.anaesthetist_id, uhid: b.uhid, excludeId: b.exclude_id,
      }),
    });
  })
);

router.post(
  '/cases',
  WRITE,
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const uhid = text(b.uhid, 100);
    const p = await pool.query(`SELECT uhid FROM patients WHERE uhid = $1 AND tenant_id = $2`, [uhid, req.tenantId]);
    if (!p.rows.length) throw httpError(400, 'Select a registered patient.');
    let procedure = null;
    if (b.procedure_id) {
      const pr = await pool.query(`SELECT * FROM ot_procedures WHERE id = $1 AND tenant_id = $2`, [b.procedure_id, req.tenantId]);
      procedure = pr.rows[0] || null;
    }
    const procedureName = text(b.procedure_name, 255) || procedure?.name;
    if (!procedureName) throw httpError(400, 'Choose or type the procedure.');
    const start = new Date(b.scheduled_start);
    if (Number.isNaN(start.getTime())) throw httpError(400, 'Choose the date and time of surgery.');
    const duration = Math.max(10, Number(b.duration_min) || procedure?.default_duration_min || 60);
    const end = new Date(start.getTime() + duration * 60000);
    if (!b.room_id) throw httpError(400, 'Choose an OT room.');
    if (!b.surgeon_id) throw httpError(400, 'Choose the operating surgeon.');
    const priority = ['ELECTIVE', 'URGENT', 'EMERGENCY'].includes(b.priority) ? b.priority : 'ELECTIVE';

    const conflicts = await findConflicts(req.tenantId, {
      start, end, roomId: b.room_id, surgeonId: b.surgeon_id, anaesthetistId: b.anaesthetist_id, uhid,
    });
    if (conflicts.length && !(priority === 'EMERGENCY' && b.override_conflicts)) {
      return res.status(409).json({
        error: priority === 'EMERGENCY'
          ? 'Schedule clash. Confirm to override for this emergency.'
          : 'Schedule clash with another booking.',
        conflicts,
        can_override: priority === 'EMERGENCY',
      });
    }

    let encounterId = b.encounter_id || null;
    if (!encounterId) {
      const e = await pool.query(
        `SELECT id FROM encounters WHERE uhid = $1 AND tenant_id = $2 AND status = 'ACTIVE' ORDER BY admitted_at DESC LIMIT 1`,
        [uhid, req.tenantId]
      );
      encounterId = e.rows[0]?.id || null;
    }

    const client = await pool.connect();
    let id;
    try {
      await client.query('BEGIN');
      const caseNo = await nextFormatted(client, req.tenantId, 'OT', 4);
      const team = (Array.isArray(b.team) ? b.team : [])
        .filter((t) => t && (t.name || t.user_id))
        .slice(0, 15)
        .map((t) => ({ role: text(t.role, 60) || 'Assistant surgeon', user_id: t.user_id || null, name: text(t.name, 120) }));
      const ins = await client.query(
        `INSERT INTO ot_cases (tenant_id, case_no, encounter_id, uhid, procedure_id, procedure_name, diagnosis, side, room_id, surgeon_id,
           anaesthetist_id, anaesthesia_type, priority, scheduled_start, scheduled_end, team, notes, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::jsonb,$17,$18) RETURNING id`,
        [req.tenantId, caseNo, encounterId, uhid, procedure?.id || null, procedureName, text(b.diagnosis, 500),
          ['LEFT', 'RIGHT', 'BILATERAL', 'NA'].includes(b.side) ? b.side : null, b.room_id, b.surgeon_id,
          b.anaesthetist_id || null, C.ANAESTHESIA_TYPES.includes(b.anaesthesia_type) ? b.anaesthesia_type : procedure?.anaesthesia_type || null,
          priority, start, end, JSON.stringify(team), text(b.notes, 2000), req.userId]
      );
      id = ins.rows[0].id;
      await logEvent(client, req.tenantId, id, req.userId, 'BOOKED', {
        scheduled_start: start, room_id: b.room_id, overridden_conflicts: conflicts.map((c) => c.case_no),
      }, null, 'SCHEDULED');
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await auditLog(req.userId, 'OT_CASE_BOOKED', 'OT', { case_id: id, uhid, procedure: procedureName }, req);
    broadcast('OT_UPDATED', { caseId: id }, req.tenantId);
    res.status(201).json(await fullCase(req.tenantId, id));
  })
);

router.get(
  '/cases/:id',
  READ,
  asyncHandler(async (req, res) => res.json(await fullCase(req.tenantId, req.params.id)))
);

router.patch(
  '/cases/:id',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (!['SCHEDULED', 'PRE_OP_READY'].includes(cur.status)) throw httpError(400, 'Only cases not yet in the OT can be rescheduled or edited.');
    const b = req.body || {};
    const start = b.scheduled_start ? new Date(b.scheduled_start) : new Date(cur.scheduled_start);
    const duration = b.duration_min ? Math.max(10, Number(b.duration_min)) : (new Date(cur.scheduled_end) - new Date(cur.scheduled_start)) / 60000;
    const end = new Date(start.getTime() + duration * 60000);
    const roomId = b.room_id || cur.room_id;
    const surgeonId = b.surgeon_id || cur.surgeon_id;
    const anaesthetistId = b.anaesthetist_id !== undefined ? b.anaesthetist_id || null : cur.anaesthetist_id;
    const conflicts = await findConflicts(req.tenantId, { start, end, roomId, surgeonId, anaesthetistId, uhid: cur.uhid, excludeId: cur.id });
    if (conflicts.length && !(cur.priority === 'EMERGENCY' && b.override_conflicts)) {
      return res.status(409).json({ error: 'Schedule clash with another booking.', conflicts, can_override: cur.priority === 'EMERGENCY' });
    }
    const team = Array.isArray(b.team)
      ? b.team.filter((t) => t && (t.name || t.user_id)).slice(0, 15).map((t) => ({ role: text(t.role, 60), user_id: t.user_id || null, name: text(t.name, 120) }))
      : cur.team;
    await pool.query(
      `UPDATE ot_cases SET scheduled_start = $3, scheduled_end = $4, room_id = $5, surgeon_id = $6, anaesthetist_id = $7,
         anaesthesia_type = COALESCE($8, anaesthesia_type), diagnosis = COALESCE($9, diagnosis), side = COALESCE($10, side),
         notes = COALESCE($11, notes), team = $12::jsonb, priority = COALESCE($13, priority), updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND tenant_id = $2`,
      [cur.id, req.tenantId, start, end, roomId, surgeonId, anaesthetistId,
        C.ANAESTHESIA_TYPES.includes(b.anaesthesia_type) ? b.anaesthesia_type : null, text(b.diagnosis, 500),
        ['LEFT', 'RIGHT', 'BILATERAL', 'NA'].includes(b.side) ? b.side : null, text(b.notes, 2000), JSON.stringify(team),
        ['ELECTIVE', 'URGENT', 'EMERGENCY'].includes(b.priority) ? b.priority : null]
    );
    const moved = start.getTime() !== new Date(cur.scheduled_start).getTime() || roomId !== cur.room_id;
    await logEvent(null, req.tenantId, cur.id, req.userId, moved ? 'RESCHEDULED' : 'UPDATED', {
      from: { start: cur.scheduled_start, room_id: cur.room_id }, to: { start, room_id: roomId }, reason: text(b.reason, 300),
    });
    broadcast('OT_UPDATED', { caseId: cur.id }, req.tenantId);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

/** Pre-anaesthetic check-up (PAC) */
router.put(
  '/cases/:id/pac',
  CLINICIAN,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (['COMPLETED', 'CANCELLED'].includes(cur.status)) throw httpError(400, 'Case is closed.');
    const b = req.body || {};
    const pac = {
      asa: ['I', 'II', 'III', 'IV', 'V', 'VI'].includes(b.asa) ? b.asa : null,
      asa_emergency: Boolean(b.asa_emergency),
      mallampati: ['1', '2', '3', '4'].includes(String(b.mallampati)) ? String(b.mallampati) : null,
      airway_notes: text(b.airway_notes, 500),
      comorbidities: text(b.comorbidities, 1000),
      current_medications: text(b.current_medications, 1000),
      investigations: text(b.investigations, 1000),
      npo_since: text(b.npo_since, 40),
      blood_arranged: ['YES', 'NO', 'NA'].includes(b.blood_arranged) ? b.blood_arranged : null,
      anaesthesia_plan: C.ANAESTHESIA_TYPES.includes(b.anaesthesia_plan) ? b.anaesthesia_plan : null,
      fitness: ['FIT', 'FIT_WITH_RISK', 'UNFIT', 'PENDING'].includes(b.fitness) ? b.fitness : 'PENDING',
      remarks: text(b.remarks, 1000),
      assessed_by: req.userId,
      assessed_by_name: (await pool.query(`SELECT full_name FROM users WHERE id = $1`, [req.userId])).rows[0]?.full_name,
      assessed_at: new Date().toISOString(),
    };
    await pool.query(
      `UPDATE ot_cases SET pac = $3::jsonb, anaesthesia_type = COALESCE($4, anaesthesia_type), updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND tenant_id = $2`,
      [cur.id, req.tenantId, JSON.stringify(pac), pac.anaesthesia_plan]
    );
    await logEvent(null, req.tenantId, cur.id, req.userId, 'PAC_RECORDED', { fitness: pac.fitness, asa: pac.asa });
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.put(
  '/cases/:id/consent',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    const b = req.body || {};
    const consent = {
      ...(cur.consent || {}),
      taken: Boolean(b.taken),
      consent_type: text(b.consent_type, 80) || 'Surgical + anaesthesia',
      signed_by: text(b.signed_by, 120),
      relation: text(b.relation, 60),
      witness: text(b.witness, 120),
      risks_explained: Boolean(b.risks_explained),
      notes: text(b.notes, 1000),
      recorded_by: req.userId,
      recorded_at: new Date().toISOString(),
    };
    await pool.query(`UPDATE ot_cases SET consent = $3::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, JSON.stringify(consent),
    ]);
    await logEvent(null, req.tenantId, cur.id, req.userId, 'CONSENT_RECORDED', { taken: consent.taken });
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.post(
  '/cases/:id/consent/file',
  WRITE,
  (req, res, next) => consentUpload(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next())),
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (!req.file) throw httpError(400, 'Choose the scanned consent form.');
    const stored = await saveLabFile({
      objectKey: `ot/${req.tenantId}/${cur.id}/consent-${randomUUID()}${path.extname(req.file.originalname || '') || '.pdf'}`,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname || 'consent.pdf',
    });
    const consent = { ...(cur.consent || {}), file_path: stored, file_mime: req.file.mimetype, file_name: req.file.originalname };
    await pool.query(`UPDATE ot_cases SET consent = $2::jsonb WHERE id = $1`, [cur.id, JSON.stringify(consent)]);
    await logEvent(null, req.tenantId, cur.id, req.userId, 'CONSENT_UPLOADED', { file: req.file.originalname });
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.get(
  '/cases/:id/consent/file',
  READ,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (!cur.consent?.file_path) throw httpError(404, 'No consent file uploaded.');
    await sendStoredFile(res, { storedPath: cur.consent.file_path, mime: cur.consent.file_mime, downloadName: cur.consent.file_name || 'consent' });
  })
);

/** WHO checklist phase sign-off — phases must be completed in order. */
router.post(
  '/cases/:id/checklist/:phase',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    const phase = req.params.phase;
    const def = C.WHO_CHECKLIST[phase];
    if (!def) throw httpError(400, 'Unknown checklist phase.');
    if (['COMPLETED', 'CANCELLED'].includes(cur.status)) throw httpError(400, 'Case is closed.');
    const idx = C.CHECKLIST_ORDER.indexOf(phase);
    const prev = C.CHECKLIST_ORDER[idx - 1];
    if (prev && !cur.checklist?.[prev]?.signed_at) throw httpError(400, `Complete "${C.WHO_CHECKLIST[prev].label}" first.`);
    if (phase === 'sign_in' && !['PRE_OP_READY', 'IN_OT'].includes(cur.status)) throw httpError(400, 'Mark the patient pre-op ready before Sign In.');
    if (phase !== 'sign_in' && cur.status !== 'IN_OT') throw httpError(400, 'Patient must be in the OT for this phase.');
    const answers = req.body?.items || {};
    const missing = def.items.filter((it) => {
      const v = answers[it.key];
      return !(v === 'YES' || (it.na && v === 'NA'));
    });
    if (missing.length) {
      return res.status(400).json({ error: `Confirm every item before signing: ${missing.map((m) => m.label).join('; ')}`, missing: missing.map((m) => m.key) });
    }
    const name = (await pool.query(`SELECT full_name FROM users WHERE id = $1`, [req.userId])).rows[0]?.full_name;
    const checklist = {
      ...(cur.checklist || {}),
      [phase]: {
        items: Object.fromEntries(def.items.map((it) => [it.key, answers[it.key]])),
        notes: text(req.body?.notes, 1000),
        signed_by: req.userId,
        signed_by_name: name,
        signed_at: new Date().toISOString(),
      },
    };
    await pool.query(`UPDATE ot_cases SET checklist = $3::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, JSON.stringify(checklist),
    ]);
    await logEvent(null, req.tenantId, cur.id, req.userId, `CHECKLIST_${phase.toUpperCase()}`, { notes: checklist[phase].notes });
    await auditLog(req.userId, 'OT_CHECKLIST_SIGNED', 'OT', { case_id: cur.id, phase }, req);
    broadcast('OT_UPDATED', { caseId: cur.id }, req.tenantId);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

const TRANSITIONS = {
  SCHEDULED: ['PRE_OP_READY', 'CANCELLED'],
  PRE_OP_READY: ['IN_OT', 'SCHEDULED', 'CANCELLED'],
  IN_OT: ['RECOVERY'],
  RECOVERY: ['COMPLETED'],
};

function aldreteTotal(entry) {
  return C.ALDRETE_FIELDS.reduce((s, f) => s + (Number(entry?.[f.key]) || 0), 0);
}

router.post(
  '/cases/:id/transition',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    const to = req.body?.to;
    if (!(TRANSITIONS[cur.status] || []).includes(to)) throw httpError(400, `Cannot move a case from ${cur.status} to ${to}.`);
    const now = new Date().toISOString();
    const times = { ...(cur.times || {}) };
    const extra = {};
    if (to === 'PRE_OP_READY') {
      const blockers = [];
      if (!['FIT', 'FIT_WITH_RISK'].includes(cur.pac?.fitness)) blockers.push('PAC fitness not cleared');
      if (!cur.consent?.taken) blockers.push('Consent not recorded');
      if (blockers.length) throw httpError(400, `Not ready: ${blockers.join(', ')}.`);
    }
    if (to === 'IN_OT') {
      if (!cur.checklist?.sign_in?.signed_at) throw httpError(400, 'Complete the WHO Sign In before moving the patient into the OT.');
      times.in_room = times.in_room || now;
    }
    if (to === 'RECOVERY') {
      const missing = ['time_out', 'sign_out'].filter((p) => !cur.checklist?.[p]?.signed_at);
      if (missing.length) throw httpError(400, `Complete WHO ${missing.map((m) => C.WHO_CHECKLIST[m].label.split(' (')[0]).join(' and ')} first.`);
      times.out_room = times.out_room || now;
    }
    if (to === 'COMPLETED') {
      if (!cur.op_note_signed_at) throw httpError(400, 'The surgeon must sign the operative note before closing the case.');
      const scores = Array.isArray(cur.recovery?.aldrete) ? cur.recovery.aldrete : [];
      const last = scores[scores.length - 1];
      const override = text(req.body?.override_reason, 300);
      if ((!last || aldreteTotal(last) < 9) && !override) {
        throw httpError(400, 'Latest Aldrete score must be 9 or more to shift out of recovery (or give an override reason).');
      }
      if (override) extra.recovery_override = override;
      times.recovery_out = times.recovery_out || now;
    }
    if (to === 'CANCELLED') {
      const reason = text(req.body?.reason, 300);
      if (!reason) throw httpError(400, 'Choose a cancellation reason.');
      extra.cancel_reason = reason;
    }
    await pool.query(
      `UPDATE ot_cases SET status = $3, times = $4::jsonb, cancel_reason = COALESCE($5, cancel_reason),
         recovery = CASE WHEN $6::text IS NOT NULL THEN recovery || jsonb_build_object('override_reason', $6::text) ELSE recovery END,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND tenant_id = $2`,
      [cur.id, req.tenantId, to, JSON.stringify(times), extra.cancel_reason || null, extra.recovery_override || null]
    );
    await logEvent(null, req.tenantId, cur.id, req.userId, 'STATUS_CHANGED', extra, cur.status, to);
    await auditLog(req.userId, 'OT_STATUS_CHANGED', 'OT', { case_id: cur.id, from: cur.status, to, ...extra }, req);
    broadcast('OT_UPDATED', { caseId: cur.id }, req.tenantId);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.put(
  '/cases/:id/times',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    const times = { ...(cur.times || {}) };
    for (const m of C.TIME_MARKERS) {
      if (req.body?.[m.key] === null) delete times[m.key];
      else if (req.body?.[m.key]) {
        const d = new Date(req.body[m.key] === 'now' ? Date.now() : req.body[m.key]);
        if (!Number.isNaN(d.getTime())) times[m.key] = d.toISOString();
      }
    }
    await pool.query(`UPDATE ot_cases SET times = $3::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, JSON.stringify(times),
    ]);
    await logEvent(null, req.tenantId, cur.id, req.userId, 'TIMES_UPDATED', req.body || {});
    broadcast('OT_UPDATED', { caseId: cur.id }, req.tenantId);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

function cleanRows(rows, keys, max = 60) {
  return (Array.isArray(rows) ? rows : []).slice(0, max).map((r) => Object.fromEntries(keys.map((k) => [k, text(r?.[k], 200)])));
}

router.put(
  '/cases/:id/intraop',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (['COMPLETED', 'CANCELLED'].includes(cur.status)) throw httpError(400, 'Case is closed.');
    const b = req.body || {};
    const intraop = {
      position: text(b.position, 120),
      findings: text(b.findings, 3000),
      procedure_done: text(b.procedure_done, 3000),
      blood_loss_ml: Number(b.blood_loss_ml) >= 0 ? Number(b.blood_loss_ml) : null,
      urine_output_ml: Number(b.urine_output_ml) >= 0 ? Number(b.urine_output_ml) : null,
      drains: text(b.drains, 500),
      complications: text(b.complications, 1000),
      specimens: cleanRows(b.specimens, ['name', 'destination']),
      counts: {
        swabs: ['CORRECT', 'INCORRECT', ''].includes(b.counts?.swabs) ? b.counts.swabs : '',
        instruments: ['CORRECT', 'INCORRECT', ''].includes(b.counts?.instruments) ? b.counts.instruments : '',
        needles: ['CORRECT', 'INCORRECT', ''].includes(b.counts?.needles) ? b.counts.needles : '',
        note: text(b.counts?.note, 300),
      },
      blood_transfusions: cleanRows(b.blood_transfusions, ['component', 'bag_no', 'volume_ml', 'time', 'reaction']),
      updated_by: req.userId,
      updated_at: new Date().toISOString(),
    };
    await pool.query(`UPDATE ot_cases SET intraop = $3::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, JSON.stringify(intraop),
    ]);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.put(
  '/cases/:id/anaesthesia',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (['COMPLETED', 'CANCELLED'].includes(cur.status)) throw httpError(400, 'Case is closed.');
    const b = req.body || {};
    const record = {
      technique: text(b.technique, 500),
      airway: text(b.airway, 300),
      drugs: cleanRows(b.drugs, ['time', 'drug', 'dose', 'route']),
      vitals: cleanRows(b.vitals, ['time', 'hr', 'sbp', 'dbp', 'spo2', 'etco2', 'temp'], 200),
      fluids: cleanRows(b.fluids, ['time', 'fluid', 'volume_ml']),
      events: text(b.events, 2000),
      updated_by: req.userId,
      updated_at: new Date().toISOString(),
    };
    await pool.query(`UPDATE ot_cases SET anaesthesia_record = $3::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, JSON.stringify(record),
    ]);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

/** Implants & consumables. With a store item + location → stock issued to the encounter (billed by store sync). */
router.post(
  '/cases/:id/items',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (['COMPLETED', 'CANCELLED'].includes(cur.status)) throw httpError(400, 'Case is closed.');
    const b = req.body || {};
    const type = b.item_type === 'IMPLANT' ? 'IMPLANT' : 'CONSUMABLE';
    const qty = Math.max(0.01, Number(b.qty) || 1);
    let name = text(b.name, 255);
    const client = await pool.connect();
    let itemId;
    try {
      await client.query('BEGIN');
      let txnId = null;
      if (b.store_item_id) {
        if (!b.store_location_id) throw httpError(400, 'Choose the store location to issue from.');
        if (!cur.encounter_id) throw httpError(400, 'Link the case to an active visit before issuing store stock.');
        const si = await client.query(`SELECT name FROM store_items WHERE id = $1 AND tenant_id = $2`, [b.store_item_id, req.tenantId]);
        if (!si.rows.length) throw httpError(400, 'Store item not found.');
        name = name || si.rows[0].name;
        const txn = await issueToEncounter(client, {
          tenantId: req.tenantId,
          locationId: b.store_location_id,
          storeItemId: b.store_item_id,
          qty,
          encounterId: cur.encounter_id,
          referenceType: 'OT_CASE',
          referenceId: cur.case_no,
          notes: [type, b.batch_no && `batch ${b.batch_no}`, b.serial_no && `S/N ${b.serial_no}`].filter(Boolean).join(' · '),
          createdBy: req.userId,
        });
        txnId = txn.id;
      }
      if (!name) throw httpError(400, 'Item name is required.');
      if (type === 'IMPLANT' && !text(b.serial_no) && !text(b.batch_no)) throw httpError(400, 'Implants need a serial or batch number for traceability.');
      const ins = await client.query(
        `INSERT INTO ot_case_items (tenant_id, case_id, item_type, store_item_id, store_location_id, store_txn_id, name, batch_no, serial_no, manufacturer, qty, unit_price, added_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [req.tenantId, cur.id, type, b.store_item_id || null, b.store_location_id || null, txnId, name, text(b.batch_no, 80),
          text(b.serial_no, 120), text(b.manufacturer, 160), qty, b.store_item_id ? 0 : Number(b.unit_price) || 0, req.userId]
      );
      itemId = ins.rows[0].id;
      await logEvent(client, req.tenantId, cur.id, req.userId, 'ITEM_ADDED', { item_id: itemId, type, name, qty, serial_no: b.serial_no || null });
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    if (b.store_item_id && cur.encounter_id) queueEncounterBillingSync(req.tenantId, cur.encounter_id, req.userId, req.roles || []);
    res.status(201).json(await fullCase(req.tenantId, cur.id));
  })
);

router.delete(
  '/cases/:id/items/:itemId',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (cur.billed_at) throw httpError(400, 'Charges already posted to the bill — raise a billing correction instead.');
    const it = await pool.query(`SELECT * FROM ot_case_items WHERE id = $1 AND case_id = $2`, [req.params.itemId, cur.id]);
    if (!it.rows.length) throw httpError(404, 'Item not found');
    const item = it.rows[0];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (item.store_txn_id && item.store_location_id && item.store_item_id) {
        // Reverse the issue: stock back to the store and the original issue no longer billed.
        await client.query(`UPDATE store_transactions SET transaction_type = 'ISSUE_REVERSED' WHERE id = $1`, [item.store_txn_id]);
        await recordTransaction(client, {
          tenantId: req.tenantId,
          locationId: item.store_location_id,
          storeItemId: item.store_item_id,
          transactionType: 'RETURN',
          qtyChange: Number(item.qty),
          encounterId: cur.encounter_id,
          referenceType: 'OT_CASE',
          referenceId: cur.case_no,
          notes: `Removed from OT case ${cur.case_no}`,
          createdBy: req.userId,
        });
      }
      await client.query(`DELETE FROM ot_case_items WHERE id = $1`, [item.id]);
      await logEvent(client, req.tenantId, cur.id, req.userId, 'ITEM_REMOVED', { name: item.name, qty: item.qty });
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    if (item.store_txn_id && cur.encounter_id) queueEncounterBillingSync(req.tenantId, cur.encounter_id, req.userId, req.roles || []);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.put(
  '/cases/:id/op-note',
  CLINICIAN,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (cur.op_note_signed_at) throw httpError(400, 'Operative note is signed. Add an addendum in notes instead.');
    await pool.query(`UPDATE ot_cases SET op_note = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, text(req.body?.op_note, 20000),
    ]);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.post(
  '/cases/:id/op-note/sign',
  CLINICIAN,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (!cur.op_note || cur.op_note.trim().length < 20) throw httpError(400, 'Write the operative note before signing.');
    if (cur.op_note_signed_at) throw httpError(400, 'Already signed.');
    if (!['IN_OT', 'RECOVERY', 'COMPLETED'].includes(cur.status)) throw httpError(400, 'Sign the note after the procedure has started.');
    await pool.query(
      `UPDATE ot_cases SET op_note_signed_by = $3, op_note_signed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`,
      [cur.id, req.tenantId, req.userId]
    );
    await logEvent(null, req.tenantId, cur.id, req.userId, 'OP_NOTE_SIGNED');
    await auditLog(req.userId, 'OT_OP_NOTE_SIGNED', 'OT', { case_id: cur.id }, req);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

router.put(
  '/cases/:id/recovery',
  WRITE,
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (!['RECOVERY', 'IN_OT'].includes(cur.status)) throw httpError(400, 'Recovery notes apply once the patient leaves the OT.');
    const b = req.body || {};
    const aldrete = (Array.isArray(b.aldrete) ? b.aldrete : []).slice(0, 40).map((r) => {
      const row = { time: text(r.time, 40) || new Date().toISOString() };
      for (const f of C.ALDRETE_FIELDS) row[f.key] = Math.min(2, Math.max(0, Number(r[f.key]) || 0));
      row.total = aldreteTotal(row);
      return row;
    });
    const recovery = {
      ...(cur.recovery || {}),
      aldrete,
      pain_score: text(b.pain_score, 10),
      notes: text(b.notes, 2000),
      post_op_orders: text(b.post_op_orders, 3000),
      shifted_to: text(b.shifted_to, 120),
      updated_by: req.userId,
      updated_at: new Date().toISOString(),
    };
    await pool.query(`UPDATE ot_cases SET recovery = $3::jsonb, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND tenant_id = $2`, [
      cur.id, req.tenantId, JSON.stringify(recovery),
    ]);
    res.json(await fullCase(req.tenantId, cur.id));
  })
);

/** Post OT charges to the encounter bill (package / fees / OT time / non-store items). */
router.post(
  '/cases/:id/bill',
  requireRoles('hospital_admin', 'billing', 'doctor'),
  asyncHandler(async (req, res) => {
    const cur = await loadCase(req.tenantId, req.params.id);
    if (cur.billed_at) throw httpError(400, 'OT charges are already posted for this case.');
    if (!['RECOVERY', 'COMPLETED'].includes(cur.status)) throw httpError(400, 'Post charges after the surgery is done.');
    if (!cur.encounter_id) throw httpError(400, 'This case is not linked to a visit — admit/register the patient first.');
    const [proc, room, items] = await Promise.all([
      cur.procedure_id ? pool.query(`SELECT * FROM ot_procedures WHERE id = $1`, [cur.procedure_id]) : { rows: [] },
      cur.room_id ? pool.query(`SELECT * FROM ot_rooms WHERE id = $1`, [cur.room_id]) : { rows: [] },
      pool.query(`SELECT * FROM ot_case_items WHERE case_id = $1 AND store_item_id IS NULL AND unit_price > 0`, [cur.id]),
    ]);
    const p = proc.rows[0];
    const r = room.rows[0];
    const lines = [];
    if (p && Number(p.package_price) > 0) lines.push({ code: `OT-PKG-${p.code}`, name: `Surgery package — ${p.name}`, sessions: 1, amount: Number(p.package_price) });
    if (p && Number(p.surgeon_fee) > 0) lines.push({ code: 'OT-SURGEON-FEE', name: `Surgeon fee — ${cur.surgeon_name || ''}`.trim(), sessions: 1, amount: Number(p.surgeon_fee) });
    if (p && Number(p.anaesthetist_fee) > 0 && cur.anaesthetist_id) lines.push({ code: 'OT-ANAES-FEE', name: `Anaesthetist fee — ${cur.anaesthetist_name || ''}`.trim(), sessions: 1, amount: Number(p.anaesthetist_fee) });
    if (r && Number(r.hourly_rate) > 0) {
      const inRoom = cur.times?.in_room ? new Date(cur.times.in_room) : new Date(cur.scheduled_start);
      const outRoom = cur.times?.out_room ? new Date(cur.times.out_room) : new Date(cur.scheduled_end);
      const hours = Math.max(1, Math.ceil((outRoom - inRoom) / 3600000));
      lines.push({ code: `OT-ROOM-${r.code}`, name: `OT charges — ${r.name} (${hours} h)`, sessions: hours, amount: Number(r.hourly_rate) });
    }
    for (const it of items.rows) {
      lines.push({ code: `OT-${it.item_type}`, name: `${it.item_type === 'IMPLANT' ? 'Implant' : 'Consumable'} — ${it.name}${it.serial_no ? ` (S/N ${it.serial_no})` : ''}`, sessions: Math.max(1, Math.round(Number(it.qty))), amount: Number(it.unit_price) });
    }
    if (!lines.length) throw httpError(400, 'Nothing to bill: set package/fees in OT procedures or add priced items.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const l of lines) {
        await client.query(
          `INSERT INTO service_orders (tenant_id, encounter_id, uhid, code, name, sessions, amount, status, ordered_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'ORDERED', $8)`,
          [req.tenantId, cur.encounter_id, cur.uhid, l.code, l.name.slice(0, 255), l.sessions, l.amount, req.userId]
        );
      }
      await client.query(`UPDATE ot_cases SET billed_at = CURRENT_TIMESTAMP WHERE id = $1`, [cur.id]);
      await logEvent(client, req.tenantId, cur.id, req.userId, 'CHARGES_POSTED', { lines });
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await auditLog(req.userId, 'OT_CHARGES_POSTED', 'OT', { case_id: cur.id, total: lines.reduce((s, l) => s + l.amount * l.sessions, 0) }, req);
    queueEncounterBillingSync(req.tenantId, cur.encounter_id, req.userId, req.roles || []);
    res.json({ case: await fullCase(req.tenantId, cur.id), lines });
  })
);

/* ---------- Analytics ---------- */
router.get(
  '/analytics',
  READ,
  asyncHandler(async (req, res) => {
    const to = req.query.to ? new Date(`${req.query.to}T23:59:59`) : new Date(new Date().setHours(23, 59, 59, 999));
    const from = req.query.from ? new Date(`${req.query.from}T00:00:00`) : new Date(to.getTime() - 29 * 86400000);
    from.setHours(0, 0, 0, 0);
    const days = Math.max(1, Math.round((to - from) / 86400000));
    const hoursPerDay = Number(req.query.hours_per_day) || 8;
    const cases = (await pool.query(
      `${CASE_SELECT} WHERE c.tenant_id = $1 AND c.scheduled_start BETWEEN $2 AND $3 ORDER BY c.scheduled_start`,
      [req.tenantId, from, to]
    )).rows;
    const rooms = (await pool.query(`SELECT id, code, name FROM ot_rooms WHERE tenant_id = $1 AND is_active ORDER BY code`, [req.tenantId])).rows;
    const done = cases.filter((c) => c.times?.in_room && c.times?.out_room);
    const mins = (a, b) => (new Date(b) - new Date(a)) / 60000;

    const roomStats = rooms.map((r) => {
      const rc = done.filter((c) => c.room_id === r.id);
      const used = rc.reduce((s, c) => s + Math.max(0, mins(c.times.in_room, c.times.out_room)), 0);
      // first case of each day on time (in room within 15 min of schedule)
      const byDay = {};
      for (const c of rc) {
        const d = new Date(c.scheduled_start).toISOString().slice(0, 10);
        if (!byDay[d] || new Date(c.scheduled_start) < new Date(byDay[d].scheduled_start)) byDay[d] = c;
      }
      const firsts = Object.values(byDay);
      const onTime = firsts.filter((c) => mins(c.scheduled_start, c.times.in_room) <= 15).length;
      // turnaround between consecutive cases same room same day
      const sorted = [...rc].sort((a, b) => new Date(a.times.in_room) - new Date(b.times.in_room));
      const gaps = [];
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const cur = sorted[i];
        if (prev.times.in_room.slice(0, 10) === cur.times.in_room.slice(0, 10)) {
          const g = mins(prev.times.out_room, cur.times.in_room);
          if (g >= 0 && g < 240) gaps.push(g);
        }
      }
      return {
        room_id: r.id,
        room: r.name,
        cases: rc.length,
        used_minutes: Math.round(used),
        utilisation_pct: Math.round((used / (days * hoursPerDay * 60)) * 1000) / 10,
        first_case_on_time_pct: firsts.length ? Math.round((onTime / firsts.length) * 100) : null,
        avg_turnaround_min: gaps.length ? Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
      };
    });

    const cancellations = {};
    for (const c of cases.filter((x) => x.status === 'CANCELLED')) {
      const k = c.cancel_reason || 'Not specified';
      cancellations[k] = (cancellations[k] || 0) + 1;
    }
    const surgeons = {};
    for (const c of cases.filter((x) => x.status !== 'CANCELLED')) {
      const k = c.surgeon_name || 'Unassigned';
      surgeons[k] = surgeons[k] || { surgeon: k, cases: 0, minutes: 0 };
      surgeons[k].cases += 1;
      if (c.times?.incision && c.times?.closure) surgeons[k].minutes += Math.max(0, mins(c.times.incision, c.times.closure));
    }
    const overrun = done.filter((c) => mins(c.times.in_room, c.times.out_room) > mins(c.scheduled_start, c.scheduled_end) + 15).length;
    res.json({
      from, to, days,
      totals: {
        booked: cases.length,
        completed: cases.filter((c) => c.status === 'COMPLETED').length,
        cancelled: cases.filter((c) => c.status === 'CANCELLED').length,
        emergency: cases.filter((c) => c.priority === 'EMERGENCY').length,
        overrun_pct: done.length ? Math.round((overrun / done.length) * 100) : null,
        checklist_compliance_pct: done.length
          ? Math.round((done.filter((c) => C.CHECKLIST_ORDER.every((p) => c.checklist?.[p]?.signed_at)).length / done.length) * 100)
          : null,
      },
      rooms: roomStats,
      cancellations: Object.entries(cancellations).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      surgeons: Object.values(surgeons).map((s) => ({ ...s, minutes: Math.round(s.minutes) })).sort((a, b) => b.cases - a.cases),
    });
  })
);

module.exports = router;
