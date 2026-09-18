/**
 * Built-in lab panel definitions for professional structured reporting.
 * Hospital overrides live in hospital_masters.meta for item_type = lab_test.
 */

const { pool } = require('../db');

const LAB_PANELS = {
  CBC: {
    code: 'CBC',
    name: 'Complete Blood Count (CBC)',
    section: 'Hematology',
    components: [
      { code: 'WBC', name: 'WBC Count (TC)', unit: 'per cu.mm', ref_low: 4000, ref_high: 11000 },
      { code: 'NEU', name: 'Neutrophils', unit: '%', ref_low: 40, ref_high: 75 },
      { code: 'LYM', name: 'Lymphocytes', unit: '%', ref_low: 20, ref_high: 45 },
      { code: 'EOS', name: 'Eosinophils', unit: '%', ref_low: 1, ref_high: 6 },
      { code: 'MON', name: 'Monocytes', unit: '%', ref_low: 0, ref_high: 10 },
      { code: 'BAS', name: 'Basophils', unit: '%', ref_low: 0, ref_high: 2 },
      { code: 'HB', name: 'Haemoglobin', unit: 'gm/dl', ref_low: 11, ref_high: 18, ref_note: 'M:13-18, F:11-16' },
      { code: 'PLT', name: 'Platelet Count', unit: 'per cu.mm', ref_low: 150000, ref_high: 450000 },
      { code: 'RBC', name: 'RBC Count', unit: 'million/cu.mm', ref_low: 3.8, ref_high: 5.8 },
      { code: 'PCV', name: 'PCV / Haematocrit', unit: '%', ref_low: 36, ref_high: 50 },
    ],
  },
  LFT: {
    code: 'LFT',
    name: 'Liver Function Test',
    section: 'Biochemistry',
    components: [
      { code: 'TBIL', name: 'Total Bilirubin', unit: 'mg/dl', ref_low: 0.2, ref_high: 1.2 },
      { code: 'DBIL', name: 'Direct Bilirubin', unit: 'mg/dl', ref_low: 0, ref_high: 0.3 },
      { code: 'SGOT', name: 'SGOT / AST', unit: 'U/L', ref_low: 5, ref_high: 40 },
      { code: 'SGPT', name: 'SGPT / ALT', unit: 'U/L', ref_low: 5, ref_high: 40 },
      { code: 'ALP', name: 'Alkaline Phosphatase', unit: 'U/L', ref_low: 40, ref_high: 129 },
      { code: 'TP', name: 'Total Protein', unit: 'g/dl', ref_low: 6.0, ref_high: 8.3 },
      { code: 'ALB', name: 'Albumin', unit: 'g/dl', ref_low: 3.5, ref_high: 5.0 },
    ],
  },
  KFT: {
    code: 'KFT',
    name: 'Kidney Function Test',
    section: 'Biochemistry',
    components: [
      { code: 'UREA', name: 'Blood Urea', unit: 'mg/dl', ref_low: 15, ref_high: 40 },
      { code: 'CREAT', name: 'Serum Creatinine', unit: 'mg/dl', ref_low: 0.6, ref_high: 1.3 },
      { code: 'UA', name: 'Uric Acid', unit: 'mg/dl', ref_low: 3.5, ref_high: 7.2 },
      { code: 'NA', name: 'Sodium', unit: 'mEq/L', ref_low: 135, ref_high: 145 },
      { code: 'K', name: 'Potassium', unit: 'mEq/L', ref_low: 3.5, ref_high: 5.1 },
    ],
  },
  LIPID: {
    code: 'LIPID',
    name: 'Lipid Profile',
    section: 'Biochemistry',
    components: [
      { code: 'CHOL', name: 'Total Cholesterol', unit: 'mg/dl', ref_low: 0, ref_high: 200 },
      { code: 'TG', name: 'Triglycerides', unit: 'mg/dl', ref_low: 0, ref_high: 150 },
      { code: 'HDL', name: 'HDL Cholesterol', unit: 'mg/dl', ref_low: 40, ref_high: 80 },
      { code: 'LDL', name: 'LDL Cholesterol', unit: 'mg/dl', ref_low: 0, ref_high: 100 },
    ],
  },
  TFT: {
    code: 'TFT',
    name: 'Thyroid Function Test',
    section: 'Endocrinology',
    components: [
      { code: 'T3', name: 'T3', unit: 'ng/dl', ref_low: 80, ref_high: 200 },
      { code: 'T4', name: 'T4', unit: 'µg/dl', ref_low: 5.0, ref_high: 12.0 },
      { code: 'TSH', name: 'TSH', unit: 'µIU/ml', ref_low: 0.4, ref_high: 4.0 },
    ],
  },
  RBS: {
    code: 'RBS',
    name: 'Random Blood Sugar',
    section: 'Biochemistry',
    components: [
      { code: 'RBS', name: 'Random Blood Sugar', unit: 'mg/dl', ref_low: 70, ref_high: 140 },
    ],
  },
  FBS: {
    code: 'FBS',
    name: 'Fasting Blood Sugar',
    section: 'Biochemistry',
    components: [
      { code: 'FBS', name: 'Fasting Blood Sugar', unit: 'mg/dl', ref_low: 70, ref_high: 100 },
    ],
  },
  HBA1C: {
    code: 'HBA1C',
    name: 'HbA1c',
    section: 'Biochemistry',
    components: [
      { code: 'HBA1C', name: 'HbA1c', unit: '%', ref_low: 4.0, ref_high: 5.6 },
    ],
  },
  CREATININE: {
    code: 'CREATININE',
    name: 'Serum Creatinine',
    section: 'Biochemistry',
    components: [
      { code: 'CREAT', name: 'Serum Creatinine', unit: 'mg/dl', ref_low: 0.6, ref_high: 1.3 },
    ],
  },
  'URINE-R': {
    code: 'URINE-R',
    name: 'Urine Routine',
    section: 'Clinical Pathology',
    components: [
      { code: 'COLOUR', name: 'Colour', unit: '', ref_note: 'Pale yellow' },
      { code: 'APPEAR', name: 'Appearance', unit: '', ref_note: 'Clear' },
      { code: 'PH', name: 'pH', unit: '', ref_low: 4.5, ref_high: 8.0 },
      { code: 'SPGR', name: 'Specific Gravity', unit: '', ref_low: 1.005, ref_high: 1.03 },
      { code: 'ALB', name: 'Albumin', unit: '', ref_note: 'Nil' },
      { code: 'SUGAR', name: 'Sugar', unit: '', ref_note: 'Nil' },
      { code: 'PUS', name: 'Pus Cells', unit: '/hpf', ref_note: '0-5' },
      { code: 'RBC', name: 'RBCs', unit: '/hpf', ref_note: 'Nil' },
    ],
  },
};

function getBuiltinLabPanel(testCode) {
  if (!testCode) return null;
  const key = String(testCode).toUpperCase();
  return LAB_PANELS[key] || LAB_PANELS[testCode] || null;
}

/** Sync fallback — builtin only (no tenant override). */
function getLabPanel(testCode) {
  return getBuiltinLabPanel(testCode);
}

function sanitizeComponents(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c) => ({
      code: String(c.code || '').trim().toUpperCase(),
      name: String(c.name || c.code || '').trim(),
      unit: c.unit != null ? String(c.unit) : '',
      ref_low: c.ref_low === '' || c.ref_low == null ? null : Number(c.ref_low),
      ref_high: c.ref_high === '' || c.ref_high == null ? null : Number(c.ref_high),
      ref_note: c.ref_note ? String(c.ref_note) : undefined,
    }))
    .filter((c) => c.code && c.name);
}

/**
 * Resolve panel for a test: hospital_masters.meta overrides builtin LAB_PANELS.
 */
async function getLabPanelForTenant(tenantId, testCode) {
  const builtin = getBuiltinLabPanel(testCode);
  if (!tenantId || !testCode) {
    return builtin
      ? { ...builtin, source: 'builtin' }
      : { code: testCode, name: testCode, section: 'Laboratory', components: [], freeform: true, source: 'freeform' };
  }

  const row = await pool.query(
    `SELECT code, name, meta FROM hospital_masters
     WHERE tenant_id = $1 AND item_type = 'lab_test' AND LOWER(code) = LOWER($2) AND is_active = TRUE
     LIMIT 1`,
    [tenantId, testCode]
  );

  if (row.rows.length) {
    const m = row.rows[0].meta || {};
    const components = sanitizeComponents(m.components);
    if (components.length || m.freeform === true) {
      return {
        code: row.rows[0].code,
        name: row.rows[0].name || builtin?.name || testCode,
        section: m.section || builtin?.section || 'Laboratory',
        components,
        freeform: components.length ? false : true,
        source: 'hospital',
        price: m.price != null ? Number(m.price) : builtin?.price,
      };
    }
    if (builtin) {
      return {
        ...builtin,
        name: row.rows[0].name || builtin.name,
        section: m.section || builtin.section,
        source: 'hospital-price',
        price: m.price != null ? Number(m.price) : undefined,
      };
    }
  }

  if (builtin) return { ...builtin, source: 'builtin' };
  return {
    code: testCode,
    name: testCode,
    section: 'Laboratory',
    components: [],
    freeform: true,
    source: 'freeform',
  };
}

async function listLabPanelsForTenant(tenantId) {
  const codes = new Set(Object.keys(LAB_PANELS));
  if (tenantId) {
    const rows = await pool.query(
      `SELECT code FROM hospital_masters
       WHERE tenant_id = $1 AND item_type = 'lab_test' AND is_active = TRUE
         AND meta ? 'components'`,
      [tenantId]
    );
    rows.rows.forEach((r) => codes.add(r.code));
  }
  const panels = [];
  for (const code of codes) {
    // eslint-disable-next-line no-await-in-loop
    panels.push(await getLabPanelForTenant(tenantId, code));
  }
  return panels.filter((p) => p.components?.length || p.source === 'builtin');
}

function flagForValue(value, component) {
  if (value === '' || value == null) return '';
  const n = Number(value);
  if (Number.isNaN(n)) return '';
  if (component.ref_low != null && n < Number(component.ref_low)) return 'L';
  if (component.ref_high != null && n > Number(component.ref_high)) return 'H';
  return 'N';
}

function normalizeResultData(raw, testCode) {
  if (!raw || typeof raw !== 'object') {
    return { format: 'text', value: String(raw || ''), components: [] };
  }
  if (Array.isArray(raw.components) && raw.components.length) {
    return {
      format: 'panel',
      panel_code: raw.panel_code || testCode,
      section: raw.section || null,
      remarks: raw.remarks || '',
      components: raw.components,
    };
  }
  return {
    format: 'text',
    value: raw.value != null ? String(raw.value) : '',
    remarks: raw.remarks || '',
    components: [],
  };
}

module.exports = {
  LAB_PANELS,
  getLabPanel,
  getBuiltinLabPanel,
  getLabPanelForTenant,
  listLabPanelsForTenant,
  sanitizeComponents,
  flagForValue,
  normalizeResultData,
};
