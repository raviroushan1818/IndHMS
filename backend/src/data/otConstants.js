/** Operation theatre reference data. */

const OT_STATUSES = ['SCHEDULED', 'PRE_OP_READY', 'IN_OT', 'RECOVERY', 'COMPLETED', 'CANCELLED'];

const ANAESTHESIA_TYPES = ['GA', 'SPINAL', 'EPIDURAL', 'CSE', 'REGIONAL_BLOCK', 'LOCAL', 'MAC', 'SEDATION'];

const TEAM_ROLES = ['Surgeon', 'Assistant surgeon', 'Anaesthetist', 'Scrub nurse', 'Circulating nurse', 'OT technician', 'Anaesthesia technician'];

/** WHO Surgical Safety Checklist (2009), adapted. `na` = item may be marked Not applicable. */
const WHO_CHECKLIST = {
  sign_in: {
    label: 'Sign In (before induction of anaesthesia)',
    items: [
      { key: 'identity', label: 'Patient has confirmed identity, site, procedure and consent' },
      { key: 'site_marked', label: 'Site marked', na: true },
      { key: 'anaesthesia_check', label: 'Anaesthesia machine and medication check complete' },
      { key: 'pulse_oximeter', label: 'Pulse oximeter on patient and functioning' },
      { key: 'allergy_reviewed', label: 'Known allergy reviewed' },
      { key: 'airway_risk', label: 'Difficult airway / aspiration risk assessed; equipment & assistance available if needed' },
      { key: 'blood_loss', label: 'Risk of >500 ml blood loss (7 ml/kg in children) assessed; IV access and fluids planned', na: true },
    ],
  },
  time_out: {
    label: 'Time Out (before skin incision)',
    items: [
      { key: 'team_intro', label: 'All team members introduced by name and role' },
      { key: 'confirm_patient', label: 'Surgeon, anaesthetist and nurse confirm patient, site and procedure' },
      { key: 'antibiotic', label: 'Antibiotic prophylaxis given within the last 60 minutes', na: true },
      { key: 'surgeon_events', label: 'Surgeon reviewed critical steps, duration and anticipated blood loss' },
      { key: 'anaesthesia_events', label: 'Anaesthesia team reviewed patient-specific concerns' },
      { key: 'sterility', label: 'Sterility (incl. indicator results) confirmed; equipment issues addressed' },
      { key: 'imaging', label: 'Essential imaging displayed', na: true },
    ],
  },
  sign_out: {
    label: 'Sign Out (before patient leaves the OT)',
    items: [
      { key: 'procedure_recorded', label: 'Name of the procedure recorded' },
      { key: 'counts_correct', label: 'Instrument, sponge and needle counts correct' },
      { key: 'specimen_labelled', label: 'Specimen labelled (incl. patient name)', na: true },
      { key: 'equipment_problems', label: 'Equipment problems to be addressed noted', na: true },
      { key: 'recovery_concerns', label: 'Key concerns for recovery and management reviewed' },
    ],
  },
};

const CHECKLIST_ORDER = ['sign_in', 'time_out', 'sign_out'];

const ALDRETE_FIELDS = [
  { key: 'activity', label: 'Activity', options: ['0 — unable to move', '1 — moves 2 limbs', '2 — moves 4 limbs'] },
  { key: 'respiration', label: 'Respiration', options: ['0 — apnoeic', '1 — dyspnoea / limited', '2 — breathes deeply, coughs'] },
  { key: 'circulation', label: 'Circulation (BP vs pre-op)', options: ['0 — ±50% or more', '1 — ±20–49%', '2 — within ±20%'] },
  { key: 'consciousness', label: 'Consciousness', options: ['0 — not responding', '1 — arousable on calling', '2 — fully awake'] },
  { key: 'spo2', label: 'SpO2', options: ['0 — <90% even with O2', '1 — needs O2 to keep >90%', '2 — >92% on room air'] },
];

const TIME_MARKERS = [
  { key: 'in_room', label: 'Patient in OT' },
  { key: 'anaesthesia_start', label: 'Anaesthesia start' },
  { key: 'incision', label: 'Incision' },
  { key: 'closure', label: 'Closure' },
  { key: 'anaesthesia_end', label: 'Anaesthesia end' },
  { key: 'out_room', label: 'Out of OT' },
  { key: 'recovery_out', label: 'Shifted from recovery' },
];

const CANCEL_REASONS = [
  'Patient not fit (PAC)',
  'Patient not fasting (NPO violated)',
  'Consent not available',
  'Investigations pending',
  'Blood not arranged',
  'Surgeon unavailable',
  'OT / equipment unavailable',
  'Emergency case took priority',
  'Patient request / did not report',
  'Other',
];

const DEFAULT_ROOMS = [
  { code: 'OT-1', name: 'OT 1 — Major', room_type: 'MAJOR', hourly_rate: 3000 },
  { code: 'OT-2', name: 'OT 2 — Minor', room_type: 'MINOR', hourly_rate: 1500 },
];

// [code, name, specialty, minutes, anaesthesia, package, surgeonFee, anaesthetistFee]
const DEFAULT_PROCEDURES = [
  ['LAP-CHOLE', 'Laparoscopic cholecystectomy', 'General Surgery', 90, 'GA', 45000, 15000, 5000],
  ['APPEND-LAP', 'Laparoscopic appendicectomy', 'General Surgery', 60, 'GA', 35000, 12000, 4000],
  ['HERNIA-MESH', 'Inguinal hernioplasty (mesh)', 'General Surgery', 75, 'SPINAL', 30000, 10000, 4000],
  ['IND-ABSCESS', 'Incision & drainage of abscess', 'General Surgery', 20, 'LOCAL', 4000, 1500, 0],
  ['EXCISION-LUMP', 'Excision of lump / lipoma', 'General Surgery', 30, 'LOCAL', 6000, 2500, 0],
  ['HAEMORRHOID', 'Haemorrhoidectomy', 'General Surgery', 45, 'SPINAL', 22000, 8000, 3000],
  ['LSCS', 'Lower segment caesarean section', 'Obstetrics & Gynaecology', 60, 'SPINAL', 35000, 12000, 4000],
  ['TAH', 'Total abdominal hysterectomy', 'Obstetrics & Gynaecology', 120, 'SPINAL', 45000, 15000, 5000],
  ['D-AND-C', 'Dilatation & curettage', 'Obstetrics & Gynaecology', 20, 'SEDATION', 6000, 2500, 1500],
  ['TKR', 'Total knee replacement', 'Orthopaedics', 150, 'SPINAL', 180000, 40000, 8000],
  ['ORIF-RADIUS', 'ORIF distal radius (plating)', 'Orthopaedics', 90, 'REGIONAL_BLOCK', 40000, 15000, 4000],
  ['IMIL-NAIL', 'Intramedullary nailing femur', 'Orthopaedics', 120, 'SPINAL', 60000, 20000, 5000],
  ['PHACO-IOL', 'Phacoemulsification with IOL', 'Ophthalmology', 30, 'LOCAL', 25000, 8000, 1500],
  ['TONSIL', 'Tonsillectomy', 'ENT', 45, 'GA', 20000, 8000, 3500],
  ['SEPTOPLASTY', 'Septoplasty', 'ENT', 60, 'GA', 28000, 10000, 4000],
  ['TURP', 'Transurethral resection of prostate', 'Urology', 75, 'SPINAL', 50000, 18000, 5000],
  ['URS-DJ', 'Ureteroscopy with DJ stenting', 'Urology', 60, 'SPINAL', 40000, 14000, 4000],
  ['CIRCUM', 'Circumcision', 'Urology', 30, 'LOCAL', 8000, 3000, 0],
];

const DEFAULT_OP_NOTE_TEMPLATE = `Pre-operative diagnosis:
Post-operative diagnosis:
Procedure:
Anaesthesia:
Position:
Incision:
Findings:
Procedure details:
Specimens:
Estimated blood loss:
Drains:
Closure:
Complications:
Post-operative plan:`;

module.exports = {
  OT_STATUSES,
  ANAESTHESIA_TYPES,
  TEAM_ROLES,
  WHO_CHECKLIST,
  CHECKLIST_ORDER,
  ALDRETE_FIELDS,
  TIME_MARKERS,
  CANCEL_REASONS,
  DEFAULT_ROOMS,
  DEFAULT_PROCEDURES,
  DEFAULT_OP_NOTE_TEMPLATE,
};
