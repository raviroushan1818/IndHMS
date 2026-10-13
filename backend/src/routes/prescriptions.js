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
const { saveLabFile, deleteStoredFile, sendStoredFile } = require('../utils/objectStorage');
const { suggestMedicineItems, loadMedicineIndex } = require('./masters');
const { parseLine, computeQuantity, defaultDose, pediatricDose } = require('../services/rxParser');
const { checkPrescription } = require('../services/rxSafety');
const rxConst = require('../data/rxConstants');
const { SECTION_CATALOG, TEMPLATES, PAGE_SIZES, FONTS } = require('../data/rxLayoutTemplates');
const {
  ageYears,
  verifyToken,
  resolveLayout,
  loadDoctorProfile,
  loadEncounterContext,
  loadItems,
  buildPrintData,
} = require('../services/rxService');
const { aiEnabled, tenantAiEnabled, generate } = require('../services/ai');

const router = express.Router();
const publicRouter = express.Router();

/* ---------- Public verification (QR on printed Rx) ---------- */
publicRouter.get(
  '/verify/:id/:token',
  asyncHandler(async (req, res) => {
    if (req.params.token !== verifyToken(req.params.id)) return res.status(404).json({ error: 'Prescription not found' });
    const r = await pool.query(
      `SELECT rx.rx_no, rx.status, rx.signed_at, rx.version, t.name AS hospital, u.full_name AS doctor,
              left(p.full_name, 1) || repeat('*', greatest(length(p.full_name) - 1, 0)) AS patient_masked
       FROM rx_prescriptions rx
       JOIN tenants t ON t.id = rx.tenant_id
       JOIN patients p ON p.uhid = rx.uhid
       LEFT JOIN users u ON u.id = rx.signed_by
       WHERE rx.id = $1`,
      [req.params.id]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Prescription not found' });
    const items = await pool.query(`SELECT drug_name, frequency, duration_text FROM rx_items WHERE prescription_id = $1 ORDER BY sort_order`, [req.params.id]);
    res.json({ ...r.rows[0], items: items.rows, valid: r.rows[0].status === 'SIGNED' });
  })
);

router.use(requireAuth, requireTenant);

const CLINICAL = ['hospital_admin', 'doctor'];
const READ = ['hospital_admin', 'doctor', 'nurse', 'reception', 'pharmacy', 'billing'];

const imageUpload = (field, maxMb = 3) =>
  multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) =>
      /^image\/(jpeg|png|webp)$/.test(file.mimetype) ? cb(null, true) : cb(new Error('Upload a JPEG, PNG or WebP image.')),
  }).single(field);

function withUpload(mw) {
  return (req, res, next) => mw(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}

function cleanText(v, max = 4000) {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function sanitizeCaseSheet(cs) {
  const src = cs && typeof cs === 'object' ? cs : {};
  const out = {};
  const keys = [
    ...rxConst.GENERAL_EXAM_FIELDS.map((f) => f.key),
    ...rxConst.SYSTEMIC_EXAM_FIELDS.map((f) => f.key),
    ...rxConst.HISTORY_FIELDS.map((f) => f.key),
    'lmp_date', 'pregnant', 'history_present_illness', 'examination_notes',
  ];
  for (const k of keys) {
    if (src[k] === undefined || src[k] === null) continue;
    out[k] = typeof src[k] === 'boolean' ? src[k] : String(src[k]).slice(0, 2000);
  }
  return out;
}

function sanitizeItems(items) {
  return (Array.isArray(items) ? items : [])
    .filter((i) => i && String(i.drug_name || '').trim())
    .slice(0, 40)
    .map((i, idx) => ({
      sort_order: idx,
      drug_code: cleanText(i.drug_code, 100),
      drug_name: cleanText(i.drug_name, 255),
      generic: cleanText(i.generic, 255),
      form: cleanText(i.form, 40),
      strength: cleanText(i.strength, 60),
      dose: cleanText(i.dose, 60),
      frequency: cleanText(i.frequency, 40),
      timing: cleanText(i.timing, 40),
      route: cleanText(i.route, 40),
      duration_days: Number.isFinite(Number(i.duration_days)) && Number(i.duration_days) > 0 ? Math.round(Number(i.duration_days)) : null,
      duration_text: cleanText(i.duration_text, 60),
      quantity: cleanText(i.quantity, 40),
      instructions: cleanText(i.instructions, 500),
      instructions_local: cleanText(i.instructions_local, 500),
      is_sos: Boolean(i.is_sos) || String(i.frequency || '').toUpperCase() === 'SOS',
    }));
}

async function insertItems(client, tenantId, rxId, items) {
  await client.query(`DELETE FROM rx_items WHERE prescription_id = $1`, [rxId]);
  for (const it of items) {
    await client.query(
      `INSERT INTO rx_items (tenant_id, prescription_id, sort_order, drug_code, drug_name, generic, form, strength, dose,
                             frequency, timing, route, duration_days, duration_text, quantity, instructions, instructions_local, is_sos)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [tenantId, rxId, it.sort_order, it.drug_code, it.drug_name, it.generic, it.form, it.strength, it.dose, it.frequency,
        it.timing, it.route, it.duration_days, it.duration_text, it.quantity, it.instructions, it.instructions_local, it.is_sos]
    );
  }
}

async function getEncounterOr404(tenantId, encounterId) {
  const enc = await loadEncounterContext(tenantId, encounterId);
  if (!enc) {
    const err = new Error('Visit not found');
    err.status = 404;
    throw err;
  }
  return enc;
}

async function loadAllergies(tenantId, uhid) {
  const r = await pool.query(
    `SELECT a.*, u.full_name AS recorded_by_name FROM patient_allergies a LEFT JOIN users u ON u.id = a.recorded_by
     WHERE a.tenant_id = $1 AND a.uhid = $2 AND a.is_active ORDER BY a.created_at`,
    [tenantId, uhid]
  );
  return r.rows;
}

async function runSafety(tenantId, enc, items, caseSheet) {
  const [drugIndex, allergies] = await Promise.all([loadMedicineIndex(tenantId), loadAllergies(tenantId, enc.uhid)]);
  return checkPrescription({
    items,
    allergies,
    patient: { age_years: ageYears(enc.date_of_birth), gender: enc.gender },
    caseSheet: caseSheet || {},
    drugIndex,
  });
}

async function rxBundle(tenantId, rxRow) {
  if (!rxRow) return null;
  const items = await loadItems(rxRow.id);
  return { ...rxRow, items };
}

/* ---------- Reference data ---------- */
router.get(
  '/meta',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    res.json({
      frequencies: rxConst.FREQUENCIES,
      timings: rxConst.TIMINGS,
      routes: rxConst.ROUTES,
      general_exam_fields: rxConst.GENERAL_EXAM_FIELDS,
      systemic_exam_fields: rxConst.SYSTEMIC_EXAM_FIELDS,
      history_fields: rxConst.HISTORY_FIELDS,
      advice_library: rxConst.ADVICE_LIBRARY,
      languages: rxConst.LANGUAGES,
      section_catalog: SECTION_CATALOG,
      templates: TEMPLATES.map((t) => ({ key: t.key, name: t.name, description: t.description, config: t.config })),
      page_sizes: PAGE_SIZES,
      fonts: FONTS,
      ai_enabled: await tenantAiEnabled(req.tenantId),
      ai_configured: aiEnabled(),
    });
  })
);

router.get(
  '/drugs',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    const weight = Number(req.query.weight_kg) || null;
    const age = req.query.age_years != null ? Number(req.query.age_years) : null;
    const rows = await suggestMedicineItems(req.tenantId, req.query.q || '', { medicinesOnly: true, limit: 25 });
    res.json(
      rows.map((d) => ({
        ...d,
        default_dose: defaultDose(d),
        pediatric: age != null && age < 12 ? pediatricDose(d, weight) : null,
      }))
    );
  })
);

/** Smart line: "para 650 1-0-1 af 5d" */
router.post(
  '/parse',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const parsed = parseLine(req.body?.line || '');
    const weight = Number(req.body?.weight_kg) || null;
    const age = req.body?.age_years != null ? Number(req.body.age_years) : null;
    const candidates = (parsed.query
      ? await suggestMedicineItems(req.tenantId, parsed.query.toLowerCase(), { medicinesOnly: true, limit: 8 })
      : []
    ).map((d) => ({ ...d, default_dose: defaultDose(d) }));
    const drug = candidates[0] || null;
    const peds = drug && age != null && age < 12 ? pediatricDose(drug, weight) : null;
    const frequency = parsed.frequency || drug?.frequency || 'OD';
    const duration_days = parsed.duration_days || (rxConst.frequencyByCode(frequency)?.once ? null : drug?.defaultDays || null);
    const dose = parsed.dose || (peds?.ml ? `${peds.ml} ml` : defaultDose(drug));
    const item = {
      drug_code: drug?.id || null,
      drug_name: drug?.name || parsed.query,
      generic: drug?.generic || null,
      form: drug?.form || null,
      strength: drug?.strength || null,
      route: drug?.route || 'Oral',
      dose,
      frequency,
      timing: parsed.timing || (drug?.form === 'TAB' || drug?.form === 'CAP' || drug?.form === 'SYP' ? 'AF' : null),
      duration_days,
      duration_text: parsed.duration_text || (duration_days ? `${duration_days} day${duration_days > 1 ? 's' : ''}` : null),
      is_sos: parsed.is_sos,
    };
    item.quantity = computeQuantity(item);
    res.json({ item, candidates, parsed, pediatric: peds });
  })
);

router.post(
  '/quantity',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    res.json({ quantity: computeQuantity(req.body || {}), instructions_hi: rxConst.hindiInstruction(req.body || {}) });
  })
);

/* ---------- Encounter prescription ---------- */
router.get(
  '/encounters/:encounterId',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    const enc = await getEncounterOr404(req.tenantId, req.params.encounterId);
    const all = await pool.query(
      `SELECT rx.*, u.full_name AS doctor_name, s.full_name AS signed_by_name
       FROM rx_prescriptions rx
       LEFT JOIN users u ON u.id = rx.doctor_id
       LEFT JOIN users s ON s.id = rx.signed_by
       WHERE rx.encounter_id = $1 AND rx.tenant_id = $2
       ORDER BY rx.version DESC, rx.created_at DESC`,
      [enc.id, req.tenantId]
    );
    const draft = all.rows.find((r) => r.status === 'DRAFT') || null;
    const signed = all.rows.find((r) => r.status === 'SIGNED') || null;
    const current = draft || signed;
    const doctorId = current?.doctor_id || enc.primary_doctor_id || req.userId;
    const [bundle, allergies, layout, doctor] = await Promise.all([
      rxBundle(req.tenantId, current),
      loadAllergies(req.tenantId, enc.uhid),
      resolveLayout(req.tenantId, { layoutId: current?.layout_id, doctorId, departmentId: enc.department_id }),
      loadDoctorProfile(req.tenantId, doctorId),
    ]);
    const alerts = bundle ? await runSafety(req.tenantId, enc, bundle.items, bundle.case_sheet) : [];
    res.json({
      prescription: bundle,
      versions: all.rows.map((r) => ({
        id: r.id, version: r.version, status: r.status, rx_no: r.rx_no, signed_at: r.signed_at,
        signed_by_name: r.signed_by_name, amend_reason: r.amend_reason, print_count: r.print_count,
      })),
      allergies,
      alerts,
      layout: layout ? { id: layout.id, name: layout.name, scope: layout.scope, config: layout.config } : null,
      doctor,
      patient: {
        uhid: enc.uhid,
        name: enc.full_name,
        gender: enc.gender,
        age_years: ageYears(enc.date_of_birth),
        has_photo: Boolean(enc.photo_path),
        visit_no: enc.visit_no,
      },
    });
  })
);

router.put(
  '/encounters/:encounterId/draft',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const enc = await getEncounterOr404(req.tenantId, req.params.encounterId);
    const body = req.body || {};
    const items = sanitizeItems(body.items);
    const caseSheet = sanitizeCaseSheet(body.case_sheet);
    const language = rxConst.LANGUAGES.some((l) => l.code === body.language) ? body.language : 'en';
    const followUp = body.follow_up_at ? String(body.follow_up_at).slice(0, 10) : null;
    const client = await pool.connect();
    let rxId;
    try {
      await client.query('BEGIN');
      await client.query(`SELECT id FROM encounters WHERE id = $1 FOR UPDATE`, [enc.id]);
      if (!enc.visit_no) {
        const visitNo = await nextFormatted(client, req.tenantId, enc.encounter_type === 'IPD' ? 'IP' : 'OP');
        await client.query(`UPDATE encounters SET visit_no = $1 WHERE id = $2 AND visit_no IS NULL`, [visitNo, enc.id]);
      }
      const existing = await client.query(
        `SELECT id FROM rx_prescriptions WHERE encounter_id = $1 AND status = 'DRAFT' LIMIT 1`,
        [enc.id]
      );
      const params = [
        caseSheet, cleanText(body.care_advice), cleanText(body.diet_instructions), cleanText(body.extra_notes),
        language, followUp, body.layout_id || null, Boolean(body.ai_assisted),
      ];
      if (existing.rows.length) {
        rxId = existing.rows[0].id;
        await client.query(
          `UPDATE rx_prescriptions SET case_sheet = $1::jsonb, care_advice = $2, diet_instructions = $3, extra_notes = $4,
             language = $5, follow_up_at = $6, layout_id = COALESCE($7::uuid, layout_id),
             ai_assisted = ai_assisted OR $8, updated_at = CURRENT_TIMESTAMP
           WHERE id = $9`,
          [...params, rxId]
        );
      } else {
        const maxV = await client.query(`SELECT COALESCE(MAX(version), 0) AS v FROM rx_prescriptions WHERE encounter_id = $1`, [enc.id]);
        if (Number(maxV.rows[0].v) > 0) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'This visit already has a signed prescription. Use "Amend" to create a new version.' });
        }
        const ins = await client.query(
          `INSERT INTO rx_prescriptions (tenant_id, encounter_id, uhid, doctor_id, case_sheet, care_advice, diet_instructions,
              extra_notes, language, follow_up_at, layout_id, ai_assisted, created_by)
           VALUES ($9, $10, $11, $12, $1::jsonb, $2, $3, $4, $5, $6, $7, $8, $12) RETURNING id`,
          [...params, req.tenantId, enc.id, enc.uhid, req.userId]
        );
        rxId = ins.rows[0].id;
      }
      await insertItems(client, req.tenantId, rxId, items);
      if (followUp) await client.query(`UPDATE encounters SET follow_up_at = $1 WHERE id = $2`, [followUp, enc.id]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    const row = await pool.query(`SELECT * FROM rx_prescriptions WHERE id = $1`, [rxId]);
    const bundle = await rxBundle(req.tenantId, row.rows[0]);
    const alerts = await runSafety(req.tenantId, enc, bundle.items, bundle.case_sheet);
    res.json({ prescription: bundle, alerts });
  })
);

router.post(
  '/encounters/:encounterId/check',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const enc = await getEncounterOr404(req.tenantId, req.params.encounterId);
    res.json({ alerts: await runSafety(req.tenantId, enc, sanitizeItems(req.body?.items), sanitizeCaseSheet(req.body?.case_sheet)) });
  })
);

async function loadRxOr404(tenantId, id) {
  const r = await pool.query(`SELECT * FROM rx_prescriptions WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
  if (!r.rows.length) {
    const err = new Error('Prescription not found');
    err.status = 404;
    throw err;
  }
  return r.rows[0];
}

router.post(
  '/:id/sign',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const rx = await loadRxOr404(req.tenantId, req.params.id);
    if (rx.status !== 'DRAFT') return res.status(400).json({ error: 'Only a draft can be signed.' });
    const enc = await getEncounterOr404(req.tenantId, rx.encounter_id);
    const items = await loadItems(rx.id);
    const hasContent = items.length || rx.care_advice || rx.diet_instructions || Object.keys(rx.case_sheet || {}).length;
    if (!hasContent) return res.status(400).json({ error: 'Add medicines, advice or case-sheet findings before signing.' });
    const alerts = await runSafety(req.tenantId, enc, items, rx.case_sheet);
    const major = alerts.filter((a) => a.severity === 'MAJOR');
    if (major.length && !req.body?.acknowledge_alerts) {
      return res.status(409).json({ error: 'Review the safety alerts before signing.', alerts, needs_acknowledgement: true });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const rxNo = rx.rx_no || (await nextFormatted(client, req.tenantId, 'RX'));
      if (rx.language === 'hi') {
        for (const it of items) {
          if (!it.instructions_local) {
            await client.query(`UPDATE rx_items SET instructions_local = $1 WHERE id = $2`, [rxConst.hindiInstruction(it), it.id]);
          }
        }
      }
      await client.query(
        `UPDATE rx_prescriptions SET status = 'SUPERSEDED', updated_at = CURRENT_TIMESTAMP
         WHERE encounter_id = $1 AND status = 'SIGNED' AND id <> $2`,
        [rx.encounter_id, rx.id]
      );
      await client.query(
        `UPDATE rx_prescriptions SET status = 'SIGNED', rx_no = $1, signed_by = $2, signed_at = CURRENT_TIMESTAMP,
           doctor_id = COALESCE(doctor_id, $2), updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [rxNo, req.userId, rx.id]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await auditLog(req.userId, 'RX_SIGNED', 'EMR', {
      prescription_id: rx.id, encounter_id: rx.encounter_id, items: items.length,
      acknowledged_alerts: major.map((a) => a.message),
    }, req);
    broadcast('RX_SIGNED', { encounterId: rx.encounter_id, prescriptionId: rx.id }, req.tenantId);
    const fresh = await loadRxOr404(req.tenantId, rx.id);
    res.json({ prescription: await rxBundle(req.tenantId, fresh), alerts });
  })
);

router.post(
  '/:id/amend',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const rx = await loadRxOr404(req.tenantId, req.params.id);
    if (rx.status !== 'SIGNED') return res.status(400).json({ error: 'Only the current signed prescription can be amended.' });
    const reason = cleanText(req.body?.reason, 500);
    if (!reason) return res.status(400).json({ error: 'Give a reason for the amendment.' });
    const draft = await pool.query(`SELECT id FROM rx_prescriptions WHERE encounter_id = $1 AND status = 'DRAFT'`, [rx.encounter_id]);
    if (draft.rows.length) return res.status(409).json({ error: 'An amendment draft already exists for this visit.' });
    const client = await pool.connect();
    let newId;
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO rx_prescriptions (tenant_id, encounter_id, uhid, doctor_id, layout_id, case_sheet, care_advice, diet_instructions,
           extra_notes, language, follow_up_at, version, amended_from, amend_reason, ai_assisted, created_by)
         SELECT tenant_id, encounter_id, uhid, doctor_id, layout_id, case_sheet, care_advice, diet_instructions, extra_notes, language,
           follow_up_at, version + 1, id, $2, ai_assisted, $3
         FROM rx_prescriptions WHERE id = $1 RETURNING id`,
        [rx.id, reason, req.userId]
      );
      newId = ins.rows[0].id;
      await client.query(
        `INSERT INTO rx_items (tenant_id, prescription_id, sort_order, drug_code, drug_name, generic, form, strength, dose, frequency,
           timing, route, duration_days, duration_text, quantity, instructions, instructions_local, is_sos)
         SELECT tenant_id, $2, sort_order, drug_code, drug_name, generic, form, strength, dose, frequency, timing, route,
           duration_days, duration_text, quantity, instructions, instructions_local, is_sos
         FROM rx_items WHERE prescription_id = $1`,
        [rx.id, newId]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    await auditLog(req.userId, 'RX_AMEND_STARTED', 'EMR', { prescription_id: rx.id, new_id: newId, reason }, req);
    res.status(201).json({ prescription: await rxBundle(req.tenantId, await loadRxOr404(req.tenantId, newId)) });
  })
);

router.post(
  '/:id/discard',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const rx = await loadRxOr404(req.tenantId, req.params.id);
    if (rx.status !== 'DRAFT') return res.status(400).json({ error: 'Only drafts can be discarded.' });
    await pool.query(`DELETE FROM rx_prescriptions WHERE id = $1`, [rx.id]);
    await auditLog(req.userId, 'RX_DRAFT_DISCARDED', 'EMR', { prescription_id: rx.id }, req);
    res.json({ ok: true });
  })
);

router.post(
  '/:id/cancel',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const rx = await loadRxOr404(req.tenantId, req.params.id);
    if (rx.status !== 'SIGNED') return res.status(400).json({ error: 'Only a signed prescription can be cancelled.' });
    const reason = cleanText(req.body?.reason, 500);
    if (!reason) return res.status(400).json({ error: 'Give a reason for cancellation.' });
    await pool.query(
      `UPDATE rx_prescriptions SET status = 'CANCELLED', cancelled_at = CURRENT_TIMESTAMP, amend_reason = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [rx.id, reason]
    );
    await auditLog(req.userId, 'RX_CANCELLED', 'EMR', { prescription_id: rx.id, reason }, req);
    res.json({ ok: true });
  })
);

router.get(
  '/:id/print-data',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    const data = await buildPrintData(req.tenantId, req.params.id);
    if (!data) return res.status(404).json({ error: 'Prescription not found' });
    res.json(data);
  })
);

router.post(
  '/:id/printed',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `UPDATE rx_prescriptions SET print_count = print_count + 1 WHERE id = $1 AND tenant_id = $2 RETURNING print_count`,
      [req.params.id, req.tenantId]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Prescription not found' });
    await auditLog(req.userId, 'RX_PRINTED', 'EMR', { prescription_id: req.params.id, channel: req.body?.channel || 'print', copy: r.rows[0].print_count }, req);
    res.json({ print_count: r.rows[0].print_count });
  })
);

/** AI translation of item instructions + advice into a regional language (non-Hindi). */
router.post(
  '/:id/translate',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const rx = await loadRxOr404(req.tenantId, req.params.id);
    if (rx.status !== 'DRAFT') return res.status(400).json({ error: 'Translate before signing (draft only).' });
    const language = String(req.body?.language || rx.language || '');
    const lang = rxConst.LANGUAGES.find((l) => l.code === language && l.code !== 'en');
    if (!lang) return res.status(400).json({ error: 'Choose a regional language.' });
    const items = await loadItems(rx.id);
    const langName = lang.label.replace(/^English \+ /, '').replace(/ \(AI\)$/, '');
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'rx_translate', encounterId: rx.encounter_id },
      prompt: `Translate patient medicine instructions into simple ${langName} for a patient in India.
Return JSON: {"items":[{"id":"<id>","text":"<${langName} instruction>"}],"care_advice":"<${langName}>","diet_instructions":"<${langName}>"}.
Keep numbers as digits, keep drug names in English. Each instruction should say how much, when, relation to food and for how long.
Items:
${items.map((i) => `- id=${i.id}: ${[i.dose, i.frequency, rxConst.TIMINGS.find((t) => t.code === i.timing)?.label, i.duration_text || (i.duration_days ? `${i.duration_days} days` : ''), i.instructions].filter(Boolean).join(', ')}`).join('\n')}
Care advice: ${rx.care_advice || '-'}
Diet instructions: ${rx.diet_instructions || '-'}`,
    });
    for (const t of Array.isArray(out?.items) ? out.items : []) {
      if (items.some((i) => i.id === t.id)) {
        await pool.query(`UPDATE rx_items SET instructions_local = $1 WHERE id = $2`, [String(t.text || '').slice(0, 500), t.id]);
      }
    }
    await pool.query(`UPDATE rx_prescriptions SET language = $2, ai_assisted = TRUE, updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [rx.id, lang.code]);
    res.json({
      items: await loadItems(rx.id),
      care_advice_local: cleanText(out?.care_advice, 2000),
      diet_instructions_local: cleanText(out?.diet_instructions, 2000),
    });
  })
);

/* ---------- Patient history, copy, allergies, photo ---------- */
router.get(
  '/patients/:uhid/history',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `SELECT rx.id, rx.rx_no, rx.signed_at, rx.encounter_id, rx.version, u.full_name AS doctor_name,
              (SELECT string_agg(d.label, ', ' ORDER BY d.sort_order) FROM encounter_diagnoses d WHERE d.encounter_id = rx.encounter_id) AS diagnoses,
              (SELECT json_agg(json_build_object('drug_name', i.drug_name, 'dose', i.dose, 'frequency', i.frequency, 'duration_text', i.duration_text) ORDER BY i.sort_order)
                 FROM rx_items i WHERE i.prescription_id = rx.id) AS items
       FROM rx_prescriptions rx LEFT JOIN users u ON u.id = rx.signed_by
       WHERE rx.tenant_id = $1 AND rx.uhid = $2 AND rx.status IN ('SIGNED', 'SUPERSEDED')
       ORDER BY rx.signed_at DESC NULLS LAST
       LIMIT 20`,
      [req.tenantId, req.params.uhid]
    );
    res.json(r.rows);
  })
);

router.get(
  '/:id/items',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    await loadRxOr404(req.tenantId, req.params.id);
    res.json(await loadItems(req.params.id));
  })
);

router.get(
  '/patients/:uhid/allergies',
  requireRoles(...READ),
  asyncHandler(async (req, res) => res.json(await loadAllergies(req.tenantId, req.params.uhid)))
);

router.post(
  '/patients/:uhid/allergies',
  requireRoles('hospital_admin', 'doctor', 'nurse', 'reception'),
  asyncHandler(async (req, res) => {
    const allergen = cleanText(req.body?.allergen, 200);
    if (!allergen) return res.status(400).json({ error: 'Allergen is required.' });
    const p = await pool.query(`SELECT uhid FROM patients WHERE uhid = $1 AND tenant_id = $2`, [req.params.uhid, req.tenantId]);
    if (!p.rows.length) return res.status(404).json({ error: 'Patient not found' });
    const type = ['DRUG', 'FOOD', 'OTHER'].includes(req.body?.allergen_type) ? req.body.allergen_type : 'DRUG';
    const severity = ['MILD', 'MODERATE', 'SEVERE'].includes(req.body?.severity) ? req.body.severity : 'MODERATE';
    const r = await pool.query(
      `INSERT INTO patient_allergies (tenant_id, uhid, allergen, allergen_type, severity, reaction, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [req.tenantId, req.params.uhid, allergen, type, severity, cleanText(req.body?.reaction, 255), req.userId]
    );
    await auditLog(req.userId, 'ALLERGY_ADDED', 'EMR', { uhid: req.params.uhid, allergen }, req);
    res.status(201).json(r.rows[0]);
  })
);

router.delete(
  '/allergies/:id',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `UPDATE patient_allergies SET is_active = FALSE WHERE id = $1 AND tenant_id = $2 RETURNING uhid, allergen`,
      [req.params.id, req.tenantId]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Allergy not found' });
    await auditLog(req.userId, 'ALLERGY_REMOVED', 'EMR', r.rows[0], req);
    res.json({ ok: true });
  })
);

router.post(
  '/patients/:uhid/photo',
  requireRoles('hospital_admin', 'doctor', 'nurse', 'reception'),
  withUpload(imageUpload('photo', 4)),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose or capture a photo.' });
    const p = await pool.query(`SELECT photo_path FROM patients WHERE uhid = $1 AND tenant_id = $2`, [req.params.uhid, req.tenantId]);
    if (!p.rows.length) return res.status(404).json({ error: 'Patient not found' });
    const stored = await saveLabFile({
      objectKey: `patients/${req.tenantId}/${req.params.uhid}/photo-${randomUUID()}${path.extname(req.file.originalname || '') || '.jpg'}`,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname || 'photo.jpg',
    });
    if (p.rows[0].photo_path) deleteStoredFile(p.rows[0].photo_path).catch(() => {});
    await pool.query(`UPDATE patients SET photo_path = $1 WHERE uhid = $2`, [stored, req.params.uhid]);
    await auditLog(req.userId, 'PATIENT_PHOTO_UPDATED', 'EMR', { uhid: req.params.uhid }, req);
    res.json({ ok: true });
  })
);

router.get(
  '/patients/:uhid/photo',
  requireRoles(...READ),
  asyncHandler(async (req, res) => {
    const p = await pool.query(`SELECT photo_path FROM patients WHERE uhid = $1 AND tenant_id = $2`, [req.params.uhid, req.tenantId]);
    if (!p.rows[0]?.photo_path) return res.status(404).json({ error: 'No photo' });
    await sendStoredFile(res, { storedPath: p.rows[0].photo_path, mime: 'image/jpeg', downloadName: 'photo.jpg' });
  })
);

/* ---------- Doctor favourites & order sets ---------- */
router.get(
  '/favourites',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const codes = String(req.query.diagnosis_codes || '').split(',').map((s) => s.trim()).filter(Boolean);
    const top = await pool.query(
      `SELECT i.drug_code, i.drug_name, i.generic, i.form, i.strength, i.route,
              mode() WITHIN GROUP (ORDER BY i.dose) AS dose,
              mode() WITHIN GROUP (ORDER BY i.frequency) AS frequency,
              mode() WITHIN GROUP (ORDER BY i.timing) AS timing,
              mode() WITHIN GROUP (ORDER BY i.duration_days) AS duration_days,
              COUNT(*)::int AS uses
       FROM rx_items i JOIN rx_prescriptions rx ON rx.id = i.prescription_id
       WHERE rx.tenant_id = $1 AND rx.signed_by = $2 AND rx.status IN ('SIGNED','SUPERSEDED')
         AND rx.signed_at > now() - interval '365 days'
         AND ($3::text[] IS NULL OR EXISTS (
           SELECT 1 FROM encounter_diagnoses d WHERE d.encounter_id = rx.encounter_id AND d.code = ANY($3::text[])))
       GROUP BY i.drug_code, i.drug_name, i.generic, i.form, i.strength, i.route
       ORDER BY uses DESC
       LIMIT 12`,
      [req.tenantId, req.userId, codes.length ? codes : null]
    );
    res.json(top.rows.map((r) => ({ ...r, duration_text: r.duration_days ? `${r.duration_days} days` : null })));
  })
);

router.get(
  '/order-sets',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const codes = String(req.query.diagnosis_codes || '').split(',').map((s) => s.trim()).filter(Boolean);
    const r = await pool.query(
      `SELECT os.*, u.full_name AS owner_name,
              CASE WHEN $3::text[] IS NOT NULL AND os.diagnosis_codes ?| $3::text[] THEN 1 ELSE 0 END AS matches
       FROM rx_order_sets os LEFT JOIN users u ON u.id = os.owner_doctor_id
       WHERE os.tenant_id = $1 AND (os.owner_doctor_id IS NULL OR os.owner_doctor_id = $2)
       ORDER BY matches DESC, os.use_count DESC, os.name`,
      [req.tenantId, req.userId, codes.length ? codes : null]
    );
    res.json(r.rows);
  })
);

function sanitizeOrderSetPayload(p) {
  const src = p && typeof p === 'object' ? p : {};
  return {
    items: sanitizeItems(src.items),
    care_advice: cleanText(src.care_advice),
    diet_instructions: cleanText(src.diet_instructions),
    investigations: (Array.isArray(src.investigations) ? src.investigations : []).slice(0, 20).map((t) => ({
      code: cleanText(t.code || t.test_code, 60), name: cleanText(t.name || t.test_name, 200),
    })).filter((t) => t.name),
    follow_up_days: Number(src.follow_up_days) > 0 ? Math.round(Number(src.follow_up_days)) : null,
  };
}

router.post(
  '/order-sets',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const name = cleanText(req.body?.name, 160);
    if (!name) return res.status(400).json({ error: 'Give the order set a name.' });
    const shared = Boolean(req.body?.shared) && (req.roles || []).includes('hospital_admin');
    const codes = (Array.isArray(req.body?.diagnosis_codes) ? req.body.diagnosis_codes : []).map(String).slice(0, 10);
    const r = await pool.query(
      `INSERT INTO rx_order_sets (tenant_id, owner_doctor_id, name, diagnosis_codes, payload, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6) RETURNING *`,
      [req.tenantId, shared ? null : req.userId, name, JSON.stringify(codes), JSON.stringify(sanitizeOrderSetPayload(req.body?.payload)), req.userId]
    );
    await auditLog(req.userId, 'RX_ORDER_SET_CREATED', 'EMR', { id: r.rows[0].id, name }, req);
    res.status(201).json(r.rows[0]);
  })
);

router.delete(
  '/order-sets/:id',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const isAdmin = (req.roles || []).includes('hospital_admin') || req.user?.is_superadmin;
    const r = await pool.query(
      `DELETE FROM rx_order_sets WHERE id = $1 AND tenant_id = $2 AND (owner_doctor_id = $3 OR ($4 AND owner_doctor_id IS NULL)) RETURNING id`,
      [req.params.id, req.tenantId, req.userId, isAdmin]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Order set not found or not yours' });
    res.json({ ok: true });
  })
);

router.post(
  '/order-sets/:id/use',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const r = await pool.query(
      `UPDATE rx_order_sets SET use_count = use_count + 1 WHERE id = $1 AND tenant_id = $2 RETURNING payload`,
      [req.params.id, req.tenantId]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Order set not found' });
    res.json(r.rows[0].payload);
  })
);

/* ---------- Doctor Rx profile (header / signature) ---------- */
router.get(
  '/doctor-profile',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const doctorId = req.query.doctor_id || req.userId;
    const r = await pool.query(`SELECT * FROM doctor_rx_profiles WHERE tenant_id = $1 AND doctor_id = $2`, [req.tenantId, doctorId]);
    const u = await pool.query(`SELECT full_name FROM users WHERE id = $1`, [doctorId]);
    const row = r.rows[0] || {};
    res.json({
      doctor_id: doctorId,
      full_name: u.rows[0]?.full_name || '',
      display_name: row.display_name || '',
      qualifications: row.qualifications || '',
      designation: row.designation || '',
      registration_no: row.registration_no || '',
      timings: row.timings || '',
      has_signature: Boolean(row.signature_path),
      preferences: row.preferences || {},
    });
  })
);

function canEditProfile(req, doctorId) {
  return doctorId === req.userId || (req.roles || []).includes('hospital_admin') || req.user?.is_superadmin;
}

router.put(
  '/doctor-profile',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const doctorId = req.body?.doctor_id || req.userId;
    if (!canEditProfile(req, doctorId)) return res.status(403).json({ error: 'You can only edit your own profile.' });
    const b = req.body || {};
    await pool.query(
      `INSERT INTO doctor_rx_profiles (tenant_id, doctor_id, display_name, qualifications, designation, registration_no, timings, preferences)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       ON CONFLICT (tenant_id, doctor_id) DO UPDATE SET display_name = EXCLUDED.display_name, qualifications = EXCLUDED.qualifications,
         designation = EXCLUDED.designation, registration_no = EXCLUDED.registration_no, timings = EXCLUDED.timings,
         preferences = doctor_rx_profiles.preferences || EXCLUDED.preferences, updated_at = CURRENT_TIMESTAMP`,
      [req.tenantId, doctorId, cleanText(b.display_name, 200), cleanText(b.qualifications, 255), cleanText(b.designation, 200),
        cleanText(b.registration_no, 100), cleanText(b.timings, 255), JSON.stringify(b.preferences && typeof b.preferences === 'object' ? b.preferences : {})]
    );
    await auditLog(req.userId, 'DOCTOR_RX_PROFILE_UPDATED', 'EMR', { doctor_id: doctorId }, req);
    res.json({ ok: true });
  })
);

router.post(
  '/doctor-profile/signature',
  requireRoles(...CLINICAL),
  withUpload(imageUpload('signature', 2)),
  asyncHandler(async (req, res) => {
    const doctorId = req.body?.doctor_id || req.userId;
    if (!canEditProfile(req, doctorId)) return res.status(403).json({ error: 'You can only edit your own signature.' });
    if (!req.file) return res.status(400).json({ error: 'Choose a signature image.' });
    const stored = await saveLabFile({
      objectKey: `rx/${req.tenantId}/signatures/${doctorId}-${randomUUID()}${path.extname(req.file.originalname || '') || '.png'}`,
      buffer: req.file.buffer,
      mime: req.file.mimetype,
      originalName: req.file.originalname || 'signature.png',
    });
    const prev = await pool.query(`SELECT signature_path FROM doctor_rx_profiles WHERE tenant_id = $1 AND doctor_id = $2`, [req.tenantId, doctorId]);
    await pool.query(
      `INSERT INTO doctor_rx_profiles (tenant_id, doctor_id, signature_path, signature_mime) VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, doctor_id) DO UPDATE SET signature_path = EXCLUDED.signature_path, signature_mime = EXCLUDED.signature_mime, updated_at = CURRENT_TIMESTAMP`,
      [req.tenantId, doctorId, stored, req.file.mimetype]
    );
    if (prev.rows[0]?.signature_path) deleteStoredFile(prev.rows[0].signature_path).catch(() => {});
    await auditLog(req.userId, 'DOCTOR_SIGNATURE_UPDATED', 'EMR', { doctor_id: doctorId }, req);
    res.json({ ok: true });
  })
);

router.delete(
  '/doctor-profile/signature',
  requireRoles(...CLINICAL),
  asyncHandler(async (req, res) => {
    const doctorId = req.query.doctor_id || req.userId;
    if (!canEditProfile(req, doctorId)) return res.status(403).json({ error: 'Not allowed.' });
    const prev = await pool.query(`SELECT signature_path FROM doctor_rx_profiles WHERE tenant_id = $1 AND doctor_id = $2`, [req.tenantId, doctorId]);
    await pool.query(
      `UPDATE doctor_rx_profiles SET signature_path = NULL, signature_mime = NULL WHERE tenant_id = $1 AND doctor_id = $2`,
      [req.tenantId, doctorId]
    );
    if (prev.rows[0]?.signature_path) deleteStoredFile(prev.rows[0].signature_path).catch(() => {});
    res.json({ ok: true });
  })
);

module.exports = { router, publicRouter };
