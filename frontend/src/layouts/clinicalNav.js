/**
 * Single source of truth for clinical workspace navigation.
 * Used by HospitalShell (sidebar) and ClinicalWorkspace (tab routing).
 */

export const ROLE_TABS = {
  hospital_admin: [
    'frontdesk',
    'appointments',
    'wards',
    'vitals',
    'doctor',
    'lab',
    'billing',
    'discharge',
    'ot',
    'store',
    'records',
  ],
  reception: ['frontdesk', 'appointments', 'wards', 'billing', 'discharge'],
  doctor: ['doctor', 'appointments', 'wards', 'ot', 'lab', 'records', 'discharge'],
  nurse: ['wards', 'vitals', 'ot', 'lab', 'store'],
  lab: ['lab', 'records'],
  billing: ['billing', 'discharge', 'frontdesk', 'appointments', 'ot', 'records'],
  pharmacy: ['store'],
  store: ['store'],
};

/** Role → default clinical tab when /app has no valid ?tab= */
export const DEFAULT_HOME = {
  reception: 'frontdesk',
  doctor: 'doctor',
  nurse: 'wards',
  lab: 'lab',
  pharmacy: 'store',
  store: 'store',
  billing: 'billing',
  hospital_admin: 'wards',
};

export const LEGACY_TAB_MAP = {
  reception: 'frontdesk',
  abdm: 'frontdesk',
  'ward-bed-grid': 'wards',
  bedboard: 'wards',
};

/** Sidebar journey groups — same tab ids, professional hospital IA */
export const NAV_GROUPS = [
  { id: 'access', label: 'Patient Access', modules: ['frontdesk', 'appointments'] },
  { id: 'care', label: 'Care Settings', modules: ['wards'] },
  { id: 'clinical', label: 'Clinical Work', modules: ['doctor', 'vitals', 'ot'] },
  { id: 'ancillary', label: 'Ancillary', modules: ['lab', 'store', 'records'] },
  { id: 'exit', label: 'Revenue & Exit', modules: ['billing', 'discharge'] },
];

export const CLINICAL_MODULE_META = [
  { id: 'frontdesk', label: 'Front Desk', tour: 'tab-frontdesk' },
  { id: 'appointments', label: 'Appointments', tour: 'tab-appointments' },
  { id: 'wards', label: 'Bed Board', tour: 'tab-wards' },
  { id: 'vitals', label: 'Vitals', tour: 'tab-vitals' },
  { id: 'doctor', label: 'Doctor Station', tour: 'tab-doctor' },
  { id: 'ot', label: 'Operation Theatre', tour: 'tab-ot' },
  { id: 'records', label: 'Medical Records', tour: 'tab-records' },
  { id: 'lab', label: 'Lab Desk (LIS)', tour: 'tab-lab' },
  { id: 'billing', label: 'Billing', tour: 'tab-billing' },
  { id: 'discharge', label: 'Discharge', tour: 'tab-discharge' },
  { id: 'store', label: 'Hospital Store', tour: 'tab-store' },
];

/** Bed Board / admit location filters (wards.type) */
export const CARE_LOCATIONS = [
  { id: 'ALL', label: 'All', wardTypes: null },
  { id: 'EMERGENCY', label: 'Emergency', wardTypes: ['EMERGENCY'] },
  { id: 'ICU', label: 'ICU', wardTypes: ['ICU'] },
  { id: 'GENERAL', label: 'General Ward', wardTypes: ['GENERAL'] },
  { id: 'OT_RECOVERY', label: 'OT Recovery', wardTypes: ['OT_RECOVERY'] },
];

export const WARD_TYPE_LABELS = {
  EMERGENCY: 'Emergency',
  ICU: 'ICU',
  GENERAL: 'General Ward',
  OT_RECOVERY: 'OT Recovery',
};

export function normalizeClinicalTab(tab, fallback = 'frontdesk') {
  const mapped = LEGACY_TAB_MAP[tab] || tab || fallback;
  return mapped;
}

export function allowedTabsForRoles(roles = []) {
  const set = new Set();
  roles.forEach((role) => (ROLE_TABS[role] || []).forEach((t) => set.add(t)));
  return [...set];
}

/**
 * Pick default home: first matching DEFAULT_HOME among roles
 * (prefer doctor/nurse/reception specialty over hospital_admin when multi-role).
 */
export function defaultHomeForRoles(roles = []) {
  const priority = ['doctor', 'nurse', 'reception', 'lab', 'pharmacy', 'billing', 'hospital_admin'];
  for (const role of priority) {
    if (roles.includes(role) && DEFAULT_HOME[role]) return DEFAULT_HOME[role];
  }
  const allowed = allowedTabsForRoles(roles);
  return allowed[0] || 'frontdesk';
}

export function moduleMetaById(id) {
  return CLINICAL_MODULE_META.find((m) => m.id === id) || null;
}

/** Group vacant beds by ward_type for <optgroup> pickers */
export function groupVacantBedsByWardType(beds = []) {
  const vacant = beds.filter((b) => b.bed_status === 'VACANT');
  const order = ['EMERGENCY', 'ICU', 'GENERAL', 'OT_RECOVERY'];
  const groups = new Map();
  for (const b of vacant) {
    const t = String(b.ward_type || 'GENERAL').toUpperCase();
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(b);
  }
  const ordered = [];
  for (const t of order) {
    if (groups.has(t)) ordered.push({ type: t, label: WARD_TYPE_LABELS[t] || t, beds: groups.get(t) });
  }
  for (const [t, list] of groups) {
    if (!order.includes(t)) ordered.push({ type: t, label: WARD_TYPE_LABELS[t] || t, beds: list });
  }
  return ordered;
}

export function encounterTypeForWardType(wardType) {
  const t = String(wardType || '').toUpperCase();
  if (t === 'EMERGENCY') return 'EMERGENCY';
  return 'IPD';
}
