import React, { useEffect, useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { api } from '../../api/client';
import { txnLabel } from './StockTab';
import { GrnModal } from './ReceiveTab';
import { downloadCsv, errMsg, fmtDateTime, fmtQty, n } from './storeUtils';

const TYPES = ['', 'GRN', 'ISSUE', 'TRANSFER_IN', 'TRANSFER_OUT', 'ADJUST', 'RETURN', 'ISSUE_REVERSED'];

function daysAgoIso(d) {
  const x = new Date();
  x.setDate(x.getDate() - d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

export function LedgerTab({ notify, locationId, version }) {
  const [type, setType] = useState('');
  const [from, setFrom] = useState(daysAgoIso(30));
  const [to, setTo] = useState('');
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [grnRef, setGrnRef] = useState(null);

  useEffect(() => {
    setLoading(true);
    const p = new URLSearchParams({ limit: '1000' });
    if (locationId) p.set('location_id', locationId);
    if (type) p.set('type', type);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    api(`/api/store/transactions?${p}`)
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch((e) => notify.error('Ledger unavailable', errMsg(e)))
      .finally(() => setLoading(false));
  }, [locationId, type, from, to, version, notify]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.item_name, r.item_code, r.patient_name, r.uhid, r.batch_no, r.reference_id, r.notes, r.created_by_name]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [rows, query]);

  const inQty = visible.filter((r) => n(r.qty_change) > 0).reduce((s, r) => s + n(r.qty_change), 0);
  const outQty = visible.filter((r) => n(r.qty_change) < 0).reduce((s, r) => s + n(r.qty_change), 0);

  const openGrn = async (ref) => {
    try {
      const list = await api(`/api/store/grns?limit=500`);
      const hit = (list || []).find((g) => g.grn_no === ref);
      if (hit) setGrnRef(hit.id);
    } catch {
      /* ignore */
    }
  };

  return (
    <div>
      <div className="st-toolbar">
        <div className="st-search">
          <Search size={15} aria-hidden="true" />
          <input className="st-input" placeholder="Item, patient, batch, reference, user" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <label className="st-inline-select">
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Movement type">
            {TYPES.map((t) => (
              <option key={t || 'all'} value={t}>
                {t ? txnLabel(t) : 'All movements'}
              </option>
            ))}
          </select>
        </label>
        <label className="st-date-range">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
          <span>to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
        </label>
        <button
          type="button"
          className="st-btn st-btn-ghost"
          disabled={!visible.length}
          onClick={() =>
            downloadCsv('stock-ledger.csv', [
              { label: 'Date', value: (r) => new Date(r.created_at).toISOString() },
              { label: 'Type', value: (r) => txnLabel(r.transaction_type) },
              { label: 'Item', value: (r) => r.item_name },
              { label: 'Code', value: (r) => r.item_code },
              { label: 'Location', value: (r) => r.location_name },
              { label: 'Qty', value: (r) => n(r.qty_change) },
              { label: 'Balance after', value: (r) => n(r.qty_after) },
              { label: 'Batch', value: (r) => r.batch_no },
              { label: 'Patient', value: (r) => r.patient_name },
              { label: 'UHID', value: (r) => r.uhid },
              { label: 'Reference', value: (r) => r.reference_id },
              { label: 'User', value: (r) => r.created_by_name },
              { label: 'Notes', value: (r) => r.notes },
            ], visible)
          }
        >
          <Download size={15} /> Export CSV
        </button>
      </div>

      <div className="st-table-wrap">
        <table className="st-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Movement</th>
              <th>Item</th>
              <th className="num">Qty</th>
              <th className="num st-hide-sm">Balance</th>
              <th className="st-hide-md">Batch</th>
              <th className="st-hide-md">Patient / reference</th>
              <th className="st-hide-lg">By</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length && (
              <tr>
                <td colSpan={8} className="st-td-empty">
                  Loading…
                </td>
              </tr>
            )}
            {!loading && !visible.length && (
              <tr>
                <td colSpan={8} className="st-td-empty">
                  No movements in this period.
                </td>
              </tr>
            )}
            {visible.map((r) => (
              <tr key={r.id}>
                <td className="st-nowrap">{fmtDateTime(r.created_at)}</td>
                <td>
                  <span className={`st-badge ${n(r.qty_change) >= 0 ? 'success' : 'warning'}`}>{txnLabel(r.transaction_type)}</span>
                  {!locationId && <div className="st-item-sub">{r.location_name}</div>}
                </td>
                <td>
                  <div className="st-item-name">{r.item_name}</div>
                  <div className="st-item-sub">{r.item_code}</div>
                </td>
                <td className={`num st-strong ${n(r.qty_change) >= 0 ? 'st-text-success' : 'st-text-danger'}`}>
                  {n(r.qty_change) > 0 ? '+' : ''}
                  {fmtQty(r.qty_change)}
                </td>
                <td className="num st-hide-sm st-muted">{r.qty_after != null ? fmtQty(r.qty_after) : '—'}</td>
                <td className="st-hide-md st-mono st-small">{r.batch_no || '—'}</td>
                <td className="st-hide-md">
                  {r.patient_name ? (
                    <>
                      {r.patient_name}
                      <div className="st-item-sub">{r.uhid}</div>
                    </>
                  ) : r.reference_type === 'GRN' && r.reference_id ? (
                    <button type="button" className="st-link" onClick={() => openGrn(r.reference_id)}>
                      {r.reference_id}
                    </button>
                  ) : (
                    <span className="st-muted st-small">{r.notes || r.reference_id || '—'}</span>
                  )}
                </td>
                <td className="st-hide-lg st-muted">{r.created_by_name || '—'}</td>
              </tr>
            ))}
          </tbody>
          {visible.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={8}>
                  {visible.length} movements · In +{fmtQty(inQty)} · Out {fmtQty(outQty)}
                  {rows.length >= 1000 ? ' · showing latest 1000, narrow the dates for more' : ''}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {grnRef && <GrnModal id={grnRef} notify={notify} onClose={() => setGrnRef(null)} />}
    </div>
  );
}
