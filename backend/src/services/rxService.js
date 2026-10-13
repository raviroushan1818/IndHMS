const crypto = require('crypto');
const { pool } = require('../db');
const config = require('../config');
const { templateByKey, normalizeConfig } = require('../data/rxLayoutTemplates');
const { readStoredFileBuffer } = require('../utils/objectStorage');
const { hindiInstruction } = require('../data/rxConstants');

function ageYears(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let a = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a -= 1;
  return a;
}

function ageLabel(dob) {
  if (!dob) return '';
  const d = new Date(dob);
  const now = new Date();
  const months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth()) - (now.getDate() < d.getDate() ? 1 : 0);
  if (months < 1) return `${Math.max(0, Math.floor((now - d) / 86400000))} d`;
  if (months < 24) return `${months} m`;
  return `${Math.floor(months / 12)} y`;
}

function verifyToken(rxId) {
  return crypto.createHmac('sha256', config.jwtSecret || 'indhms').update(`rx:${rxId}`).digest('hex').slice(0, 20);
}

async function ensureTenantLayouts(tenantId, userId = null) {
  const existing = await pool.query(`SELECT 1 FROM rx_layouts WHERE tenant_id = $1 LIMIT 1`, [tenantId]);
  if (existing.rows.length) return;
  for (const [key, isDefault] of [['clinical_case_sheet', true], ['modern_opd', false]]) {
    const t = templateByKey(key);
    await pool.query(
      `INSERT INTO rx_layouts (tenant_id, name, scope, is_default, template_key, config, created_by, updated_by)
       VALUES ($1, $2, 'HOSPITAL', $3, $4, $5::jsonb, $6, $6)`,
      [tenantId, t.name, isDefault, key, JSON.stringify(t.config), userId]
    );
  }
  await pool.query(
    `INSERT INTO rx_layout_versions (tenant_id, layout_id, version, name, config, saved_by)
     SELECT tenant_id, id, version, name, config, created_by FROM rx_layouts l
     WHERE tenant_id = $1 AND NOT EXISTS (SELECT 1 FROM rx_layout_versions v WHERE v.layout_id = l.id)`,
    [tenantId]
  );
}

/** Most specific active layout: explicit id → doctor → department → hospital default → any. */
async function resolveLayout(tenantId, { layoutId, doctorId, departmentId } = {}) {
  await ensureTenantLayouts(tenantId);
  const r = await pool.query(
    `SELECT * FROM rx_layouts
     WHERE tenant_id = $1 AND is_active = TRUE
     ORDER BY
       CASE WHEN id::text = $2 THEN 0
            WHEN scope = 'DOCTOR' AND doctor_id::text = $3 AND is_default THEN 1
            WHEN scope = 'DOCTOR' AND doctor_id::text = $3 THEN 2
            WHEN scope = 'DEPARTMENT' AND department_id::text = $4 AND is_default THEN 3
            WHEN scope = 'DEPARTMENT' AND department_id::text = $4 THEN 4
            WHEN scope = 'HOSPITAL' AND is_default THEN 5
            WHEN scope = 'HOSPITAL' THEN 6
            ELSE 9 END,
       updated_at DESC
     LIMIT 1`,
    [tenantId, layoutId || '', doctorId || '', departmentId || '']
  );
  const row = r.rows[0];
  if (!row) return null;
  return { ...row, config: normalizeConfig(row.config) };
}

async function fileAsDataUrl(storedPath, mime) {
  if (!storedPath) return null;
  try {
    const buf = await readStoredFileBuffer(storedPath);
    if (!buf) return null;
    return `data:${mime || 'image/png'};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

async function loadHospital(tenantId) {
  const t = await pool.query(`SELECT id, name, code, license_number, config FROM tenants WHERE id = $1`, [tenantId]);
  const row = t.rows[0] || {};
  const cfg = row.config || {};
  return {
    name: cfg.display_name || row.name || 'Hospital',
    code: row.code,
    license: row.license_number || cfg.license_number || '',
    address: cfg.address || cfg.hospital_address || '',
    phone: cfg.phone || cfg.contact_phone || '',
    email: cfg.email || cfg.contact_email || '',
    website: cfg.website || '',
    logo: await fileAsDataUrl(cfg.logo_path, cfg.logo_mime || (String(cfg.logo_path || '').endsWith('.jpg') ? 'image/jpeg' : 'image/png')),
  };
}

async function loadDoctorProfile(tenantId, doctorId, withSignature = false) {
  if (!doctorId) return null;
  const r = await pool.query(
    `SELECT u.id, u.full_name, u.email, p.display_name, p.qualifications, p.designation, p.registration_no, p.timings,
            p.signature_path, p.signature_mime, p.preferences,
            (SELECT string_agg(s.name, ', ') FROM doctor_specialties ds JOIN hospital_specialties s ON s.id = ds.specialty_id
              WHERE ds.doctor_id = u.id AND ds.tenant_id = $1) AS specialties
     FROM users u
     LEFT JOIN doctor_rx_profiles p ON p.doctor_id = u.id AND p.tenant_id = $1
     WHERE u.id = $2`,
    [tenantId, doctorId]
  );
  const d = r.rows[0];
  if (!d) return null;
  const name = d.display_name || d.full_name || '';
  return {
    id: d.id,
    name: /^dr\.?\s/i.test(name) ? name : `Dr. ${name}`,
    qualifications: d.qualifications || '',
    designation: d.designation || d.specialties || '',
    registration_no: d.registration_no || '',
    timings: d.timings || '',
    has_signature: Boolean(d.signature_path),
    preferences: d.preferences || {},
    signature: withSignature ? await fileAsDataUrl(d.signature_path, d.signature_mime) : null,
  };
}

async function loadEncounterContext(tenantId, encounterId) {
  const r = await pool.query(
    `SELECT e.*, p.full_name, p.gender, p.date_of_birth, p.phone_number, p.care_of, p.abha_id, p.abha_number,
            p.address_line1, p.address_line2, p.city, p.state, p.pincode, p.photo_path,
            d.name AS department_name, s.name AS specialty_name
     FROM encounters e
     JOIN patients p ON p.uhid = e.uhid
     LEFT JOIN hospital_departments d ON d.id = e.department_id
     LEFT JOIN hospital_specialties s ON s.id = e.specialty_id
     WHERE e.id = $1 AND e.tenant_id = $2`,
    [encounterId, tenantId]
  );
  return r.rows[0] || null;
}

async function loadItems(rxId) {
  const r = await pool.query(`SELECT * FROM rx_items WHERE prescription_id = $1 ORDER BY sort_order`, [rxId]);
  return r.rows;
}

/** Everything the print renderer needs. */
async function buildPrintData(tenantId, rxId) {
  const rxRes = await pool.query(`SELECT * FROM rx_prescriptions WHERE id = $1 AND tenant_id = $2`, [rxId, tenantId]);
  const rx = rxRes.rows[0];
  if (!rx) return null;
  const enc = await loadEncounterContext(tenantId, rx.encounter_id);
  const [items, vitals, complaints, diagnoses, labs, allergies, hospital, doctor, layout] = await Promise.all([
    loadItems(rx.id),
    pool.query(`SELECT * FROM visit_vitals WHERE encounter_id = $1 AND tenant_id = $2`, [rx.encounter_id, tenantId]),
    pool.query(`SELECT text FROM encounter_complaints WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`, [rx.encounter_id, tenantId]),
    pool.query(`SELECT code, label, is_primary FROM encounter_diagnoses WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`, [rx.encounter_id, tenantId]),
    pool.query(`SELECT test_name FROM lab_orders WHERE encounter_id = $1 AND tenant_id = $2 AND status <> 'CANCELLED' ORDER BY ordered_at`, [rx.encounter_id, tenantId]),
    pool.query(`SELECT allergen, reaction, severity FROM patient_allergies WHERE tenant_id = $1 AND uhid = $2 AND is_active`, [tenantId, rx.uhid]),
    loadHospital(tenantId),
    loadDoctorProfile(tenantId, rx.doctor_id, true),
    resolveLayout(tenantId, { layoutId: rx.layout_id, doctorId: rx.doctor_id, departmentId: enc?.department_id }),
  ]);
  const v = vitals.rows[0] || {};
  const address = [enc?.address_line1, enc?.address_line2, enc?.city, enc?.state, enc?.pincode].filter(Boolean).join(', ');
  return {
    rx: {
      id: rx.id,
      rx_no: rx.rx_no,
      version: rx.version,
      status: rx.status,
      language: rx.language,
      signed_at: rx.signed_at,
      created_at: rx.created_at,
      print_count: rx.print_count,
      verify_token: rx.status === 'SIGNED' ? verifyToken(rx.id) : null,
    },
    hospital,
    doctor,
    patient: {
      name: enc?.full_name,
      uhid: enc?.uhid,
      gender: enc?.gender,
      age: ageLabel(enc?.date_of_birth),
      phone: enc?.phone_number,
      care_of: enc?.care_of,
      address,
      abha: enc?.abha_number || enc?.abha_id || '',
      photo: await fileAsDataUrl(enc?.photo_path, 'image/jpeg'),
    },
    encounter: {
      id: rx.encounter_id,
      type: enc?.encounter_type,
      visit_no: enc?.visit_no,
      date: rx.signed_at || rx.created_at,
      department: enc?.department_name || '',
    },
    vitals: {
      weight: v.weight_kg != null ? `${Number(v.weight_kg)} kg` : '',
      bp: v.bp_systolic && v.bp_diastolic ? `${v.bp_systolic}/${v.bp_diastolic} mmHg` : '',
      pulse: v.pulse_bpm ? `${v.pulse_bpm} /min` : '',
      spo2: v.spo2 ? `${v.spo2}%` : '',
      temp: v.temp_c ? `${Number(v.temp_c)} °C` : '',
      lmp: rx.case_sheet?.lmp_date || '',
    },
    case_sheet: rx.case_sheet || {},
    complaints: complaints.rows.map((c) => c.text),
    diagnoses: diagnoses.rows,
    investigations: labs.rows.map((l) => l.test_name),
    allergies: allergies.rows,
    items: items.map((i) => ({
      ...i,
      instructions_local: i.instructions_local || (rx.language === 'hi' ? hindiInstruction(i) : ''),
    })),
    care_advice: rx.care_advice || '',
    diet_instructions: rx.diet_instructions || '',
    extra_notes: rx.extra_notes || '',
    follow_up_at: rx.follow_up_at,
    layout: layout
      ? {
          id: layout.id,
          name: layout.name,
          config: layout.config,
          letterhead: await fileAsDataUrl(layout.letterhead_path, layout.letterhead_mime),
        }
      : null,
  };
}

module.exports = {
  ageYears,
  ageLabel,
  verifyToken,
  ensureTenantLayouts,
  resolveLayout,
  fileAsDataUrl,
  loadHospital,
  loadDoctorProfile,
  loadEncounterContext,
  loadItems,
  buildPrintData,
};
