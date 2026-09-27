/**
 * Prescription template layout schema (v1) — section composer.
 * Sections without digital capture render as ruled blank lines (phase 2B).
 */

const SECTION_TYPES = [
  'header',
  'patient_box',
  'vitals_bar',
  'clinical_history',
  'systemic_exam',
  'body_diagram',
  'custom_fields',
  'diagnosis_plan',
  'rx_table',
  'diet_instructions',
  'signature_footer',
];

const FIELD_KINDS = ['line', 'lines', 'checkbox'];

const FONT_FAMILIES = ['Helvetica', 'Times-Roman', 'Courier'];

const RX_TABLE_COLUMNS = ['name', 'dose', 'schedule', 'days', 'timing', 'route', 'qty'];
const DEFAULT_RX_TABLE_WIDTHS = {
  name: 34,
  dose: 18,
  schedule: 14,
  days: 10,
  timing: 14,
  route: 10,
  qty: 10,
};

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

// A4 in points — matches the fixed `size: 'A4'` used by prescriptionPdf.js.
const PAGE_WIDTH_PT = 595.28;
const PAGE_HEIGHT_PT = 841.89;

const DEFAULT_LETTERHEAD = {
  enabled: false,
  letterheadId: null,
  patientBox: null,
  vitalsBar: null,
};

function fontVariant(family, bold) {
  const fam = FONT_FAMILIES.includes(family) ? family : 'Helvetica';
  if (!bold) return fam;
  if (fam === 'Times-Roman') return 'Times-Bold';
  return `${fam}-Bold`;
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normColor(v, fallback) {
  const s = String(v || '').trim();
  return HEX_COLOR_RE.test(s) ? s : fallback;
}

const DEFAULT_STYLE = {
  fontFamily: 'Helvetica',
  fontSizes: {
    title: 12,
    heading: 9,
    body: 9,
    label: 8,
    small: 7,
  },
  lineHeight: 1,
  colors: {
    heading: '#0f172a',
    body: '#334155',
    muted: '#64748b',
    border: '#94a3b8',
    divider: '#e2e8f0',
    ruled: '#cbd5e1',
    zebra: '#f8fafc',
    sectionBarBg: '',
    sectionBarText: '#ffffff',
  },
  borderWidth: 0.8,
  sectionBarHeight: 16,
  table: {
    headerHeight: 14,
    rowHeight: 16,
    zebraEnabled: true,
  },
};

const STYLE_FONT_SIZE_KEYS = ['title', 'heading', 'body', 'label', 'small'];
const STYLE_COLOR_KEYS = [
  'heading',
  'body',
  'muted',
  'border',
  'divider',
  'ruled',
  'zebra',
  'sectionBarBg',
  'sectionBarText',
];

/**
 * Normalize a style object. `partial: true` (section overrides) keeps only the
 * keys actually present and valid in `raw`, so unedited sections stay sparse
 * and keep inheriting the global theme. `partial: false` (layout.style) always
 * deep-merges onto DEFAULT_STYLE so callers get a fully-populated object.
 */
function normalizeStyle(raw, { partial = false } = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const base = partial ? {} : DEFAULT_STYLE;
  const out = {};

  if (!partial || src.fontFamily != null) {
    const fam = FONT_FAMILIES.includes(src.fontFamily) ? src.fontFamily : base.fontFamily;
    if (fam != null) out.fontFamily = fam;
  }

  const srcSizes = src.fontSizes && typeof src.fontSizes === 'object' ? src.fontSizes : {};
  const sizes = {};
  STYLE_FONT_SIZE_KEYS.forEach((k) => {
    if (!partial || srcSizes[k] != null) {
      const fallback = base.fontSizes ? base.fontSizes[k] : undefined;
      const val = clampNum(srcSizes[k], 5, 28, fallback);
      if (val != null) sizes[k] = val;
    }
  });
  if (Object.keys(sizes).length) out.fontSizes = sizes;

  if (!partial || src.lineHeight != null) {
    const val = clampNum(src.lineHeight, 0.8, 2, base.lineHeight);
    if (val != null) out.lineHeight = val;
  }

  const srcColors = src.colors && typeof src.colors === 'object' ? src.colors : {};
  const colors = {};
  STYLE_COLOR_KEYS.forEach((k) => {
    if (!partial || srcColors[k] != null) {
      const fallback = base.colors ? base.colors[k] : undefined;
      if (k === 'sectionBarBg' && partial && !srcColors[k]) return;
      const val = normColor(srcColors[k], fallback);
      if (val != null && val !== '') colors[k] = val;
      else if (!partial && k !== 'sectionBarBg') colors[k] = fallback;
    }
  });
  if (Object.keys(colors).length) out.colors = colors;

  if (!partial || src.borderWidth != null) {
    const val = clampNum(src.borderWidth, 0.2, 3, base.borderWidth);
    if (val != null) out.borderWidth = val;
  }

  if (!partial || src.sectionBarHeight != null) {
    const val = clampNum(src.sectionBarHeight, 12, 28, base.sectionBarHeight);
    if (val != null) out.sectionBarHeight = val;
  }

  const srcTable = src.table && typeof src.table === 'object' ? src.table : {};
  const table = {};
  if (!partial || srcTable.headerHeight != null) {
    const val = clampNum(srcTable.headerHeight, 10, 30, base.table && base.table.headerHeight);
    if (val != null) table.headerHeight = val;
  }
  if (!partial || srcTable.rowHeight != null) {
    const val = clampNum(srcTable.rowHeight, 10, 34, base.table && base.table.rowHeight);
    if (val != null) table.rowHeight = val;
  }
  if (!partial || srcTable.zebraEnabled != null) {
    table.zebraEnabled =
      srcTable.zebraEnabled != null
        ? srcTable.zebraEnabled !== false
        : base.table && base.table.zebraEnabled !== false;
  }
  if (Object.keys(table).length) out.table = table;

  return out;
}

function normalizeColumnWidths(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  RX_TABLE_COLUMNS.forEach((k) => {
    if (src[k] != null) {
      out[k] = clampNum(src[k], 5, 60, DEFAULT_RX_TABLE_WIDTHS[k]);
    }
  });
  return out;
}

function normalizeCustomField(raw, index) {
  const kind = FIELD_KINDS.includes(raw?.kind) ? raw.kind : 'line';
  return {
    id: String(raw?.id || `field_${index}_${Date.now()}`).slice(0, 80),
    label: String(raw?.label || `Field ${index + 1}`).slice(0, 120),
    kind,
    lines: Math.min(8, Math.max(1, Number(raw?.lines) || (kind === 'lines' ? 2 : 1))),
    required: Boolean(raw?.required),
  };
}

function normalizeExtraFields(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 40).map((f, i) => normalizeCustomField(f, i));
}

function defaultGopalLayout() {
  return {
    version: 1,
    page: {
      title: 'PRESCRIPTION',
      accent: '#0f172a',
      margins: { top: 36, bottom: 36, left: 36, right: 36 },
    },
    style: normalizeStyle({}, { partial: false }),
    branding: {
      showLogo: true,
      showTimings: true,
      timingsOverride: '',
      showDoctorBlock: true,
      showLicenseCode: true,
      showQualificationBlank: true,
      showRegNoBlank: true,
    },
    letterhead: { ...DEFAULT_LETTERHEAD },
    sections: [
      {
        id: 'header',
        type: 'header',
        enabled: true,
        label: 'Hospital header',
        options: {},
      },
      {
        id: 'patient_box',
        type: 'patient_box',
        enabled: true,
        label: 'Patient details',
        options: {
          showCareOf: true,
          showAddress: true,
          showPhotoPlaceholder: true,
          showOpVisit: true,
        },
      },
      {
        id: 'vitals_bar',
        type: 'vitals_bar',
        enabled: true,
        label: 'Vitals & general examination',
        options: {
          fields: ['weight_kg', 'bp', 'pulse_bpm', 'spo2', 'temp_c'],
          showGeneralExamBlank: true,
          generalExamItems: ['Edema', 'Icterus', 'Cyanosis', 'Clubbing', 'Tongue'],
        },
      },
      {
        id: 'clinical_history',
        type: 'clinical_history',
        enabled: true,
        label: 'Clinical history',
        options: {
          showAllergiesBlank: true,
          showComplaints: true,
          showPastHistoryBlank: true,
          showPastMedsBlank: true,
          showFamilyHistoryBlank: true,
          showInvestigationsBlank: true,
        },
      },
      {
        id: 'systemic_exam',
        type: 'systemic_exam',
        enabled: true,
        label: 'Systemic examination',
        options: {
          systems: ['CVS', 'CNS', 'RS', 'Abdomen'],
          showLocalFindingsBlank: true,
        },
      },
      {
        id: 'body_diagram',
        type: 'body_diagram',
        enabled: false,
        label: 'Body diagram / anatomy',
        options: {
          image_path: '',
          caption: 'Mark findings on the diagram',
          maxHeight: 140,
          showNoteLines: true,
          noteLines: 3,
          placement: 'image_left',
        },
      },
      {
        id: 'diagnosis_plan',
        type: 'diagnosis_plan',
        enabled: true,
        label: 'Diagnosis & plan',
        options: {
          showProvisionalDiagnosis: true,
          showAdvicePlan: true,
        },
      },
      {
        id: 'rx_table',
        type: 'rx_table',
        enabled: true,
        label: 'Rx medicines',
        options: {
          columns: ['name', 'dose', 'schedule', 'days', 'timing'],
        },
      },
      {
        id: 'diet_instructions',
        type: 'diet_instructions',
        enabled: true,
        label: 'Diet & instructions',
        options: {
          showDiet: true,
          showBlankInstructions: true,
        },
      },
      {
        id: 'signature_footer',
        type: 'signature_footer',
        enabled: true,
        label: 'Signature',
        options: {
          showStatus: true,
          showDisclaimer: true,
        },
      },
    ],
  };
}

/** Compact classic layout matching the previous hardcoded PDF. */
function classicSimpleLayout() {
  return {
    version: 1,
    page: {
      title: 'PRESCRIPTION',
      accent: '#0e7490',
      margins: { top: 48, bottom: 48, left: 48, right: 48 },
    },
    style: normalizeStyle({}, { partial: false }),
    branding: {
      showLogo: false,
      showTimings: false,
      timingsOverride: '',
      showDoctorBlock: true,
      showLicenseCode: true,
      showQualificationBlank: false,
      showRegNoBlank: false,
    },
    letterhead: { ...DEFAULT_LETTERHEAD },
    sections: [
      { id: 'header', type: 'header', enabled: true, label: 'Header', options: {} },
      {
        id: 'patient_box',
        type: 'patient_box',
        enabled: true,
        label: 'Patient',
        options: {
          showCareOf: false,
          showAddress: false,
          showPhotoPlaceholder: false,
          showOpVisit: true,
        },
      },
      {
        id: 'clinical_history',
        type: 'clinical_history',
        enabled: true,
        label: 'Complaints',
        options: {
          showAllergiesBlank: false,
          showComplaints: true,
          showPastHistoryBlank: false,
          showPastMedsBlank: false,
          showFamilyHistoryBlank: false,
          showInvestigationsBlank: false,
        },
      },
      {
        id: 'diagnosis_plan',
        type: 'diagnosis_plan',
        enabled: true,
        label: 'Diagnosis',
        options: { showProvisionalDiagnosis: true, showAdvicePlan: true },
      },
      {
        id: 'rx_table',
        type: 'rx_table',
        enabled: true,
        label: 'Medicines',
        options: { columns: ['name', 'dose', 'schedule', 'timing', 'days', 'route'] },
      },
      {
        id: 'diet_instructions',
        type: 'diet_instructions',
        enabled: true,
        label: 'Diet',
        options: { showDiet: true, showBlankInstructions: false },
      },
      {
        id: 'signature_footer',
        type: 'signature_footer',
        enabled: true,
        label: 'Signature',
        options: { showStatus: true, showDisclaimer: true },
      },
    ],
  };
}

function normalizeSection(raw, index) {
  const type = String(raw?.type || '').trim();
  if (!SECTION_TYPES.includes(type)) {
    return { error: `Unknown section type: ${type || '(empty)'}` };
  }
  const options = raw.options && typeof raw.options === 'object' ? { ...raw.options } : {};

  if (options.extraFields) {
    options.extraFields = normalizeExtraFields(options.extraFields);
  }
  if (options.labels && typeof options.labels === 'object') {
    const labels = {};
    Object.entries(options.labels).forEach(([k, v]) => {
      labels[String(k).slice(0, 60)] = String(v || '').slice(0, 120);
    });
    options.labels = labels;
  }

  if (type === 'body_diagram') {
    options.image_path = String(options.image_path || '').slice(0, 500);
    options.caption = String(options.caption || '').slice(0, 200);
    options.maxHeight = Math.min(280, Math.max(60, Number(options.maxHeight) || 140));
    options.showNoteLines = options.showNoteLines !== false;
    options.noteLines = Math.min(8, Math.max(0, Number(options.noteLines) || 3));
    options.placement = ['full', 'image_left'].includes(options.placement)
      ? options.placement
      : 'image_left';
  }

  if (type === 'custom_fields') {
    const fields = Array.isArray(options.fields) ? options.fields : [];
    options.fields = normalizeExtraFields(fields);
    options.columns = Math.min(2, Math.max(1, Number(options.columns) || 1));
  }

  if (type === 'vitals_bar') {
    const allowed = ['weight_kg', 'bp', 'pulse_bpm', 'spo2', 'temp_c'];
    if (Array.isArray(options.fields)) {
      options.fields = options.fields.filter((f) => allowed.includes(f));
      if (!options.fields.length) options.fields = [...allowed];
    }
    if (Array.isArray(options.generalExamItems)) {
      options.generalExamItems = options.generalExamItems
        .map((x) => String(x || '').trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 12);
    }
  }

  if (type === 'systemic_exam' && Array.isArray(options.systems)) {
    options.systems = options.systems
      .map((x) => String(x || '').trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 8);
    if (!options.systems.length) options.systems = ['CVS', 'CNS', 'RS', 'Abdomen'];
  }

  if (type === 'rx_table') {
    if (Array.isArray(options.columns)) {
      options.columns = options.columns.filter((c) => RX_TABLE_COLUMNS.includes(c));
      if (!options.columns.length) options.columns = ['name', 'dose', 'schedule', 'days', 'timing'];
    }
    if (options.columnWidths) {
      const widths = normalizeColumnWidths(options.columnWidths);
      if (Object.keys(widths).length) options.columnWidths = widths;
      else delete options.columnWidths;
    }
  }

  const style = normalizeStyle(raw.style, { partial: true });

  return {
    section: {
      id: String(raw.id || `${type}_${index}`).slice(0, 80),
      type,
      enabled: raw.enabled !== false,
      label: String(raw.label || type).slice(0, 120),
      options,
      ...(Object.keys(style).length ? { style } : {}),
    },
  };
}

function newBodyDiagramSection(index = 0) {
  return {
    id: `body_diagram_${Date.now()}_${index}`,
    type: 'body_diagram',
    enabled: true,
    label: 'Body diagram',
    options: {
      image_path: '',
      caption: 'Mark findings on the diagram',
      maxHeight: 140,
      showNoteLines: true,
      noteLines: 3,
      placement: 'image_left',
    },
  };
}

function newCustomFieldsSection(index = 0) {
  return {
    id: `custom_fields_${Date.now()}_${index}`,
    type: 'custom_fields',
    enabled: true,
    label: 'Custom fields',
    options: {
      columns: 1,
      fields: [
        { id: `f_${Date.now()}`, label: 'New field', kind: 'line', lines: 1 },
      ],
    },
  };
}

/** Clinical values captured in Doctor Station against a template layout. */
function normalizeRxForm(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const history = {};
  const histSrc = src.history && typeof src.history === 'object' ? src.history : {};
  ['allergies', 'past_history', 'past_meds', 'family_history', 'investigations'].forEach((k) => {
    if (histSrc[k] != null && String(histSrc[k]).trim()) {
      history[k] = String(histSrc[k]).trim().slice(0, 2000);
    }
  });

  const general_exam = {};
  const geSrc = src.general_exam && typeof src.general_exam === 'object' ? src.general_exam : {};
  Object.entries(geSrc).forEach(([k, v]) => {
    const key = String(k).trim().slice(0, 40);
    if (!key) return;
    if (v === true || v === 'true' || v === 1 || v === '1' || v === 'yes') general_exam[key] = true;
    else if (v === false || v === 'false' || v === 0 || v === '0' || v === 'no') general_exam[key] = false;
  });

  const systemic = {};
  const sysSrc = src.systemic && typeof src.systemic === 'object' ? src.systemic : {};
  Object.entries(sysSrc).forEach(([k, v]) => {
    const key = String(k).trim().slice(0, 40);
    const val = String(v || '').trim().slice(0, 500);
    if (key && val) systemic[key] = val;
  });

  const fields = {};
  const fieldSrc = src.fields && typeof src.fields === 'object' ? src.fields : {};
  Object.entries(fieldSrc).forEach(([k, v]) => {
    const key = String(k).slice(0, 80);
    if (!key) return;
    if (typeof v === 'boolean') {
      fields[key] = v;
    } else if (v != null && String(v).trim()) {
      fields[key] = String(v).trim().slice(0, 2000);
    }
  });

  const diagram_notes = {};
  const dnSrc = src.diagram_notes && typeof src.diagram_notes === 'object' ? src.diagram_notes : {};
  Object.entries(dnSrc).forEach(([k, v]) => {
    const key = String(k).slice(0, 80);
    const val = String(v || '').trim().slice(0, 2000);
    if (key && val) diagram_notes[key] = val;
  });

  const local_findings = String(src.local_findings || '').trim().slice(0, 2000);

  return {
    history,
    general_exam,
    systemic,
    local_findings,
    fields,
    diagram_notes,
  };
}

function hasRxFormContent(form) {
  const f = normalizeRxForm(form);
  if (Object.keys(f.history).length) return true;
  if (Object.keys(f.general_exam).length) return true;
  if (Object.keys(f.systemic).length) return true;
  if (f.local_findings) return true;
  if (Object.keys(f.fields).length) return true;
  if (Object.keys(f.diagram_notes).length) return true;
  return false;
}

function validateLayout(layout) {
  if (!layout || typeof layout !== 'object') {
    return { ok: false, error: 'Layout must be an object.' };
  }
  const version = Number(layout.version) || 1;
  if (version !== 1) {
    return { ok: false, error: 'Unsupported layout version.' };
  }
  if (!Array.isArray(layout.sections) || !layout.sections.length) {
    return { ok: false, error: 'Layout must include at least one section.' };
  }
  const sections = [];
  for (let i = 0; i < layout.sections.length; i += 1) {
    const { section, error } = normalizeSection(layout.sections[i], i);
    if (error) return { ok: false, error };
    sections.push(section);
  }
  const enabled = sections.filter((s) => s.enabled);
  if (!enabled.length) {
    return { ok: false, error: 'At least one section must be enabled.' };
  }

  const page = layout.page && typeof layout.page === 'object' ? layout.page : {};
  const branding = layout.branding && typeof layout.branding === 'object' ? layout.branding : {};
  const margins = page.margins && typeof page.margins === 'object' ? page.margins : {};

  return {
    ok: true,
    layout: {
      version: 1,
      page: {
        title: String(page.title || 'PRESCRIPTION').slice(0, 80),
        accent: String(page.accent || '#0f172a').slice(0, 32),
        margins: {
          top: Number(margins.top) || 36,
          bottom: Number(margins.bottom) || 36,
          left: Number(margins.left) || 36,
          right: Number(margins.right) || 36,
        },
      },
      style: normalizeStyle(layout.style, { partial: false }),
      branding: {
        showLogo: branding.showLogo !== false,
        showTimings: branding.showTimings !== false,
        timingsOverride: String(branding.timingsOverride || '').slice(0, 200),
        showDoctorBlock: branding.showDoctorBlock !== false,
        showLicenseCode: branding.showLicenseCode !== false,
        showQualificationBlank: branding.showQualificationBlank !== false,
        showRegNoBlank: branding.showRegNoBlank !== false,
      },
      letterhead: normalizeLetterhead(layout.letterhead),
      sections,
    },
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A positioned box for the demography/vitals overlay, clamped to the A4 page. */
function normalizeBox(box, fallback) {
  if (!box || typeof box !== 'object') return fallback;
  const x = clampNum(box.x, 0, PAGE_WIDTH_PT, fallback?.x ?? 36);
  const y = clampNum(box.y, 0, PAGE_HEIGHT_PT, fallback?.y ?? 36);
  const width = clampNum(box.width, 20, PAGE_WIDTH_PT - x, fallback?.width ?? 200);
  const height = clampNum(box.height, 14, PAGE_HEIGHT_PT - y, fallback?.height ?? 60);
  return { x, y, width, height };
}

function normalizeLetterhead(letterhead) {
  const lh = letterhead && typeof letterhead === 'object' ? letterhead : {};
  const letterheadId = UUID_RE.test(String(lh.letterheadId || '')) ? String(lh.letterheadId) : null;
  const enabled = Boolean(lh.enabled) && Boolean(letterheadId);
  return {
    enabled,
    letterheadId,
    patientBox: enabled ? normalizeBox(lh.patientBox, { x: 36, y: 170, width: 523, height: 52 }) : null,
    vitalsBar: enabled ? normalizeBox(lh.vitalsBar, { x: 36, y: 230, width: 523, height: 30 }) : null,
  };
}

function slugCode(name) {
  return String(name || 'template')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 60) || 'template';
}

module.exports = {
  SECTION_TYPES,
  FIELD_KINDS,
  FONT_FAMILIES,
  RX_TABLE_COLUMNS,
  DEFAULT_RX_TABLE_WIDTHS,
  DEFAULT_STYLE,
  fontVariant,
  normalizeStyle,
  defaultGopalLayout,
  classicSimpleLayout,
  validateLayout,
  slugCode,
  newBodyDiagramSection,
  newCustomFieldsSection,
  normalizeCustomField,
  normalizeRxForm,
  hasRxFormContent,
  PAGE_WIDTH_PT,
  PAGE_HEIGHT_PT,
  DEFAULT_LETTERHEAD,
  normalizeLetterhead,
};
