/** Role-aware guided tour steps for the hospital clinical workspace. */

const ALL_STEPS = [
  {
    id: 'welcome',
    title: 'Welcome to IndHMS',
    body: 'Built for Indian hospitals — OPD/IPD registration, wards, doctor desk, pathology, billing in ₹, and ABHA/ABDM. This short tour explains your role-based journey. Skip anytime; reopen from Help.',
    target: '[data-tour="shell-brand"]',
    placement: 'bottom',
  },
  {
    id: 'topnav',
    title: 'Hospital navigation',
    body: 'Use the left sidebar grouped by hospital journey: Patient Access, Care Settings, Clinical Work, Ancillary, and Revenue & Exit. Collapse the sidebar for more workspace. Help replays this guide.',
    target: '[data-tour="shell-nav"]',
    placement: 'right',
  },
  {
    id: 'stats',
    title: 'Ward occupancy',
    body: 'Live bed census for your hospital — occupied, vacant, and pending housekeeping after discharge.',
    target: '[data-tour="clinical-stats"]',
    placement: 'bottom',
    tab: null,
  },
  {
    id: 'modules',
    title: 'Clinical modules',
    body: 'Modules are grouped for hospital flow — Front Desk, Bed Board (ER/ICU/Ward filters), Doctor, Lab, Pharmacy, Hospital Store, Billing, and Discharge. Only modules allowed for your role appear.',
    target: '[data-tour="clinical-tabs"]',
    placement: 'right',
  },
  {
    id: 'frontdesk',
    title: 'Front Desk',
    body: 'One desk for reception: find or register a patient (manual, scan ABHA, create ABHA, or verify ABHA), then book an appointment, open walk-in OPD, or admit to IPD/Emergency. Use the day list to check patients into the doctor queue.',
    target: '[data-tour="tab-frontdesk"]',
    placement: 'right',
    tab: 'frontdesk',
    roles: ['hospital_admin', 'reception', 'billing'],
  },
  {
    id: 'frontdesk-panel',
    title: 'Patient → action → queue',
    body: 'Step 1 select/register the patient. Step 2 choose Walk-in OPD, Book appointment, or IPD. Walk-ins and appointments both appear in today’s list — use Patient Arrival for billing and check-in.',
    target: '[data-tour="panel-frontdesk"]',
    placement: 'top',
    tab: 'frontdesk',
    roles: ['hospital_admin', 'reception', 'billing'],
  },
  {
    id: 'appointments',
    title: 'Appointments',
    body: 'Day board per doctor, weekly view, slot or token booking with live availability, reschedule/cancel with history, online booking requests and follow-ups. Doctors set their own OPD sessions and leave under Availability.',
    target: '[data-tour="tab-appointments"]',
    placement: 'right',
    tab: 'appointments',
    roles: ['hospital_admin', 'reception', 'doctor'],
  },
  {
    id: 'wards',
    title: 'Bed Board',
    body: 'Filter by Emergency, ICU, General Ward, or OT Recovery. Open an occupied bed for the care chart. Use Transfer to move patients ER ↔ ICU ↔ Ward. Cleaning beds clear to vacant when clicked.',
    target: '[data-tour="tab-wards"]',
    placement: 'right',
    tab: 'wards',
    roles: ['hospital_admin', 'reception', 'doctor', 'nurse'],
  },
  {
    id: 'vitals',
    title: 'Nurse vitals desk',
    body: 'Nurses can open Vitals, pick any active OPD/IPD/Emergency patient, and record weight, temperature, pulse, BP, and SpO2 before or during the doctor visit.',
    target: '[data-tour="tab-vitals"]',
    placement: 'right',
    tab: 'vitals',
    roles: ['nurse', 'hospital_admin'],
  },
  {
    id: 'doctor',
    title: 'Doctor New Visit desk',
    body: 'Work the waiting queue (OPD + admitted). Record vitals, complaints, diagnosis, medicines, diet, services, and labs. Refer to IPD or Emergency for first admit; Transfer bed for ER↔ICU↔Ward moves; Refer to hospital for external letters.',
    target: '[data-tour="tab-doctor"]',
    placement: 'right',
    tab: 'doctor',
    roles: ['hospital_admin', 'doctor'],
  },
  {
    id: 'doctor-panel',
    title: 'Complete the consult',
    body: 'Queue left, clinical form centre, last visit right. Refer to IPD/Emergency assigns a first bed; Transfer bed moves care settings; Refer to hospital issues an external PDF without auto-discharge.',
    target: '[data-tour="panel-doctor"]',
    placement: 'top',
    tab: 'doctor',
    roles: ['hospital_admin', 'doctor'],
  },
  {
    id: 'records',
    title: 'Medical records',
    body: 'Administrators, doctors, and billing can open Medical Records to search any patient, review the full visit timeline, and open encounter details for accountability.',
    target: '[data-tour="tab-records"]',
    placement: 'right',
    tab: 'records',
    roles: ['hospital_admin', 'doctor', 'billing'],
  },
  {
    id: 'lab',
    title: 'Pathology / LIS desk',
    body: 'Accept samples, enter results, and verify reports. Once accepted, nursing cannot cancel — protecting lab workflow integrity.',
    target: '[data-tour="tab-lab"]',
    placement: 'right',
    tab: 'lab',
    roles: ['hospital_admin', 'doctor', 'nurse', 'lab'],
  },
  {
    id: 'store',
    title: 'Hospital Store',
    body: 'Track linen and consumables stock, receive GRN, issue items to encounters, and monitor low-stock alerts. Bed Board also writes to this inventory ledger.',
    target: '[data-tour="tab-store"]',
    placement: 'right',
    tab: 'store',
    roles: ['hospital_admin', 'pharmacy', 'nurse'],
  },
  {
    id: 'billing',
    title: 'Billing (INR)',
    body: 'Open Billing to sync clinical charges into the GST billing product, collect Cash/UPI/Card, and print tax invoices. Clear dues before Normal/Referred/DAMA/LAMA discharge.',
    target: '[data-tour="tab-billing"]',
    placement: 'right',
    tab: 'billing',
    roles: ['hospital_admin', 'reception', 'billing'],
  },
  {
    id: 'discharge',
    title: 'Discharge desk',
    body: 'Use the Discharge tab for Normal, Referred, DAMA, LAMA, or Death. Normal/Referred/DAMA/LAMA require cleared dues; Death may bypass the billing gate under hospital policy. After Doctor Station issues a referral, finish IPD exit here as Referred.',
    target: '[data-tour="tab-discharge"]',
    placement: 'right',
    tab: 'discharge',
    roles: ['hospital_admin', 'reception', 'billing', 'doctor'],
  },
  {
    id: 'help',
    title: 'Need a refresher?',
    body: 'Click Help anytime to replay this tour. Your available modules follow your hospital role.',
    target: '[data-tour="shell-help"]',
    placement: 'bottom',
  },
];

export function buildTourSteps(roles = []) {
  const roleSet = new Set(roles);
  const isAdmin = roleSet.has('hospital_admin');
  return ALL_STEPS.filter((step) => {
    if (!step.roles?.length) return true;
    if (isAdmin) return true;
    return step.roles.some((r) => roleSet.has(r));
  });
}

export function tourStorageKey(userId, tenantId) {
  return `indhms.tour.v1.${userId || 'anon'}.${tenantId || 'none'}`;
}
