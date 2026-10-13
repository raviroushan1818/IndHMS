/**
 * Rules-based prescription safety checks (never AI).
 * Returns alerts: { severity: 'MAJOR'|'MODERATE'|'INFO', type, message, items: [names] }
 */

// Allergy keyword → drug classes / generics it covers
const ALLERGY_FAMILIES = [
  { keys: ['penicillin', 'amoxicillin', 'amoxycillin', 'ampicillin', 'augmentin'], classes: ['PENICILLIN'], cross: ['CEPHALOSPORIN'] },
  { keys: ['cephalosporin', 'cefixime', 'ceftriaxone', 'cefuroxime', 'cefpodoxime'], classes: ['CEPHALOSPORIN'] },
  { keys: ['sulfa', 'sulpha', 'sulfonamide', 'cotrimoxazole', 'septran'], classes: ['SULFONAMIDE'] },
  { keys: ['nsaid', 'ibuprofen', 'diclofenac', 'aceclofenac', 'mefenamic', 'etoricoxib'], classes: ['NSAID', 'TOPICAL_NSAID'] },
  { keys: ['aspirin', 'ecosprin'], classes: ['NSAID'], generics: ['acetylsalicylic acid'] },
  { keys: ['quinolone', 'fluoroquinolone', 'ciprofloxacin', 'levofloxacin', 'ofloxacin', 'moxifloxacin'], classes: ['FLUOROQUINOLONE'] },
  { keys: ['macrolide', 'azithromycin', 'clarithromycin', 'erythromycin'], classes: ['MACROLIDE'] },
  { keys: ['tetracycline', 'doxycycline'], classes: ['TETRACYCLINE'] },
  { keys: ['paracetamol', 'acetaminophen'], classes: ['ANALGESIC_PARACETAMOL'] },
  { keys: ['opioid', 'tramadol', 'morphine', 'codeine'], classes: ['OPIOID'] },
  { keys: ['metronidazole', 'ornidazole', 'tinidazole'], classes: ['NITROIMIDAZOLE'], generics: ['ornidazole'] },
];

const has = (item, re) => re.test(`${item.generic || ''} ${item.drug_name || ''}`.toLowerCase());

// Interaction rules: a/b are predicates over an item
const cls = (...c) => (it) => c.includes(it.drugClass);
const gen = (re) => (it) => has(it, re);
const INTERACTIONS = [
  { a: cls('ANTICOAGULANT'), b: cls('NSAID'), severity: 'MAJOR', message: 'Anticoagulant + NSAID: high bleeding risk. Prefer paracetamol.' },
  { a: cls('ANTICOAGULANT'), b: cls('ANTIPLATELET'), severity: 'MAJOR', message: 'Anticoagulant + antiplatelet: additive bleeding risk — confirm indication.' },
  { a: cls('ANTIPLATELET'), b: cls('NSAID'), severity: 'MODERATE', message: 'Antiplatelet + NSAID: GI bleeding risk — add PPI / limit duration.' },
  { a: gen(/warfarin/), b: gen(/metronidazole|ornidazole|fluconazole|sulfamethoxazole|ciprofloxacin|levofloxacin|clarithromycin/), severity: 'MAJOR', message: 'Warfarin interaction: raises INR / bleeding risk — monitor INR or choose an alternative.' },
  { a: gen(/clarithromycin/), b: gen(/atorvastatin|simvastatin|rosuvastatin/), severity: 'MAJOR', message: 'Clarithromycin + statin: risk of myopathy/rhabdomyolysis — hold statin during course.' },
  { a: cls('FLUOROQUINOLONE'), b: cls('CORTICOSTEROID'), severity: 'MODERATE', message: 'Fluoroquinolone + corticosteroid: tendon rupture risk, especially in elderly.' },
  { a: cls('ACE_INHIBITOR', 'ARB'), b: cls('K_SPARING_DIURETIC'), severity: 'MAJOR', message: 'ACEi/ARB + spironolactone: hyperkalaemia risk — check potassium & creatinine.' },
  { a: cls('ACE_INHIBITOR'), b: cls('ARB'), severity: 'MAJOR', message: 'ACE inhibitor + ARB (dual RAAS blockade): avoid — renal failure / hyperkalaemia.' },
  { a: cls('SSRI'), b: gen(/tramadol/), severity: 'MAJOR', message: 'SSRI + tramadol: serotonin syndrome and seizure risk.' },
  { a: cls('SSRI'), b: cls('NSAID', 'ANTICOAGULANT', 'ANTIPLATELET'), severity: 'MODERATE', message: 'SSRI + NSAID/antithrombotic: increased bleeding risk.' },
  { a: cls('BENZODIAZEPINE'), b: cls('OPIOID'), severity: 'MAJOR', message: 'Benzodiazepine + opioid: respiratory depression / sedation risk.' },
  { a: gen(/clopidogrel/), b: gen(/omeprazole|esomeprazole/), severity: 'MODERATE', message: 'Clopidogrel + omeprazole/esomeprazole: reduced antiplatelet effect — prefer pantoprazole.' },
  { a: gen(/domperidone/), b: gen(/clarithromycin|fluconazole|itraconazole|azithromycin|levofloxacin|ondansetron/), severity: 'MAJOR', message: 'Domperidone + QT-prolonging drug: risk of arrhythmia (QT prolongation).' },
  { a: cls('SULFONYLUREA'), b: gen(/fluconazole|clarithromycin|sulfamethoxazole/), severity: 'MODERATE', message: 'Sulfonylurea interaction: hypoglycaemia risk — counsel & monitor sugar.' },
  { a: cls('TETRACYCLINE', 'FLUOROQUINOLONE'), b: cls('ANTACID', 'IRON', 'SUPPLEMENT'), severity: 'MODERATE', message: 'Absorption reduced by antacid/iron/calcium — give at least 2 hours apart.', filterB: gen(/calcium|ferrous|iron|magaldrate|antacid|zinc/) },
  { a: cls('THYROID'), b: gen(/calcium|ferrous|iron/), severity: 'INFO', message: 'Levothyroxine: separate from calcium/iron by 4 hours.' },
  { a: cls('NSAID'), b: cls('ACE_INHIBITOR', 'ARB', 'LOOP_DIURETIC', 'THIAZIDE'), severity: 'MODERATE', message: 'NSAID with antihypertensive/diuretic: reduced BP control and kidney injury risk.' },
];

const PREGNANCY_AVOID = [
  { test: cls('ACE_INHIBITOR', 'ARB'), msg: 'ACE inhibitors / ARBs are contraindicated in pregnancy.' },
  { test: cls('STATIN'), msg: 'Statins are contraindicated in pregnancy.' },
  { test: gen(/warfarin/), msg: 'Warfarin is teratogenic — avoid in pregnancy.' },
  { test: cls('TETRACYCLINE'), msg: 'Tetracyclines are contraindicated in pregnancy.' },
  { test: cls('FLUOROQUINOLONE'), msg: 'Fluoroquinolones are generally avoided in pregnancy.' },
  { test: cls('NSAID'), msg: 'NSAIDs should be avoided in pregnancy (esp. third trimester).' },
];

const DUP_EXEMPT = new Set(['SUPPLEMENT', 'PROBIOTIC', 'TOPICAL', 'LUBRICANT', 'NASAL', null, undefined]);

function enrich(items, drugIndex) {
  return items.map((it) => {
    const d = it.drug_code ? drugIndex.get(it.drug_code) : null;
    return { ...it, drugClass: it.drugClass || d?.drugClass || null, schedule: d?.schedule || null, generic: it.generic || d?.generic || '', meta: d };
  });
}

function checkPrescription({ items = [], allergies = [], patient = {}, caseSheet = {}, drugIndex }) {
  const list = enrich(items.filter((i) => i && (i.drug_name || i.drug_code)), drugIndex || new Map());
  const alerts = [];

  // Allergies
  for (const a of allergies) {
    const text = String(a.allergen || '').toLowerCase();
    if (!text) continue;
    const fams = ALLERGY_FAMILIES.filter((f) => f.keys.some((k) => text.includes(k)));
    for (const it of list) {
      const direct = has(it, new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      const famHit = fams.find((f) => f.classes.includes(it.drugClass) || (f.generics || []).some((g) => has(it, new RegExp(g))));
      const crossHit = fams.find((f) => (f.cross || []).includes(it.drugClass));
      if (direct || famHit) {
        alerts.push({ severity: 'MAJOR', type: 'ALLERGY', message: `Patient allergic to "${a.allergen}"${a.reaction ? ` (${a.reaction})` : ''} — ${it.drug_name} may trigger it.`, items: [it.drug_name] });
      } else if (crossHit) {
        alerts.push({ severity: 'MODERATE', type: 'ALLERGY', message: `Possible cross-reactivity: "${a.allergen}" allergy and ${it.drug_name}.`, items: [it.drug_name] });
      }
    }
  }

  // Duplicate therapy
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const x = list[i];
      const y = list[j];
      const sameGeneric = x.generic && y.generic && x.generic.toLowerCase() === y.generic.toLowerCase();
      const sameClass = x.drugClass && x.drugClass === y.drugClass && !DUP_EXEMPT.has(x.drugClass);
      if (sameGeneric || sameClass) {
        alerts.push({ severity: sameGeneric ? 'MAJOR' : 'MODERATE', type: 'DUPLICATE', message: `Duplicate therapy: ${x.drug_name} and ${y.drug_name} (${sameGeneric ? 'same drug' : `both ${String(x.drugClass).toLowerCase().replace(/_/g, ' ')}`}).`, items: [x.drug_name, y.drug_name] });
      }
    }
  }

  // Interactions
  const seen = new Set();
  for (const rule of INTERACTIONS) {
    for (const x of list) {
      if (!rule.a(x)) continue;
      for (const y of list) {
        if (x === y || !rule.b(y)) continue;
        if (rule.filterB && !rule.filterB(y)) continue;
        const key = `${rule.message}|${[x.drug_name, y.drug_name].sort().join('|')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        alerts.push({ severity: rule.severity, type: 'INTERACTION', message: `${x.drug_name} + ${y.drug_name}: ${rule.message}`, items: [x.drug_name, y.drug_name] });
      }
    }
  }

  // Pregnancy
  if (caseSheet.pregnant === true || caseSheet.pregnant === 'yes') {
    for (const it of list) {
      const hit = PREGNANCY_AVOID.find((p) => p.test(it));
      if (hit) alerts.push({ severity: 'MAJOR', type: 'PREGNANCY', message: `${it.drug_name}: ${hit.msg}`, items: [it.drug_name] });
    }
  }

  // Controlled / scheduled drugs
  for (const it of list) {
    if (it.schedule === 'H1' || it.schedule === 'X') {
      alerts.push({ severity: 'INFO', type: 'SCHEDULE', message: `${it.drug_name} is Schedule ${it.schedule} — pharmacy must record it in the ${it.schedule} register; prescription copy to be retained.`, items: [it.drug_name] });
    }
  }

  // Pediatric: drugs without pediatric data for small children
  const age = Number(patient.age_years);
  if (Number.isFinite(age) && age < 12) {
    for (const it of list) {
      if (it.drugClass === 'FLUOROQUINOLONE' && it.route !== 'Ophthalmic' && it.route !== 'Otic') {
        alerts.push({ severity: 'MODERATE', type: 'PEDIATRIC', message: `${it.drug_name}: systemic fluoroquinolones are generally avoided in children.`, items: [it.drug_name] });
      }
      if (it.drugClass === 'TETRACYCLINE' && age < 8) {
        alerts.push({ severity: 'MAJOR', type: 'PEDIATRIC', message: `${it.drug_name}: tetracyclines stain teeth — avoid under 8 years.`, items: [it.drug_name] });
      }
      if (/aspirin|acetylsalicylic/i.test(`${it.generic} ${it.drug_name}`)) {
        alerts.push({ severity: 'MAJOR', type: 'PEDIATRIC', message: `${it.drug_name}: aspirin in children risks Reye syndrome.`, items: [it.drug_name] });
      }
    }
  }

  const order = { MAJOR: 0, MODERATE: 1, INFO: 2 };
  return alerts.sort((a, b) => order[a.severity] - order[b.severity]);
}

module.exports = { checkPrescription };
