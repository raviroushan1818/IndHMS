import React, { useEffect, useMemo, useState } from 'react';
import { Download, Search, X, ArrowUpDown, SlidersHorizontal } from 'lucide-react';
import { api } from '../../api/client';
import {
  ITEM_TYPES,
  daysUntil,
  downloadCsv,
  errMsg,
  fmtDateTime,
  fmtExpiry,
  fmtMoney,
  fmtQty,
  itemMatches,
  n,
  stockStatus,
  typeLabel,
} from './storeUtils';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'low', label: 'Low' },
  { id: 'out', label: 'Out of stock' },
  { id: 'expiring', label: 'Expiring' },
  { id: 'expired', label: 'Expired' },
  { id: 'over', label: 'Overstocked' },
];

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  qty: (a, b) => n(a.qty_on_hand) - n(b.qty_on_hand),
  value: (a, b) => n(a.stock_value) - n(b.stock_value),
  expiry: (a, b) => (a.nearest_expiry || '9999').localeCompare(b.nearest_expiry || '9999'),
  moved: (a, b) => (a.last_movement_at || '').localeCompare(b.last_movement_at || ''),
};

function matchesFilter(row, filter) {
  if (filter === 'all') return true;
  const qty = n(row.qty_on_hand);
  if (filter === 'low') return n(row.reorder_level) > 0 && qty <= n(row.reorder_level) && qty > 0;
  if (filter === 'out') return qty <= 0;
  if (filter === 'expiring') return n(row.expiring_qty) > 0;
  if (filter === 'expired') return n(row.expired_qty) > 0;
  if (filter === 'over') return row.max_level && qty > n(row.max_level);
  return true;
}

export function StockTab({ notify, can, locationId, location, version, refresh, filter, setFilter }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState({ key: 'name', dir: 1 });
  const [detail, setDetail] = useState(null);

  useEffect(() => {
    setLoading(true);
    api(`/api/store/stock${locationId ? `?location_id=${encodeURIComponent(locationId)}` : ''}`)
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch((e) => notify.error('Stock unavailable', errMsg(e)))
      .finally(() => setLoading(false));
  }, [locationId, version, notify]);

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, rows.filter((r) => matchesFilter(r, f.id)).length])), [rows]);

  const visible = useMemo(() => {
    const out = rows.filter((r) => matchesFilter(r, filter) && (!category || r.item_type === category) && itemMatches(r, query));
    const cmp = SORTS[sort.key] || SORTS.name;
    return out.sort((a, b) => cmp(a, b) * sort.dir || a.name.localeCompare(b.name));
  }, [rows, filter, category, query, sort]);

  const totalValue = visible.reduce((s, r) => s + n(r.stock_value), 0);

  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key ? -s.dir : key === 'name' || key === 'expiry' ? 1 : -1 }));
  const SortHead = ({ k, children, className = '' }) => (
    <th className={`st-sortable ${className}`} onClick={() => sortBy(k)} aria-sort={sort.key === k ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
      {children} <ArrowUpDown size={12} className={sort.key === k ? 'on' : ''} />
    </th>
  );

  const exportCsv = () =>
    downloadCsv(`stock-${(location?.name || 'all-locations').replace(/\s+/g, '-').toLowerCase()}.csv`, [
      { label: 'Code', value: (r) => r.code },
      { label: 'Item', value: (r) => r.name },
      { label: 'Category', value: (r) => typeLabel(r.item_type) },
      { label: 'Barcode', value: (r) => r.barcode },
      { label: 'UOM', value: (r) => r.uom },
      { label: 'On hand', value: (r) => n(r.qty_on_hand) },
      { label: 'Reorder level', value: (r) => n(r.reorder_level) },
      { label: 'Last cost', value: (r) => n(r.last_purchase_rate) },
      { label: 'MRP', value: (r) => r.mrp ?? '' },
      { label: 'Patient price', value: (r) => r.price ?? '' },
      { label: 'Stock value', value: (r) => n(r.stock_value) },
      { label: 'Nearest expiry', value: (r) => r.nearest_expiry || '' },
      { label: 'Expired qty', value: (r) => n(r.expired_qty) },
      { label: 'Status', value: (r) => stockStatus(r).label },
    ], visible);

  return (
    <div>
      <div className="st-toolbar">
        <div className="st-search">
          <Search size={15} aria-hidden="true" />
          <input
            className="st-input"
            placeholder="Search or scan: name, code, barcode, maker"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search stock"
          />
          {query && (
            <button type="button" className="st-icon-btn" onClick={() => setQuery('')} aria-label="Clear search">
              <X size={14} />
            </button>
          )}
        </div>
        <label className="st-inline-select">
          <SlidersHorizontal size={14} aria-hidden="true" />
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {ITEM_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="st-btn st-btn-ghost" onClick={exportCsv} disabled={!visible.length}>
          <Download size={15} /> Export CSV
        </button>
      </div>

      <div className="st-chips" role="tablist" aria-label="Stock status">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            className={`st-chip ${filter === f.id ? 'on' : ''}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
            <span>{counts[f.id] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="st-table-wrap">
        <table className="st-table">
          <thead>
            <tr>
              <SortHead k="name">Item</SortHead>
              <th className="st-hide-md">Category</th>
              <SortHead k="qty" className="num">On hand</SortHead>
              <th className="num st-hide-md">Reorder</th>
              <th className="num st-hide-lg">Last cost</th>
              <SortHead k="value" className="num st-hide-md">Value</SortHead>
              <SortHead k="expiry" className="st-hide-sm">Nearest expiry</SortHead>
              <SortHead k="moved" className="st-hide-lg">Last movement</SortHead>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length && (
              <tr>
                <td colSpan={9} className="st-td-empty">
                  Loading stock…
                </td>
              </tr>
            )}
            {!loading && !visible.length && (
              <tr>
                <td colSpan={9} className="st-td-empty">
                  {rows.length ? 'No items match these filters.' : 'No items yet — add them under Items & vendors, or receive a bill.'}
                </td>
              </tr>
            )}
            {visible.map((r) => {
              const st = stockStatus(r);
              const days = daysUntil(r.nearest_expiry);
              return (
                <tr key={r.store_item_id} className="st-row-click" onClick={() => setDetail(r)}>
                  <td>
                    <div className="st-item-name">{r.name}</div>
                    <div className="st-item-sub">
                      {r.code}
                      {r.barcode ? ` · ${r.barcode}` : ''}
                    </div>
                  </td>
                  <td className="st-hide-md">{typeLabel(r.item_type)}</td>
                  <td className="num st-strong">
                    {fmtQty(r.qty_on_hand)} <small className="st-muted">{r.uom}</small>
                  </td>
                  <td className="num st-hide-md">{n(r.reorder_level) ? fmtQty(r.reorder_level) : '—'}</td>
                  <td className="num st-hide-lg">{r.last_purchase_rate ? fmtMoney(r.last_purchase_rate) : '—'}</td>
                  <td className="num st-hide-md">{n(r.stock_value) ? fmtMoney(r.stock_value) : '—'}</td>
                  <td className={`st-hide-sm ${days !== null && days < 30 ? 'st-text-warning' : ''}`}>
                    {r.nearest_expiry ? fmtExpiry(r.nearest_expiry) : '—'}
                    {n(r.expired_qty) > 0 && <div className="st-text-danger st-small">{fmtQty(r.expired_qty)} expired</div>}
                  </td>
                  <td className="st-hide-lg st-muted">{r.last_movement_at ? fmtDateTime(r.last_movement_at) : '—'}</td>
                  <td>
                    <span className={`st-badge ${st.tone}`}>{st.label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {visible.length > 0 && (
            <tfoot>
              <tr>
                <td colSpan={9}>
                  {visible.length} item{visible.length === 1 ? '' : 's'} · Stock value {fmtMoney(totalValue)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {detail && (
        <StockDetail
          row={detail}
          locationId={locationId}
          can={can}
          notify={notify}
          onClose={() => setDetail(null)}
          onChanged={() => {
            setDetail(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}

const TXN_LABELS = {
  GRN: 'Received',
  ISSUE: 'Issued',
  ISSUE_REVERSED: 'Issue reversed',
  RETURN: 'Returned',
  ADJUST: 'Adjusted',
  TRANSFER_IN: 'Transfer in',
  TRANSFER_OUT: 'Transfer out',
};

export function txnLabel(t) {
  return TXN_LABELS[t] || String(t || '').replace(/_/g, ' ').toLowerCase();
}

function StockDetail({ row, locationId, can, notify, onClose, onChanged }) {
  const [data, setData] = useState(null);
  const [adjustOpen, setAdjustOpen] = useState(false);

  useEffect(() => {
    api(`/api/store/stock/${row.store_item_id}${locationId ? `?location_id=${encodeURIComponent(locationId)}` : ''}`)
      .then(setData)
      .catch((e) => notify.error('Item detail unavailable', errMsg(e)));
  }, [row.store_item_id, locationId, notify]);

  return (
    <div className="st-drawer-backdrop" onMouseDown={onClose}>
      <aside className="st-drawer" onMouseDown={(e) => e.stopPropagation()} aria-label={`${row.name} stock detail`}>
        <div className="st-modal-head">
          <div>
            <h3>{row.name}</h3>
            <div className="st-muted st-small">
              {row.code} · {typeLabel(row.item_type)}
              {row.barcode ? ` · Barcode ${row.barcode}` : ''}
              {row.hsn_code ? ` · HSN ${row.hsn_code}` : ''}
            </div>
          </div>
          <button type="button" className="st-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="st-stat-row">
          <div>
            <span>On hand</span>
            <strong>
              {fmtQty(row.qty_on_hand)} {row.uom}
            </strong>
          </div>
          <div>
            <span>Reorder at</span>
            <strong>{n(row.reorder_level) ? fmtQty(row.reorder_level) : '—'}</strong>
          </div>
          <div>
            <span>Last cost</span>
            <strong>{row.last_purchase_rate ? fmtMoney(row.last_purchase_rate) : '—'}</strong>
          </div>
          <div>
            <span>Patient price</span>
            <strong>{row.price != null ? fmtMoney(row.price) : '—'}</strong>
          </div>
        </div>

        {can.adjust && (
          <div className="st-drawer-actions">
            <button type="button" className="st-btn st-btn-ghost" onClick={() => setAdjustOpen((v) => !v)} disabled={!locationId}>
              Adjust / write off
            </button>
            {!locationId && <span className="st-muted st-small">Pick a location to adjust stock.</span>}
          </div>
        )}
        {adjustOpen && locationId && (
          <AdjustForm row={row} batches={data?.batches || []} locationId={locationId} notify={notify} onDone={onChanged} />
        )}

        <h4 className="st-section-title">Batches</h4>
        {!data ? (
          <p className="st-muted">Loading…</p>
        ) : data.batches.length ? (
          <table className="st-table compact">
            <thead>
              <tr>
                <th>Batch</th>
                <th>Expiry</th>
                {!locationId && <th>Location</th>}
                <th className="num">Qty</th>
                <th className="num">Cost</th>
              </tr>
            </thead>
            <tbody>
              {data.batches.map((b) => (
                <tr key={b.id}>
                  <td className="st-mono">{b.batch_no}</td>
                  <td className={b.expired ? 'st-text-danger' : daysUntil(b.expiry_date) < 90 ? 'st-text-warning' : ''}>
                    {fmtExpiry(b.expiry_date)}
                    {b.expired ? ' · expired' : ''}
                  </td>
                  {!locationId && <td>{b.location_name}</td>}
                  <td className="num">{fmtQty(b.qty_on_hand)}</td>
                  <td className="num">{b.purchase_rate ? fmtMoney(b.purchase_rate) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="st-muted st-small">No batch-tracked stock. Batches are recorded when goods are received with a batch number.</p>
        )}

        {data?.locations?.length > 1 && (
          <>
            <h4 className="st-section-title">By location</h4>
            <ul className="st-kv">
              {data.locations.map((l) => (
                <li key={l.location_id}>
                  <span>{l.location_name}</span>
                  <strong>{fmtQty(l.qty_on_hand)}</strong>
                </li>
              ))}
            </ul>
          </>
        )}

        <h4 className="st-section-title">Recent movements</h4>
        {data?.ledger?.length ? (
          <ul className="st-timeline">
            {data.ledger.map((t) => (
              <li key={t.id}>
                <span className={`st-delta ${n(t.qty_change) >= 0 ? 'in' : 'out'}`}>
                  {n(t.qty_change) >= 0 ? '+' : ''}
                  {fmtQty(t.qty_change)}
                </span>
                <div>
                  <div className="st-strong">
                    {txnLabel(t.transaction_type)}
                    {t.patient_name ? ` · ${t.patient_name}` : ''}
                    {t.batch_no ? <span className="st-muted"> · {t.batch_no}</span> : null}
                  </div>
                  <div className="st-muted st-small">
                    {fmtDateTime(t.created_at)} · {t.location_name}
                    {t.created_by_name ? ` · ${t.created_by_name}` : ''}
                    {t.notes ? ` · ${t.notes}` : ''}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="st-muted st-small">{data ? 'No movements yet.' : ''}</p>
        )}
      </aside>
    </div>
  );
}

const ADJUST_REASONS = ['Expired — write off', 'Damaged / broken', 'Physical count correction', 'Lost / pilferage', 'Opening stock', 'Other'];

function AdjustForm({ row, batches, locationId, notify, onDone }) {
  const [direction, setDirection] = useState('out');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState(ADJUST_REASONS[0]);
  const [batchNo, setBatchNo] = useState('');
  const [expiry, setExpiry] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const q = n(qty);
    if (q <= 0) return;
    setBusy(true);
    try {
      await api('/api/store/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          location_id: locationId,
          store_item_id: row.store_item_id,
          qty_change: direction === 'out' ? -q : q,
          reason: note ? `${reason} — ${note}` : reason,
          batch_no: batchNo || undefined,
          expiry_date: direction === 'in' ? expiry || undefined : undefined,
        }),
      });
      notify.success('Stock adjusted', `${row.name}: ${direction === 'out' ? '−' : '+'}${q}`);
      onDone();
    } catch (e2) {
      notify.error('Adjustment failed', errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="st-adjust" onSubmit={submit}>
      <div className="st-seg">
        <button type="button" className={direction === 'out' ? 'on' : ''} onClick={() => setDirection('out')}>
          Remove
        </button>
        <button type="button" className={direction === 'in' ? 'on' : ''} onClick={() => setDirection('in')}>
          Add
        </button>
      </div>
      <div className="st-grid-3">
        <label className="st-field">
          <span>Quantity</span>
          <input className="st-input" type="number" min="0.001" step="any" value={qty} onChange={(e) => setQty(e.target.value)} required />
        </label>
        <label className="st-field">
          <span>Reason</span>
          <select className="st-input" value={reason} onChange={(e) => setReason(e.target.value)}>
            {ADJUST_REASONS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        {direction === 'out' ? (
          <label className="st-field">
            <span>Batch</span>
            <select className="st-input" value={batchNo} onChange={(e) => setBatchNo(e.target.value)}>
              <option value="">Auto (earliest expiry)</option>
              {batches.map((b) => (
                <option key={b.id} value={b.batch_no}>
                  {b.batch_no} · {fmtExpiry(b.expiry_date)} · {fmtQty(b.qty_on_hand)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="st-field">
            <span>Batch (optional)</span>
            <input className="st-input" value={batchNo} onChange={(e) => setBatchNo(e.target.value)} />
          </label>
        )}
        {direction === 'in' && batchNo && (
          <label className="st-field">
            <span>Expiry</span>
            <input className="st-input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          </label>
        )}
        <label className="st-field st-span-2">
          <span>Note</span>
          <input className="st-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional detail for the audit trail" />
        </label>
      </div>
      <button type="submit" className="st-btn st-btn-primary" disabled={busy || !n(qty)}>
        {busy ? 'Saving…' : 'Post adjustment'}
      </button>
    </form>
  );
}
