/**
 * Prescription print layouts. A layout config is pure JSON consumed by the
 * frontend RxDocument renderer (designer preview and print use the same renderer).
 */

/** Every section the renderer understands. `fields` are toggleable sub-fields. */
const SECTION_CATALOG = [
  {
    key: 'patient_details',
    label: 'Patient details',
    fields: [
      ['name', 'Name'], ['age', 'Age'], ['gender', 'Gender'], ['op_visit_no', 'OP Visit No.'],
      ['photo', 'Patient photo'], ['uhid', 'UHID'], ['date', 'Date'], ['phone', 'Phone number'],
      ['care_of', 'C/O'], ['address', 'Address'], ['abha', 'ABHA'], ['department', 'Department'],
      ['doctor', 'Consultant'], ['rx_no', 'Rx No.'],
    ],
  },
  { key: 'vitals', label: 'Vitals row', fields: [['weight', 'WT'], ['bp', 'BP'], ['pulse', 'PR'], ['spo2', 'SpO2'], ['temp', 'Temp'], ['lmp', 'LMP Date']] },
  { key: 'general_exam', label: 'General examination row', fields: [['pallor', 'Pallor'], ['edema', 'Edema'], ['icterus', 'Icterus'], ['cyanosis', 'Cyanosis'], ['clubbing', 'Clubbing'], ['tongue', 'Tongue']] },
  { key: 'allergies', label: 'Allergies' },
  { key: 'chief_complaint', label: 'Chief Complaint (C/C)' },
  { key: 'pmh', label: 'Past Medical History (PMH)' },
  { key: 'past_medication', label: 'Past Medication' },
  { key: 'family_history', label: 'Family History (FH)' },
  { key: 'investigations', label: 'Investigations' },
  { key: 'systemic_exam', label: 'Systemic examination', fields: [['pa', 'P/A'], ['cns', 'CNS'], ['cvs', 'CVS'], ['chest', 'Chest'], ['local', 'Local Examination Findings']] },
  { key: 'diagnosis', label: 'Provisional Diagnosis' },
  { key: 'rx', label: 'Medicines (℞)' },
  { key: 'care_advice', label: 'Care & Advice' },
  { key: 'diet_instructions', label: 'Diet & General Instructions' },
  { key: 'extra_notes', label: 'Extra Notes' },
  { key: 'follow_up', label: 'Follow-up' },
  { key: 'signature', label: 'Doctor signature' },
];

function S(key, opts = {}) {
  const cat = SECTION_CATALOG.find((s) => s.key === key);
  return {
    key,
    label: opts.label || cat.label,
    visible: opts.visible !== false,
    column: opts.column || 'full',
    group_title: opts.group_title || '',
    min_height_mm: opts.min_height_mm || 0,
    fields: cat.fields ? Object.fromEntries(cat.fields.map(([k]) => [k, opts.hideFields?.includes(k) ? false : true])) : undefined,
  };
}

const BASE = {
  page: { size: 'A4', orientation: 'portrait', width_mm: 210, height_mm: 297 },
  margins_mm: { top: 18, bottom: 16, left: 14, right: 14 },
  offset_mm: { x: 0, y: 0 },
  header: {
    print_mode: 'BUILT_IN',
    digital_mode: 'BUILT_IN',
    show_logo: true,
    show_doctor_block: true,
    align: 'split',
    title: 'Prescription',
    tagline: '',
    rule_below: true,
  },
  footer: {
    text: '',
    show_signature: true,
    signature_label: 'Signature of Consultant',
    show_qr: true,
    show_generated_by: true,
    footer_rule: true,
  },
  typography: {
    font: 'Inter',
    base_pt: 9.5,
    line_height: 1.35,
    heading_color: '#1d4e89',
    accent_color: '#1d4e89',
    label_case: 'upper',
  },
  rx_table: {
    style: 'table',
    symbol: '℞',
    generic_first: true,
    show_local_language: true,
    columns: { dose: true, frequency: true, timing: true, duration: true, quantity: true, instructions: true },
  },
  print_style: 'FILLED',
  section_heights: 'auto',
  watermark: { reprint_enabled: true, reprint_text: 'DUPLICATE COPY' },
};

const TEMPLATES = [
  {
    key: 'clinical_case_sheet',
    name: 'Clinical Case Sheet (pre-printed letterhead)',
    description: 'Full OPD case sheet: patient details, vitals & general exam rows, history, systemic exam, diagnosis & treatment in two columns. Leaves blank space for your printed letterhead.',
    config: {
      ...BASE,
      margins_mm: { top: 42, bottom: 22, left: 12, right: 12 },
      header: { ...BASE.header, print_mode: 'PREPRINTED', digital_mode: 'BUILT_IN', rule_below: true, title: '' },
      footer: { ...BASE.footer, show_qr: false, show_generated_by: false, footer_rule: false },
      typography: { ...BASE.typography, base_pt: 8.5, heading_color: '#1d4e89' },
      section_heights: 'fixed',
      sections: [
        S('patient_details', { group_title: 'Patient Details', hideFields: ['abha', 'department', 'doctor', 'rx_no'] }),
        S('vitals'),
        S('general_exam'),
        S('allergies', { visible: false }),
        S('chief_complaint', { min_height_mm: 10 }),
        S('pmh', { min_height_mm: 8 }),
        S('past_medication', { min_height_mm: 8 }),
        S('family_history', { min_height_mm: 8 }),
        S('investigations', { min_height_mm: 18 }),
        S('systemic_exam', { group_title: 'Systemic Examination', min_height_mm: 30 }),
        S('diagnosis', { group_title: 'Diagnosis & Treatment', column: 'left', min_height_mm: 10 }),
        S('rx', { column: 'left', min_height_mm: 35 }),
        S('care_advice', { column: 'right', min_height_mm: 18 }),
        S('diet_instructions', { column: 'right', min_height_mm: 25 }),
        S('extra_notes', { min_height_mm: 12 }),
        S('follow_up'),
        S('signature'),
      ],
    },
  },
  {
    key: 'modern_opd',
    name: 'Modern OPD (built-in header)',
    description: 'Clean digital-first prescription with hospital & doctor header, patient strip, vitals, diagnosis, medicine table, advice and QR verification.',
    config: {
      ...BASE,
      sections: [
        S('patient_details', { hideFields: ['photo', 'care_of', 'address', 'abha'] }),
        S('vitals', { hideFields: ['lmp'] }),
        S('allergies'),
        S('chief_complaint', { label: 'Complaints' }),
        S('general_exam', { visible: false }),
        S('systemic_exam', { visible: false, label: 'Examination' }),
        S('pmh', { visible: false }),
        S('past_medication', { visible: false }),
        S('family_history', { visible: false }),
        S('diagnosis', { label: 'Diagnosis' }),
        S('rx'),
        S('investigations', { label: 'Investigations advised' }),
        S('care_advice', { label: 'Advice' }),
        S('diet_instructions', { label: 'Diet' }),
        S('extra_notes', { visible: false }),
        S('follow_up'),
        S('signature'),
      ],
    },
  },
  {
    key: 'classic_letterhead',
    name: 'Classic (uploaded letterhead)',
    description: 'Prints over your uploaded letterhead image (for PDFs / WhatsApp) and leaves blank margins when printing on pre-printed stock.',
    config: {
      ...BASE,
      margins_mm: { top: 48, bottom: 25, left: 16, right: 16 },
      header: { ...BASE.header, print_mode: 'PREPRINTED', digital_mode: 'LETTERHEAD', title: '' },
      typography: { ...BASE.typography, font: 'Merriweather', base_pt: 10, heading_color: '#222222', accent_color: '#222222', label_case: 'title' },
      rx_table: { ...BASE.rx_table, style: 'list', symbol: 'Rx' },
      sections: [
        S('patient_details', { hideFields: ['photo', 'abha', 'department', 'doctor', 'care_of'] }),
        S('vitals', { hideFields: ['lmp'] }),
        S('chief_complaint', { label: 'Complaints' }),
        S('diagnosis', { label: 'Diagnosis' }),
        S('rx'),
        S('care_advice', { label: 'Advice' }),
        S('investigations', { label: 'Investigations' }),
        S('follow_up'),
        S('signature'),
        ...['general_exam', 'allergies', 'pmh', 'past_medication', 'family_history', 'systemic_exam', 'diet_instructions', 'extra_notes'].map((k) => S(k, { visible: false })),
      ],
    },
  },
  {
    key: 'compact_a5',
    name: 'Compact A5',
    description: 'Half-page A5 prescription for busy OPDs and small clinic printers.',
    config: {
      ...BASE,
      page: { size: 'A5', orientation: 'portrait', width_mm: 148, height_mm: 210 },
      margins_mm: { top: 10, bottom: 10, left: 9, right: 9 },
      typography: { ...BASE.typography, base_pt: 8, line_height: 1.25 },
      rx_table: { ...BASE.rx_table, style: 'list', columns: { ...BASE.rx_table.columns, quantity: false } },
      footer: { ...BASE.footer, show_generated_by: false },
      sections: [
        S('patient_details', { hideFields: ['photo', 'care_of', 'address', 'abha', 'department', 'phone'] }),
        S('vitals', { hideFields: ['lmp'] }),
        S('diagnosis', { label: 'Dx' }),
        S('rx'),
        S('care_advice', { label: 'Advice' }),
        S('follow_up'),
        S('signature'),
        ...['general_exam', 'allergies', 'chief_complaint', 'pmh', 'past_medication', 'family_history', 'investigations', 'systemic_exam', 'diet_instructions', 'extra_notes'].map((k) => S(k, { visible: false })),
      ],
    },
  },
];

const PAGE_SIZES = {
  A4: { width_mm: 210, height_mm: 297 },
  A5: { width_mm: 148, height_mm: 210 },
  LETTER: { width_mm: 215.9, height_mm: 279.4 },
  LEGAL: { width_mm: 215.9, height_mm: 355.6 },
};

const FONTS = ['Inter', 'Noto Sans', 'Roboto', 'Lato', 'Source Sans 3', 'Merriweather', 'Noto Serif', 'Times New Roman'];

function templateByKey(key) {
  return TEMPLATES.find((t) => t.key === key) || TEMPLATES[0];
}

/** Fill any keys missing from a stored config (forward-compatible when we add options). */
function normalizeConfig(cfg) {
  const base = templateByKey('modern_opd').config;
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  const merged = {
    ...base,
    ...c,
    page: { ...base.page, ...(c.page || {}) },
    margins_mm: { ...base.margins_mm, ...(c.margins_mm || {}) },
    offset_mm: { ...base.offset_mm, ...(c.offset_mm || {}) },
    header: { ...base.header, ...(c.header || {}) },
    footer: { ...base.footer, ...(c.footer || {}) },
    typography: { ...base.typography, ...(c.typography || {}) },
    rx_table: { ...base.rx_table, ...(c.rx_table || {}), columns: { ...base.rx_table.columns, ...(c.rx_table?.columns || {}) } },
    watermark: { ...base.watermark, ...(c.watermark || {}) },
  };
  const sections = Array.isArray(c.sections) && c.sections.length ? c.sections : base.sections;
  const keys = new Set(sections.map((s) => s.key));
  merged.sections = [
    ...sections.filter((s) => SECTION_CATALOG.some((x) => x.key === s.key)),
    ...SECTION_CATALOG.filter((x) => !keys.has(x.key)).map((x) => S(x.key, { visible: false })),
  ];
  if (merged.page.size !== 'CUSTOM' && PAGE_SIZES[merged.page.size]) {
    merged.page = { ...merged.page, ...PAGE_SIZES[merged.page.size] };
  }
  return merged;
}

module.exports = { SECTION_CATALOG, TEMPLATES, PAGE_SIZES, FONTS, templateByKey, normalizeConfig };
