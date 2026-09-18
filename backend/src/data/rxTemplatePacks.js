/**
 * Pre-built prescription template "packs" — one per medical specialty.
 * Each pack's layout is built entirely from the existing fixed section-type
 * catalogue in prescriptionTemplateSchema.js (no new renderer code needed).
 * Importing a pack (see routes/prescriptionTemplates.js `POST /packs/:code/import`)
 * copies its layout into a normal, fully-editable tenant `prescription_templates`
 * row — nothing about a pack is read-only once imported.
 */

const { defaultGopalLayout } = require('../services/prescriptionTemplateSchema');

function customFieldsSection(id, label, fields, columns = 1) {
  return {
    id,
    type: 'custom_fields',
    enabled: true,
    label,
    options: {
      columns,
      fields: fields.map((f, i) => ({
        id: `${id}_f${i}`,
        label: f.label,
        kind: f.kind || 'line',
        lines: f.lines || (f.kind === 'lines' ? 2 : 1),
        required: false,
      })),
    },
  };
}

function buildLayout({
  title,
  accent,
  vitalsFields,
  systemicSystems,
  extraSections = [],
  enableBodyDiagram = false,
  bodyDiagramCaption,
}) {
  const base = defaultGopalLayout();
  if (title) base.page.title = title;
  if (accent) base.page.accent = accent;

  if (vitalsFields) {
    const vb = base.sections.find((s) => s.type === 'vitals_bar');
    if (vb) vb.options.fields = vitalsFields;
  }
  if (systemicSystems) {
    const se = base.sections.find((s) => s.type === 'systemic_exam');
    if (se) se.options.systems = systemicSystems;
  }
  if (enableBodyDiagram) {
    const bd = base.sections.find((s) => s.type === 'body_diagram');
    if (bd) {
      bd.enabled = true;
      if (bodyDiagramCaption) bd.options.caption = bodyDiagramCaption;
    }
  }

  const afterIdx = base.sections.findIndex((s) => s.type === 'systemic_exam');
  const insertAt = afterIdx >= 0 ? afterIdx + 1 : base.sections.length;
  base.sections.splice(insertAt, 0, ...extraSections);

  return base;
}

const RX_TEMPLATE_PACKS = [
  {
    specialtyCode: 'general_medicine',
    name: 'General Medicine — OPD',
    description: 'Standard OPD consult with vitals, systemic exam, and diagnosis & plan.',
    layout: buildLayout({
      title: 'PRESCRIPTION',
      extraSections: [
        customFieldsSection('gm_notes', 'Assessment Notes', [
          { label: 'Working Diagnosis', kind: 'lines' },
          { label: 'Advice / Follow-up', kind: 'lines' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'internal_medicine',
    name: 'Internal Medicine — OPD',
    description: 'Comprehensive adult medicine consult with chronic disease review.',
    layout: buildLayout({
      title: 'PRESCRIPTION',
      extraSections: [
        customFieldsSection('im_chronic', 'Chronic Disease Review', [
          { label: 'Known Comorbidities', kind: 'lines' },
          { label: 'Current Long-term Medications', kind: 'lines' },
          { label: 'Last HbA1c / Lipid Profile', kind: 'line' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'pediatrics',
    name: 'Pediatrics — OPD',
    description: 'Growth tracking, immunization status, and feeding history.',
    layout: buildLayout({
      title: 'PAEDIATRIC PRESCRIPTION',
      vitalsFields: ['weight_kg', 'temp_c', 'pulse_bpm', 'spo2'],
      extraSections: [
        customFieldsSection('peds_growth', 'Growth & Immunization', [
          { label: 'Height (cm)' },
          { label: 'Weight-for-age Percentile' },
          { label: 'Immunization Due', kind: 'lines' },
          { label: 'Feeding History', kind: 'lines' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'gynaecology_obstetrics',
    name: 'Gynaecology & Obstetrics — OPD',
    description: 'Obstetric history, LMP/EDD, and ultrasound findings, with a diagram slot.',
    layout: buildLayout({
      title: 'GYNAECOLOGY / OBSTETRICS PRESCRIPTION',
      enableBodyDiagram: true,
      bodyDiagramCaption: 'Pelvic / obstetric findings diagram',
      extraSections: [
        customFieldsSection('gyn_obs', 'Obstetric History', [
          { label: 'LMP' },
          { label: 'EDD' },
          { label: 'Gravida / Para / Living' },
          { label: 'Menstrual History', kind: 'lines' },
          { label: 'USG Findings', kind: 'lines' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'orthopedics',
    name: 'Orthopedics — OPD',
    description: 'Joint exam, range of motion, and X-ray findings with a marking diagram.',
    layout: buildLayout({
      title: 'ORTHOPAEDIC PRESCRIPTION',
      systemicSystems: ['Musculoskeletal', 'Neurovascular'],
      enableBodyDiagram: true,
      bodyDiagramCaption: 'Mark affected joint(s) / site of injury',
      extraSections: [
        customFieldsSection('ortho_joint', 'Joint & Radiology', [
          { label: 'Joint(s) Involved' },
          { label: 'Range of Motion', kind: 'lines' },
          { label: 'X-Ray Findings', kind: 'lines' },
          { label: 'Gait' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'cardiology',
    name: 'Cardiology — OPD',
    description: 'NYHA class, ECG and Echo findings for cardiac follow-up.',
    layout: buildLayout({
      title: 'CARDIOLOGY PRESCRIPTION',
      vitalsFields: ['bp', 'pulse_bpm', 'spo2', 'weight_kg'],
      systemicSystems: ['CVS', 'RS', 'CNS', 'Abdomen'],
      extraSections: [
        customFieldsSection('cardio_assess', 'Cardiac Assessment', [
          { label: 'NYHA Class (I-IV)' },
          { label: 'Chest Pain Character', kind: 'lines' },
          { label: 'ECG Findings', kind: 'lines' },
          { label: 'Echo Findings', kind: 'lines' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'ent',
    name: 'ENT — OPD',
    description: 'Otoscopy, rhinoscopy, throat exam, and hearing test findings.',
    layout: buildLayout({
      title: 'ENT PRESCRIPTION',
      systemicSystems: ['Ear', 'Nose', 'Throat'],
      extraSections: [
        customFieldsSection('ent_exam', 'ENT Exam', [
          { label: 'Otoscopy Findings', kind: 'lines' },
          { label: 'Rhinoscopy Findings', kind: 'lines' },
          { label: 'Throat Examination', kind: 'lines' },
          { label: 'Hearing Test' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'dermatology',
    name: 'Dermatology — OPD',
    description: 'Lesion description, distribution, and duration for skin complaints.',
    layout: buildLayout({
      title: 'DERMATOLOGY PRESCRIPTION',
      enableBodyDiagram: true,
      bodyDiagramCaption: 'Mark site(s) of lesion on body diagram',
      extraSections: [
        customFieldsSection('derm_lesion', 'Lesion Assessment', [
          { label: 'Site / Distribution' },
          { label: 'Morphology / Description', kind: 'lines' },
          { label: 'Duration' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'ophthalmology',
    name: 'Ophthalmology — OPD',
    description: 'Visual acuity, intraocular pressure, and fundus findings for both eyes.',
    layout: buildLayout({
      title: 'OPHTHALMOLOGY PRESCRIPTION',
      extraSections: [
        customFieldsSection('ophtho_exam', 'Ocular Exam', [
          { label: 'Visual Acuity OD' },
          { label: 'Visual Acuity OS' },
          { label: 'IOP OD (mmHg)' },
          { label: 'IOP OS (mmHg)' },
          { label: 'Fundus Findings', kind: 'lines' },
        ], 2),
      ],
    }),
  },
  {
    specialtyCode: 'dental_care',
    name: 'Dental Care — OPD',
    description: 'Tooth/quadrant notes and planned procedure, with a tooth-chart diagram slot.',
    layout: buildLayout({
      title: 'DENTAL PRESCRIPTION',
      enableBodyDiagram: true,
      bodyDiagramCaption: 'Tooth chart — mark quadrant/tooth number',
      extraSections: [
        customFieldsSection('dental_notes', 'Dental Notes', [
          { label: 'Tooth / Quadrant' },
          { label: 'Procedure Planned', kind: 'lines' },
          { label: 'Oral Hygiene Status' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'gastroenterology',
    name: 'Gastroenterology — OPD',
    description: 'GI symptom review and endoscopy/imaging findings.',
    layout: buildLayout({
      title: 'GASTROENTEROLOGY PRESCRIPTION',
      systemicSystems: ['Abdomen', 'CVS', 'RS'],
      extraSections: [
        customFieldsSection('gi_notes', 'GI Assessment', [
          { label: 'Bowel Habit' },
          { label: 'Endoscopy / Imaging Findings', kind: 'lines' },
          { label: 'Dietary Triggers', kind: 'lines' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'diabetology',
    name: 'Diabetology — OPD',
    description: 'Glycemic control tracking and diabetic complication screening.',
    layout: buildLayout({
      title: 'DIABETOLOGY PRESCRIPTION',
      vitalsFields: ['weight_kg', 'bp', 'pulse_bpm'],
      extraSections: [
        customFieldsSection('diab_control', 'Glycemic Control', [
          { label: 'Fasting / PP Blood Sugar' },
          { label: 'Last HbA1c' },
          { label: 'Foot / Fundus Screening', kind: 'lines' },
        ]),
      ],
    }),
  },
  {
    specialtyCode: 'general_surgery',
    name: 'General Surgery — OPD',
    description: 'Pre/post-operative notes and surgical site assessment.',
    layout: buildLayout({
      title: 'GENERAL SURGERY PRESCRIPTION',
      enableBodyDiagram: true,
      bodyDiagramCaption: 'Mark surgical site / wound location',
      extraSections: [
        customFieldsSection('surg_notes', 'Surgical Assessment', [
          { label: 'Procedure / Surgery' },
          { label: 'Wound / Site Findings', kind: 'lines' },
          { label: 'Post-op Instructions', kind: 'lines' },
        ]),
      ],
    }),
  },
];

const RX_TEMPLATE_PACKS_BY_CODE = new Map(RX_TEMPLATE_PACKS.map((p) => [p.specialtyCode, p]));

function getPack(specialtyCode) {
  if (!specialtyCode) return null;
  return RX_TEMPLATE_PACKS_BY_CODE.get(String(specialtyCode)) || null;
}

module.exports = {
  RX_TEMPLATE_PACKS,
  getPack,
};
