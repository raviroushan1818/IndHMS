import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Download } from 'lucide-react';
import { api } from '../../api/client';
import { downloadCsv, errMsg, fmtDate, fmtMoney, fmtQty, n } from './storeUtils';

const WINDOWS = [30, 60, 90, 180, 365];

export function ExpiryTab({ notify, can, locationId, refresh, version }) {
  const [days, setDays] = useState(90);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    setLoading(true);
    api(`/api/store/expiry?days=${days}${locationId ? `&location_id=${encodeURIComponent(locationId)}` : ''}`)
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch((e) => notify.error('Expiry report unavailable', errMsg(e)))
      .finally(() => setLoading(false));
  }, [days, locationId, version, notify]);

  const groups = useMemo(
    () => [
      { id: 'expired', title: 'Expired', tone: 'danger', rows: rows.filter((r) => n(r.days_left) < 0) },
      { id: 'd30', title: 'Within 30 days', tone: 'warning', rows: rows.filter((r) => n(r.days_left) >= 0 && n(r.days_left) < 30) },
      { id: 'later', title: `31 – ${days} days`, tone: 'info', rows: rows.filter((r) => n(r.days_left) >= 30) },
    ],
    [rows, days]
  );

  const writeOff = async (b) => {
    if (!window.confirm(`Write off ${fmtQty(b.qty_on_hand)} × ${b.name} (batch ${b.batch_no}) from ${b.location_name}?`)) return;
    setBusyId(b.id);
    try {
      await api('/api/store/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          location_id: b.location_id,
          store_item_id: b.store_item_id,
          qty_change: -n(b.qty_on_hand),
          batch_no: b.batch_no,
          reason: 'Expired — write off',
        }),
      });
      notify.success('Written off', `${b.name} batch ${b.batch_no}`);
      refresh();
    } catch (e) {
      notify.error('Write-off failed', errMsg(e));
    } finally {
      setBusyId('');
    }
  };

  const exportCsv = () =>
    downloadCsv(`expiry-report-${days}d.csv`, [
      { label: 'Item', value: (r) => r.name },
      { label: 'Code', value: (r) => r.code },
      { label: 'Batch', value: (r) => r.batch_no },
      { label: 'Expiry', value: (r) => String(r.expiry_date).slice(0, 10) },
      { label: 'Days left', value: (r) => r.days_left },
      { label: 'Location', value: (r) => r.location_name },
      { label: 'Qty', value: (r) => n(r.qty_on_hand) },
      { label: 'Value', value: (r) => (n(r.qty_on_hand) * n(r.purchase_rate)).toFixed(2) },
    ], rows);

  return (
    <div>
      <div className="st-toolbar">
        <div className="st-chips nomargin">
          {WINDOWS.map((w) => (
            <button key={w} type="button" className={`st-chip ${days === w ? 'on' : ''}`} onClick={() => setDays(w)}>
              {w} days
            </button>
          ))}
        </div>
        <button type="button" className="st-btn st-btn-ghost" onClick={exportCsv} disabled={!rows.length}>
          <Download size={15} /> Export CSV
        </button>
      </div>

      {loading && !rows.length ? (
        <p className="st-muted">Loading…</p>
      ) : !rows.length ? (
        <div className="st-empty">
          <CalendarClock size={28} />
          <p>Nothing expires in the next {days} days. Expiry is tracked for stock received with a batch number and expiry date.</p>
        </div>
      ) : (
        groups
          .filter((g) => g.rows.length)
          .map((g) => (
            <div key={g.id} className="st-card st-mb">
              <div className="st-card-head">
                <h3>
                  <span className={`st-dot ${g.tone}`} /> {g.title}
                </h3>
                <span className="st-muted st-small">
                  {g.rows.length} batch{g.rows.length === 1 ? '' : 'es'} · {fmtMoney(g.rows.reduce((s, r) => s + n(r.qty_on_hand) * n(r.purchase_rate), 0))}
                </span>
              </div>
              <div className="st-table-wrap">
                <table className="st-table compact">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Batch</th>
                      <th>Expiry</th>
                      {!locationId && <th>Location</th>}
                      <th className="num">Qty</th>
                      <th className="num st-hide-sm">Value</th>
                      {can.adjust && <th />}
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <div className="st-item-name">{r.name}</div>
                          <div className="st-item-sub">{r.code}</div>
                        </td>
                        <td className="st-mono">{r.batch_no}</td>
                        <td className={g.tone === 'danger' ? 'st-text-danger' : g.tone === 'warning' ? 'st-text-warning' : ''}>
                          {fmtDate(r.expiry_date)}
                          <div className="st-small st-muted">{n(r.days_left) < 0 ? `${-n(r.days_left)} days ago` : `in ${r.days_left} days`}</div>
                        </td>
                        {!locationId && <td>{r.location_name}</td>}
                        <td className="num st-strong">
                          {fmtQty(r.qty_on_hand)} <small className="st-muted">{r.uom}</small>
                        </td>
                        <td className="num st-hide-sm">{r.purchase_rate ? fmtMoney(n(r.qty_on_hand) * n(r.purchase_rate)) : '—'}</td>
                        {can.adjust && (
                          <td className="num">
                            {g.id === 'expired' && (
                              <button type="button" className="st-btn st-btn-ghost danger st-btn-sm" disabled={busyId === r.id} onClick={() => writeOff(r)}>
                                Write off
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
      )}
    </div>
  );
}
