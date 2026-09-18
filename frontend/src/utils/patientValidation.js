const GOVT_ID_TYPES = [
  { value: 'AADHAAR', label: 'Aadhaar' },
  { value: 'PAN', label: 'PAN' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'DRIVING_LICENCE', label: 'Driving licence' },
  { value: 'VOTER_ID', label: 'Voter ID' },
  { value: 'OTHER', label: 'Other' },
];

const VITALS_DEFAULTS = {
  weight_kg: '',
  temp_c: '37.0',
  pulse_bpm: '72',
  bp_systolic: '120',
  bp_diastolic: '80',
  spo2: '98',
};

const BILLING_SKIP_OPTIONS = [
  { value: 'bridge_down', label: 'Billing bridge unavailable' },
  { value: 'staff_discretion', label: 'Staff discretion' },
  { value: 'collect_later', label: 'Collect later' },
];

const VITALS_SKIP_OPTIONS = [
  { value: 'deferred_to_consult', label: 'Deferred to consult room' },
  { value: 'staff_discretion', label: 'Staff discretion' },
];

function digitsOnly(value, len) {
  const d = String(value || '').replace(/\D/g, '');
  return len ? d.slice(0, len) : d;
}

function trimOrEmpty(value) {
  return String(value || '').trim();
}

/** Verhoeff Aadhaar check (same algorithm as backend). */
function isValidAadhaar(value) {
  const D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
  ];
  const P = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
  ];
  const digits = digitsOnly(value, 12);
  if (digits.length !== 12 || !/^[2-9]/.test(digits)) return false;
  let c = 0;
  const reversed = digits.split('').reverse().map(Number);
  for (let i = 0; i < reversed.length; i += 1) {
    c = D[c][P[i % 8][reversed[i]]];
  }
  return c === 0;
}

function ageYears(dob) {
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

function validateGovtId(type, number) {
  const t = trimOrEmpty(type);
  const n = trimOrEmpty(number);
  if (!t && !n) return null;
  if (!t) return 'Select a government ID type.';
  if (!n) return 'Enter the government ID number.';
  if (t === 'AADHAAR') {
    if (!isValidAadhaar(n)) return 'Enter a valid 12-digit Aadhaar number.';
    return null;
  }
  if (t === 'PAN') {
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(n)) return 'PAN must look like ABCDE1234F.';
    return null;
  }
  if (t === 'PASSPORT') {
    if (!/^[A-Z0-9]{6,12}$/i.test(n.replace(/\s+/g, ''))) return 'Enter a valid passport number.';
    return null;
  }
  if (t === 'DRIVING_LICENCE') {
    const dl = n.replace(/\s+/g, '');
    if (dl.length < 8 || dl.length > 20) return 'Enter a valid driving licence number.';
    return null;
  }
  if (t === 'VOTER_ID') {
    const voter = n.replace(/\s+/g, '');
    if (!/^[A-Z]{3}[0-9]{7}$/i.test(voter) && !/^[A-Z0-9]{8,12}$/i.test(voter)) {
      return 'Enter a valid voter ID number.';
    }
    return null;
  }
  if (n.length < 3 || n.length > 40) return 'Government ID number looks invalid.';
  return null;
}

/**
 * Validate patient form fields. Returns { ok, errors }.
 * @param {object} form
 * @param {{ requireCore?: boolean }} opts - requireCore=true for registration
 */
function validatePatientForm(form, opts = {}) {
  const requireCore = opts.requireCore !== false;
  const errors = {};

  const full_name = trimOrEmpty(form.full_name);
  if (requireCore || full_name) {
    if (!full_name || full_name.length < 2 || full_name.length > 100) {
      errors.full_name = 'Full name must be 2–100 characters.';
    }
  }

  if (requireCore || form.date_of_birth) {
    const dob = trimOrEmpty(form.date_of_birth);
    if (!dob) {
      if (requireCore) errors.date_of_birth = 'Date of birth is required.';
    } else {
      const age = ageYears(dob);
      if (age == null || age < 0) errors.date_of_birth = 'Enter a valid date of birth.';
      else if (age > 120) errors.date_of_birth = 'Date of birth looks invalid (age over 120).';
    }
  }

  const phoneRaw = trimOrEmpty(form.phone_number);
  if (phoneRaw) {
    let phone = digitsOnly(phoneRaw);
    if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2);
    if (phone.length === 11 && phone.startsWith('0')) phone = phone.slice(1);
    if (!/^[6-9]\d{9}$/.test(phone)) {
      errors.phone_number = 'Enter a valid 10-digit Indian mobile number.';
    }
  }

  const abha_id = trimOrEmpty(form.abha_id);
  if (abha_id && !/^[a-zA-Z0-9._-]+@[a-zA-Z]+$/.test(abha_id)) {
    errors.abha_id = 'ABHA ID should look like name@abdm.';
  }

  const abha_number = trimOrEmpty(form.abha_number);
  if (abha_number) {
    const digits = digitsOnly(abha_number);
    if (digits.length !== 14) {
      errors.abha_number = 'ABHA number must be 14 digits (91-XXXX-XXXX-XXXX).';
    }
  }

  const care_of = trimOrEmpty(form.care_of);
  if (care_of && care_of.length > 255) {
    errors.care_of = 'Care of must be under 255 characters.';
  }

  const govtErr = validateGovtId(form.govt_id_type, form.govt_id_number);
  if (govtErr) errors.govt_id_number = govtErr;

  const line1 = trimOrEmpty(form.address_line1);
  const line2 = trimOrEmpty(form.address_line2);
  const city = trimOrEmpty(form.city);
  const state = trimOrEmpty(form.state);
  const pincode = trimOrEmpty(form.pincode);
  const anyAddr = Boolean(line1 || line2 || city || state || pincode);
  if (anyAddr) {
    if (!line1) errors.address_line1 = 'Address line 1 is required when address is provided.';
    if (!city) errors.city = 'City is required when address is provided.';
    if (!pincode || !/^\d{6}$/.test(pincode)) {
      errors.pincode = 'Enter a valid 6-digit pincode.';
    }
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

function formatINR(n) {
  const num = Number(n) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(num);
}

export {
  GOVT_ID_TYPES,
  VITALS_DEFAULTS,
  BILLING_SKIP_OPTIONS,
  VITALS_SKIP_OPTIONS,
  validatePatientForm,
  formatINR,
};
