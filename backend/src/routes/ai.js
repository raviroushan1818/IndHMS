const express = require('express');
const multer = require('multer');
const { pool } = require('../db');
const { asyncHandler } = require('../middleware/error');
const { requireAuth, requireTenant, requireRoles } = require('../middleware/auth');
const { auditLog } = require('../utils/audit');
const { aiEnabled, tenantAiEnabled, scrub, generate } = require('../services/ai');
const { suggestMedicineItems, loadMedicineIndex } = require('./masters');
const { defaultDose, computeQuantity } = require('../services/rxParser');
const { checkPrescription } = require('../services/rxSafety');
const { ageYears, loadEncounterContext } = require('../services/rxService');
const { FREQUENCIES, TIMINGS, GENERAL_EXAM_FIELDS, SYSTEMIC_EXAM_FIELDS } = require('../data/rxConstants');

const router = express.Router();
router.use(requireAuth, requireTenant);

const CLINICAL = requireRoles('hospital_admin', 'doctor');
const CLINICAL_PLUS = requireRoles('hospital_admin', 'doctor', 'nurse', 'lab');

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 24 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    /^audio\//.test(file.mimetype) ? cb(null, true) : cb(new Error('Upload an audio recording.')),
}).single('audio');

/** De-identified clinical context for an encounter. */
async function clinicalContext(tenantId, encounterId, live = {}) {
  if (!encounterId) return { text: '', identifiers: [], enc: null, hasClinical: false };
  const enc = await loadEncounterContext(tenantId, encounterId);
  if (!enc) return { text: '', identifiers: [], enc: null };
  const [vitals, complaints, diagnoses, allergies, rx] = await Promise.all([
    pool.query(`SELECT * FROM visit_vitals WHERE encounter_id = $1`, [encounterId]),
    pool.query(`SELECT text FROM encounter_complaints WHERE encounter_id = $1 ORDER BY sort_order`, [encounterId]),
    pool.query(`SELECT code, label FROM encounter_diagnoses WHERE encounter_id = $1 ORDER BY sort_order`, [encounterId]),
    pool.query(`SELECT allergen, reaction FROM patient_allergies WHERE tenant_id = $1 AND uhid = $2 AND is_active`, [tenantId, enc.uhid]),
    pool.query(`SELECT case_sheet FROM rx_prescriptions WHERE encounter_id = $1 ORDER BY version DESC LIMIT 1`, [encounterId]),
  ]);
  // Prefer what is on the doctor's screen (may be unsaved) over stored values.
  const liveVitals = live.vitals && typeof live.vitals === 'object' ? live.vitals : {};
  const v = { ...(vitals.rows[0] || {}), ...Object.fromEntries(Object.entries(liveVitals).filter(([, x]) => x !== '' && x != null)) };
  const cs = { ...(rx.rows[0]?.case_sheet || {}), ...(live.case_sheet && typeof live.case_sheet === 'object' ? live.case_sheet : {}) };
  const liveComplaints = (Array.isArray(live.complaints) ? live.complaints : []).map((c) => String(c?.text || c?.name || c || '').slice(0, 200)).filter(Boolean);
  const liveDx = (Array.isArray(live.diagnoses) ? live.diagnoses : []).map((d) => ({ label: String(d?.label || d?.name || d || '').slice(0, 200), code: d?.code || '' })).filter((d) => d.label);
  if (liveComplaints.length) complaints.rows = liveComplaints.map((text) => ({ text }));
  if (liveDx.length) diagnoses.rows = liveDx;
  const lines = [
    `Age: ${ageYears(enc.date_of_birth) ?? 'unknown'} years; Sex: ${enc.gender || 'unknown'}; Visit type: ${enc.encounter_type}`,
    v.weight_kg || v.temp_c || v.pulse_bpm || v.bp_systolic || v.spo2
      ? `Vitals: weight ${v.weight_kg ?? '-'} kg, temp ${v.temp_c ?? '-'} °C, pulse ${v.pulse_bpm ?? '-'}/min, BP ${v.bp_systolic ?? '-'}/${v.bp_diastolic ?? '-'}, SpO2 ${v.spo2 ?? '-'}%`
      : '',
    complaints.rows.length ? `Complaints: ${complaints.rows.map((c) => c.text).join('; ')}` : '',
    diagnoses.rows.length ? `Working diagnoses: ${diagnoses.rows.map((d) => `${d.label} (${d.code})`).join('; ')}` : '',
    allergies.rows.length ? `Allergies: ${allergies.rows.map((a) => a.allergen).join(', ')}` : 'Allergies: none recorded',
    cs.pmh ? `Past history: ${cs.pmh}` : '',
    cs.past_medication ? `Current/past medication: ${cs.past_medication}` : '',
    cs.pregnant === true ? 'Pregnant: yes' : '',
    ...['history_present_illness', 'pa', 'cns', 'cvs', 'chest', 'local'].filter((k) => cs[k]).map((k) => `${k.toUpperCase()}: ${cs[k]}`),
  ].filter(Boolean);
  const identifiers = [enc.full_name, ...(String(enc.full_name || '').split(/\s+/)), enc.uhid, enc.phone_number, enc.care_of];
  return {
    text: scrub(lines.join('\n'), identifiers),
    identifiers,
    enc,
    hasClinical: complaints.rows.length > 0 || diagnoses.rows.length > 0,
  };
}

router.get(
  '/status',
  asyncHandler(async (req, res) => {
    res.json({ configured: aiEnabled(), enabled: await tenantAiEnabled(req.tenantId) });
  })
);

router.post(
  '/suggest-diagnosis',
  CLINICAL,
  asyncHandler(async (req, res) => {
    const ctx = await clinicalContext(req.tenantId, req.body?.encounter_id, req.body || {});
    const extra = scrub(String(req.body?.notes || ''), ctx.identifiers);
    if (!ctx.hasClinical && !extra.trim()) return res.status(400).json({ error: 'Add complaints or notes first so AI has findings to work from.' });
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'suggest_diagnosis', encounterId: req.body?.encounter_id },
      prompt: `Suggest the most likely differential diagnoses for this OPD/IPD patient.
${ctx.text}
${extra ? `Doctor notes: ${extra}` : ''}
Return JSON: {"diagnoses":[{"code":"<ICD-10 code>","label":"<ICD-10 description>","likelihood":"high|moderate|low","reason":"<one short line citing findings>"}],
"red_flags":["<findings that need urgent action, if any>"],"suggested_investigations":["<test name>"]}
Give 3 to 5 diagnoses ordered by likelihood. Use valid ICD-10 codes.`,
    });
    res.json({
      diagnoses: (Array.isArray(out?.diagnoses) ? out.diagnoses : []).slice(0, 6),
      red_flags: Array.isArray(out?.red_flags) ? out.red_flags.slice(0, 5) : [],
      suggested_investigations: Array.isArray(out?.suggested_investigations) ? out.suggested_investigations.slice(0, 8) : [],
    });
  })
);

router.post(
  '/suggest-treatment',
  CLINICAL,
  asyncHandler(async (req, res) => {
    const ctx = await clinicalContext(req.tenantId, req.body?.encounter_id, req.body || {});
    if (!ctx.enc) return res.status(400).json({ error: 'Open a visit first.' });
    if (!ctx.hasClinical) return res.status(400).json({ error: 'Add complaints or a diagnosis first so AI can draft a plan.' });
    const current = (Array.isArray(req.body?.current_items) ? req.body.current_items : []).map((i) => i.drug_name).filter(Boolean);
    const freqCodes = FREQUENCIES.map((f) => f.code).join(', ');
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'suggest_treatment', encounterId: ctx.enc.id },
      prompt: `Draft an outpatient treatment plan for this patient.
${ctx.text}
${current.length ? `Already prescribed: ${current.join(', ')}` : ''}
Return JSON: {"medicines":[{"generic":"<generic name>","strength":"<e.g. 650 mg>","form":"TAB|CAP|SYP|DROPS|INHALER|CREAM|INJ|SACHET","dose":"<e.g. 1 tab or 5 ml>","frequency":"<one of ${freqCodes} or a 1-0-1 pattern>","timing":"<one of ${TIMINGS.map((t) => t.code).join(', ')}>","duration_days":<int>,"reason":"<short>"}],
"care_advice":"<2-4 short patient-friendly lines>","diet_instructions":"<1-2 lines>","investigations":["<test>"],"follow_up_days":<int>,"warnings":["<cautions for the doctor>"]}
Respect allergies and age (weight-based dosing for children). Do not repeat already prescribed drugs. Max 6 medicines.`,
    });
    const meds = Array.isArray(out?.medicines) ? out.medicines.slice(0, 6) : [];
    const items = [];
    for (const m of meds) {
      const q = `${m.generic || ''} ${String(m.strength || '').replace(/\s+/g, '')}`.trim().toLowerCase();
      let match = (await suggestMedicineItems(req.tenantId, q, { medicinesOnly: true, limit: 3 }))[0];
      if (!match && m.generic) match = (await suggestMedicineItems(req.tenantId, String(m.generic).toLowerCase(), { medicinesOnly: true, limit: 3 }))[0];
      const it = {
        drug_code: match?.id || null,
        drug_name: match?.name || [m.generic, m.strength, m.form].filter(Boolean).join(' '),
        generic: match?.generic || m.generic || null,
        form: match?.form || m.form || null,
        strength: match?.strength || m.strength || null,
        route: match?.route || 'Oral',
        dose: m.dose || defaultDose(match),
        frequency: m.frequency || match?.frequency || 'OD',
        timing: TIMINGS.some((t) => t.code === m.timing) ? m.timing : 'AF',
        duration_days: Number(m.duration_days) || match?.defaultDays || null,
        reason: m.reason || '',
        in_formulary: Boolean(match),
      };
      it.duration_text = it.duration_days ? `${it.duration_days} day${it.duration_days > 1 ? 's' : ''}` : null;
      it.quantity = computeQuantity(it);
      items.push(it);
    }
    const alerts = checkPrescription({
      items,
      allergies: (await pool.query(`SELECT allergen, reaction FROM patient_allergies WHERE tenant_id = $1 AND uhid = $2 AND is_active`, [req.tenantId, ctx.enc.uhid])).rows,
      patient: { age_years: ageYears(ctx.enc.date_of_birth) },
      drugIndex: await loadMedicineIndex(req.tenantId),
    });
    res.json({
      items,
      care_advice: out?.care_advice || '',
      diet_instructions: out?.diet_instructions || '',
      investigations: Array.isArray(out?.investigations) ? out.investigations.slice(0, 8) : [],
      follow_up_days: Number(out?.follow_up_days) || null,
      warnings: Array.isArray(out?.warnings) ? out.warnings.slice(0, 6) : [],
      alerts,
    });
  })
);

const STRUCTURE_SCHEMA = `{"complaints":["<short complaint with duration>"],"history_present_illness":"<text>",
"pmh":"<past medical history or empty>","past_medication":"<or empty>","family_history":"<or empty>",
"general_exam":{${GENERAL_EXAM_FIELDS.map((f) => `"${f.key}":"<finding or empty>"`).join(',')}},
"systemic_exam":{${SYSTEMIC_EXAM_FIELDS.map((f) => `"${f.key}":"<finding or empty>"`).join(',')}},
"vitals":{"weight_kg":null,"temp_c":null,"pulse_bpm":null,"bp_systolic":null,"bp_diastolic":null,"spo2":null},
"diagnoses":[{"label":"<diagnosis>","code":"<ICD-10 or empty>"}],
"medicines":[{"name":"<drug as said>","dose":"","frequency":"","timing":"","duration_days":null}],
"investigations":["<test>"],"care_advice":"<text>","diet_instructions":"<text>","follow_up_days":null,"clinical_notes":"<concise SOAP-style summary>"}`;

router.post(
  '/structure-notes',
  CLINICAL,
  asyncHandler(async (req, res) => {
    const ctx = await clinicalContext(req.tenantId, req.body?.encounter_id);
    const text = scrub(String(req.body?.text || '').slice(0, 12000), ctx.identifiers);
    if (!text.trim()) return res.status(400).json({ error: 'Dictate or type some notes first.' });
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'structure_notes', encounterId: req.body?.encounter_id },
      prompt: `Convert the doctor's free-text/dictated consultation notes into a structured case sheet.
Only extract what is stated — leave fields empty when not mentioned. Temperature in Celsius (convert from °F if needed).
${ctx.text ? `Known context:\n${ctx.text}\n` : ''}Notes:\n"""${text}"""
Return JSON exactly in this shape: ${STRUCTURE_SCHEMA}`,
      maxTokens: 3000,
    });
    res.json(out);
  })
);

router.post(
  '/scribe',
  CLINICAL,
  (req, res, next) => audioUpload(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next())),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No audio received.' });
    if (req.body?.consent !== 'true') return res.status(400).json({ error: 'Patient consent is required for recording.' });
    const ctx = await clinicalContext(req.tenantId, req.body?.encounter_id);
    const mime = /wav/.test(req.file.mimetype) ? 'audio/wav' : req.file.mimetype.split(';')[0];
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'ambient_scribe', encounterId: req.body?.encounter_id },
      audio: { mime, data: req.file.buffer },
      prompt: `The attached audio is a doctor–patient consultation in an Indian OPD (English, Hindi or Hinglish).
1) Transcribe it (translate Hindi parts to English). Replace any spoken personal names, phone numbers or ID numbers with [patient]/[redacted].
2) Extract a structured case sheet from what was actually said by the doctor and patient.
${ctx.text ? `Known context:\n${ctx.text}\n` : ''}
Return JSON: {"transcript":"<english transcript with speaker labels Doctor:/Patient:>","structured":${STRUCTURE_SCHEMA}}`,
      maxTokens: 6000,
    });
    // Audio is never stored: it only lives in this request's memory.
    await auditLog(req.userId, 'AI_SCRIBE_USED', 'EMR', { encounter_id: req.body?.encounter_id, audio_bytes: req.file.size, consent: true }, req);
    res.json({ transcript: scrub(out?.transcript || '', ctx.identifiers), structured: out?.structured || {} });
  })
);

router.post(
  '/patient-summary',
  requireRoles('hospital_admin', 'doctor', 'nurse'),
  asyncHandler(async (req, res) => {
    const uhid = String(req.body?.uhid || '');
    const p = await pool.query(`SELECT full_name, date_of_birth, gender, phone_number FROM patients WHERE uhid = $1 AND tenant_id = $2`, [uhid, req.tenantId]);
    if (!p.rows.length) return res.status(404).json({ error: 'Patient not found' });
    const visits = await pool.query(
      `SELECT e.encounter_type, e.admitted_at, e.chief_complaint, e.clinical_notes,
              (SELECT string_agg(d.label, '; ') FROM encounter_diagnoses d WHERE d.encounter_id = e.id) AS dx,
              (SELECT string_agg(i.drug_name || ' ' || COALESCE(i.frequency,'') || ' ' || COALESCE(i.duration_text,''), '; ')
                 FROM rx_prescriptions rx JOIN rx_items i ON i.prescription_id = rx.id
                 WHERE rx.encounter_id = e.id AND rx.status = 'SIGNED') AS meds,
              (SELECT string_agg(l.test_name || COALESCE(' [' || l.status || ']', ''), '; ') FROM lab_orders l WHERE l.encounter_id = e.id) AS labs
       FROM encounters e WHERE e.tenant_id = $1 AND e.uhid = $2 ORDER BY e.admitted_at DESC LIMIT 8`,
      [req.tenantId, uhid]
    );
    if (!visits.rows.length) return res.json({ summary: 'No previous visits recorded for this patient.', highlights: [] });
    const ids = [p.rows[0].full_name, ...String(p.rows[0].full_name).split(/\s+/), uhid, p.rows[0].phone_number];
    const history = visits.rows
      .map((v) => `- ${new Date(v.admitted_at).toISOString().slice(0, 10)} ${v.encounter_type}: complaints ${v.chief_complaint || '-'}; dx ${v.dx || '-'}; meds ${v.meds || '-'}; labs ${v.labs || '-'}; notes ${String(v.clinical_notes || '-').slice(0, 300)}`)
      .join('\n');
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'patient_summary' },
      prompt: `Summarise this patient's visit history for a busy doctor (age ${ageYears(p.rows[0].date_of_birth) ?? '?'}, ${p.rows[0].gender}).
${scrub(history, ids)}
Return JSON: {"summary":"<3-5 sentence clinical summary>","chronic_conditions":["..."],"recurring_medicines":["..."],"highlights":["<notable trend / pending test / red flag>"]}`,
    });
    res.json(out);
  })
);

router.post(
  '/translate',
  CLINICAL_PLUS,
  asyncHandler(async (req, res) => {
    const texts = (Array.isArray(req.body?.texts) ? req.body.texts : []).map((t) => String(t || '').slice(0, 1000)).slice(0, 30);
    const language = String(req.body?.language || 'Hindi').slice(0, 30);
    if (!texts.length) return res.status(400).json({ error: 'Nothing to translate.' });
    const out = await generate({
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'translate' },
      prompt: `Translate each text into simple, patient-friendly ${language}. Keep drug names and numbers unchanged.
Return JSON: {"translations":["..."]} in the same order.
${texts.map((t, i) => `${i + 1}. ${t}`).join('\n')}`,
    });
    res.json({ translations: Array.isArray(out?.translations) ? out.translations : [] });
  })
);

router.post(
  '/op-note',
  CLINICAL,
  asyncHandler(async (req, res) => {
    const caseId = req.body?.case_id;
    const c = await pool.query(
      `SELECT c.*, p.full_name, p.date_of_birth, p.gender, p.phone_number, s.full_name AS surgeon, a.full_name AS anaesthetist, pr.op_note_template
       FROM ot_cases c JOIN patients p ON p.uhid = c.uhid
       LEFT JOIN users s ON s.id = c.surgeon_id LEFT JOIN users a ON a.id = c.anaesthetist_id
       LEFT JOIN ot_procedures pr ON pr.id = c.procedure_id
       WHERE c.id = $1 AND c.tenant_id = $2`,
      [caseId, req.tenantId]
    );
    if (!c.rows.length) return res.status(404).json({ error: 'OT case not found' });
    const k = c.rows[0];
    const ids = [k.full_name, ...String(k.full_name).split(/\s+/), k.uhid, k.phone_number];
    const dictation = scrub(String(req.body?.dictation || '').slice(0, 8000), ids);
    const times = k.times || {};
    const text = await generate({
      json: false,
      ctx: { tenantId: req.tenantId, userId: req.userId, feature: 'op_note' },
      prompt: `Draft a formal operative note for the surgeon to review and sign.
Procedure: ${k.procedure_name}${k.side ? ` (${k.side})` : ''}; Diagnosis: ${k.diagnosis || '-'}; Anaesthesia: ${k.anaesthesia_type || '-'};
Patient: ${ageYears(k.date_of_birth) ?? '?'} y ${k.gender}; Priority: ${k.priority}
Times: incision ${times.incision || '-'}, closure ${times.closure || '-'}
Intra-op data: ${JSON.stringify(k.intraop || {}).slice(0, 2000)}
${k.op_note_template ? `Hospital template to follow:\n${k.op_note_template}\n` : ''}Surgeon dictation: """${dictation || '(none — use only the data above and leave placeholders like [__] for missing details)'}"""
Use plain-text headings: Pre-operative diagnosis, Post-operative diagnosis, Procedure, Anaesthesia, Position, Incision, Findings, Procedure details, Specimens, Blood loss, Drains, Closure, Complications, Post-operative plan. Do not invent findings.`,
      maxTokens: 2500,
    });
    res.json({ op_note: text });
  })
);

module.exports = router;
