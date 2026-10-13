import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, CalendarDays, LayoutGrid, Plus, RefreshCw, Settings2 } from 'lucide-react';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { OtBookingModal } from './OtBooking';
import { OtCaseModal } from './OtCase';
import { OtMasters } from './OtMasters';
import '../rx/rx.css';
import './ot.css';

export const STATUS_LABEL = {
  SCHEDULED: 'Scheduled',
  PRE_OP_READY: 'Pre-op ready',
  IN_OT: 'In OT',
  RECOVERY: 'Recovery',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
};

export function fmtTime(d) {
  return d ? new Date(d).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—';
}
export function fmtDateTime(d) {
  return d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
}
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function StatusPill({ status }) {
  return <span className={`ot-pill ot-${String(status).toLowerCase()}`}>{STATUS_LABEL[status] || status}</span>;
}

function CaseCard({ c, onOpen }) {
  const checklist = ['sign_in', 'time_out', 'sign_out'].filter((p) => c.checklist?.[p]?.signed_at).length;
  return (
    <button type="button" className={`ot-card ot-card-${c.status.toLowerCase()}${c.priority === 'EMERGENCY' ? ' emergency' : ''}`} onClick={() => onOpen(c.id)}>
      <div className="ot-card-top">
        <span className="ot-card-time">{fmtTime(c.scheduled_start)}–{fmtTime(c.scheduled_end)}</span>
        <StatusPill status={c.status} />
      </div>
      <div className="ot-card-proc">{c.procedure_name}{c.side && c.side !== 'NA' ? ` (${c.side.toLowerCase()})` : ''}</div>
      <div className="ot-card-pt">{c.patient_name} · {c.age_years ?? '?'}y {String(c.gender || '').charAt(0)} · {c.uhid}</div>
      <div className="ot-card-meta">
        <span>{c.surgeon_name ? (/^dr\.?\s/i.test(c.surgeon_name) ? c.surgeon_name : `Dr ${c.surgeon_name}`) : '—'}</span>
        {c.anaesthesia_type ? <span>{c.anaesthesia_type}</span> : null}
        {c.priority !== 'ELECTIVE' ? <span className="ot-prio">{c.priority}</span> : null}
        <span title="WHO checklist phases signed">WHO {checklist}/3</span>
      </div>
    </button>
  );
}

function Board({ board, onOpen }) {
  if (!board) return <p className="rx-muted">Loading board…</p>;
  const active = board.cases.filter((c) => ['IN_OT', 'RECOVERY'].includes(c.status));
  return (
    <>
      <div className="ot-stats">
        {['SCHEDULED', 'PRE_OP_READY', 'IN_OT', 'RECOVERY', 'COMPLETED', 'CANCELLED'].map((s) => (
          <div key={s} className={`ot-stat ot-stat-${s.toLowerCase()}`}>
            <div className="ot-stat-num">{board.counts?.[s] || 0}</div>
            <div className="ot-stat-label">{STATUS_LABEL[s]}</div>
          </div>
        ))}
      </div>
      {active.length > 0 && (
        <div className="ot-active">
          <h4><Activity size={15} /> Live now</h4>
          <div className="ot-active-row">
            {active.map((c) => (
              <CaseCard key={c.id} c={c} onOpen={onOpen} />
            ))}
          </div>
        </div>
      )}
      <div className="ot-rooms">
        {board.rooms.map((r) => {
          const list = board.cases.filter((c) => c.room_id === r.id);
          return (
            <div key={r.id} className="ot-room">
              <div className="ot-room-head">
                <strong>{r.name}</strong>
                <span className="rx-muted">{list.filter((c) => c.status !== 'CANCELLED').length} case(s)</span>
              </div>
              {list.length === 0 ? <div className="rx-empty">No surgeries booked</div> : list.map((c) => <CaseCard key={c.id} c={c} onOpen={onOpen} />)}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Schedule({ from, to, setFrom, setTo, onOpen, refreshKey, notify }) {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => {
    const p = new URLSearchParams({ from, to });
    if (q) p.set('q', q);
    if (status) p.set('status', status);
    api(`/api/ot/cases?${p}`)
      .then(setRows)
      .catch((e) => notify.error('OT schedule', humanizeHospitalError(e)));
  }, [from, to, q, status, refreshKey, notify]);
  return (
    <>
      <div className="ot-filters">
        <label>From <input type="date" className="form-input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" className="form-input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <input className="form-input" placeholder="Search patient, UHID, case no., procedure" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="rx-table-wrap">
        <table className="rx-table">
          <thead>
            <tr><th>Case</th><th>When</th><th>Room</th><th>Patient</th><th>Procedure</th><th>Surgeon</th><th>Priority</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={8} className="rx-muted">No cases in this range.</td></tr>
            ) : (
              rows.map((c) => (
                <tr key={c.id} className="ot-row" onClick={() => onOpen(c.id)}>
                  <td><b>{c.case_no}</b></td>
                  <td>{fmtDateTime(c.scheduled_start)}</td>
                  <td>{c.room_name}</td>
                  <td>{c.patient_name}<div className="rx-muted">{c.uhid}</div></td>
                  <td>{c.procedure_name}</td>
                  <td>{c.surgeon_name}</td>
                  <td>{c.priority}</td>
                  <td><StatusPill status={c.status} />{c.cancel_reason ? <div className="rx-muted">{c.cancel_reason}</div> : null}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Analytics({ notify }) {
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(todayIso());
  const [data, setData] = useState(null);
  useEffect(() => {
    api(`/api/ot/analytics?from=${from}&to=${to}`).then(setData).catch((e) => notify.error('OT analytics', humanizeHospitalError(e)));
  }, [from, to, notify]);
  if (!data) return <p className="rx-muted">Loading…</p>;
  const t = data.totals;
  return (
    <>
      <div className="ot-filters">
        <label>From <input type="date" className="form-input" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" className="form-input" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <div className="ot-stats">
        {[
          ['Booked', t.booked], ['Completed', t.completed], ['Cancelled', t.cancelled], ['Emergency', t.emergency],
          ['WHO checklist compliance', t.checklist_compliance_pct != null ? `${t.checklist_compliance_pct}%` : '—'],
          ['Overran schedule', t.overrun_pct != null ? `${t.overrun_pct}%` : '—'],
        ].map(([l, v]) => (
          <div key={l} className="ot-stat"><div className="ot-stat-num">{v}</div><div className="ot-stat-label">{l}</div></div>
        ))}
      </div>
      <div className="rx-grid-2">
        <div>
          <h4>Theatre utilisation</h4>
          <table className="rx-mini-table">
            <thead><tr><th>Room</th><th>Cases</th><th>Used</th><th>Utilisation</th><th>1st case on time</th><th>Turnaround</th></tr></thead>
            <tbody>
              {data.rooms.map((r) => (
                <tr key={r.room_id}>
                  <td>{r.room}</td>
                  <td>{r.cases}</td>
                  <td>{Math.round(r.used_minutes / 60)} h</td>
                  <td>
                    <div className="ot-bar"><span style={{ width: `${Math.min(100, r.utilisation_pct)}%` }} /></div>
                    {r.utilisation_pct}%
                  </td>
                  <td>{r.first_case_on_time_pct != null ? `${r.first_case_on_time_pct}%` : '—'}</td>
                  <td>{r.avg_turnaround_min != null ? `${r.avg_turnaround_min} min` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="rx-muted">Utilisation = time patients were in theatre ÷ 8 working hours per day.</p>
        </div>
        <div>
          <h4>Surgeon volume</h4>
          <table className="rx-mini-table">
            <thead><tr><th>Surgeon</th><th>Cases</th><th>Operating time</th></tr></thead>
            <tbody>
              {data.surgeons.map((s) => (
                <tr key={s.surgeon}><td>{s.surgeon}</td><td>{s.cases}</td><td>{Math.round(s.minutes / 60 * 10) / 10} h</td></tr>
              ))}
            </tbody>
          </table>
          <h4>Cancellation reasons</h4>
          {data.cancellations.length === 0 ? <p className="rx-muted">No cancellations 🎉</p> : (
            <table className="rx-mini-table">
              <tbody>{data.cancellations.map((c) => <tr key={c.reason}><td>{c.reason}</td><td>{c.count}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

export function OtModule({ notify, isAdmin }) {
  const [view, setView] = useState('board');
  const [date, setDate] = useState(todayIso());
  const [board, setBoard] = useState(null);
  const [meta, setMeta] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [booking, setBooking] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });

  const loadMeta = useCallback(() => api('/api/ot/meta').then(setMeta).catch((e) => notify.error('OT setup', humanizeHospitalError(e))), [notify]);
  const loadBoard = useCallback(() => {
    api(`/api/ot/board?date=${date}`).then(setBoard).catch((e) => notify.error('OT board', humanizeHospitalError(e)));
  }, [date, notify]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);
  useEffect(() => {
    loadBoard();
    const t = setInterval(loadBoard, 30000);
    return () => clearInterval(t);
  }, [loadBoard, refreshKey]);

  const refresh = () => {
    setRefreshKey((k) => k + 1);
  };

  const tabs = useMemo(
    () => [
      ['board', 'Board', LayoutGrid],
      ['schedule', 'Schedule', CalendarDays],
      ['analytics', 'Analytics', BarChart3],
      ...(isAdmin ? [['masters', 'Rooms & procedures', Settings2]] : []),
    ],
    [isAdmin]
  );

  return (
    <div className="ot" data-tour="panel-ot">
      <div className="panel-header ot-header">
        <div>
          <h2>Operation Theatre</h2>
          <p>Surgery scheduling, PAC & consent, WHO safety checklist, intra-op records, implants, recovery and OT billing.</p>
        </div>
        <div className="ot-header-actions">
          {view === 'board' && <input type="date" className="form-input" value={date} onChange={(e) => setDate(e.target.value)} />}
          <button type="button" className="rx-icon-btn" title="Refresh" onClick={refresh}><RefreshCw size={16} /></button>
          <button type="button" className="btn btn-primary" onClick={() => setBooking(true)}><Plus size={15} /> Book surgery</button>
        </div>
      </div>
      <div className="ot-tabs">
        {tabs.map(([k, l, Icon]) => (
          <button key={k} type="button" className={view === k ? 'on' : ''} onClick={() => setView(k)}><Icon size={15} /> {l}</button>
        ))}
      </div>

      {view === 'board' && <Board board={board} onOpen={setOpenId} />}
      {view === 'schedule' && <Schedule from={from} to={to} setFrom={setFrom} setTo={setTo} onOpen={setOpenId} refreshKey={refreshKey} notify={notify} />}
      {view === 'analytics' && <Analytics notify={notify} />}
      {view === 'masters' && meta && <OtMasters meta={meta} notify={notify} onChanged={loadMeta} />}

      {booking && meta && (
        <OtBookingModal
          meta={meta}
          notify={notify}
          defaultDate={date}
          onClose={() => setBooking(false)}
          onBooked={(c) => {
            setBooking(false);
            refresh();
            setOpenId(c.id);
          }}
        />
      )}
      {openId && meta && (
        <OtCaseModal
          caseId={openId}
          meta={meta}
          notify={notify}
          onClose={() => {
            setOpenId(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
