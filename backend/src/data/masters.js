/** Built-in Indian hospital formulary (merged with hospital_masters). Prices in INR. */

const MASTER_DRUGS = [
  { id: 'aspirin-150', name: 'Aspirin 150mg Tab', generic: 'Acetylsalicylic Acid', route: 'Oral', frequency: 'OD', defaultDays: 7, unit: 'Tab', category: 'medicine', price: 5 },
  { id: 'heparin-5000', name: 'Inj. Heparin 5000 IU', generic: 'Heparin Sodium', route: 'IV', frequency: 'BD', defaultDays: 3, unit: 'Vial', category: 'medicine', price: 180 },
  { id: 'pcm-650', name: 'Paracetamol 650mg Tab', generic: 'Paracetamol', route: 'Oral', frequency: 'TDS', defaultDays: 5, unit: 'Tab', category: 'medicine', price: 3 },
  { id: 'amox-500', name: 'Amoxicillin 500mg Cap', generic: 'Amoxicillin', route: 'Oral', frequency: 'TDS', defaultDays: 5, unit: 'Cap', category: 'medicine', price: 12 },
  { id: 'atorva-20', name: 'Atorvastatin 20mg Tab', generic: 'Atorvastatin', route: 'Oral', frequency: 'OD', defaultDays: 10, unit: 'Tab', category: 'medicine', price: 18 },
  { id: 'pantocid-40', name: 'Pantoprazole 40mg Tab', generic: 'Pantoprazole', route: 'Oral', frequency: 'OD', defaultDays: 7, unit: 'Tab', category: 'medicine', price: 10 },
  { id: 'metformin-500', name: 'Metformin 500mg Tab', generic: 'Metformin', route: 'Oral', frequency: 'BD', defaultDays: 30, unit: 'Tab', category: 'medicine', price: 4 },
  { id: 'amlodipine-5', name: 'Amlodipine 5mg Tab', generic: 'Amlodipine', route: 'Oral', frequency: 'OD', defaultDays: 30, unit: 'Tab', category: 'medicine', price: 6 },
  { id: 'ondansetron-4', name: 'Ondansetron 4mg Tab', generic: 'Ondansetron', route: 'Oral', frequency: 'TDS', defaultDays: 3, unit: 'Tab', category: 'medicine', price: 8 },
  { id: 'ns-500', name: 'Normal Saline 0.9% 500ml', generic: 'Sodium Chloride', route: 'IV', frequency: 'STAT', defaultDays: 1, unit: 'Bottle', category: 'medicine', price: 45 },
  { id: 'rl-500', name: 'Ringer Lactate 500ml', generic: 'Compound Sodium Lactate', route: 'IV', frequency: 'STAT', defaultDays: 1, unit: 'Bottle', category: 'medicine', price: 55 },
  { id: 'ceftriaxone-1g', name: 'Inj. Ceftriaxone 1g', generic: 'Ceftriaxone', route: 'IV', frequency: 'BD', defaultDays: 5, unit: 'Vial', category: 'medicine', price: 95 },
  { id: 'azithro-500', name: 'Azithromycin 500mg Tab', generic: 'Azithromycin', route: 'Oral', frequency: 'OD', defaultDays: 3, unit: 'Tab', category: 'medicine', price: 22 },
  { id: 'ors', name: 'ORS Sachet', generic: 'Oral Rehydration Salts', route: 'Oral', frequency: 'SOS', defaultDays: 3, unit: 'Sachet', category: 'medicine', price: 8 },
  { id: 'insulin-r', name: 'Inj. Human Insulin Regular', generic: 'Insulin', route: 'SC', frequency: 'TDS', defaultDays: 7, unit: 'Vial', category: 'medicine', price: 220 },
];

const MASTER_DIAGNOSES = [
  { code: 'I21.9', name: 'Acute myocardial infarction, unspecified' },
  { code: 'I20.9', name: 'Angina pectoris, unspecified' },
  { code: 'I10', name: 'Essential (primary) hypertension' },
  { code: 'E11.9', name: 'Type 2 diabetes mellitus without complications' },
  { code: 'J45.909', name: 'Unspecified asthma, uncomplicated' },
  { code: 'U07.1', name: 'COVID-19' },
  { code: 'A09', name: 'Infectious gastroenteritis and colitis' },
  { code: 'J18.9', name: 'Pneumonia, unspecified organism' },
  { code: 'N39.0', name: 'Urinary tract infection, site not specified' },
  { code: 'K35.80', name: 'Unspecified acute appendicitis' },
  { code: 'S06.0', name: 'Concussion' },
  { code: 'O80', name: 'Encounter for full-term uncomplicated delivery' },
];

const MASTER_TESTS = [
  { code: 'TROP-T', name: 'Troponin-T', price: 1200 },
  { code: 'CBC', name: 'Complete Blood Count (CBC)', price: 350 },
  { code: 'ECG', name: '12-Lead Electrocardiogram (ECG)', price: 400 },
  { code: 'CREATININE', name: 'Serum Creatinine', price: 250 },
  { code: 'LIPID', name: 'Lipid Profile', price: 600 },
  { code: 'RBS', name: 'Random Blood Sugar', price: 80 },
  { code: 'FBS', name: 'Fasting Blood Sugar', price: 90 },
  { code: 'HBA1C', name: 'HbA1c', price: 550 },
  { code: 'LFT', name: 'Liver Function Test', price: 700 },
  { code: 'KFT', name: 'Kidney Function Test', price: 700 },
  { code: 'TFT', name: 'Thyroid Function Test', price: 650 },
  { code: 'URINE-R', name: 'Urine Routine', price: 120 },
  { code: 'XRAY-CHEST', name: 'Chest X-Ray PA View', price: 450 },
  { code: 'USG-ABD', name: 'USG Abdomen', price: 900 },
  { code: 'Dengue-NS1', name: 'Dengue NS1 Antigen', price: 800 },
];

const MASTER_EQUIPMENT = [
  { id: 'eq-iv-set', name: 'IV Infusion Set', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'IV Set', price: 45 },
  { id: 'eq-ns-cannula-20', name: 'IV Cannula 20G', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Cannula', price: 35 },
  { id: 'eq-syringe-5', name: 'Disposable Syringe 5ml', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Syringe', price: 8 },
  { id: 'eq-glove-sterile', name: 'Sterile Gloves (Pair)', category: 'equipment', unit: 'Pair', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Gloves', price: 25 },
  { id: 'eq-catheter-16', name: 'Foley Catheter 16 Fr', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Catheter', price: 120 },
  { id: 'eq-oxygen-mask', name: 'Oxygen Face Mask', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Oxygen Mask', price: 60 },
  { id: 'eq-nebulizer-kit', name: 'Nebulizer Kit', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Neb Kit', price: 90 },
  { id: 'eq-ecg-leads', name: 'ECG Electrodes (Pack)', category: 'equipment', unit: 'Pack', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'ECG Leads', price: 40 },
  { id: 'eq-bandage-crepe', name: 'Crepe Bandage 10cm', category: 'equipment', unit: 'Roll', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Bandage', price: 65 },
  { id: 'eq-bandage-adhesive', name: 'Adhesive Bandage Strip', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 3, generic: 'Bandage Strip', price: 5 },
  { id: 'eq-cotton-roll', name: 'Absorbent Cotton Roll', category: 'equipment', unit: 'Roll', route: 'Issue', frequency: 'STAT', defaultDays: 1, generic: 'Cotton', price: 45 },
  { id: 'eq-spirit-swab', name: 'Alcohol Spirit Swab', category: 'equipment', unit: 'Nos', route: 'Issue', frequency: 'STAT', defaultDays: 10, generic: 'Swab', price: 2 },
];

const MASTER_STORE_ITEMS = [
  { code: 'linen-bed-sheet', name: 'Bed Sheet (Hospital Linen)', item_type: 'store_linen', unit: 'Nos', price: 250, chargeable: false, reorder_level: 30 },
  { code: 'linen-pillow-cover', name: 'Pillow Cover (Linen)', item_type: 'store_linen', unit: 'Nos', price: 80, chargeable: false, reorder_level: 50 },
  { code: 'cons-bandage-crepe', name: 'Crepe Bandage 10cm', item_type: 'store_consumable', unit: 'Roll', price: 65, chargeable: true, reorder_level: 80 },
  { code: 'cons-bandage-adhesive', name: 'Adhesive Bandage Strip', item_type: 'store_consumable', unit: 'Nos', price: 5, chargeable: true, reorder_level: 200 },
  { code: 'cons-cotton-roll', name: 'Absorbent Cotton Roll', item_type: 'store_consumable', unit: 'Roll', price: 45, chargeable: true, reorder_level: 100 },
  { code: 'cons-spirit-swab', name: 'Alcohol Spirit Swab', item_type: 'store_consumable', unit: 'Nos', price: 2, chargeable: true, reorder_level: 500 },
];

const MASTER_SERVICES = [
  { code: 'OPD-CONSULT', name: 'OPD Consultation', price: 500 },
  { code: 'FOLLOW-UP', name: 'Follow-up Consultation', price: 300 },
  { code: 'INJ-ADMIN', name: 'Injection Administration', price: 100 },
  { code: 'DRESSING', name: 'Wound Dressing', price: 200 },
  { code: 'NEBULIZATION', name: 'Nebulization Session', price: 150 },
  { code: 'ECG-PROC', name: 'ECG Procedure Fee', price: 250 },
  { code: 'SUTURING', name: 'Minor Suturing', price: 800 },
  { code: 'HEALTH-CHECK', name: 'Basic Health Check Package', price: 1500 },
];

const MASTER_COMPLAINTS = [
  { code: 'abd-obesity', name: 'Abdominal Obesity' },
  { code: 'abd-pain', name: 'Abdominal Pain' },
  { code: 'acidity', name: 'Acidity / Acid Reflux' },
  { code: 'acne', name: 'Acne' },
  { code: 'anxiety', name: 'Anxiety' },
  { code: 'back-pain', name: 'Back Pain' },
  { code: 'chest-pain', name: 'Chest Pain' },
  { code: 'cough', name: 'Cough' },
  { code: 'dizziness', name: 'Dizziness' },
  { code: 'fatigue', name: 'Fatigue / Weakness' },
  { code: 'fever', name: 'Fever' },
  { code: 'headache', name: 'Headache' },
  { code: 'nausea', name: 'Nausea / Vomiting' },
  { code: 'sore-throat', name: 'Sore Throat' },
  { code: 'shortness-breath', name: 'Shortness of Breath' },
  { code: 'joint-pain', name: 'Joint Pain' },
  { code: 'skin-rash', name: 'Skin Rash' },
  { code: 'urinary', name: 'Burning Micturition' },
  { code: 'diarrhea', name: 'Diarrhoea' },
  { code: 'cold', name: 'Common Cold / Runny Nose' },
];

/** Classes/schedules for the original ward formulary rows (used by Rx safety checks). */
const LEGACY_DRUG_META = {
  'aspirin-150': { drugClass: 'ANTIPLATELET', schedule: 'OTC', form: 'TAB', strength: '150 mg' },
  'heparin-5000': { drugClass: 'ANTICOAGULANT', schedule: 'H', form: 'INJ', strength: '5000 IU' },
  'pcm-650': { drugClass: 'ANALGESIC_PARACETAMOL', schedule: 'OTC', form: 'TAB', strength: '650 mg', mg: 650, maxMgPerDay: 4000 },
  'amox-500': { drugClass: 'PENICILLIN', schedule: 'H', form: 'CAP', strength: '500 mg' },
  'atorva-20': { drugClass: 'STATIN', schedule: 'H', form: 'TAB', strength: '20 mg' },
  'pantocid-40': { drugClass: 'PPI', schedule: 'H', form: 'TAB', strength: '40 mg' },
  'metformin-500': { drugClass: 'BIGUANIDE', schedule: 'H', form: 'TAB', strength: '500 mg' },
  'amlodipine-5': { drugClass: 'CCB', schedule: 'H', form: 'TAB', strength: '5 mg' },
  'ondansetron-4': { drugClass: 'ANTIEMETIC', schedule: 'H', form: 'TAB', strength: '4 mg' },
  'ns-500': { drugClass: 'IV_FLUID', schedule: 'H', form: 'IV', strength: '500 ml' },
  'rl-500': { drugClass: 'IV_FLUID', schedule: 'H', form: 'IV', strength: '500 ml' },
  'ceftriaxone-1g': { drugClass: 'CEPHALOSPORIN', schedule: 'H', form: 'INJ', strength: '1 g' },
  'azithro-500': { drugClass: 'MACROLIDE', schedule: 'H', form: 'TAB', strength: '500 mg' },
  ors: { drugClass: 'ORS', schedule: 'OTC', form: 'SACHET', strength: '21 g' },
  'insulin-r': { drugClass: 'INSULIN', schedule: 'H', form: 'INJ', strength: '40 IU/ml' },
};
for (const d of MASTER_DRUGS) Object.assign(d, LEGACY_DRUG_META[d.id] || {});
{
  const { DRUG_CATALOG } = require('./drugCatalog');
  const seen = new Set(MASTER_DRUGS.map((d) => d.id));
  for (const d of DRUG_CATALOG) if (!seen.has(d.id)) MASTER_DRUGS.push(d);
}

module.exports = {
  MASTER_DRUGS,
  MASTER_DIAGNOSES,
  MASTER_TESTS,
  MASTER_EQUIPMENT,
  MASTER_STORE_ITEMS,
  MASTER_SERVICES,
  MASTER_COMPLAINTS,
};
