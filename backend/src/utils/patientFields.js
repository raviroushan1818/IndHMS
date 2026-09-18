const { isValidAadhaar, digitsOnly } = require('./aadhaar');

const GOVT_ID_TYPES = ['AADHAAR', 'PAN', 'PASSPORT', 'DRIVING_LICENCE', 'VOTER_ID', 'OTHER'];

function trimOrNull(value) {
  if (value == null) return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

function normalizePhone(value) {
  const digits = digitsOnly(value);
  if (!digits) return null;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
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
  const t = trimOrNull(type);
  const n = trimOrNull(number);
  if (!t && !n) return { govt_id_type: null, govt_id_number: null };
  if (!t) return { error: 'Select a government ID type.' };
  if (!GOVT_ID_TYPES.includes(t)) return { error: 'Invalid government ID type.' };
  if (!n) return { error: 'Enter the government ID number.' };

  if (t === 'AADHAAR') {
    const digits = digitsOnly(n, 12);
    if (!isValidAadhaar(digits)) return { error: 'Enter a valid 12-digit Aadhaar number.' };
    return { govt_id_type: t, govt_id_number: digits };
  }
  if (t === 'PAN') {
    const pan = n.toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      return { error: 'PAN must look like ABCDE1234F.' };
    }
    return { govt_id_type: t, govt_id_number: pan };
  }
  if (t === 'PASSPORT') {
    const passport = n.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9]{6,12}$/.test(passport)) {
      return { error: 'Enter a valid passport number.' };
    }
    return { govt_id_type: t, govt_id_number: passport };
  }
  if (t === 'DRIVING_LICENCE') {
    const dl = n.toUpperCase().replace(/\s+/g, '');
    if (dl.length < 8 || dl.length > 20) return { error: 'Enter a valid driving licence number.' };
    return { govt_id_type: t, govt_id_number: dl };
  }
  if (t === 'VOTER_ID') {
    const voter = n.toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z]{3}[0-9]{7}$/.test(voter) && !/^[A-Z0-9]{8,12}$/.test(voter)) {
      return { error: 'Enter a valid voter ID number.' };
    }
    return { govt_id_type: t, govt_id_number: voter };
  }
  if (n.length < 3 || n.length > 40) return { error: 'Government ID number looks invalid.' };
  return { govt_id_type: t, govt_id_number: n };
}

function validateAddress(body) {
  const address_line1 = trimOrNull(body.address_line1);
  const address_line2 = trimOrNull(body.address_line2);
  const city = trimOrNull(body.city);
  const state = trimOrNull(body.state);
  const pincode = trimOrNull(body.pincode);
  const any = Boolean(address_line1 || address_line2 || city || state || pincode);
  if (!any) {
    return {
      address_line1: null,
      address_line2: null,
      city: null,
      state: null,
      pincode: null,
    };
  }
  if (!address_line1) return { error: 'Address line 1 is required when address is provided.' };
  if (!city) return { error: 'City is required when address is provided.' };
  if (!pincode || !/^\d{6}$/.test(pincode)) {
    return { error: 'Enter a valid 6-digit pincode.' };
  }
  return { address_line1, address_line2, city, state, pincode };
}

/**
 * Normalize and validate patient registration / update fields.
 * @param {object} body
 * @param {{ partial?: boolean }} opts - when partial, only validate provided keys (for PATCH)
 */
function sanitizePatientFields(body = {}, opts = {}) {
  const partial = Boolean(opts.partial);
  const errors = {};
  const out = {};

  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

  if (!partial || has('full_name')) {
    const full_name = trimOrNull(body.full_name);
    if (!full_name || full_name.length < 2 || full_name.length > 100) {
      errors.full_name = 'Full name must be 2–100 characters.';
    } else {
      out.full_name = full_name;
    }
  }

  if (!partial || has('gender')) {
    const gender = trimOrNull(body.gender) || 'Male';
    if (!['Male', 'Female', 'Other'].includes(gender)) {
      errors.gender = 'Select a valid gender.';
    } else {
      out.gender = gender;
    }
  }

  if (!partial || has('date_of_birth')) {
    const date_of_birth = trimOrNull(body.date_of_birth);
    if (!date_of_birth) {
      errors.date_of_birth = 'Date of birth is required.';
    } else {
      const age = ageYears(date_of_birth);
      if (age == null || age < 0) {
        errors.date_of_birth = 'Enter a valid date of birth.';
      } else if (age > 120) {
        errors.date_of_birth = 'Date of birth looks invalid (age over 120).';
      } else {
        out.date_of_birth = date_of_birth;
      }
    }
  }

  if (!partial || has('phone_number')) {
    const raw = trimOrNull(body.phone_number);
    if (!raw) {
      out.phone_number = null;
    } else {
      const phone = normalizePhone(raw);
      if (!phone || !/^[6-9]\d{9}$/.test(phone)) {
        errors.phone_number = 'Enter a valid 10-digit Indian mobile number.';
      } else {
        out.phone_number = phone;
      }
    }
  }

  if (!partial || has('abha_id')) {
    const abha_id = trimOrNull(body.abha_id);
    if (abha_id && !/^[a-zA-Z0-9._-]+@[a-zA-Z]+$/.test(abha_id)) {
      errors.abha_id = 'ABHA ID should look like name@abdm.';
    } else {
      out.abha_id = abha_id ? abha_id.toLowerCase() : null;
    }
  }

  if (!partial || has('abha_number')) {
    const abha_number = trimOrNull(body.abha_number);
    if (!abha_number) {
      out.abha_number = null;
    } else {
      const digits = digitsOnly(abha_number);
      if (digits.length !== 14) {
        errors.abha_number = 'ABHA number must be 14 digits (91-XXXX-XXXX-XXXX).';
      } else {
        out.abha_number = `${digits.slice(0, 2)}-${digits.slice(2, 6)}-${digits.slice(6, 10)}-${digits.slice(10, 14)}`;
      }
    }
  }

  if (!partial || has('care_of')) {
    const care_of = trimOrNull(body.care_of);
    if (care_of && care_of.length > 255) {
      errors.care_of = 'Care of must be under 255 characters.';
    } else {
      out.care_of = care_of;
    }
  }

  if (!partial || has('govt_id_type') || has('govt_id_number')) {
    const govt = validateGovtId(
      has('govt_id_type') ? body.govt_id_type : body.govt_id_type,
      has('govt_id_number') ? body.govt_id_number : body.govt_id_number
    );
    if (govt.error) {
      errors.govt_id_number = govt.error;
    } else {
      out.govt_id_type = govt.govt_id_type;
      out.govt_id_number = govt.govt_id_number;
    }
  }

  if (
    !partial ||
    has('address_line1') ||
    has('address_line2') ||
    has('city') ||
    has('state') ||
    has('pincode')
  ) {
    const addr = validateAddress(body);
    if (addr.error) {
      errors.address_line1 = addr.error;
    } else {
      Object.assign(out, addr);
    }
  }

  return { ok: Object.keys(errors).length === 0, errors, fields: out };
}

module.exports = {
  GOVT_ID_TYPES,
  sanitizePatientFields,
  trimOrNull,
};
