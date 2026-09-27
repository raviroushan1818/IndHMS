const PDFDocument = require('pdfkit');
const { pool } = require('../db');
const { getActiveDietOrder } = require('./dietOrders');
const { readStoredFileBuffer } = require('../utils/objectStorage');
const {
  defaultGopalLayout,
  classicSimpleLayout,
  validateLayout,
  normalizeRxForm,
  fontVariant,
  DEFAULT_RX_TABLE_WIDTHS,
} = require('./prescriptionTemplateSchema');
const { getDoctorPrimarySpecialtyCode } = require('./taxonomy');

/**
 * Resolve the effective visual theme for a section: the global layout.style
 * (always fully populated) deep-merged with that section's sparse style
 * override, if any. sectionBarBg falls back to the page accent when neither
 * layer sets it explicitly.
 */
function resolveTheme(ctx, section) {
  const g = ctx.layout.style || {};
  const o = (section && section.style) || {};
  const fontFamily = o.fontFamily || g.fontFamily || 'Helvetica';
  const fontSizes = { ...g.fontSizes, ...o.fontSizes };
  const colors = { ...g.colors, ...o.colors };
  const table = { ...g.table, ...o.table };
  return {
    fontFamily,
    fontSizes,
    lineHeight: o.lineHeight || g.lineHeight || 1,
    colors,
    sectionBarBg: colors.sectionBarBg || ctx.layout.page.accent || '#0f172a',
    borderWidth: o.borderWidth || g.borderWidth || 0.8,
    sectionBarHeight: o.sectionBarHeight || g.sectionBarHeight || 16,
    table: {
      headerHeight: table.headerHeight || 14,
      rowHeight: table.rowHeight || 16,
      zebraEnabled: table.zebraEnabled !== false,
    },
    fontName(bold) {
      return fontVariant(this.fontFamily, bold);
    },
  };
}

/** role -> { sizeKey, colorKey } used by setText() below. */
const TEXT_ROLES = {
  title: { size: 'title', color: 'heading' },
  heading: { size: 'heading', color: 'heading' },
  body: { size: 'body', color: 'body' },
  label: { size: 'label', color: 'heading' },
  small: { size: 'small', color: 'muted' },
  muted: { size: 'body', color: 'muted' },
};

/** Set font/size/color on `doc` for a given role ('title'|'heading'|'body'|'label'|'small'|'muted'). */
function setText(doc, theme, role, { bold = false, color, size } = {}) {
  const spec = TEXT_ROLES[role] || TEXT_ROLES.body;
  const fontSize = size || theme.fontSizes[spec.size] || theme.fontSizes.body || 9;
  const fillColor = color || theme.colors[spec.color] || '#334155';
  doc.font(theme.fontName(bold)).fontSize(fontSize).fillColor(fillColor);
}

function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

function formatSchedule(it) {
  if (it.schedule && typeof it.schedule === 'object') {
    const parts = Object.entries(it.schedule)
      .filter(([, on]) => on)
      .map(([k]) => k);
    if (parts.length) {
      // Prefer compact M-A-E style when morning/afternoon/evening keys
      const map = { Morning: 'M', Afternoon: 'A', Evening: 'E', Night: 'N', Noon: 'N' };
      const compact = parts.map((p) => map[p] || p[0]).join('-');
      if (compact.length <= 7) return compact;
      return parts.join(', ');
    }
  }
  return it.frequency || '—';
}

function formatTiming(it) {
  if (!it.timing) return '—';
  return String(it.timing).replace(/_/g, ' ').toLowerCase();
}

function patientAddress(pt) {
  return [pt.address_line1, pt.address_line2, pt.city, pt.state, pt.pincode].filter(Boolean).join(', ');
}

function ruledLines(doc, ctx, theme, count = 2, width) {
  const w = width || ctx.width;
  doc.strokeColor(theme.colors.ruled || '#cbd5e1').lineWidth(theme.borderWidth || 0.6);
  const gap = 4 * theme.lineHeight;
  for (let i = 0; i < count; i += 1) {
    const y = doc.y + 10 * theme.lineHeight;
    doc.moveTo(ctx.left, y).lineTo(ctx.left + w, y).stroke();
    doc.y = y + gap;
  }
  doc.x = ctx.left;
}

function ensureSpace(doc, ctx, need = 80) {
  if (doc.y + need > doc.page.height - ctx.margins.bottom) {
    doc.addPage();
    doc.x = ctx.left;
    doc.y = ctx.margins.top;
  }
}

function box(doc, x, y, w, h, theme, opts = {}) {
  if (opts.fill) {
    doc.rect(x, y, w, h).fill(opts.fill);
  }
  doc
    .strokeColor(opts.stroke || theme.colors.border || '#94a3b8')
    .lineWidth(opts.lineWidth || theme.borderWidth || 0.8)
    .rect(x, y, w, h)
    .stroke();
}

function renderFieldBlank(doc, left, width, field, value, theme) {
  const kind = field.kind || 'line';
  const label = field.label || 'Field';
  const requiredMark = field.required ? ' *' : '';
  if (kind === 'checkbox') {
    const checked = value === true || value === 'true' || value === 1 || value === 'yes';
    setText(doc, theme, 'body');
    doc.text(`${checked ? '[x]' : '[ ]'}  ${label}${requiredMark}`, left, doc.y, { width });
    doc.y += 4 * theme.lineHeight;
    return;
  }
  setText(doc, theme, 'label', { bold: true });
  doc.text(`${label}${requiredMark}`, left, doc.y, { width });
  const text = value != null && String(value).trim() ? String(value).trim() : '';
  if (text) {
    setText(doc, theme, 'body');
    doc.text(text, left, doc.y, { width });
    doc.y += 4 * theme.lineHeight;
    return;
  }
  const lines = kind === 'lines' ? Math.max(1, Number(field.lines) || 2) : 1;
  ruledLines(doc, { left, width }, theme, lines, width);
}

function renderExtraFields(doc, ctx, fields, formFields, theme) {
  if (!Array.isArray(fields) || !fields.length) return;
  const values = formFields && typeof formFields === 'object' ? formFields : {};
  ensureSpace(doc, ctx, 24 + fields.length * 18);
  fields.forEach((field) => {
    renderFieldBlank(doc, ctx.left, ctx.width, field, values[field.id], theme);
  });
  doc.x = ctx.left;
}

function renderCustomFields(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  const fields = opts.fields || [];
  if (!fields.length) return;
  const formFields = data.form?.fields || {};
  sectionBar(doc, ctx, section.label || 'Additional fields', theme);
  const columns = opts.columns === 2 ? 2 : 1;
  if (columns === 1) {
    renderExtraFields(doc, ctx, fields, formFields, theme);
    return;
  }
  const gap = 10;
  const colW = (ctx.width - gap) / 2;
  const mid = Math.ceil(fields.length / 2);
  const leftFields = fields.slice(0, mid);
  const rightFields = fields.slice(mid);
  let leftY = doc.y;
  let rightY = doc.y;
  leftFields.forEach((field) => {
    doc.y = leftY;
    renderFieldBlank(doc, ctx.left, colW, field, formFields[field.id], theme);
    leftY = doc.y + 4;
  });
  rightFields.forEach((field) => {
    doc.y = rightY;
    renderFieldBlank(doc, ctx.left + colW + gap, colW, field, formFields[field.id], theme);
    rightY = doc.y + 4;
  });
  doc.y = Math.max(leftY, rightY);
  doc.x = ctx.left;
}

function writeOrRuled(doc, x, w, text, blankLines, theme) {
  if (text && String(text).trim()) {
    setText(doc, theme, 'body');
    doc.text(String(text).trim(), x, doc.y, { width: w });
    return;
  }
  ruledLines(doc, { left: x, width: w }, theme, blankLines, w);
}

function sectionBar(doc, ctx, title, theme) {
  ensureSpace(doc, ctx, theme.sectionBarHeight + 12);
  const y = doc.y;
  const h = theme.sectionBarHeight;
  doc.rect(ctx.left, y, ctx.width, h).fill(theme.sectionBarBg);
  setText(doc, theme, 'heading', { bold: true, color: theme.colors.sectionBarText });
  doc.text(String(title || '').toUpperCase(), ctx.left + 6, y + h / 2 - 4.5, { width: ctx.width - 12 });
  doc.y = y + h + 4;
  doc.x = ctx.left;
}

async function loadTemplateLayout(tenantId, templateId, doctorId = null) {
  if (templateId) {
    const row = await pool.query(
      `SELECT id, layout FROM prescription_templates
       WHERE id = $1::uuid AND tenant_id = $2::uuid AND is_active = TRUE`,
      [templateId, tenantId]
    );
    if (row.rows.length) {
      const v = validateLayout(row.rows[0].layout);
      return { templateId: row.rows[0].id, layout: v.ok ? v.layout : defaultGopalLayout() };
    }
  }
  if (doctorId) {
    const specialtyCode = await getDoctorPrimarySpecialtyCode(pool, tenantId, doctorId);
    if (specialtyCode) {
      const bySpecialty = await pool.query(
        `SELECT id, layout FROM prescription_templates
         WHERE tenant_id = $1::uuid AND is_active = TRUE AND specialty_code = $2
         ORDER BY created_at ASC LIMIT 1`,
        [tenantId, specialtyCode]
      );
      if (bySpecialty.rows.length) {
        const v = validateLayout(bySpecialty.rows[0].layout);
        return { templateId: bySpecialty.rows[0].id, layout: v.ok ? v.layout : defaultGopalLayout() };
      }
    }
  }
  const def = await pool.query(
    `SELECT id, layout FROM prescription_templates
     WHERE tenant_id = $1::uuid AND is_default = TRUE AND is_active = TRUE
     LIMIT 1`,
    [tenantId]
  );
  if (def.rows.length) {
    const v = validateLayout(def.rows[0].layout);
    return { templateId: def.rows[0].id, layout: v.ok ? v.layout : defaultGopalLayout() };
  }
  return { templateId: null, layout: classicSimpleLayout() };
}

async function loadPrescriptionBundle(tenantId, prescriptionId) {
  const row = await pool.query(
    `SELECT p.id, p.uhid, p.items, p.clinical_notes, p.status, p.created_at, p.encounter_id, p.template_id,
            p.doctor_id, p.form_values,
            pt.full_name as patient_name, pt.gender, pt.date_of_birth, pt.phone_number, pt.abha_id,
            pt.care_of, pt.address_line1, pt.address_line2, pt.city, pt.state, pt.pincode,
            e.encounter_type, e.chief_complaint, e.clinical_notes as encounter_notes, e.follow_up_at,
            e.rx_form,
            u.full_name as doctor_name,
            t.name as hospital_name, t.code as hospital_code, t.license_number,
            t.config as hospital_config
     FROM prescriptions p
     JOIN patients pt ON pt.uhid = p.uhid
     JOIN encounters e ON e.id = p.encounter_id
     JOIN tenants t ON t.id = p.tenant_id
     LEFT JOIN users u ON u.id = p.doctor_id
     WHERE p.id = $1 AND p.tenant_id = $2`,
    [prescriptionId, tenantId]
  );
  if (!row.rows.length) return null;
  const rx = row.rows[0];

  const [complaintsRes, diagnosesRes, dietOrder, vitalsRes] = await Promise.all([
    pool.query(
      `SELECT code, text FROM encounter_complaints
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`,
      [rx.encounter_id, tenantId]
    ),
    pool.query(
      `SELECT code, label, is_primary FROM encounter_diagnoses
       WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order, is_primary DESC`,
      [rx.encounter_id, tenantId]
    ),
    getActiveDietOrder(tenantId, rx.encounter_id),
    pool.query(
      `SELECT weight_kg, temp_c, pulse_bpm, bp_systolic, bp_diastolic, spo2
       FROM visit_vitals WHERE encounter_id = $1 AND tenant_id = $2`,
      [rx.encounter_id, tenantId]
    ),
  ]);

  const form = normalizeRxForm(rx.form_values && Object.keys(rx.form_values || {}).length ? rx.form_values : rx.rx_form);

  return {
    rx,
    items: Array.isArray(rx.items) ? rx.items : [],
    complaints: complaintsRes.rows,
    diagnoses: diagnosesRes.rows,
    dietOrder,
    vitals: vitalsRes.rows[0] || null,
    form,
  };
}

function sampleBundle(tenantRow) {
  return {
    rx: {
      id: '00000000-0000-0000-0000-000000000001',
      uhid: 'DEMO-2026-00001',
      patient_name: 'Sample Patient',
      gender: 'Male',
      date_of_birth: '1990-01-15',
      phone_number: '9876543210',
      care_of: 'Guardian Name',
      address_line1: '12 Sample Street',
      city: 'Pune',
      state: 'Maharashtra',
      pincode: '411001',
      doctor_name: 'Demo Doctor',
      encounter_type: 'OPD',
      created_at: new Date().toISOString(),
      clinical_notes: 'Advice as discussed. Review SOS.',
      encounter_notes: '',
      chief_complaint: 'Fever',
      status: 'PENDING_DISPENSE',
      follow_up_at: null,
      hospital_name: tenantRow?.name || 'Hospital',
      hospital_code: tenantRow?.code || 'HOSP',
      license_number: tenantRow?.license_number || '',
      hospital_config: tenantRow?.config || {},
      abha_id: '',
    },
    items: [
      {
        name: 'Paracetamol',
        formLabel: 'Tab',
        dose: '500',
        doseUnit: 'mg',
        schedule: { Morning: true, Evening: true },
        timing: 'AFTER_FOOD',
        days: 3,
        quantity: 6,
        route: 'Oral',
      },
    ],
    complaints: [{ text: 'Fever with body ache' }],
    diagnoses: [{ code: 'R50.9', label: 'Fever, unspecified', is_primary: true }],
    dietOrder: null,
    vitals: {
      weight_kg: 68,
      temp_c: 37.2,
      pulse_bpm: 78,
      bp_systolic: 120,
      bp_diastolic: 80,
      spo2: 98,
    },
    form: normalizeRxForm({
      history: {
        allergies: 'NKDA',
        past_history: 'Hypertension — on treatment',
        past_meds: 'Amlodipine 5 mg OD',
        family_history: 'Father — DM',
        investigations: 'CBC, RBS advised',
      },
      general_exam: { Edema: false, Icterus: false, Cyanosis: false, Clubbing: false, Tongue: true },
      systemic: { CVS: 'S1S2 normal', CNS: 'NAD', RS: 'Clear', Abdomen: 'Soft, non-tender' },
      local_findings: 'No focal findings',
      fields: {},
    }),
  };
}

function renderHeader(doc, ctx, section, data) {
  const { rx } = data;
  const cfg = rx.hospital_config || {};
  const branding = ctx.layout.branding || {};
  const theme = resolveTheme(ctx, section);
  const leftW = branding.showDoctorBlock ? ctx.width * 0.58 : ctx.width;
  const startY = doc.y;

  if (branding.showLogo && ctx.logoBuffer) {
    try {
      doc.image(ctx.logoBuffer, ctx.left, startY, { height: 36, fit: [48, 36] });
    } catch {
      /* ignore bad image */
    }
  }

  const textX = branding.showLogo && ctx.logoBuffer ? ctx.left + 56 : ctx.left;
  setText(doc, theme, 'title', { bold: true, size: theme.fontSizes.title + 3 });
  doc.text(rx.hospital_name || 'Hospital', textX, startY, { width: leftW - (textX - ctx.left) });
  setText(doc, theme, 'small');
  doc.text(cfg.address || 'India', textX, doc.y, { width: leftW - (textX - ctx.left) });
  if (cfg.phone) {
    doc.text(`Phone: ${cfg.phone}`, textX, doc.y, { width: leftW - (textX - ctx.left) });
  }
  if (branding.showTimings) {
    const timings =
      branding.timingsOverride ||
      cfg.consultation_timings ||
      'Consultation Timings: as per hospital schedule';
    doc.text(timings, textX, doc.y, { width: leftW - (textX - ctx.left) });
  }
  if (branding.showLicenseCode) {
    doc.text(`License: ${rx.license_number || '—'}  ·  Code: ${rx.hospital_code || '—'}`, textX, doc.y, {
      width: leftW - (textX - ctx.left),
    });
  }

  const leftBottom = doc.y;

  if (branding.showDoctorBlock) {
    const rx_col = ctx.left + leftW + 8;
    const rw = ctx.width - leftW - 8;
    setText(doc, theme, 'body', { bold: true, size: theme.fontSizes.body + 2 });
    doc.text(`Dr. ${rx.doctor_name || '—'}`, rx_col, startY, { width: rw, align: 'right' });
    if (branding.showQualificationBlank) {
      setText(doc, theme, 'muted');
      doc.text('____________________________', rx_col, doc.y, { width: rw, align: 'right' });
      doc.text('Qualification', rx_col, doc.y, { width: rw, align: 'right' });
    }
    if (branding.showRegNoBlank) {
      setText(doc, theme, 'muted');
      doc.text('Reg. No. _______________', rx_col, doc.y, { width: rw, align: 'right' });
    }
  }

  doc.y = Math.max(leftBottom, doc.y) + 6;
  doc
    .strokeColor(theme.sectionBarBg)
    .lineWidth(theme.borderWidth * 2)
    .moveTo(ctx.left, doc.y)
    .lineTo(ctx.left + ctx.width, doc.y)
    .stroke();
  doc.y += 6;
  setText(doc, theme, 'title', { bold: true });
  doc.text(ctx.layout.page.title || 'PRESCRIPTION', ctx.left, doc.y, {
    width: ctx.width,
    align: 'center',
  });
  doc.y += 8;
  doc.x = ctx.left;
}

function renderPatientBox(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  const { rx } = data;
  const age = ageFromDob(rx.date_of_birth);
  const dateStr = new Date(rx.created_at).toLocaleDateString('en-IN', { dateStyle: 'medium' });

  const abs = ctx.letterheadActive ? ctx.layout.letterhead?.patientBox : null;
  const left = abs ? abs.x : ctx.left;
  const width = abs ? abs.width : ctx.width;
  const boxH = abs ? abs.height : opts.showPhotoPlaceholder ? 62 : 52;
  if (!abs) ensureSpace(doc, ctx, boxH + 10);
  const y0 = abs ? abs.y : doc.y;
  const photoW = opts.showPhotoPlaceholder ? 48 : 0;
  const innerW = width - photoW - (photoW ? 8 : 0);
  box(doc, left, y0, width, boxH, theme);

  setText(doc, theme, 'label', { bold: true });
  doc.text(`Name: ${rx.patient_name}`, left + 6, y0 + 6, { width: innerW * 0.55 });
  setText(doc, theme, 'small');
  doc.text(
    opts.showOpVisit !== false
      ? `OP / Rx: ${String(rx.id).slice(0, 8).toUpperCase()}    Date: ${dateStr}`
      : `Date: ${dateStr}`,
    left + innerW * 0.55,
    y0 + 6,
    { width: innerW * 0.45 }
  );

  doc.text(
    `Age / Gender: ${age != null ? `${age} Yr` : '—'} / ${rx.gender || '—'}`,
    left + 6,
    y0 + 22,
    { width: innerW * 0.45 }
  );
  if (opts.showCareOf !== false) {
    doc.text(`C/o: ${rx.care_of || '_______________'}`, left + innerW * 0.45, y0 + 22, {
      width: innerW * 0.55,
    });
  }

  doc.text(`UHID: ${rx.uhid}`, left + 6, y0 + 36, { width: innerW * 0.4 });
  if (opts.showAddress !== false) {
    const addr = patientAddress(rx) || '________________________________';
    doc.text(`Address: ${addr}`, left + innerW * 0.4, y0 + 36, { width: innerW * 0.6 });
  }

  if (opts.showPhotoPlaceholder) {
    box(doc, left + width - photoW - 6, y0 + 6, photoW, boxH - 12, theme);
    setText(doc, theme, 'small');
    doc.text('Photo', left + width - photoW - 6, y0 + boxH / 2 - 4, {
      width: photoW,
      align: 'center',
    });
  }

  if (abs) {
    // Fixed box carved out of the letterhead — content below resumes
    // flowing from its bottom edge, extra fields are skipped (no room
    // was reserved for them in the positioned layout).
    doc.y = abs.y + abs.height;
    doc.x = ctx.left;
    return;
  }
  doc.y = y0 + boxH + 8;
  doc.x = ctx.left;
  renderExtraFields(doc, ctx, opts.extraFields, data.form?.fields, theme);
}

function renderVitalsBar(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  const abs = ctx.letterheadActive ? ctx.layout.letterhead?.vitalsBar : null;
  if (!abs) sectionBar(doc, ctx, section.label || 'Vitals', theme);
  const left = abs ? abs.x : ctx.left;
  const width = abs ? abs.width : ctx.width;
  const fields = opts.fields || ['weight_kg', 'bp', 'pulse_bpm', 'spo2', 'temp_c'];
  const v = data.vitals || {};
  const values = {
    weight_kg: v.weight_kg != null ? `${v.weight_kg}` : '____',
    bp:
      v.bp_systolic != null || v.bp_diastolic != null
        ? `${v.bp_systolic || '—'}/${v.bp_diastolic || '—'}`
        : '____/____',
    pulse_bpm: v.pulse_bpm != null ? `${v.pulse_bpm}` : '____',
    spo2: v.spo2 != null ? `${v.spo2}` : '____',
    temp_c: v.temp_c != null ? `${v.temp_c}` : '____',
  };
  const defaultLabels = {
    weight_kg: 'WT',
    bp: 'BP',
    pulse_bpm: 'Pulse',
    spo2: 'SpO₂',
    temp_c: 'Temp',
  };
  const labels = { ...defaultLabels, ...(opts.labels || {}) };
  const cellW = width / Math.max(fields.length, 1);
  const y = abs ? abs.y : doc.y;
  fields.forEach((f, i) => {
    const x = left + i * cellW;
    setText(doc, theme, 'label', { bold: true });
    doc.text(labels[f] || f, x + 2, y, { width: cellW - 4 });
    setText(doc, theme, 'body');
    doc.text(values[f] || '____', x + 2, y + 12, { width: cellW - 4 });
  });

  if (abs) {
    // Fixed box — skip the optional general-exam/extra-fields overflow
    // below, since no extra room was reserved for it in the positioned
    // layout, and resume normal flowing content from the box's bottom edge.
    doc.y = abs.y + abs.height;
    doc.x = ctx.left;
    return;
  }
  doc.y = y + 30;

  if (opts.showGeneralExamBlank) {
    const items = opts.generalExamItems || ['Edema', 'Icterus', 'Cyanosis', 'Clubbing', 'Tongue'];
    const examLabel = (opts.labels && opts.labels.general_exam) || 'General exam:';
    const ge = data.form?.general_exam || {};
    setText(doc, theme, 'label', { bold: true });
    doc.text(examLabel, ctx.left, doc.y);
    setText(doc, theme, 'muted', { size: theme.fontSizes.label });
    doc.text(
      items
        .map((i) => {
          const state = ge[i];
          const mark = state === true ? '[x]' : state === false ? '[ ]' : '[ ]';
          return `${i} ${mark}`;
        })
        .join('    '),
      ctx.left + 72,
      doc.y - 10,
      { width: ctx.width - 72 }
    );
    doc.y += 6;
  }
  renderExtraFields(doc, ctx, opts.extraFields, data.form?.fields, theme);
  doc.x = ctx.left;
}

function renderClinicalHistory(doc, ctx, section, data) {
  const opts = section.options || {};
  const labels = opts.labels || {};
  const hist = data.form?.history || {};
  const theme = resolveTheme(ctx, section);
  sectionBar(doc, ctx, section.label || 'Clinical history', theme);
  ensureSpace(doc, ctx, 90);
  const colW = (ctx.width - 10) / 2;
  const y0 = doc.y;
  let leftY = y0;
  let rightY = y0;

  const writeBlock = (x, yStart, title, bodyFn) => {
    setText(doc, theme, 'label', { bold: true });
    doc.text(title, x, yStart, { width: colW });
    let y = doc.y + 2;
    doc.y = y;
    doc.x = x;
    bodyFn(x, colW);
    return doc.y + 6;
  };

  if (opts.showAllergiesBlank !== false) {
    leftY = writeBlock(
      ctx.left,
      leftY,
      labels.allergies || 'ALLERGIES (Drug / Food) *',
      (x, w) => writeOrRuled(doc, x, w, hist.allergies, 2, theme)
    );
  }
  if (opts.showComplaints !== false) {
    leftY = writeBlock(ctx.left, leftY, labels.complaints || 'CHIEF COMPLAINTS', (x, w) => {
      const text =
        data.complaints.map((c) => c.text).filter(Boolean).join('; ') ||
        data.rx.chief_complaint ||
        '';
      writeOrRuled(doc, x, w, text, 3, theme);
    });
  }

  if (opts.showPastHistoryBlank !== false) {
    rightY = writeBlock(
      ctx.left + colW + 10,
      rightY,
      labels.past_history || 'PAST MEDICAL / SURGICAL HISTORY',
      (x, w) => writeOrRuled(doc, x, w, hist.past_history, 2, theme)
    );
  }
  if (opts.showPastMedsBlank !== false) {
    rightY = writeBlock(
      ctx.left + colW + 10,
      rightY,
      labels.past_meds || 'PAST MEDICATION',
      (x, w) => writeOrRuled(doc, x, w, hist.past_meds, 2, theme)
    );
  }
  if (opts.showFamilyHistoryBlank !== false) {
    rightY = writeBlock(
      ctx.left + colW + 10,
      rightY,
      labels.family_history || 'FAMILY HISTORY',
      (x, w) => writeOrRuled(doc, x, w, hist.family_history, 1, theme)
    );
  }
  if (opts.showInvestigationsBlank !== false) {
    rightY = writeBlock(
      ctx.left + colW + 10,
      rightY,
      labels.investigations || 'INVESTIGATIONS / LAB',
      (x, w) => writeOrRuled(doc, x, w, hist.investigations, 2, theme)
    );
  }

  doc.y = Math.max(leftY, rightY) + 4;
  doc.x = ctx.left;
  renderExtraFields(doc, ctx, opts.extraFields, data.form?.fields, theme);
}

function renderSystemicExam(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  const systemic = data.form?.systemic || {};
  sectionBar(doc, ctx, section.label || 'Systemic examination', theme);
  const systems = opts.systems || ['CVS', 'CNS', 'RS', 'Abdomen'];
  const cellW = ctx.width / Math.max(systems.length, 1);
  ensureSpace(doc, ctx, 50);
  const y = doc.y;
  systems.forEach((sys, i) => {
    const x = ctx.left + i * cellW;
    const val = systemic[sys] || '';
    setText(doc, theme, 'body', { bold: true, size: theme.fontSizes.body + 1 });
    doc.text(sys, x + 4, y, { width: cellW - 8 });
    if (val) {
      setText(doc, theme, 'body');
      doc.text(val, x + 4, y + 14, { width: cellW - 8, height: 28 });
    } else {
      doc.strokeColor(theme.colors.ruled).lineWidth(theme.borderWidth);
      doc.moveTo(x + 4, y + 22).lineTo(x + cellW - 8, y + 22).stroke();
      doc.moveTo(x + 4, y + 34).lineTo(x + cellW - 8, y + 34).stroke();
    }
  });
  doc.y = y + 44;
  if (opts.showLocalFindingsBlank !== false) {
    const localLabel = (opts.labels && opts.labels.local_findings) || 'Local / Examination Findings';
    setText(doc, theme, 'label', { bold: true });
    doc.text(localLabel, ctx.left, doc.y);
    writeOrRuled(doc, ctx.left, ctx.width, data.form?.local_findings, 2, theme);
  }
  renderExtraFields(doc, ctx, opts.extraFields, data.form?.fields, theme);
}

function renderDiagnosisPlan(doc, ctx, section, data) {
  const opts = section.options || {};
  const labels = opts.labels || {};
  const theme = resolveTheme(ctx, section);
  sectionBar(doc, ctx, section.label || 'Diagnosis & plan', theme);
  ensureSpace(doc, ctx, 70);
  const colW = (ctx.width - 10) / 2;
  const y0 = doc.y;
  box(doc, ctx.left, y0, colW, 56, theme);
  box(doc, ctx.left + colW + 10, y0, colW, 56, theme);

  if (opts.showProvisionalDiagnosis !== false) {
    setText(doc, theme, 'label', { bold: true });
    doc.text(labels.diagnosis || 'PROVISIONAL DIAGNOSIS', ctx.left + 4, y0 + 4, { width: colW - 8 });
    const dx = data.diagnoses || [];
    if (dx.length) {
      setText(doc, theme, 'body');
      doc.text(
        dx.map((d) => `${d.code} — ${d.label}${d.is_primary ? ' (P)' : ''}`).join('\n'),
        ctx.left + 4,
        y0 + 16,
        { width: colW - 8, height: 36 }
      );
    } else {
      doc.y = y0 + 18;
      ruledLines(doc, { left: ctx.left + 4, width: colW - 8 }, theme, 2);
    }
  }

  if (opts.showAdvicePlan !== false) {
    setText(doc, theme, 'label', { bold: true });
    doc.text(labels.advice || 'CASE REF / ADVICE / PLAN', ctx.left + colW + 14, y0 + 4, {
      width: colW - 8,
    });
    const notes = data.rx.clinical_notes || data.rx.encounter_notes || '';
    if (notes) {
      setText(doc, theme, 'body');
      doc.text(notes, ctx.left + colW + 14, y0 + 16, { width: colW - 8, height: 36 });
    } else {
      doc.y = y0 + 18;
      ruledLines(doc, { left: ctx.left + colW + 14, width: colW - 8 }, theme, 2);
    }
  }

  doc.y = y0 + 64;
  doc.x = ctx.left;
  renderExtraFields(doc, ctx, opts.extraFields, data.form?.fields, theme);
}

function renderRxTable(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  sectionBar(doc, ctx, section.label || 'Rx MEDICINE', theme);
  const colKeys = opts.columns || ['name', 'dose', 'schedule', 'days', 'timing'];
  const labels = {
    name: 'Medicine',
    dose: 'Dose / Form',
    schedule: 'M-A-E',
    days: 'Days',
    timing: 'Timing',
    route: 'Route',
    qty: 'Qty',
  };
  const widths = { ...DEFAULT_RX_TABLE_WIDTHS, ...(opts.columnWidths || {}) };
  let sum = colKeys.reduce((a, k) => a + (widths[k] || 12), 0);
  const cols = colKeys.map((k) => ({
    key: k,
    label: labels[k] || k,
    w: ((widths[k] || 12) / sum) * ctx.width,
  }));

  const headerH = theme.table.headerHeight;
  const rowH = theme.table.rowHeight;

  ensureSpace(doc, ctx, headerH + 26);
  let x = ctx.left;
  const headerY = doc.y;
  doc.rect(ctx.left, headerY, ctx.width, headerH).fill(theme.sectionBarBg);
  setText(doc, theme, 'label', { bold: true, color: theme.colors.sectionBarText });
  cols.forEach((c) => {
    doc.text(c.label, x + 2, headerY + headerH / 2 - 4, { width: c.w - 4 });
    x += c.w;
  });
  doc.y = headerY + headerH + 2;

  const items = data.items || [];
  if (!items.length) {
    ruledLines(doc, ctx, theme, 4);
    return;
  }

  items.forEach((it, idx) => {
    ensureSpace(doc, ctx, rowH + 6);
    const y = doc.y;
    if (theme.table.zebraEnabled && idx % 2 === 1) {
      doc.rect(ctx.left, y, ctx.width, rowH).fill(theme.colors.zebra);
    }
    const formLabel = it.formLabel || it.form || '';
    const doseText = [it.dose, it.doseUnit].filter(Boolean).join(' ');
    const formDose = [formLabel, doseText].filter(Boolean).join(' · ') || '—';
    const days = it.days != null && it.days !== '' ? it.days : it.defaultDays;
    const values = {
      name: `${idx + 1}. ${it.name || 'Item'}`,
      dose: formDose,
      schedule: formatSchedule(it),
      days: days != null ? String(days) : '—',
      timing: formatTiming(it),
      route: it.route || '—',
      qty: String(it.quantity || it.qty || '—'),
    };
    let cx = ctx.left;
    setText(doc, theme, 'label');
    cols.forEach((c) => {
      doc.text(values[c.key] || '—', cx + 2, y + rowH / 2 - 4, { width: c.w - 4 });
      cx += c.w;
    });
    doc.y = y + rowH;
  });
  doc.x = ctx.left;
  doc.y += 4;
}

function renderDietInstructions(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  sectionBar(doc, ctx, section.label || 'Diet & instructions', theme);
  if (opts.showDiet !== false && data.dietOrder) {
    const d = data.dietOrder;
    setText(doc, theme, 'body');
    doc.text(
      `${d.diet_name}${d.diet_code ? ` (${d.diet_code})` : ''}${d.notes ? ` — ${d.notes}` : ''}`,
      ctx.left,
      doc.y,
      { width: ctx.width }
    );
  } else if (opts.showBlankInstructions !== false) {
    ruledLines(doc, ctx, theme, 3);
  }
  if (data.rx.follow_up_at) {
    setText(doc, theme, 'label');
    doc.text(
      `Follow-up: ${new Date(data.rx.follow_up_at).toLocaleDateString('en-IN', { dateStyle: 'medium' })}`,
      ctx.left,
      doc.y + 4,
      { width: ctx.width }
    );
  }
  doc.x = ctx.left;
  doc.y += 6;
}

function renderSignatureFooter(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  ensureSpace(doc, ctx, 70);
  doc.y += 10;
  const sigX = ctx.left + ctx.width - 200;
  setText(doc, theme, 'body', { size: theme.fontSizes.body + 1 });
  doc.text('______________________________', sigX, doc.y, { width: 200, align: 'center' });
  doc.text(`Dr. ${data.rx.doctor_name || 'Treating Physician'}`, sigX, doc.y, {
    width: 200,
    align: 'center',
  });
  setText(doc, theme, 'muted');
  doc.text("Doctor's signature", sigX, doc.y, {
    width: 200,
    align: 'center',
  });

  if (opts.showStatus !== false) {
    setText(doc, theme, 'muted');
    doc.text(`Status: ${data.rx.status || '—'}`, ctx.left, doc.y - 28, { width: 160 });
  }

  if (opts.showDisclaimer !== false) {
    doc.y += 12;
    doc
      .strokeColor(theme.colors.divider)
      .lineWidth(theme.borderWidth)
      .moveTo(ctx.left, doc.y)
      .lineTo(ctx.left + ctx.width, doc.y)
      .stroke();
    doc.y += 6;
    setText(doc, theme, 'small');
    doc.text(
      'Generated by IndHMS · For hospital / patient record · Not for medico-legal use without signed original.',
      ctx.left,
      doc.y,
      { width: ctx.width, align: 'center' }
    );
  }
}

async function renderBodyDiagram(doc, ctx, section, data) {
  const opts = section.options || {};
  const theme = resolveTheme(ctx, section);
  sectionBar(doc, ctx, section.label || 'Body diagram', theme);

  const maxH = Math.min(280, Math.max(60, Number(opts.maxHeight) || 140));
  const caption = String(opts.caption || '').trim();
  const imagePath = String(opts.image_path || '').trim();
  const buf = imagePath ? ctx.diagramBuffers?.[imagePath] : null;
  const placement = opts.placement === 'full' ? 'full' : 'image_left';
  const showNotes = opts.showNoteLines !== false;
  const noteLines = Math.min(8, Math.max(0, Number(opts.noteLines) || 3));
  const noteText =
    (data.form?.diagram_notes && (data.form.diagram_notes[section.id] || data.form.diagram_notes[imagePath])) ||
    '';

  const writeNotes = (left, width, yStart) => {
    setText(doc, theme, 'label', { bold: true });
    doc.text('Findings / notes', left, yStart);
    doc.y = yStart + 14;
    writeOrRuled(doc, left, width, noteText, Math.max(noteLines, 2), theme);
  };

  ensureSpace(doc, ctx, maxH + 40);

  if (caption) {
    setText(doc, theme, 'small');
    doc.text(caption, ctx.left, doc.y, { width: ctx.width });
    doc.y += 4;
  }

  const startY = doc.y;

  if (!buf) {
    const phH = Math.min(maxH, 100);
    box(doc, ctx.left, startY, ctx.width * (placement === 'image_left' ? 0.45 : 1), phH, theme);
    setText(doc, theme, 'small');
    doc.text('Upload a body / anatomy diagram in the template composer', ctx.left + 8, startY + phH / 2 - 6, {
      width: ctx.width * (placement === 'image_left' ? 0.45 : 1) - 16,
      align: 'center',
    });
    if (showNotes && placement === 'image_left') {
      writeNotes(ctx.left + ctx.width * 0.48, ctx.width * 0.52, startY);
      doc.y = Math.max(doc.y, startY + phH) + 8;
    } else {
      doc.y = startY + phH + 6;
      if (showNotes) writeOrRuled(doc, ctx.left, ctx.width, noteText, noteLines, theme);
    }
    doc.x = ctx.left;
    return;
  }

  try {
    if (placement === 'full') {
      doc.image(buf, ctx.left, startY, {
        fit: [ctx.width, maxH],
        align: 'center',
        valign: 'center',
      });
      doc.y = startY + maxH + 6;
      if (showNotes) writeOrRuled(doc, ctx.left, ctx.width, noteText, noteLines, theme);
    } else {
      const imgW = ctx.width * 0.46;
      const noteX = ctx.left + ctx.width * 0.5;
      const noteW = ctx.width * 0.5;
      doc.image(buf, ctx.left, startY, {
        fit: [imgW, maxH],
        align: 'left',
        valign: 'top',
      });
      if (showNotes) writeNotes(noteX, noteW, startY);
      doc.y = Math.max(doc.y, startY + maxH) + 8;
    }
  } catch {
    setText(doc, theme, 'small', { color: '#b42318' });
    doc.text('Diagram image could not be rendered.', ctx.left, startY);
    doc.y = startY + 20;
  }
  doc.x = ctx.left;
}

const RENDERERS = {
  header: renderHeader,
  patient_box: renderPatientBox,
  vitals_bar: renderVitalsBar,
  clinical_history: renderClinicalHistory,
  systemic_exam: renderSystemicExam,
  body_diagram: renderBodyDiagram,
  custom_fields: renderCustomFields,
  diagnosis_plan: renderDiagnosisPlan,
  rx_table: renderRxTable,
  diet_instructions: renderDietInstructions,
  signature_footer: renderSignatureFooter,
};

async function renderPdfFromLayout(layout, data) {
  const margins = layout.page.margins || { top: 36, bottom: 36, left: 36, right: 36 };
  const doc = new PDFDocument({
    size: 'A4',
    margins: {
      top: margins.top,
      bottom: margins.bottom,
      left: margins.left,
      right: margins.right,
    },
  });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });

  let logoBuffer = null;
  const logoPath = data.rx.hospital_config?.logo_path;
  if (layout.branding?.showLogo && logoPath) {
    try {
      logoBuffer = await readStoredFileBuffer(logoPath);
    } catch {
      logoBuffer = null;
    }
  }

  let letterheadBuffer = null;
  if (layout.letterhead?.enabled && layout.letterhead?.letterheadId) {
    try {
      const row = await pool.query(
        `SELECT image_path FROM prescription_letterheads WHERE id = $1 AND is_active = TRUE`,
        [layout.letterhead.letterheadId]
      );
      if (row.rows.length) {
        letterheadBuffer = await readStoredFileBuffer(row.rows[0].image_path);
      }
    } catch {
      letterheadBuffer = null;
    }
  }
  const letterheadActive = Boolean(letterheadBuffer);

  const diagramBuffers = {};
  for (const section of layout.sections || []) {
    if (section.type !== 'body_diagram' || !section.enabled) continue;
    const p = String(section.options?.image_path || '').trim();
    if (!p || diagramBuffers[p]) continue;
    try {
      const buf = await readStoredFileBuffer(p);
      if (buf) diagramBuffers[p] = buf;
    } catch {
      /* skip missing diagram */
    }
  }

  const ctx = {
    left: margins.left,
    width: doc.page.width - margins.left - margins.right,
    margins,
    layout,
    logoBuffer,
    diagramBuffers,
    letterheadActive,
  };

  if (letterheadActive) {
    // Full-bleed background first — everything else draws on top of it.
    doc.image(letterheadBuffer, 0, 0, { width: doc.page.width, height: doc.page.height });
  }

  doc.x = ctx.left;
  doc.y = margins.top;

  for (const section of layout.sections) {
    if (!section.enabled) continue;
    // The letterhead paper already carries the hospital header — printing
    // our own header block on top of it would collide visually.
    if (letterheadActive && section.type === 'header') continue;
    const fn = RENDERERS[section.type];
    if (!fn) continue;
    ensureSpace(doc, ctx, 40);
    await fn(doc, ctx, section, data);
  }

  doc.end();
  return done;
}

async function buildPrescriptionPdf(tenantId, prescriptionId, options = {}) {
  const bundle = await loadPrescriptionBundle(tenantId, prescriptionId);
  if (!bundle) return null;

  const preferredTemplateId = options.templateId || bundle.rx.template_id || null;
  const { templateId, layout } = await loadTemplateLayout(tenantId, preferredTemplateId, bundle.rx.doctor_id);
  const buffer = await renderPdfFromLayout(layout, bundle);
  return { buffer, uhid: bundle.rx.uhid, templateId };
}

async function buildPreviewPdf(tenantId, layoutInput, options = {}) {
  const v = validateLayout(layoutInput);
  if (!v.ok) {
    const err = new Error(v.error);
    err.status = 400;
    throw err;
  }
  let data;
  if (options.encounterId) {
    const enc = await pool.query(
      `SELECT e.id, e.uhid, e.encounter_type, e.chief_complaint, e.clinical_notes, e.follow_up_at, e.rx_form,
              p.full_name as patient_name, p.gender, p.date_of_birth, p.phone_number, p.abha_id,
              p.care_of, p.address_line1, p.address_line2, p.city, p.state, p.pincode,
              u.full_name as doctor_name,
              t.name as hospital_name, t.code as hospital_code, t.license_number, t.config as hospital_config
       FROM encounters e
       JOIN patients p ON p.uhid = e.uhid
       JOIN tenants t ON t.id = e.tenant_id
       LEFT JOIN users u ON u.id = e.primary_doctor_id
       WHERE e.id = $1 AND e.tenant_id = $2`,
      [options.encounterId, tenantId]
    );
    if (!enc.rows.length) {
      const err = new Error('Encounter not found for preview.');
      err.status = 404;
      throw err;
    }
    const rx = {
      ...enc.rows[0],
      id: 'preview',
      created_at: new Date().toISOString(),
      clinical_notes: enc.rows[0].clinical_notes,
      encounter_notes: '',
      status: 'PREVIEW',
      items: [],
    };
    const [complaints, diagnoses, vitals, dietOrder] = await Promise.all([
      pool.query(
        `SELECT code, text FROM encounter_complaints WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`,
        [options.encounterId, tenantId]
      ),
      pool.query(
        `SELECT code, label, is_primary FROM encounter_diagnoses WHERE encounter_id = $1 AND tenant_id = $2 ORDER BY sort_order`,
        [options.encounterId, tenantId]
      ),
      pool.query(
        `SELECT * FROM visit_vitals WHERE encounter_id = $1 AND tenant_id = $2`,
        [options.encounterId, tenantId]
      ),
      getActiveDietOrder(tenantId, options.encounterId),
    ]);
    data = {
      rx,
      items: options.items || [],
      complaints: complaints.rows,
      diagnoses: diagnoses.rows,
      vitals: vitals.rows[0] || null,
      dietOrder,
      form: normalizeRxForm(enc.rows[0].rx_form),
    };
  } else {
    const t = await pool.query(
      `SELECT name, code, license_number, config FROM tenants WHERE id = $1`,
      [tenantId]
    );
    data = sampleBundle(t.rows[0]);
  }

  const buffer = await renderPdfFromLayout(v.layout, data);
  return { buffer };
}

module.exports = {
  buildPrescriptionPdf,
  buildPreviewPdf,
  loadTemplateLayout,
  defaultGopalLayout,
  classicSimpleLayout,
};
