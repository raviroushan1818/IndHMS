/** Client mirror of backend rxParser.computeQuantity — keeps the table responsive while typing. */

const PER_DAY = { OD: 1, BD: 2, TDS: 3, QID: 4, HS: 1, SOS: 0, STAT: 0, Weekly: 1 / 7, 'Alternate day': 0.5, '5 times': 5 };
const SOLID = new Set(['TAB', 'CAP', 'SACHET', 'RESPULE', 'AMP', 'VIAL']);

export const FREQUENCY_OPTIONS = ['1-0-1', '1-0-0', '0-0-1', '1-1-1', '0-1-0', '1-1-1-1', '½-0-½', 'OD', 'BD', 'TDS', 'QID', 'HS', 'SOS', 'STAT', 'Weekly', 'Alternate day'];

export const TIMING_OPTIONS = [
  ['AF', 'After food'],
  ['BF', 'Before food'],
  ['EMPTY', 'Empty stomach'],
  ['WITH', 'With food'],
  ['BED', 'At bedtime'],
  ['ANY', 'Any time'],
];

export function dosesPerDay(freq) {
  const s = String(freq || '').trim();
  if (/^[\d½.]+(-[\d½.]+){2,3}$/.test(s)) {
    return s.split('-').reduce((sum, p) => sum + (p === '½' ? 0.5 : Number(p) || 0), 0);
  }
  const key = Object.keys(PER_DAY).find((k) => k.toLowerCase() === s.toLowerCase());
  return key ? PER_DAY[key] : 0;
}

export function computeQuantity({ form, frequency, dose, duration_days }) {
  const f = String(frequency || '').toUpperCase();
  if (f === 'STAT') return SOLID.has(form) ? String(parseFloat(dose) || 1) : '1';
  const perDay = dosesPerDay(frequency);
  const days = Number(duration_days) || 0;
  if (!perDay || !days) return '';
  if (SOLID.has(form)) {
    const per = /^[\d½.]+-/.test(String(frequency)) ? 1 : parseFloat(String(dose || '1').replace('½', '0.5')) || 1;
    return String(Math.ceil(perDay * per * days));
  }
  if (form === 'SYP' || form === 'SUSP') {
    const ml = parseFloat(String(dose || '').replace('½', '0.5'));
    if (ml && /ml/i.test(String(dose))) {
      const total = ml * perDay * days;
      return `${Math.max(1, Math.ceil(total / 60))} bottle${total > 60 ? 's' : ''}`;
    }
    return '1 bottle';
  }
  return '1';
}

export function durationText(days) {
  const n = Number(days);
  if (!n) return '';
  if (n % 30 === 0) return `${n / 30} month${n > 30 ? 's' : ''}`;
  if (n % 7 === 0) return `${n / 7} week${n > 7 ? 's' : ''}`;
  return `${n} day${n > 1 ? 's' : ''}`;
}

/** Recalculate derived fields after an edit (keeps manual quantity when the user typed one). */
export function recalcItem(it) {
  const next = { ...it };
  next.duration_text = durationText(next.duration_days);
  if (!next.qty_manual) next.quantity = computeQuantity(next);
  next.is_sos = String(next.frequency || '').toUpperCase() === 'SOS';
  return next;
}

export function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
