/**
 * Smart medicine line: "para 650 1-0-1 af 5d" → structured prescription item.
 * Pure parsing here; drug lookup is done by the caller with the leftover query.
 */
const {
  FREQUENCY_ALIASES,
  TIMING_ALIASES,
  frequencyByCode,
  dosesPerDay,
} = require('../data/rxConstants');

const SOLID_FORMS = new Set(['TAB', 'CAP', 'SACHET', 'RESPULE', 'AMP', 'VIAL']);

function parseDuration(tok) {
  const m = String(tok).toLowerCase().match(/^(\d+)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mon|month|months)$/);
  if (!m) return null;
  const n = Number(m[1]);
  const u = m[2][0];
  if (u === 'w') return { days: n * 7, text: `${n} week${n > 1 ? 's' : ''}` };
  if (u === 'm') return { days: n * 30, text: `${n} month${n > 1 ? 's' : ''}` };
  return { days: n, text: `${n} day${n > 1 ? 's' : ''}` };
}

function parseLine(raw) {
  const out = { query: '', frequency: null, timing: null, duration_days: null, duration_text: null, dose: null, is_sos: false };
  const tokens = String(raw || '')
    .replace(/\bx\s*(\d+)/gi, '$1')
    .replace(/\bfor\b/gi, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const rest = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const lower = t.toLowerCase();
    const next = tokens[i + 1]?.toLowerCase();

    if (/^[\d½.]+(-[\d½.]+){2,3}$/.test(t)) { out.frequency = t; continue; }
    if (FREQUENCY_ALIASES[lower] || frequencyByCode(t)) {
      out.frequency = frequencyByCode(t)?.code || FREQUENCY_ALIASES[lower];
      if (out.frequency === 'SOS') out.is_sos = true;
      continue;
    }
    if (TIMING_ALIASES[lower]) { out.timing = TIMING_ALIASES[lower]; continue; }
    if ((lower === 'after' || lower === 'before' || lower === 'with') && /^(food|meal|meals)$/.test(next || '')) {
      out.timing = TIMING_ALIASES[lower]; i += 1; continue;
    }
    const dur = parseDuration(t) || (/^\d+$/.test(t) && /^(d|day|days|w|wk|week|weeks|m|month|months)$/.test(next || '') ? parseDuration(`${t}${next}`) : null);
    if (dur) {
      out.duration_days = dur.days; out.duration_text = dur.text;
      if (!parseDuration(t)) i += 1;
      continue;
    }
    // dose: "1tab", "5ml", "2 puffs", "½"
    const dose = t.match(/^([\d½.]+)\s*(tab|tabs|cap|caps|ml|puff|puffs|drop|drops|sachet|unit|units|iu)$/i);
    if (dose) { out.dose = `${dose[1]} ${dose[2].toLowerCase()}`; continue; }
    if (/^[\d½.]+$/.test(t) && /^(tab|tabs|cap|caps|ml|puff|puffs|drop|drops|sachet|units?)$/i.test(next || '')) {
      out.dose = `${t} ${next}`; i += 1; continue;
    }
    rest.push(t);
  }
  out.query = rest.join(' ');
  return out;
}

/** Total quantity to dispense. Solid forms → count; liquids → leave to pharmacist (bottles). */
function computeQuantity({ form, frequency, dose, duration_days }) {
  const perDay = dosesPerDay(frequency);
  const once = frequencyByCode(frequency)?.once;
  if (once) return SOLID_FORMS.has(form) ? String(parseFloat(dose) || 1) : '1';
  if (!perDay || !duration_days) return '';
  if (SOLID_FORMS.has(form)) {
    const per = /^[\d½.]+-/.test(String(frequency)) ? 1 : parseFloat(String(dose || '1').replace('½', '0.5')) || 1;
    return String(Math.ceil(perDay * per * duration_days));
  }
  if (form === 'SYP' || form === 'SUSP') {
    const ml = parseFloat(String(dose || '').replace('½', '0.5'));
    if (ml && /ml/i.test(String(dose))) {
      const totalMl = ml * perDay * duration_days;
      return `${Math.max(1, Math.ceil(totalMl / 60))} bottle${totalMl > 60 ? 's' : ''}`;
    }
    return '1 bottle';
  }
  return '1';
}

/** Default dose text for a catalogue drug (adult). */
function defaultDose(drug) {
  switch (drug?.form) {
    case 'TAB': return '1 tab';
    case 'CAP': return '1 cap';
    case 'SYP':
    case 'SUSP': return '5 ml';
    case 'DROPS': return drug.route === 'Oral' ? '0.5 ml' : '2 drops';
    case 'INHALER': return '2 puffs';
    case 'SPRAY': return '2 sprays';
    case 'SACHET': return '1 sachet';
    case 'RESPULE': return '1 respule';
    case 'OINT':
    case 'CREAM':
    case 'GEL':
    case 'LOTION': return 'Apply thin layer';
    default: return '';
  }
}

/** Pediatric weight-based dose for liquids with mg/kg + mg/ml metadata. */
function pediatricDose(drug, weightKg) {
  if (!drug?.mgPerKg || !weightKg) return null;
  const mg = Math.round(drug.mgPerKg * Number(weightKg) * 10) / 10;
  if (drug.mgPerMl) {
    const ml = Math.round((mg / drug.mgPerMl) * 10) / 10;
    return { mg, ml, text: `${ml} ml (${mg} mg @ ${drug.mgPerKg} mg/kg)` };
  }
  return { mg, text: `${mg} mg (${drug.mgPerKg} mg/kg)` };
}

module.exports = { parseLine, computeQuantity, defaultDose, pediatricDose };
