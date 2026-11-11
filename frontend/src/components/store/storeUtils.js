import { getAccessToken, getTenantId } from '../../api/client';

export const ITEM_TYPES = [
  { id: 'store_consumable', label: 'Consumable' },
  { id: 'medicine', label: 'Medicine' },
  { id: 'surgical', label: 'Surgical' },
  { id: 'implant', label: 'Implant' },
  { id: 'equipment', label: 'Equipment' },
  { id: 'store_linen', label: 'Linen' },
  { id: 'general', label: 'General' },
];

export const GST_RATES = [0, 5, 12, 18, 28];

export function typeLabel(id) {
  return ITEM_TYPES.find((t) => t.id === id)?.label || (id ? String(id).replace(/^store_/, '') : '—');
}

export function n(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

export function fmtQty(v) {
  const x = n(v);
  return Number.isInteger(x) ? x.toLocaleString('en-IN') : x.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

export function fmtMoney(v, { compact = false } = {}) {
  const x = n(v);
  if (compact && Math.abs(x) >= 100000) {
    return `₹${(x / 100000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} L`;
  }
  return `₹${x.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtDate(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function fmtDateTime(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function fmtExpiry(v) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export function daysUntil(v) {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return Math.round((d - today) / 86400000);
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Stock status used for badges and filters. */
export function stockStatus(row) {
  const qty = n(row.qty_on_hand);
  const reorder = n(row.reorder_level);
  if (n(row.expired_qty) > 0) return { id: 'expired', label: 'Has expired', tone: 'danger' };
  if (qty <= 0) return { id: 'out', label: 'Out of stock', tone: 'danger' };
  if (reorder > 0 && qty <= reorder) return { id: 'low', label: 'Low stock', tone: 'warning' };
  if (n(row.expiring_qty) > 0) return { id: 'expiring', label: 'Expiring soon', tone: 'warning' };
  if (row.max_level && qty > n(row.max_level)) return { id: 'over', label: 'Overstocked', tone: 'info' };
  return { id: 'ok', label: 'In stock', tone: 'success' };
}

export function errMsg(e) {
  return e?.data?.error || e?.message || 'Something went wrong';
}

export function downloadCsv(filename, columns, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(c.value(r))).join(','))].join(
    '\n'
  );
  const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Open an authenticated file (e.g. archived bill) in a new tab. */
export async function openAuthedFile(path) {
  const win = window.open('', '_blank');
  const headers = {};
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const tenantId = getTenantId();
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(path, { headers, credentials: 'include' });
  if (!res.ok) {
    if (win) win.close();
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'File could not be opened');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (win) win.location.href = url;
  else window.open(url, '_blank');
}

/** Case-insensitive multi-word match against item fields. */
export function itemMatches(item, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const hay = [item.name, item.code, item.barcode, item.manufacturer, item.hsn_code].filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}
