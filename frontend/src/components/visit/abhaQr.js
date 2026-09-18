/**
 * Parse ABHA card / share QR payloads (JSON, URL, PHR address, or raw token).
 */
export function mapAbhaGender(g) {
  const v = String(g || '').trim().toUpperCase();
  if (v === 'F' || v.startsWith('FEM')) return 'Female';
  if (v === 'O' || v.startsWith('OTH')) return 'Other';
  if (v === 'M' || v.startsWith('MAL')) return 'Male';
  return g || 'Male';
}

export function mapAbhaDob(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  return s;
}

export function parseAbhaQr(raw) {
  const text = String(raw || '').trim();
  if (!text) return { kind: 'empty' };

  try {
    const u = new URL(text);
    const token =
      u.searchParams.get('token') ||
      u.searchParams.get('shareToken') ||
      u.searchParams.get('share-token');
    const abha_id =
      u.searchParams.get('abhaAddress') ||
      u.searchParams.get('abha') ||
      u.searchParams.get('hid');
    const abha_number = u.searchParams.get('abhaNumber') || u.searchParams.get('hidn');
    if (token || abha_id || abha_number) {
      return {
        kind: token ? 'share' : 'profile',
        share_token: token || '',
        profile: {
          full_name: u.searchParams.get('name') || '',
          gender: mapAbhaGender(u.searchParams.get('gender')),
          date_of_birth: mapAbhaDob(u.searchParams.get('dob') || u.searchParams.get('dateOfBirth')),
          phone_number: u.searchParams.get('mobile') || u.searchParams.get('phone') || '',
          abha_id: abha_id || '',
          abha_number: abha_number || '',
        },
        raw: text,
      };
    }
  } catch {
    /* not a URL */
  }

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const j = JSON.parse(text);
      const obj = Array.isArray(j) ? j[0] : j;
      const share_token = obj.token || obj.shareToken || obj.share_token || '';
      const profile = {
        full_name: obj.name || obj.fullName || obj.full_name || '',
        gender: mapAbhaGender(obj.gender || obj.genderName),
        date_of_birth: mapAbhaDob(obj.dob || obj.dateOfBirth || obj.date_of_birth),
        phone_number: String(obj.mobile || obj.phoneNumber || obj.phone_number || obj.phone || ''),
        abha_id: obj.hid || obj.abhaAddress || obj.abha_id || obj.preferredAbhaAddress || '',
        abha_number: obj.hidn || obj.abhaNumber || obj.abha_number || obj.healthIdNumber || '',
      };
      const hasProfile = Boolean(
        profile.full_name || profile.abha_id || profile.abha_number || profile.phone_number
      );
      if (share_token && !hasProfile) return { kind: 'share', share_token, profile, raw: text };
      if (hasProfile) return { kind: 'profile', share_token, profile, raw: text };
    } catch {
      /* fall through */
    }
  }

  if (/^[^\s]+@[^\s]+$/.test(text)) {
    return {
      kind: 'profile',
      profile: {
        full_name: '',
        gender: 'Male',
        date_of_birth: '',
        phone_number: '',
        abha_id: text,
        abha_number: '',
      },
      raw: text,
    };
  }

  return { kind: 'share', share_token: text, raw: text };
}

export function profileFromQr(parsed) {
  const p = parsed?.profile || {};
  return {
    full_name: p.full_name || '',
    gender: p.gender || 'Male',
    date_of_birth: p.date_of_birth || '',
    phone_number: p.phone_number || '',
    abha_id: p.abha_id || '',
    abha_number: p.abha_number || '',
  };
}
