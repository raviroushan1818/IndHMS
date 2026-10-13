/** Shared vocabulary for e-prescribing. `hi` = Hindi patient-facing text. */

const FREQUENCIES = [
  { code: 'OD', label: 'Once daily', perDay: 1, hi: 'दिन में एक बार', pattern: '1-0-0' },
  { code: 'BD', label: 'Twice daily', perDay: 2, hi: 'दिन में दो बार', pattern: '1-0-1' },
  { code: 'TDS', label: 'Three times daily', perDay: 3, hi: 'दिन में तीन बार', pattern: '1-1-1' },
  { code: 'QID', label: 'Four times daily', perDay: 4, hi: 'दिन में चार बार', pattern: '1-1-1-1' },
  { code: 'HS', label: 'At bedtime', perDay: 1, hi: 'रात को सोते समय', pattern: '0-0-1' },
  { code: 'SOS', label: 'When required', perDay: 0, hi: 'ज़रूरत पड़ने पर' },
  { code: 'STAT', label: 'Immediately, once', perDay: 0, once: true, hi: 'तुरंत एक बार' },
  { code: 'Weekly', label: 'Once a week', perDay: 1 / 7, hi: 'सप्ताह में एक बार' },
  { code: 'Alternate day', label: 'Alternate days', perDay: 0.5, hi: 'एक दिन छोड़कर' },
  { code: '5 times', label: 'Five times daily', perDay: 5, hi: 'दिन में पाँच बार' },
];

const FREQUENCY_ALIASES = {
  od: 'OD', qd: 'OD', daily: 'OD', once: 'OD',
  bd: 'BD', bid: 'BD', twice: 'BD',
  tds: 'TDS', tid: 'TDS', thrice: 'TDS',
  qid: 'QID', qds: 'QID',
  hs: 'HS', night: 'HS', bedtime: 'HS',
  sos: 'SOS', prn: 'SOS',
  stat: 'STAT',
  weekly: 'Weekly', wk: 'Weekly',
  ad: 'Alternate day', eod: 'Alternate day',
};

const TIMINGS = [
  { code: 'AF', label: 'After food', hi: 'खाने के बाद' },
  { code: 'BF', label: 'Before food', hi: 'खाने से पहले' },
  { code: 'EMPTY', label: 'Empty stomach', hi: 'खाली पेट' },
  { code: 'WITH', label: 'With food', hi: 'खाने के साथ' },
  { code: 'BED', label: 'At bedtime', hi: 'सोते समय' },
  { code: 'ANY', label: 'Any time', hi: 'किसी भी समय' },
];

const TIMING_ALIASES = {
  af: 'AF', pc: 'AF', after: 'AF',
  bf: 'BF', ac: 'BF', before: 'BF',
  es: 'EMPTY', empty: 'EMPTY', ef: 'EMPTY',
  wf: 'WITH', with: 'WITH',
};

const ROUTES = ['Oral', 'Sublingual', 'Topical', 'Inhalation', 'Nebulisation', 'Nasal', 'Ophthalmic', 'Otic', 'IM', 'IV', 'SC', 'Per rectal', 'Per vaginal', 'Oral rinse'];

const FORM_HI = {
  TAB: 'गोली', CAP: 'कैप्सूल', SYP: 'सिरप', SUSP: 'सिरप', DROPS: 'बूँदें', INJ: 'इंजेक्शन',
  OINT: 'मरहम', CREAM: 'क्रीम', GEL: 'जेल', LOTION: 'लोशन', INHALER: 'इनहेलर', SPRAY: 'स्प्रे',
  SACHET: 'पाउच', POWDER: 'पाउडर', RESPULE: 'नेबुलाइज़र', MOUTHWASH: 'कुल्ला',
};

/** Canva "Clinical Case Sheet" exam fields — keys are stored in rx_prescriptions.case_sheet */
const GENERAL_EXAM_FIELDS = [
  { key: 'pallor', label: 'Pallor', normal: 'Absent' },
  { key: 'edema', label: 'Edema', normal: 'Absent' },
  { key: 'icterus', label: 'Icterus', normal: 'Absent' },
  { key: 'cyanosis', label: 'Cyanosis', normal: 'Absent' },
  { key: 'clubbing', label: 'Clubbing', normal: 'Absent' },
  { key: 'tongue', label: 'Tongue', normal: 'Moist, normal' },
];

const SYSTEMIC_EXAM_FIELDS = [
  { key: 'pa', label: 'P/A', normal: 'Soft, non-tender, no organomegaly' },
  { key: 'cns', label: 'CNS', normal: 'Conscious, oriented, no focal deficit' },
  { key: 'cvs', label: 'CVS', normal: 'S1 S2 heard, no murmur' },
  { key: 'chest', label: 'Chest', normal: 'B/L air entry equal, no added sounds' },
  { key: 'local', label: 'Local examination findings', normal: '' },
];

const HISTORY_FIELDS = [
  { key: 'pmh', label: 'Past Medical History (PMH)' },
  { key: 'past_medication', label: 'Past Medication' },
  { key: 'family_history', label: 'Family History (FH)' },
  { key: 'investigations_note', label: 'Investigations' },
];

const ADVICE_LIBRARY = [
  { code: 'fluids', en: 'Drink plenty of fluids (8–10 glasses of water a day).', hi: 'दिन में 8–10 गिलास पानी पिएँ।' },
  { code: 'rest', en: 'Take adequate rest.', hi: 'पर्याप्त आराम करें।' },
  { code: 'fever', en: 'Tepid sponging if temperature is above 100°F.', hi: 'बुखार 100°F से ज़्यादा हो तो गुनगुने पानी से शरीर पोंछें।' },
  { code: 'oily', en: 'Avoid oily, spicy and outside food.', hi: 'तला-भुना, मसालेदार और बाहर का खाना न खाएँ।' },
  { code: 'salt', en: 'Low salt diet (less than 5 g/day).', hi: 'नमक कम खाएँ (5 ग्राम/दिन से कम)।' },
  { code: 'sugar', en: 'Avoid sugar and sweets; regular meals at fixed times.', hi: 'चीनी और मिठाई से बचें; समय पर भोजन करें।' },
  { code: 'walk', en: 'Brisk walk for 30 minutes daily.', hi: 'रोज़ 30 मिनट तेज़ चलें।' },
  { code: 'steam', en: 'Steam inhalation twice daily.', hi: 'दिन में दो बार भाप लें।' },
  { code: 'gargle', en: 'Warm saline gargles 3–4 times a day.', hi: 'दिन में 3–4 बार गुनगुने नमक-पानी से गरारे करें।' },
  { code: 'ors', en: 'ORS after every loose stool.', hi: 'हर दस्त के बाद ORS पिएँ।' },
  { code: 'smoking', en: 'Stop smoking and alcohol.', hi: 'धूम्रपान और शराब बंद करें।' },
  { code: 'bp', en: 'Check BP regularly and keep a record.', hi: 'BP नियमित जाँचें और रिकॉर्ड रखें।' },
  { code: 'sugar_check', en: 'Check fasting and post-meal blood sugar weekly.', hi: 'हर हफ़्ते खाली पेट और खाने के बाद शुगर जाँचें।' },
  { code: 'complete', en: 'Complete the full course of antibiotics.', hi: 'एंटीबायोटिक का पूरा कोर्स करें।' },
  { code: 'warning', en: 'Return immediately if breathlessness, chest pain, high fever or drowsiness.', hi: 'साँस फूलना, सीने में दर्द, तेज़ बुखार या बेहोशी हो तो तुरंत आएँ।' },
];

const LANGUAGES = [
  { code: 'en', label: 'English only' },
  { code: 'hi', label: 'English + Hindi' },
  { code: 'bn', label: 'English + Bengali (AI)' },
  { code: 'mr', label: 'English + Marathi (AI)' },
  { code: 'ta', label: 'English + Tamil (AI)' },
  { code: 'te', label: 'English + Telugu (AI)' },
  { code: 'gu', label: 'English + Gujarati (AI)' },
  { code: 'kn', label: 'English + Kannada (AI)' },
  { code: 'pa', label: 'English + Punjabi (AI)' },
];

function frequencyByCode(code) {
  if (!code) return null;
  const c = String(code).trim();
  return (
    FREQUENCIES.find((f) => f.code.toLowerCase() === c.toLowerCase()) ||
    (FREQUENCY_ALIASES[c.toLowerCase()] &&
      FREQUENCIES.find((f) => f.code === FREQUENCY_ALIASES[c.toLowerCase()])) ||
    null
  );
}

/** Doses per day for a frequency code or a 1-0-1 style pattern. */
function dosesPerDay(freq) {
  if (!freq) return 0;
  const s = String(freq).trim();
  if (/^[\d½.]+(-[\d½.]+){2,3}$/.test(s)) {
    return s.split('-').reduce((sum, p) => sum + (p === '½' ? 0.5 : Number(p) || 0), 0);
  }
  return frequencyByCode(s)?.perDay ?? 0;
}

function hindiFrequency(freq) {
  if (!freq) return '';
  const s = String(freq).trim();
  const m = s.match(/^([\d½.]+)-([\d½.]+)-([\d½.]+)(?:-([\d½.]+))?$/);
  if (m) {
    const parts = [`सुबह ${m[1]}`, `दोपहर ${m[2]}`, m[4] != null ? `शाम ${m[3]}` : null, `रात ${m[4] ?? m[3]}`];
    return parts.filter(Boolean).join(' - ');
  }
  return frequencyByCode(s)?.hi || '';
}

function hindiDuration(days, text) {
  if (text && /month/i.test(text)) return text.replace(/(\d+)\s*months?/i, '$1 महीना');
  if (text && /week/i.test(text)) return text.replace(/(\d+)\s*weeks?/i, '$1 सप्ताह');
  if (!days) return '';
  if (days % 30 === 0) return `${days / 30} महीना`;
  if (days % 7 === 0) return `${days / 7} सप्ताह`;
  return `${days} दिन`;
}

/** Hindi instruction line for a prescription item (deterministic, no AI). */
function hindiInstruction(item) {
  const timing = TIMINGS.find((t) => t.code === item.timing)?.hi || '';
  const dose = String(item.dose || '').trim();
  const m = dose.match(/^([\d½.\/]+)\s*(tab|tabs|tablet|cap|caps|capsule|sachet|respule|puffs?|drops?|ml)?\b(.*)$/i);
  const unitHi = { ml: 'ml', puff: 'पफ़', puffs: 'पफ़', drop: 'बूँद', drops: 'बूँदें' };
  let doseHi = dose;
  if (m) {
    const unit = (m[2] || '').toLowerCase();
    doseHi = `${m[1]} ${unitHi[unit] || FORM_HI[item.form] || unit}${m[3] || ''}`.trim();
  }
  const parts = [
    doseHi,
    hindiFrequency(item.frequency),
    timing,
    hindiDuration(item.duration_days, item.duration_text) ? `${hindiDuration(item.duration_days, item.duration_text)} तक` : '',
  ].filter(Boolean);
  return parts.join(', ');
}

module.exports = {
  FREQUENCIES,
  FREQUENCY_ALIASES,
  TIMINGS,
  TIMING_ALIASES,
  ROUTES,
  FORM_HI,
  GENERAL_EXAM_FIELDS,
  SYSTEMIC_EXAM_FIELDS,
  HISTORY_FIELDS,
  ADVICE_LIBRARY,
  LANGUAGES,
  frequencyByCode,
  dosesPerDay,
  hindiInstruction,
};
