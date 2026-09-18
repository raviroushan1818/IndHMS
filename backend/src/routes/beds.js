const express = require('express');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { broadcast } = require('../utils/broadcast');
const { assignEncounterDiet } = require('../services/dietOrders');

const router = express.Router();
router.use(requireAuth, requireTenant);

const CHART_ROLES = ['hospital_admin', 'nurse', 'doctor', 'reception'];
const CLINICAL_WRITE = ['hospital_admin', 'nurse', 'doctor'];
const DIET_ADMIN = ['hospital_admin'];

async function loadOccupiedContext(bedId, tenantId) {
  const r = await pool.query(
    `SELECT b.id AS bed_id, b.bed_number, b.status AS bed_status,
            w.id AS ward_id, w.name AS ward_name, w.type AS ward_type,
            ba.id AS allocation_id, ba.encounter_id, ba.allocated_at,
            e.uhid, e.encounter_type, e.status AS encounter_status, e.visit_status,
            e.admitted_at, e.chief_complaint, e.clinical_notes, e.primary_doctor_id,
            p.full_name AS patient_name, p.gender, p.date_of_birth, p.phone_number,
            u.full_name AS doctor_name
     FROM beds b
     JOIN wards w ON w.id = b.ward_id
     JOIN bed_allocations ba ON ba.bed_id = b.id AND ba.released_at IS NULL
     JOIN encounters e ON e.id = ba.encounter_id AND e.tenant_id = w.tenant_id
     JOIN patients p ON p.uhid = e.uhid
     LEFT JOIN users u ON u.id = e.primary_doctor_id
     WHERE b.id = $1 AND w.tenant_id = $2`,
    [bedId, tenantId]
  );
  return r.rows[0] || null;
}

function notifyChart(tenantId, bedId, encounterId) {
  broadcast('BED_CHART_UPDATED', { bed_id: bedId, encounter_id: encounterId }, tenantId);
}

async function buildChartPayload(ctx, tenantId) {
  const encounterId = ctx.encounter_id;

  const [
    diagnoses,
    vitalsLatest,
    vitalsHistory,
    prescriptions,
    administrations,
    prns,
    labs,
    notes,
    treatments,
    clinicianVisits,
    dietOrder,
    mealLogs,
    visitors,
    dietCatalogue,
    menuItems,
  ] = await Promise.all([
    pool.query(
      `SELECT code, label, is_primary, sort_order FROM encounter_diagnoses
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order, code`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT vv.*, u.full_name AS recorded_by_name, u.email AS recorded_by_email
       FROM visit_vitals vv
       LEFT JOIN users u ON u.id = vv.recorded_by
       WHERE vv.encounter_id = $1 AND vv.tenant_id = $2`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT vl.*, u.full_name AS recorded_by_name
       FROM ward_vitals_logs vl
       LEFT JOIN users u ON u.id = vl.recorded_by
       WHERE vl.encounter_id = $1 AND vl.tenant_id = $2
       ORDER BY vl.recorded_at DESC LIMIT 50`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT pr.id, pr.items, pr.clinical_notes, pr.status, pr.created_at, pr.doctor_id,
              u.full_name AS doctor_name
       FROM prescriptions pr
       LEFT JOIN users u ON u.id = pr.doctor_id
       WHERE pr.encounter_id = $1 AND pr.tenant_id = $2
       ORDER BY pr.created_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT ma.*, u.full_name AS administered_by_name
       FROM medication_administrations ma
       LEFT JOIN users u ON u.id = ma.administered_by
       WHERE ma.encounter_id = $1
       ORDER BY ma.administered_at DESC LIMIT 100`,
      [encounterId]
    ),
    pool.query(
      `SELECT prn.*, u.full_name AS ordered_by_name
       FROM ward_prn_medications prn
       LEFT JOIN users u ON u.id = prn.ordered_by
       WHERE prn.encounter_id = $1 AND prn.tenant_id = $2
       ORDER BY prn.ordered_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT lo.id, lo.test_code, lo.test_name, lo.status, lo.ordered_at,
              lr.result_data, lr.resulted_at, lr.attachment_path, lr.attachment_name, lr.attachment_mime
       FROM lab_orders lo
       LEFT JOIN LATERAL (
         SELECT * FROM lab_results lr WHERE lr.lab_order_id = lo.id
         ORDER BY lr.resulted_at DESC NULLS LAST LIMIT 1
       ) lr ON TRUE
       WHERE lo.encounter_id = $1 AND lo.tenant_id = $2
       ORDER BY lo.ordered_at DESC`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT n.*, u.full_name AS recorded_by_name
       FROM ward_nursing_notes n
       LEFT JOIN users u ON u.id = n.recorded_by
       WHERE n.encounter_id = $1 AND n.tenant_id = $2
       ORDER BY n.recorded_at DESC LIMIT 80`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT t.*, u.full_name AS given_by_name
       FROM ward_treatments t
       LEFT JOIN users u ON u.id = t.given_by
       WHERE t.encounter_id = $1 AND t.tenant_id = $2
       ORDER BY t.given_at DESC LIMIT 80`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT v.*, u.full_name AS visited_by_name
       FROM ward_clinician_visits v
       LEFT JOIN users u ON u.id = v.visited_by
       WHERE v.encounter_id = $1 AND v.tenant_id = $2
       ORDER BY v.visited_at DESC LIMIT 80`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT pdo.*, dc.code AS diet_code, dc.name AS diet_name, dc.description AS diet_description,
              dc.meals, dc.source, u.full_name AS assigned_by_name
       FROM patient_diet_orders pdo
       JOIN diet_catalogues dc ON dc.id = pdo.diet_id
       LEFT JOIN users u ON u.id = pdo.assigned_by
       WHERE pdo.encounter_id = $1 AND pdo.tenant_id = $2 AND pdo.ended_at IS NULL
       ORDER BY pdo.effective_from DESC LIMIT 1`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT m.*, u.full_name AS logged_by_name
       FROM diet_meal_logs m
       LEFT JOIN users u ON u.id = m.logged_by
       WHERE m.encounter_id = $1 AND m.tenant_id = $2
       ORDER BY m.logged_at DESC LIMIT 40`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT v.*, u.full_name AS recorded_by_name
       FROM ward_visitor_logs v
       LEFT JOIN users u ON u.id = v.recorded_by
       WHERE v.encounter_id = $1 AND v.tenant_id = $2
       ORDER BY v.checked_in_at DESC LIMIT 60`,
      [encounterId, tenantId]
    ),
    pool.query(
      `SELECT id, code, name, description, meals, is_active, source
       FROM diet_catalogues WHERE tenant_id = $1 AND is_active = TRUE ORDER BY name`,
      [tenantId]
    ),
    pool.query(
      `SELECT id, code, name, category, source
       FROM diet_menu_items WHERE tenant_id = $1 AND is_active = TRUE
       ORDER BY category NULLS LAST, name LIMIT 80`,
      [tenantId]
    ),
  ]);

  const timeline = [];

  clinicianVisits.rows.forEach((v) => {
    const who = v.visited_by_name || 'Clinician';
    const role = v.role_label ? ` (${v.role_label})` : '';
    timeline.push({
      type: 'clinician_visit',
      at: v.visited_at,
      title: `Doctor / clinician visit — ${who}${role}`,
      detail: v.summary || 'Bedside visit recorded',
      meta: v,
    });
  });
  prescriptions.rows.forEach((pr) => {
    const items = Array.isArray(pr.items) ? pr.items : [];
    timeline.push({
      type: 'prescription',
      at: pr.created_at,
      title: `Doctor prescription — ${pr.doctor_name || 'Doctor'}`,
      detail: `${items.length} medicine(s) · ${pr.status || ''}`,
      meta: pr,
    });
  });
  vitalsHistory.rows.forEach((vl) => {
    timeline.push({
      type: 'vitals',
      at: vl.recorded_at,
      title: `Vitals by ${vl.recorded_by_name || 'Staff'}`,
      detail: [
        vl.temp_c != null ? `Temp ${vl.temp_c}°C` : null,
        vl.pulse_bpm != null ? `Pulse ${vl.pulse_bpm}` : null,
        vl.bp_systolic != null ? `BP ${vl.bp_systolic}/${vl.bp_diastolic || '—'}` : null,
        vl.spo2 != null ? `SpO₂ ${vl.spo2}%` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      meta: vl,
    });
  });
  labs.rows.forEach((lo) => {
    timeline.push({
      type: 'lab',
      at: lo.resulted_at || lo.ordered_at,
      title: `Lab: ${lo.test_name || lo.test_code}`,
      detail: lo.status,
      meta: lo,
    });
  });
  administrations.rows.forEach((ma) => {
    timeline.push({
      type: 'med_admin',
      at: ma.administered_at,
      title: `${ma.status || 'GIVEN'}: ${ma.drug_name || ma.drug_id}`,
      detail: `${ma.dose_given || ''}${ma.administered_by_name ? ` · ${ma.administered_by_name}` : ''}`,
      meta: ma,
    });
  });
  notes.rows.forEach((n) => {
    timeline.push({
      type: 'note',
      at: n.recorded_at,
      title: `Note by ${n.recorded_by_name || 'Staff'}`,
      detail: n.note_text,
      meta: n,
    });
  });
  treatments.rows.forEach((t) => {
    timeline.push({
      type: 'treatment',
      at: t.given_at,
      title: `Treatment: ${t.name}`,
      detail: t.details || t.given_by_name || '',
      meta: t,
    });
  });
  if (dietOrder.rows[0]) {
    timeline.push({
      type: 'diet',
      at: dietOrder.rows[0].effective_from,
      title: `Diet: ${dietOrder.rows[0].diet_name}`,
      detail: dietOrder.rows[0].notes || '',
      meta: dietOrder.rows[0],
    });
  }
  mealLogs.rows.forEach((m) => {
    timeline.push({
      type: 'meal',
      at: m.logged_at,
      title: `Meal ${m.meal}: ${m.status}`,
      detail: [m.item_name, m.item_source, m.logged_by_name].filter(Boolean).join(' · '),
      meta: m,
    });
  });
  visitors.rows.forEach((v) => {
    timeline.push({
      type: 'visitor',
      at: v.checked_in_at,
      title: `Visitor: ${v.visitor_name}`,
      detail: [v.relation, v.checked_out_at ? 'Checked out' : 'On ward'].filter(Boolean).join(' · '),
      meta: v,
    });
  });

  timeline.sort((a, b) => new Date(b.at) - new Date(a.at));

  const activeRxItems = [];
  prescriptions.rows.forEach((pr) => {
    const items = Array.isArray(pr.items) ? pr.items : [];
    items.forEach((it, idx) => {
      activeRxItems.push({
        ...it,
        prescription_id: pr.id,
        prescription_status: pr.status,
        prescribed_at: pr.created_at,
        doctor_name: pr.doctor_name,
        line_key: `${pr.id}:${it.id || it.drug_id || idx}`,
      });
    });
  });

  return {
    bed: {
      bed_id: ctx.bed_id,
      bed_number: ctx.bed_number,
      bed_status: ctx.bed_status,
      ward_name: ctx.ward_name,
      ward_type: ctx.ward_type,
      allocated_at: ctx.allocated_at,
    },
    patient: {
      uhid: ctx.uhid,
      full_name: ctx.patient_name,
      gender: ctx.gender,
      date_of_birth: ctx.date_of_birth,
      phone_number: ctx.phone_number,
    },
    encounter: {
      id: ctx.encounter_id,
      encounter_type: ctx.encounter_type,
      status: ctx.encounter_status,
      visit_status: ctx.visit_status,
      admitted_at: ctx.admitted_at,
      chief_complaint: ctx.chief_complaint,
      clinical_notes: ctx.clinical_notes,
      primary_doctor_id: ctx.primary_doctor_id,
      doctor_name: ctx.doctor_name,
    },
    diagnoses: diagnoses.rows,
    vitals: vitalsLatest.rows[0] || null,
    vitals_history: vitalsHistory.rows,
    prescriptions: prescriptions.rows,
    active_rx_items: activeRxItems,
    administrations: administrations.rows,
    prn_medications: prns.rows,
    lab_orders: labs.rows.map((lo) => ({
      ...lo,
      pdfUrl: `/api/lab-orders/${lo.id}/pdf`,
      attachmentUrl: lo.attachment_path ? `/api/lab-orders/${lo.id}/attachment` : null,
    })),
    notes: notes.rows,
    treatments: treatments.rows,
    clinician_visits: clinicianVisits.rows,
    diet_order: dietOrder.rows[0] || null,
    meal_logs: mealLogs.rows,
    visitors: visitors.rows,
    diet_options: dietCatalogue.rows,
    menu_items: menuItems.rows,
    timeline: timeline.slice(0, 200),
  };
}

router.get(
  '/',
  requireRoles('hospital_admin', 'reception', 'doctor', 'nurse', 'billing', 'lab', 'pharmacy'),
  asyncHandler(async (req, res) => {
    const beds = await pool.query(
      `SELECT b.id as bed_id, b.bed_number, b.status as bed_status,
              w.name as ward_name, w.type as ward_type,
              ba.encounter_id, e.uhid, p.full_name as patient_name
       FROM beds b
       JOIN wards w ON b.ward_id = w.id
       LEFT JOIN bed_allocations ba ON b.id = ba.bed_id AND ba.released_at IS NULL
       LEFT JOIN encounters e ON ba.encounter_id = e.id
       LEFT JOIN patients p ON e.uhid = p.uhid
       WHERE w.tenant_id = $1
       ORDER BY w.name, b.bed_number`,
      [req.tenantId]
    );
    res.json(beds.rows);
  })
);

router.post(
  '/:id/clean',
  requireRoles('hospital_admin', 'nurse', 'reception'),
  asyncHandler(async (req, res) => {
    const bedCheck = await pool.query(
      `SELECT b.status FROM beds b
       JOIN wards w ON w.id = b.ward_id
       WHERE b.id = $1 AND w.tenant_id = $2`,
      [req.params.id, req.tenantId]
    );
    if (!bedCheck.rows.length) return res.status(404).json({ error: 'Bed not found' });
    if (bedCheck.rows[0].status !== 'PENDING_CLEANING') {
      return res.status(400).json({ error: 'Bed is not pending cleaning' });
    }
    await pool.query("UPDATE beds SET status = 'VACANT' WHERE id = $1", [req.params.id]);
    await auditLog(req.userId, 'BED_CLEANED', 'FACILITY', { bed_id: req.params.id }, req);
    broadcast('BED_STATUS_CHANGED', { bed_id: req.params.id, status: 'VACANT' }, req.tenantId);
    res.json({ message: 'Bed is now vacant and clean' });
  })
);

router.get(
  '/:id/chart',
  requireRoles(...CHART_ROLES),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) {
      return res.status(404).json({ error: 'No active patient allocation for this bed.' });
    }
    res.json(await buildChartPayload(ctx, req.tenantId));
  })
);

router.post(
  '/:id/chart/clinician-visits',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const summary = String(req.body?.summary || '').trim();
    const role_label = String(req.body?.role_label || '').trim() || null;
    if (!summary) return res.status(400).json({ error: 'Visit summary is required.' });
    const row = await pool.query(
      `INSERT INTO ward_clinician_visits (tenant_id, encounter_id, role_label, summary, visited_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.tenantId, ctx.encounter_id, role_label, summary, req.userId]
    );
    await auditLog(req.userId, 'WARD_CLINICIAN_VISIT', 'WARD', { bed_id: ctx.bed_id, encounter_id: ctx.encounter_id }, req);
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/:id/chart/notes',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const note_text = String(req.body?.note_text || req.body?.text || '').trim();
    if (!note_text) return res.status(400).json({ error: 'Note text is required.' });
    const row = await pool.query(
      `INSERT INTO ward_nursing_notes (tenant_id, encounter_id, note_text, recorded_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.tenantId, ctx.encounter_id, note_text, req.userId]
    );
    await auditLog(req.userId, 'WARD_NOTE', 'WARD', { bed_id: ctx.bed_id, encounter_id: ctx.encounter_id }, req);
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/:id/chart/treatments',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Treatment name is required.' });
    const details = String(req.body?.details || '').trim() || null;
    const row = await pool.query(
      `INSERT INTO ward_treatments (tenant_id, encounter_id, name, details, given_by)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.tenantId, ctx.encounter_id, name, details, req.userId]
    );
    await auditLog(req.userId, 'WARD_TREATMENT', 'WARD', { bed_id: ctx.bed_id, encounter_id: ctx.encounter_id }, req);
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/:id/chart/prn',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Medicine name is required.' });
    const row = await pool.query(
      `INSERT INTO ward_prn_medications
         (tenant_id, encounter_id, name, dose, dose_unit, form, route, reason, ordered_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        req.tenantId,
        ctx.encounter_id,
        name,
        String(req.body?.dose || '').trim() || null,
        String(req.body?.dose_unit || req.body?.doseUnit || '').trim() || null,
        String(req.body?.form || '').trim() || null,
        String(req.body?.route || '').trim() || null,
        String(req.body?.reason || '').trim() || null,
        req.userId,
      ]
    );
    await auditLog(req.userId, 'WARD_PRN_ADD', 'WARD', { bed_id: ctx.bed_id, prn_id: row.rows[0].id }, req);
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/:id/chart/medications/administer',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const status = String(req.body?.status || 'GIVEN').toUpperCase();
    if (!['GIVEN', 'HELD', 'REFUSED'].includes(status)) {
      return res.status(400).json({ error: 'Status must be GIVEN, HELD, or REFUSED.' });
    }
    const dose_given = String(req.body?.dose_given || req.body?.dose || '').trim() || status;
    const drug_id = String(req.body?.drug_id || req.body?.id || 'custom').trim();
    const drug_name = String(req.body?.drug_name || req.body?.name || drug_id).trim();
    const prescription_id = req.body?.prescription_id || null;
    const prn_medication_id = req.body?.prn_medication_id || req.body?.prn_id || null;
    const notes = String(req.body?.notes || '').trim() || null;

    const row = await pool.query(
      `INSERT INTO medication_administrations
         (prescription_id, drug_id, dose_given, administered_by, tenant_id, encounter_id,
          prn_medication_id, drug_name, status, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        prescription_id,
        drug_id,
        dose_given,
        req.userId,
        req.tenantId,
        ctx.encounter_id,
        prn_medication_id,
        drug_name,
        status,
        notes,
      ]
    );
    await auditLog(
      req.userId,
      'WARD_MED_ADMIN',
      'WARD',
      { bed_id: ctx.bed_id, status, drug_name },
      req
    );
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/:id/chart/vitals',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const body = req.body || {};
    const fields = {
      weight_kg: body.weight_kg !== '' && body.weight_kg != null ? Number(body.weight_kg) : null,
      temp_c: body.temp_c !== '' && body.temp_c != null ? Number(body.temp_c) : null,
      pulse_bpm: body.pulse_bpm !== '' && body.pulse_bpm != null ? parseInt(body.pulse_bpm, 10) : null,
      bp_systolic:
        body.bp_systolic !== '' && body.bp_systolic != null ? parseInt(body.bp_systolic, 10) : null,
      bp_diastolic:
        body.bp_diastolic !== '' && body.bp_diastolic != null ? parseInt(body.bp_diastolic, 10) : null,
      spo2: body.spo2 !== '' && body.spo2 != null ? parseInt(body.spo2, 10) : null,
    };

    await pool.query(
      `INSERT INTO ward_vitals_logs
         (tenant_id, encounter_id, weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        req.tenantId,
        ctx.encounter_id,
        fields.weight_kg,
        fields.temp_c,
        fields.pulse_bpm,
        fields.bp_systolic,
        fields.bp_diastolic,
        fields.spo2,
        req.userId,
      ]
    );

    await pool.query(
      `INSERT INTO visit_vitals
         (tenant_id, encounter_id, weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2, recorded_by, recorded_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CURRENT_TIMESTAMP)
       ON CONFLICT (encounter_id) DO UPDATE SET
         weight_kg = COALESCE(EXCLUDED.weight_kg, visit_vitals.weight_kg),
         temp_c = COALESCE(EXCLUDED.temp_c, visit_vitals.temp_c),
         pulse_bpm = COALESCE(EXCLUDED.pulse_bpm, visit_vitals.pulse_bpm),
         bp_systolic = COALESCE(EXCLUDED.bp_systolic, visit_vitals.bp_systolic),
         bp_diastolic = COALESCE(EXCLUDED.bp_diastolic, visit_vitals.bp_diastolic),
         spo2 = COALESCE(EXCLUDED.spo2, visit_vitals.spo2),
         recorded_by = EXCLUDED.recorded_by,
         recorded_at = CURRENT_TIMESTAMP`,
      [
        req.tenantId,
        ctx.encounter_id,
        fields.weight_kg,
        fields.temp_c,
        fields.pulse_bpm,
        fields.bp_systolic,
        fields.bp_diastolic,
        fields.spo2,
        req.userId,
      ]
    );

    await auditLog(req.userId, 'WARD_VITALS', 'WARD', { bed_id: ctx.bed_id }, req);
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    const chart = await buildChartPayload(ctx, req.tenantId);
    res.json({ vitals: chart.vitals, vitals_history: chart.vitals_history });
  })
);

router.put(
  '/:id/chart/diet',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });

    try {
      const order = await assignEncounterDiet(req.tenantId, ctx.encounter_id, req.userId, {
        diet_id: req.body?.diet_id || null,
        custom_name: req.body?.custom_name || req.body?.name,
        source: req.body?.source || 'inhouse',
        notes: req.body?.notes,
      });
      await auditLog(
        req.userId,
        'WARD_DIET_ASSIGN',
        'WARD',
        { bed_id: ctx.bed_id, diet_id: order.diet_id },
        req
      );
      res.json(order);
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  })
);

router.post(
  '/:id/chart/diet/meals',
  requireRoles(...CLINICAL_WRITE),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const meal = String(req.body?.meal || '').trim().toLowerCase();
    const status = String(req.body?.status || 'GIVEN').toUpperCase();
    if (!meal) return res.status(400).json({ error: 'Meal is required (breakfast/lunch/dinner/snack).' });
    if (!['GIVEN', 'REFUSED', 'NPO'].includes(status)) {
      return res.status(400).json({ error: 'Meal status must be GIVEN, REFUSED, or NPO.' });
    }

    let menu_item_id = req.body?.menu_item_id || null;
    let item_name = String(req.body?.item_name || '').trim() || null;
    let item_source = String(req.body?.item_source || '').trim().toLowerCase() || null;

    if (menu_item_id) {
      const mi = await pool.query(
        `SELECT id, name, source FROM diet_menu_items WHERE id = $1 AND tenant_id = $2 AND is_active = TRUE`,
        [menu_item_id, req.tenantId]
      );
      if (mi.rows.length) {
        item_name = mi.rows[0].name;
        item_source = mi.rows[0].source || 'inhouse';
      } else {
        menu_item_id = null;
      }
    } else if (item_name && !item_source) {
      item_source = 'outside';
    }

    const noteParts = [
      String(req.body?.notes || '').trim(),
      item_name ? `Item: ${item_name}${item_source ? ` (${item_source})` : ''}` : '',
    ].filter(Boolean);

    const activeDiet = await pool.query(
      `SELECT id FROM patient_diet_orders
       WHERE encounter_id = $1 AND tenant_id = $2 AND ended_at IS NULL
       ORDER BY effective_from DESC LIMIT 1`,
      [ctx.encounter_id, req.tenantId]
    );
    const row = await pool.query(
      `INSERT INTO diet_meal_logs
         (tenant_id, encounter_id, diet_order_id, meal, status, notes, logged_by, menu_item_id, item_name, item_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        req.tenantId,
        ctx.encounter_id,
        activeDiet.rows[0]?.id || null,
        meal,
        status,
        noteParts.join(' · ') || null,
        req.userId,
        menu_item_id,
        item_name,
        item_source,
      ]
    );
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.post(
  '/:id/chart/visitors',
  requireRoles('hospital_admin', 'nurse', 'doctor', 'reception'),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const visitor_name = String(req.body?.visitor_name || req.body?.name || '').trim();
    if (!visitor_name) return res.status(400).json({ error: 'Visitor name is required.' });
    const row = await pool.query(
      `INSERT INTO ward_visitor_logs
         (tenant_id, encounter_id, visitor_name, relation, purpose, recorded_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        req.tenantId,
        ctx.encounter_id,
        visitor_name,
        String(req.body?.relation || '').trim() || null,
        String(req.body?.purpose || '').trim() || null,
        req.userId,
      ]
    );
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.status(201).json(row.rows[0]);
  })
);

router.patch(
  '/:id/chart/visitors/:visitorId',
  requireRoles('hospital_admin', 'nurse', 'doctor', 'reception'),
  asyncHandler(async (req, res) => {
    const ctx = await loadOccupiedContext(req.params.id, req.tenantId);
    if (!ctx) return res.status(404).json({ error: 'No active patient on this bed.' });
    const row = await pool.query(
      `UPDATE ward_visitor_logs SET checked_out_at = CURRENT_TIMESTAMP
       WHERE id = $1 AND encounter_id = $2 AND tenant_id = $3 AND checked_out_at IS NULL
       RETURNING *`,
      [req.params.visitorId, ctx.encounter_id, req.tenantId]
    );
    if (!row.rows.length) return res.status(404).json({ error: 'Open visitor entry not found.' });
    notifyChart(req.tenantId, ctx.bed_id, ctx.encounter_id);
    res.json(row.rows[0]);
  })
);

module.exports = router;
