/** Derive Doctor Station inputs from a prescription template layout. */

export function emptyRxForm() {
  return {
    history: {},
    general_exam: {},
    systemic: {},
    local_findings: '',
    fields: {},
    diagram_notes: {},
  };
}

export function mergeRxForm(raw) {
  const base = emptyRxForm();
  if (!raw || typeof raw !== 'object') return base;
  return {
    history: { ...base.history, ...(raw.history || {}) },
    general_exam: { ...base.general_exam, ...(raw.general_exam || {}) },
    systemic: { ...base.systemic, ...(raw.systemic || {}) },
    local_findings: raw.local_findings || '',
    fields: { ...base.fields, ...(raw.fields || {}) },
    diagram_notes: { ...base.diagram_notes, ...(raw.diagram_notes || {}) },
  };
}

/**
 * @returns {{
 *   history: Array<{key:string,label:string}>,
 *   generalExam: {label:string, items:string[]}|null,
 *   systemic: {label:string, systems:string[], showLocal:boolean, localLabel:string}|null,
 *   customSections: Array<{id:string,label:string,columns:number,fields:object[]}>,
 *   extras: Array<{sectionLabel:string, fields:object[]}>,
 *   diagrams: Array<{id:string,label:string,caption:string}>,
 *   hasAny: boolean
 * }}
 */
export function deriveTemplateFormSpec(layout) {
  const sections = Array.isArray(layout?.sections) ? layout.sections.filter((s) => s.enabled !== false) : [];
  const history = [];
  let generalExam = null;
  let systemic = null;
  const customSections = [];
  const extras = [];
  const diagrams = [];

  const HISTORY_KEYS = [
    ['showAllergiesBlank', 'allergies', 'Allergies (Drug / Food)'],
    ['showPastHistoryBlank', 'past_history', 'Past medical / surgical history'],
    ['showPastMedsBlank', 'past_meds', 'Past medication'],
    ['showFamilyHistoryBlank', 'family_history', 'Family history'],
    ['showInvestigationsBlank', 'investigations', 'Investigations / lab'],
  ];

  sections.forEach((s) => {
    const opts = s.options || {};
    const labels = opts.labels || {};

    if (s.type === 'clinical_history') {
      HISTORY_KEYS.forEach(([flag, key, fallback]) => {
        if (opts[flag] !== false) {
          history.push({ key, label: labels[key] || fallback });
        }
      });
    }

    if (s.type === 'vitals_bar' && opts.showGeneralExamBlank !== false) {
      generalExam = {
        label: labels.general_exam || 'General examination',
        items: Array.isArray(opts.generalExamItems) && opts.generalExamItems.length
          ? opts.generalExamItems
          : ['Edema', 'Icterus', 'Cyanosis', 'Clubbing', 'Tongue'],
      };
    }

    if (s.type === 'systemic_exam') {
      systemic = {
        label: s.label || 'Systemic examination',
        systems:
          Array.isArray(opts.systems) && opts.systems.length
            ? opts.systems
            : ['CVS', 'CNS', 'RS', 'Abdomen'],
        showLocal: opts.showLocalFindingsBlank !== false,
        localLabel: labels.local_findings || 'Local / examination findings',
      };
    }

    if (s.type === 'custom_fields' && Array.isArray(opts.fields) && opts.fields.length) {
      customSections.push({
        id: s.id,
        label: s.label || 'Additional fields',
        columns: opts.columns === 2 ? 2 : 1,
        fields: opts.fields,
      });
    }

    if (s.type === 'body_diagram' && opts.showNoteLines !== false) {
      diagrams.push({
        id: s.id,
        label: s.label || 'Body diagram',
        caption: opts.caption || '',
      });
    }

    if (Array.isArray(opts.extraFields) && opts.extraFields.length) {
      extras.push({
        sectionLabel: s.label || s.type,
        fields: opts.extraFields,
      });
    }
  });

  const hasAny =
    history.length > 0 ||
    Boolean(generalExam) ||
    Boolean(systemic) ||
    customSections.length > 0 ||
    extras.length > 0 ||
    diagrams.length > 0;

  return { history, generalExam, systemic, customSections, extras, diagrams, hasAny };
}
