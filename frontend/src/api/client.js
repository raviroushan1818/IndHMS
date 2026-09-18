const ACCESS_KEY = 'indhms_access';
const TENANT_KEY = 'indhms_tenant';

export function getAccessToken() {
  return localStorage.getItem(ACCESS_KEY);
}

export function setAccessToken(token) {
  if (token) localStorage.setItem(ACCESS_KEY, token);
  else localStorage.removeItem(ACCESS_KEY);
}

export function getTenantId() {
  return localStorage.getItem(TENANT_KEY);
}

export function setTenantId(id) {
  if (id) localStorage.setItem(TENANT_KEY, id);
  else localStorage.removeItem(TENANT_KEY);
}

let refreshing = null;

async function refreshAccess() {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    })
      .then(async (r) => {
        if (!r.ok) throw new Error('refresh failed');
        const data = await r.json();
        setAccessToken(data.accessToken);
        return data.accessToken;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

export async function api(path, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };
  if (isFormData && headers['Content-Type']) delete headers['Content-Type'];
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const tenantId = getTenantId();
  if (tenantId) headers['X-Tenant-Id'] = tenantId;

  let res = await fetch(path, { ...options, headers, credentials: 'include' });
  if (res.status === 401 && !path.includes('/api/auth/')) {
    try {
      const newToken = await refreshAccess();
      headers.Authorization = `Bearer ${newToken}`;
      res = await fetch(path, { ...options, headers, credentials: 'include' });
    } catch {
      setAccessToken(null);
      throw new Error('Session expired');
    }
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || res.statusText || 'Request failed');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** Fetch authenticated PDF as blob URL. */
export async function fetchPdfBlob(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const tenantId = getTenantId();
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  if (options.body && !headers['Content-Type'] && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  let res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body,
    credentials: 'include',
  });
  if (res.status === 401) {
    const newToken = await refreshAccess();
    headers.Authorization = `Bearer ${newToken}`;
    res = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: options.body,
      credentials: 'include',
    });
  }
  if (!res.ok) {
    let msg = 'Could not open PDF';
    try {
      const data = await res.json();
      msg = data.error || msg;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

/** Open PDF in a new browser tab for viewing (no forced download). */
export async function viewAuthenticated(path) {
  const url = await fetchPdfBlob(path);
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win) {
    // Popup blocked — fall back to same-tab navigation
    window.location.href = url;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return url;
}

/** Download authenticated binary (e.g. prescription PDF) and save it. */
export async function downloadAuthenticated(path, filename = 'document.pdf') {
  const url = await fetchPdfBlob(path);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return url;
}
