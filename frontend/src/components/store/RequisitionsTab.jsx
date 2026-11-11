import React, { useEffect, useState } from 'react';
import { ClipboardList, Check, X, PackageCheck } from 'lucide-react';
import { api } from '../../api/client';
import { errMsg, fmtDateTime, fmtQty } from './storeUtils';

const STATUSES = [
  { id: 'REQUESTED', label: 'Awaiting approval' },
  { id: 'APPROVED', label: 'Approved' },
  { id: 'ISSUED', label: 'Issued' },
  { id: 'CANCELLED', label: 'Cancelled' },
  { id: '', label: 'All' },
];

const TONE = { REQUESTED: 'warning', APPROVED: 'info', ISSUED: 'success', CANCELLED: 'danger' };

export function RequisitionsTab({ notify, can, locationId, location, refresh, version }) {
  const [status, setStatus] = useState('REQUESTED');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    setLoading(true);
    api(`/api/store/requisitions${status ? `?status=${status}` : ''}`)
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch((e) => notify.error('Requisitions unavailable', errMsg(e)))
      .finally(() => setLoading(false));
  }, [status, version, notify]);

  const act = async (r, action) => {
    setBusyId(r.id);
    try {
      if (action === 'issue') {
        await api(`/api/store/requisitions/${r.id}/issue`, { method: 'POST', body: JSON.stringify({ location_id: locationId }) });
        notify.success('Requisition issued', `Stock issued from ${location?.name}.`);
      } else {
        await api(`/api/store/requisitions/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: action }) });
        notify.success(action === 'APPROVED' ? 'Approved' : 'Cancelled', 'Requisition updated.');
      }
      refresh();
    } catch (e) {
      notify.error('Action failed', errMsg(e));
    } finally {
      setBusyId('');
    }
  };

  return (
    <div>
      <div className="st-chips">
        {STATUSES.map((s) => (
          <button key={s.id || 'all'} type="button" className={`st-chip ${status === s.id ? 'on' : ''}`} onClick={() => setStatus(s.id)}>
            {s.label}
          </button>
        ))}
      </div>

      {loading && !rows.length ? (
        <p className="st-muted">Loading…</p>
      ) : !rows.length ? (
        <div className="st-empty">
          <ClipboardList size={28} />
          <p>No requisitions here. Wards raise them from the bed chart; they appear here for approval and issue.</p>
        </div>
      ) : (
        <div className="st-req-grid">
          {rows.map((r) => (
            <article key={r.id} className="st-card st-req">
              <header>
                <div>
                  <div className="st-strong">{r.patient_name || r.ward_name || 'Ward requisition'}</div>
                  <div className="st-muted st-small">
                    {r.uhid ? `${r.uhid} · ` : ''}
                    {r.ward_name && r.patient_name ? `${r.ward_name} · ` : ''}
                    by {r.requested_by_name || '—'} · {fmtDateTime(r.created_at)}
                  </div>
                </div>
                <span className={`st-badge ${TONE[r.status] || ''}`}>{r.status.toLowerCase()}</span>
              </header>
              <ul className="st-kv">
                {(r.lines || []).map((l) => (
                  <li key={l.id}>
                    <span>{l.name}</span>
                    <strong>
                      {fmtQty(l.qty_requested)} {l.uom}
                    </strong>
                  </li>
                ))}
              </ul>
              {r.notes && <p className="st-small st-muted">“{r.notes}”</p>}
              {can.admin && (r.status === 'REQUESTED' || r.status === 'APPROVED') && (
                <footer>
                  <button type="button" className="st-btn st-btn-ghost danger" disabled={busyId === r.id} onClick={() => act(r, 'CANCELLED')}>
                    <X size={15} /> Cancel
                  </button>
                  {r.status === 'REQUESTED' ? (
                    <button type="button" className="st-btn st-btn-primary" disabled={busyId === r.id} onClick={() => act(r, 'APPROVED')}>
                      <Check size={15} /> Approve
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="st-btn st-btn-primary"
                      disabled={busyId === r.id || !locationId}
                      title={locationId ? '' : 'Pick a store location to issue from'}
                      onClick={() => act(r, 'issue')}
                    >
                      <PackageCheck size={15} /> Issue from {location?.name || '…'}
                    </button>
                  )}
                </footer>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
