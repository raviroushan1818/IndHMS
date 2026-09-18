/**
 * Static catalog of medical specialties used to categorize and browse
 * pre-built prescription template packs (see rxTemplatePacks.js). This is
 * intentionally separate from the tenant-scoped `hospital_specialties`
 * table — a brand-new hospital has no rows there until an admin configures
 * taxonomy, so specialty template packs need this fixed list to work from
 * day one, independent of any tenant's own taxonomy setup.
 */

const SPECIALTY_CATALOG = [
  { code: 'general_medicine', name: 'General Medicine', category: 'Medical' },
  { code: 'internal_medicine', name: 'Internal Medicine', category: 'Medical' },
  { code: 'family_medicine', name: 'Family Medicine', category: 'Medical' },
  { code: 'consultant_physicians', name: 'Consultant Physicians', category: 'Medical' },
  { code: 'pediatrics', name: 'Pediatrics', category: 'Medical' },
  { code: 'cardiology', name: 'Cardiology', category: 'Medical' },
  { code: 'gastroenterology', name: 'Gastroenterology', category: 'Medical' },
  { code: 'nephrology', name: 'Nephrology', category: 'Medical' },
  { code: 'pulmonology', name: 'Pulmonology', category: 'Medical' },
  { code: 'endocrinology', name: 'Endocrinology', category: 'Medical' },
  { code: 'diabetology', name: 'Diabetology', category: 'Medical' },
  { code: 'hematology', name: 'Hematology', category: 'Medical' },
  { code: 'rheumatology', name: 'Rheumatology', category: 'Medical' },
  { code: 'oncology', name: 'Oncology', category: 'Medical' },
  { code: 'neurology', name: 'Neurology', category: 'Medical' },
  { code: 'neuropsychiatry', name: 'Neuropsychiatry', category: 'Medical' },
  { code: 'dermatology', name: 'Dermatology', category: 'Medical' },
  { code: 'nutrition', name: 'Nutrition', category: 'Medical' },
  { code: 'gynaecology_obstetrics', name: 'Gynaecology & Obstetrics', category: 'Surgical' },
  { code: 'orthopedics', name: 'Orthopedics', category: 'Surgical' },
  { code: 'general_surgery', name: 'General Surgery', category: 'Surgical' },
  { code: 'urology', name: 'Urology', category: 'Surgical' },
  { code: 'ophthalmology', name: 'Ophthalmology', category: 'Surgical' },
  { code: 'ent', name: 'ENT', category: 'Surgical' },
  { code: 'dental_care', name: 'Dental Care', category: 'Dental' },
  { code: 'ayurveda', name: 'Ayurveda', category: 'Alternative Medicine' },
  { code: 'homeopathy', name: 'Homeopathy', category: 'Alternative Medicine' },
  { code: 'osteopathy', name: 'Osteopathy', category: 'Alternative Medicine' },
];

const SPECIALTY_BY_CODE = new Map(SPECIALTY_CATALOG.map((s) => [s.code, s]));

function isValidSpecialtyCode(code) {
  if (code == null || code === '') return true;
  return SPECIALTY_BY_CODE.has(String(code));
}

function getSpecialty(code) {
  if (!code) return null;
  return SPECIALTY_BY_CODE.get(String(code)) || null;
}

module.exports = {
  SPECIALTY_CATALOG,
  isValidSpecialtyCode,
  getSpecialty,
};
