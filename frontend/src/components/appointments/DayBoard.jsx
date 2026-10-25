import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CalendarPlus, ChevronLeft, ChevronRight, Columns3, List, LogIn, Search, UserX } from 'lucide-react';
import { api } from '../../api/client';
import { PatientArrivalModal } from '../visit/PatientArrivalModal';
import { AppointmentDetail, CancelDialog, Empty, Skeleton, SourceChip, StatusPill } from './ApptKit';
import {
  STATUS_META,
  addDays,
  ageFromDob,
  canArrive,
  canChange,
  dayLabel,
  doctorName,
  errorMessage,
  fmtClock,
  fmtDate,
  fmtTime,
  initials,
} from './apptUtils';

function ApptCard({ a, tz, me, now, onArrive, onReschedule, onCancel, onNoShow, onOpen }) {
  const token = a.booking_mode === 'TOKEN' && a.token_no;
  const dim = ['CANCELLED', 'NO_SHOW'].includes(a.status);
  const age = ageFromDob(a.date_of_birth);
  const late = a.status === 'SCHEDULED' && new Date(a.scheduled_at).getTime() + 15 * 60000 < now;
  return (
    <div className={`ap-card${dim ? ' dim' : ''}`}>
      <div className={`ap-card-time${token ? ' token' : ''}`}>
        {token ? (
          <>
            <small>Token</small>
            <b>#{a.token_no}</b>
            <small>{fmtTime(a.scheduled_at, tz)}</small>
          </>
        ) : (
          <>
            <b>{fmtTime(a.scheduled_at, tz).replace(/\s?[ap]m$/i, '')}</b>
            <small>{fmtTime(a.scheduled_at, tz).slice(-2)}</small>
          </>
        )}
      </div>
      <div className="ap-card-main">
        <div className="ap-card-row">
          <button type="button" className="ap-card-name" onClick={() => onOpen(a)} title="View details">
            {a.full_name}
          </button>
          <StatusPill status={a.status} />
        </div>
        <div className="ap-card-meta">
          <span>{a.uhid}</span>
          {age != null ? <span>· {age}y {String(a.gender || '').charAt(0)}</span> : null}
          {a.visit_type === 'FOLLOW_UP' ? <span className="ap-chip">Follow-up</span> : null}
          <SourceChip source={a.booking_source} overbook={a.is_overbook} />
          {late ? <span className="ap-chip over">Late</span> : null}
        </div>
        {a.reason ? <div className="ap-card-reason" title={a.reason}>{a.reason}</div> : null}
        {a.status === 'CANCELLED' && a.cancel_reason ? <div className="ap-card-reason">{a.cancel_reason}</div> : null}
        <div className="ap-card-actions">
          {me.front_office && canArrive(a) ? (
            <button type="button" className="ap-act go" onClick={() => onArrive(a)}>
              <LogIn size={12} /> {a.encounter_visit_status === 'ARRIVING' ? 'Continue arrival' : 'Arrive'}
            </button>
          ) : null}
          {me.can_book && canChange(a) ? (
            <>
              <button type="button" className="ap-act" onClick={() => onReschedule(a)}>
                <CalendarClock size={12} /> Reschedule
              </button>
              <button type="button" className="ap-act warn" onClick={() => onCancel(a)}>Cancel</button>
            </>
          ) : null}
          {canChange(a) && new Date(a.scheduled_at).getTime() < now ? (
            <button type="button" className="ap-act warn" onClick={() => onNoShow(a)} title="Patient did not come">
              <UserX size={12} /> No-show
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SessionSummary({ s }) {
  if (['LEAVE', 'HOLIDAY'].includes(s.status)) {
    return (
      <div className="ap-sess leave">
        <div className="ap-sess-top">
          <span>{fmtClock(s.start_time)}–{fmtClock(s.end_time)}</span>
          <span className="ap-pill warning">{s.status === 'HOLIDAY' ? 'Holiday' : 'On leave'}</span>
        </div>
        {s.reason ? <div className="ap-faint">{s.reason}</div> : null}
      </div>
    );
  }
  const pct = s.capacity ? Math.round((Math.min(s.booked, s.capacity) / s.capacity) * 100) : 0;
  return (
    <div className="ap-sess">
      <div className="ap-sess-top">
        <span>
          {s.label ? `${s.label} · ` : ''}
          {fmtClock(s.start_time)}–{fmtClock(s.end_time)}
        </span>
        <span className="ap-num ap-faint">
          {s.booked}/{s.capacity}
          {s.mode === 'TOKEN' ? ' tokens' : ''}
        </span>
      </div>
      <div className={`ap-capbar${pct >= 85 ? ' hot' : ''}`}><span style={{ width: `${pct}%` }} /></div>
      {s.room ? <div className="ap-faint" style={{ marginTop: 4 }}>{s.room}</div> : null}
    </div>
  );
}

export function DayBoard({ meta, notify, date, setDate, refreshKey, onBook, onReschedule, onChanged }) {
  const tz = meta.timezone;
  const me = meta.me;
  const [view, setView] = useState('board');
  const [departmentId, setDepartmentId] = useState('');
  const [doctorId, setDoctorId] = useState(me.is_doctor && !me.front_office ? me.id : '');
  const [q, setQ] = useState('');
  const [showCancelled, setShowCancelled] = useState(false);
  const [rows, setRows] = useState(null);
  const [avail, setAvail] = useState([]);
  const [arrival, setArrival] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    const p = new URLSearchParams({ date });
    if (departmentId) p.set('department_id', departmentId);
    if (doctorId) p.set('doctor_id', doctorId);
    const ap = new URLSearchParams({ date, days: '1' });
    if (doctorId) ap.set('doctor_id', doctorId);
    else if (departmentId) ap.set('department_id', departmentId);
    try {
      const [list, av] = await Promise.all([api(`/api/appointments?${p}`), api(`/api/appointments/availability?${ap}`)]);
      setRows(Array.isArray(list) ? list : []);
      setAvail(av?.doctors || []);
      setNow(Date.now());
    } catch (e) {
      notify.error('Could not load appointments', errorMessage(e));
      setRows([]);
    }
  }, [date, departmentId, doctorId, notify]);

  useEffect(() => {
    setRows(null);
  }, [date, departmentId, doctorId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  const filtered = useMemo(() => {
    if (!rows) return [];
    const term = q.trim().toLowerCase();
    return rows.filter(
      (a) =>
        (showCancelled || a.status !== 'CANCELLED') &&
        (!term ||
          a.full_name?.toLowerCase().includes(term) ||
          a.uhid?.toLowerCase().includes(term) ||
          (a.phone_number || '').includes(term))
    );
  }, [rows, q, showCancelled]);

  const kpis = useMemo(() => {
    const list = rows || [];
    const count = (fn) => list.filter(fn).length;
    return [
      ['Booked', count((a) => a.status !== 'CANCELLED'), 'var(--primary)'],
      ['To arrive', count((a) => a.status === 'SCHEDULED'), 'var(--info)'],
      ['Arrived / queue', count((a) => ['ARRIVED', 'CHECKED_IN', 'COMPLETED'].includes(a.status)), 'var(--success)'],
      ['No-show', count((a) => a.status === 'NO_SHOW'), 'var(--danger)'],
      ['Cancelled', count((a) => a.status === 'CANCELLED'), 'var(--text-muted)'],
      ['Online', count((a) => a.booking_source === 'ONLINE' && a.status !== 'CANCELLED'), 'var(--info)'],
      ['Walk-in', count((a) => a.booking_source === 'WALK_IN' && a.status !== 'CANCELLED'), 'var(--warning)'],
    ];
  }, [rows]);

  const columns = useMemo(() => {
    const byDoctor = new Map();
    for (const d of avail) {
      const day = d.days?.[0];
      if (day?.sessions?.length) byDoctor.set(d.doctor_id, { id: d.doctor_id, name: d.doctor_name, sessions: day.sessions, items: [] });
    }
    for (const a of filtered) {
      const key = a.doctor_id || 'none';
      if (!byDoctor.has(key)) byDoctor.set(key, { id: key, name: a.doctor_name, sessions: [], items: [] });
      byDoctor.get(key).items.push(a);
    }
    return [...byDoctor.values()].sort((x, y) => {
      if (x.id === 'none') return 1;
      if (y.id === 'none') return -1;
      return String(x.name).localeCompare(String(y.name));
    });
  }, [avail, filtered]);

  const doctorsForFilter = meta.doctors.filter((d) => !departmentId || (d.department_ids || []).includes(departmentId));

  const markNoShow = async (a) => {
    try {
      await api(`/api/appointments/${a.id}/no-show`, { method: 'POST' });
      notify.success('Marked as no-show', a.full_name);
      load();
      onChanged?.();
    } catch (e) {
      notify.error('Could not update', errorMessage(e));
    }
  };

  const rel = dayLabel(date, meta.today);
  const cardProps = {
    tz,
    me,
    now,
    onArrive: setArrival,
    onReschedule,
    onCancel: setCancelling,
    onNoShow: markNoShow,
    onOpen: (a) => setDetailId(a.id),
  };

  return (
    <>
      <div className="ap-toolbar">
        <div className="ap-datenav">
          <button type="button" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day"><ChevronLeft size={16} /></button>
          <span className="ap-datenav-label">{rel ? `${rel}, ` : ''}{fmtDate(date, tz, { weekday: !rel })}</span>
          <button type="button" onClick={() => setDate(addDays(date, 1))} aria-label="Next day"><ChevronRight size={16} /></button>
        </div>
        {date !== meta.today ? (
          <button type="button" className="ap-act" onClick={() => setDate(meta.today)}>Today</button>
        ) : null}
        <input type="date" className="form-input" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Pick date" />
        <select className="form-select" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setDoctorId(''); }} aria-label="Department">
          <option value="">All departments</option>
          {meta.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select className="form-select" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="Doctor">
          <option value="">All doctors</option>
          {doctorsForFilter.map((d) => <option key={d.id} value={d.id}>{doctorName(d.full_name)}</option>)}
        </select>
        <div style={{ position: 'relative' }} className="grow">
          <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-muted)' }} />
          <input className="form-input" style={{ paddingLeft: 30, width: '100%' }} placeholder="Find patient, UHID, mobile" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="ap-seg" role="tablist" aria-label="Layout">
          <button type="button" className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}><Columns3 size={14} /> Board</button>
          <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}><List size={14} /> List</button>
        </div>
      </div>

      <div className="ap-kpis">
        {kpis.map(([label, n, color]) => (
          <div key={label} className="ap-kpi" style={{ '--kpi': color }}>
            <div className="ap-kpi-num">{rows ? n : '–'}</div>
            <div className="ap-kpi-label">{label}</div>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: -6 }}>
        <label className="ap-faint" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} /> Show cancelled
        </label>
      </div>

      {!rows ? (
        <Skeleton height={120} count={2} />
      ) : view === 'board' ? (
        columns.length ? (
          <div className="ap-board">
            {columns.map((col) => (
              <div key={col.id} className="ap-col">
                <div className="ap-col-head">
                  <span className="ap-avatar">{col.id === 'none' ? '—' : initials(col.name)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="ap-col-name">{col.id === 'none' ? 'Unassigned' : doctorName(col.name)}</div>
                    <div className="ap-col-sub">{col.items.filter((a) => a.status !== 'CANCELLED').length} appointment(s)</div>
                  </div>
                  {me.can_book && col.id !== 'none' ? (
                    <button type="button" className="rx-icon-btn" title="Book with this doctor" onClick={() => onBook({ doctor_id: col.id, date })}>
                      <CalendarPlus size={15} />
                    </button>
                  ) : null}
                </div>
                {col.sessions.length ? (
                  <div className="ap-sessions">{col.sessions.map((s) => <SessionSummary key={s.schedule_id} s={s} />)}</div>
                ) : null}
                {col.items.length ? (
                  col.items.map((a) => <ApptCard key={a.id} a={a} {...cardProps} />)
                ) : (
                  <Empty small>No bookings yet</Empty>
                )}
              </div>
            ))}
          </div>
        ) : (
          <Empty title={`Nothing scheduled ${rel ? rel.toLowerCase() : `on ${fmtDate(date, tz)}`}`}>
            {me.can_book ? (
              <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => onBook({ date })}>
                <CalendarPlus size={15} /> Book appointment
              </button>
            ) : null}
          </Empty>
        )
      ) : filtered.length ? (
        <div className="ap-table-wrap">
          <table className="ap-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Patient</th>
                <th>Doctor</th>
                <th>Visit</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id}>
                  <td className="ap-num">
                    <b>{fmtTime(a.scheduled_at, tz)}</b>
                    {a.booking_mode === 'TOKEN' && a.token_no ? <div className="ap-faint">Token #{a.token_no}</div> : null}
                  </td>
                  <td>
                    <button type="button" className="ap-card-name" onClick={() => setDetailId(a.id)}>{a.full_name}</button>
                    <div className="ap-faint">{a.uhid}{a.phone_number ? ` · ${a.phone_number}` : ''}</div>
                  </td>
                  <td>
                    {doctorName(a.doctor_name)}
                    <div className="ap-faint">{a.department_name}</div>
                  </td>
                  <td>
                    <div className="ap-card-meta"><SourceChip source={a.booking_source} overbook={a.is_overbook} /></div>
                    <div className="ap-faint">{a.reason || '—'}</div>
                  </td>
                  <td><StatusPill status={a.status} /></td>
                  <td>
                    <div className="ap-card-actions" style={{ justifyContent: 'flex-end' }}>
                      {me.front_office && canArrive(a) ? <button type="button" className="ap-act go" onClick={() => setArrival(a)}>Arrive</button> : null}
                      {me.can_book && canChange(a) ? (
                        <>
                          <button type="button" className="ap-act" onClick={() => onReschedule(a)}>Reschedule</button>
                          <button type="button" className="ap-act warn" onClick={() => setCancelling(a)}>Cancel</button>
                        </>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No appointments match" />
      )}

      <p className="ap-faint">
        Status colours: {Object.values(STATUS_META).map((m) => m.label).join(' · ')}. Board refreshes every 30 seconds.
      </p>

      <PatientArrivalModal
        open={Boolean(arrival)}
        appointment={arrival}
        notify={notify}
        onClose={() => setArrival(null)}
        onCompleted={() => {
          setArrival(null);
          load();
          onChanged?.();
        }}
      />
      {cancelling ? (
        <CancelDialog
          appointment={cancelling}
          tz={tz}
          notify={notify}
          onClose={() => setCancelling(null)}
          onDone={() => {
            setCancelling(null);
            load();
            onChanged?.();
          }}
        />
      ) : null}
      {detailId ? <AppointmentDetail id={detailId} tz={tz} onClose={() => setDetailId(null)} /> : null}
    </>
  );
}
