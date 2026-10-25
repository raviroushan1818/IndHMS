import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarOff, Clock, Copy, Eye, Pencil, Plus, Search, Trash2, Umbrella } from 'lucide-react';
import { api } from '../../api/client';
import { Modal } from '../rx/Modal';
import { Banner, Empty, Field, Skeleton, Switch } from './ApptKit';
import { SlotPicker } from './SlotPicker';
import {
  WEEKDAYS,
  WEEKDAY_ORDER,
  doctorName,
  errorMessage,
  fmtClock,
  fmtDate,
  fmtDateTime,
  initials,
} from './apptUtils';

const SLOT_PRESETS = [5, 10, 15, 20, 30, 45, 60];
const TL_START = 6 * 60;
const TL_END = 22 * 60;

function toMin(t) {
  const [h, m] = String(t || '0:0').split(':').map(Number);
  return h * 60 + m;
}

const EMPTY_SESSION = {
  label: 'Morning OPD',
  department_id: '',
  weekdays: [1, 2, 3, 4, 5, 6],
  start_time: '09:00',
  end_time: '13:00',
  booking_mode: 'SLOT',
  slot_minutes: 15,
  capacity_per_slot: 1,
  session_capacity: '',
  walkin_reserve: 0,
  online_enabled: true,
  online_quota: '',
  booking_window_days: 30,
  room: '',
  consult_fee: '',
  valid_from: '',
  valid_to: '',
  is_active: true,
};

function SessionForm({ doctor, initial, onClose, onSaved, notify }) {
  const [f, setF] = useState(() => ({
    ...EMPTY_SESSION,
    department_id: doctor.departments?.[0]?.id || '',
    ...(initial || {}),
    start_time: String(initial?.start_time || EMPTY_SESSION.start_time).slice(0, 5),
    end_time: String(initial?.end_time || EMPTY_SESSION.end_time).slice(0, 5),
    session_capacity: initial?.session_capacity ?? '',
    online_quota: initial?.online_quota ?? '',
    consult_fee: initial?.consult_fee ?? '',
    valid_from: initial?.valid_from || '',
    valid_to: initial?.valid_to || '',
  }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const minutes = toMin(f.end_time) - toMin(f.start_time);
  const slotCount = minutes > 0 && f.slot_minutes > 0 ? Math.floor(minutes / f.slot_minutes) : 0;
  const capacity = f.booking_mode === 'SLOT' ? slotCount * (Number(f.capacity_per_slot) || 1) : Number(f.session_capacity) || slotCount;
  const custom = !SLOT_PRESETS.includes(Number(f.slot_minutes));

  const toggleDay = (d) => set('weekdays')(f.weekdays.includes(d) ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d]);

  const save = async () => {
    setBusy(true);
    try {
      const body = { ...f, doctor_id: doctor.id };
      if (initial?.id) {
        const r = await api(`/api/schedules/${initial.id}`, { method: 'PUT', body: JSON.stringify(body) });
        notify.success('Session updated');
        onSaved(r.uncovered || []);
      } else {
        await api('/api/schedules', { method: 'POST', body: JSON.stringify(body) });
        notify.success('Session added', `${f.label || 'OPD'} · ${fmtClock(f.start_time)}–${fmtClock(f.end_time)}`);
        onSaved([]);
      }
    } catch (e) {
      notify.error('Could not save session', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={initial?.id ? 'Edit OPD session' : 'Add OPD session'}
      subtitle={doctorName(doctor.full_name)}
      onClose={onClose}
      width={720}
      footer={
        <>
          <span className="ap-muted" style={{ marginRight: 'auto' }}>
            {capacity > 0 ? <>Up to <b>{capacity}</b> patients per session{f.walkin_reserve > 0 ? ` · ${f.walkin_reserve} held for walk-ins` : ''}</> : 'Check the times'}
          </span>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save session'}</button>
        </>
      }
    >
      <div className="ap-grid-2">
        <Field label="Session name">
          <input className="form-input" value={f.label || ''} onChange={(e) => set('label')(e.target.value)} placeholder="Morning OPD" />
        </Field>
        <Field label="Department">
          <select className="form-select" value={f.department_id} onChange={(e) => set('department_id')(e.target.value)}>
            {(doctor.departments || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      </div>

      <Field label="Days">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="ap-wds">
            {WEEKDAY_ORDER.map((d) => (
              <button key={d} type="button" className={`ap-wd${f.weekdays.includes(d) ? ' on' : ''}`} onClick={() => toggleDay(d)}>
                {WEEKDAYS[d]}
              </button>
            ))}
          </div>
          <div className="ap-presets">
            <button type="button" onClick={() => set('weekdays')([1, 2, 3, 4, 5])}>Mon–Fri</button>
            <button type="button" onClick={() => set('weekdays')([1, 2, 3, 4, 5, 6])}>Mon–Sat</button>
            <button type="button" onClick={() => set('weekdays')([0, 1, 2, 3, 4, 5, 6])}>Every day</button>
          </div>
        </div>
      </Field>

      <div className="ap-grid-3">
        <Field label="Starts">
          <input type="time" className="form-input" value={f.start_time} onChange={(e) => set('start_time')(e.target.value)} />
        </Field>
        <Field label="Ends">
          <input type="time" className="form-input" value={f.end_time} onChange={(e) => set('end_time')(e.target.value)} />
        </Field>
        <Field label="Room / cabin">
          <input className="form-input" value={f.room || ''} onChange={(e) => set('room')(e.target.value)} placeholder="Room 4" />
        </Field>
      </div>

      <Field label="Booking type" hint={f.booking_mode === 'SLOT' ? 'Patients pick an exact time.' : 'Patients get a token number; the time shown is an estimate.'}>
        <div className="ap-seg">
          <button type="button" className={f.booking_mode === 'SLOT' ? 'on' : ''} onClick={() => set('booking_mode')('SLOT')}>Time slots</button>
          <button type="button" className={f.booking_mode === 'TOKEN' ? 'on' : ''} onClick={() => set('booking_mode')('TOKEN')}>Token queue</button>
        </div>
      </Field>

      <Field label={f.booking_mode === 'SLOT' ? 'Slot length (minutes)' : 'Average consult time (minutes)'}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="ap-presets">
            {SLOT_PRESETS.map((m) => (
              <button key={m} type="button" className={Number(f.slot_minutes) === m ? 'on' : ''} onClick={() => set('slot_minutes')(m)}>{m}</button>
            ))}
          </div>
          <input
            type="number"
            min="3"
            max="240"
            className="form-input"
            style={{ width: 110, borderColor: custom ? 'var(--primary)' : undefined }}
            value={f.slot_minutes}
            onChange={(e) => set('slot_minutes')(Number(e.target.value))}
            aria-label="Custom minutes"
          />
          <span className="ap-faint">{slotCount} slot(s)</span>
        </div>
      </Field>

      <div className="ap-grid-3">
        {f.booking_mode === 'SLOT' ? (
          <Field label="Patients per slot" hint="More than 1 for parallel consults">
            <input type="number" min="1" max="50" className="form-input" value={f.capacity_per_slot} onChange={(e) => set('capacity_per_slot')(e.target.value)} />
          </Field>
        ) : (
          <Field label="Tokens per session" hint={`Default ${slotCount}`}>
            <input type="number" min="1" className="form-input" value={f.session_capacity} placeholder={String(slotCount)} onChange={(e) => set('session_capacity')(e.target.value)} />
          </Field>
        )}
        <Field label="Walk-in reserve" hint="Held back from advance booking">
          <input type="number" min="0" className="form-input" value={f.walkin_reserve} onChange={(e) => set('walkin_reserve')(e.target.value)} />
        </Field>
        <Field label="Consult fee (₹)" hint="Optional, shown online">
          <input type="number" min="0" className="form-input" value={f.consult_fee} onChange={(e) => set('consult_fee')(e.target.value)} />
        </Field>
      </div>

      <div className="ap-grid-3">
        <Field label="Book up to (days ahead)">
          <input type="number" min="1" max="365" className="form-input" value={f.booking_window_days} onChange={(e) => set('booking_window_days')(e.target.value)} />
        </Field>
        <Field label="Valid from">
          <input type="date" className="form-input" value={f.valid_from} onChange={(e) => set('valid_from')(e.target.value)} />
        </Field>
        <Field label="Valid until" hint="Empty = no end date">
          <input type="date" className="form-input" value={f.valid_to} onChange={(e) => set('valid_to')(e.target.value)} />
        </Field>
      </div>

      <div className="ap-row-toggle">
        <div>
          <b>Online booking</b>
          <small>Allow patients to book this session from the public booking page.</small>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {f.online_enabled ? (
            <input type="number" min="0" className="form-input" style={{ width: 120 }} placeholder="No limit" value={f.online_quota} onChange={(e) => set('online_quota')(e.target.value)} aria-label="Online quota" title="Max online bookings per session" />
          ) : null}
          <Switch checked={f.online_enabled} onChange={set('online_enabled')} />
        </div>
      </div>
      <div className="ap-row-toggle">
        <div>
          <b>Active</b>
          <small>Inactive sessions are kept but not offered for booking.</small>
        </div>
        <Switch checked={f.is_active} onChange={set('is_active')} />
      </div>
    </Modal>
  );
}

function LeaveForm({ doctor, holiday, onClose, onSaved, notify }) {
  const [f, setF] = useState({ kind: holiday ? 'HOLIDAY' : 'LEAVE', partial: false, date_from: '', date_to: '', start_time: '', end_time: '', reason: '' });
  const [impact, setImpact] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => {
    setF((s) => ({ ...s, [k]: v }));
    setImpact(null);
  };
  const payload = () => ({
    kind: f.kind,
    doctor_id: holiday ? null : doctor.id,
    date_from: f.date_from,
    date_to: f.date_to || f.date_from,
    start_time: f.partial ? f.start_time : null,
    end_time: f.partial ? f.end_time : null,
    reason: f.reason,
  });
  const check = async () => {
    try {
      const r = await api('/api/schedules/exceptions/preview', { method: 'POST', body: JSON.stringify(payload()) });
      setImpact(r.affected);
    } catch (e) {
      notify.error('Check failed', errorMessage(e));
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api('/api/schedules/exceptions', { method: 'POST', body: JSON.stringify(payload()) });
      notify.success(holiday ? 'Holiday added' : f.kind === 'BLOCK' ? 'Time blocked' : 'Leave added');
      onSaved(r.affected || []);
    } catch (e) {
      notify.error('Could not save', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={holiday ? 'Add hospital holiday' : 'Add leave or block time'}
      subtitle={holiday ? 'OPD is closed for every doctor on these dates.' : doctorName(doctor.full_name)}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn btn-secondary" style={{ marginRight: 'auto' }} disabled={!f.date_from} onClick={check}>
            <Eye size={15} /> Check affected bookings
          </button>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn" disabled={busy || !f.date_from} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      {!holiday ? (
        <Field label="Type">
          <div className="ap-seg">
            <button type="button" className={f.kind === 'LEAVE' ? 'on' : ''} onClick={() => set('kind')('LEAVE')}>Leave</button>
            <button type="button" className={f.kind === 'BLOCK' ? 'on' : ''} onClick={() => { set('kind')('BLOCK'); set('partial')(true); }}>Block time</button>
          </div>
        </Field>
      ) : null}
      <div className="ap-grid-2">
        <Field label="From">
          <input type="date" className="form-input" value={f.date_from} onChange={(e) => set('date_from')(e.target.value)} />
        </Field>
        <Field label="To" hint="Leave empty for a single day">
          <input type="date" className="form-input" min={f.date_from} value={f.date_to} onChange={(e) => set('date_to')(e.target.value)} />
        </Field>
      </div>
      <div className="ap-row-toggle" style={{ paddingTop: 0 }}>
        <div>
          <b>Part of the day only</b>
          <small>e.g. surgery from 11:00 to 13:00</small>
        </div>
        <Switch checked={f.partial} onChange={set('partial')} />
      </div>
      {f.partial ? (
        <div className="ap-grid-2">
          <Field label="From time">
            <input type="time" className="form-input" value={f.start_time} onChange={(e) => set('start_time')(e.target.value)} />
          </Field>
          <Field label="To time">
            <input type="time" className="form-input" value={f.end_time} onChange={(e) => set('end_time')(e.target.value)} />
          </Field>
        </div>
      ) : null}
      <Field label="Reason (shown to staff)">
        <input className="form-input" value={f.reason} onChange={(e) => set('reason')(e.target.value)} placeholder={holiday ? 'Diwali' : 'Conference, personal leave…'} />
      </Field>
      {impact ? (
        impact.length ? (
          <Banner tone="warn"><b>{impact.length}</b> booked patient(s) fall in this period. After saving you can move or cancel them together.</Banner>
        ) : (
          <Banner tone="ok">No existing bookings are affected.</Banner>
        )
      ) : null}
    </Modal>
  );
}

/** Move or cancel bookings hit by a leave / schedule change. */
export function AffectedDialog({ affected, meta, notify, excludeDoctorId, onClose, onDone }) {
  const tz = meta.timezone;
  const [selected, setSelected] = useState(() => new Set(affected.map((a) => a.id)));
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('Doctor unavailable');
  const [busy, setBusy] = useState(false);
  const run = async (action) => {
    if (!selected.size) return;
    if (action === 'REASSIGN' && !target) {
      notify.warning('Choose a doctor to move the bookings to');
      return;
    }
    setBusy(true);
    try {
      const r = await api('/api/appointments/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids: [...selected], action, doctor_id: target || null, reason }),
      });
      if (r.failed.length) {
        notify.warning(`${r.done.length} done, ${r.failed.length} need attention`, r.failed.map((f) => f.error).slice(0, 3).join(' · '));
      } else {
        notify.success(action === 'CANCEL' ? `${r.done.length} booking(s) cancelled` : `${r.done.length} booking(s) moved`);
      }
      onDone();
    } catch (e) {
      notify.error('Bulk update failed', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (id) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  return (
    <Modal
      title={`${affected.length} booking(s) need attention`}
      subtitle="These patients are booked when the doctor is now unavailable."
      onClose={onClose}
      width={640}
      footer={
        <>
          <button type="button" className="btn btn-secondary" style={{ marginRight: 'auto' }} onClick={onClose}>Handle later</button>
          <button type="button" className="btn btn-danger" disabled={busy || !selected.size} onClick={() => run('CANCEL')}>Cancel selected</button>
          <button type="button" className="btn" disabled={busy || !selected.size || !target} onClick={() => run('REASSIGN')}>Move to doctor</button>
        </>
      }
    >
      <div className="ap-grid-2">
        <Field label="Move to doctor (same time)">
          <select className="form-select" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Select doctor</option>
            {meta.doctors.filter((d) => d.id !== excludeDoctorId).map((d) => (
              <option key={d.id} value={d.id}>{doctorName(d.full_name)}</option>
            ))}
          </select>
        </Field>
        <Field label="Reason (sent to patient)">
          <input className="form-input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
      <div className="ap-table-wrap">
        <table className="ap-table">
          <tbody>
            {affected.map((a) => (
              <tr key={a.id}>
                <td style={{ width: 30 }}><input type="checkbox" checked={selected.has(a.id)} onChange={() => toggle(a.id)} /></td>
                <td><b>{a.full_name}</b><div className="ap-faint">{a.uhid}{a.phone_number ? ` · ${a.phone_number}` : ''}</div></td>
                <td>{fmtDateTime(a.scheduled_at, tz)}{a.doctor_name ? <div className="ap-faint">{doctorName(a.doctor_name)}</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ap-faint" style={{ marginTop: 8 }}>Moving keeps the same date and time; bookings the other doctor cannot take are reported back so you can reschedule them individually from the day board.</p>
    </Modal>
  );
}

function WeeklyTimeline({ schedules, onEdit }) {
  const hours = [];
  for (let h = TL_START / 60; h <= TL_END / 60; h += 2) hours.push(h);
  return (
    <div>
      <div className="ap-timeline">
        {WEEKDAY_ORDER.map((d) => (
          <React.Fragment key={d}>
            <span className="ap-tl-label">{WEEKDAYS[d]}</span>
            <div className="ap-tl-track">
              {schedules
                .filter((s) => s.weekdays.includes(d))
                .map((s) => {
                  const st = Math.max(TL_START, toMin(s.start_time));
                  const en = Math.min(TL_END, toMin(s.end_time));
                  const left = ((st - TL_START) / (TL_END - TL_START)) * 100;
                  const width = Math.max(2, ((en - st) / (TL_END - TL_START)) * 100);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`ap-tl-block ${s.booking_mode}${s.is_active ? '' : ' inactive'}`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${s.label || 'OPD'} ${fmtClock(s.start_time)}–${fmtClock(s.end_time)}`}
                      onClick={() => onEdit?.(s)}
                    >
                      {String(s.start_time).slice(0, 5)}–{String(s.end_time).slice(0, 5)}
                    </button>
                  );
                })}
            </div>
          </React.Fragment>
        ))}
        <span />
        <div className="ap-tl-axis">
          {hours.map((h) => <span key={h}>{h % 12 || 12}{h < 12 ? 'a' : 'p'}</span>)}
        </div>
      </div>
      <div className="ap-legend">
        <span><i style={{ background: 'var(--primary)' }} />Time slots</span>
        <span><i style={{ background: 'var(--info)' }} />Token queue</span>
        <span><i style={{ background: 'var(--text-muted)' }} />Inactive</span>
      </div>
    </div>
  );
}

export function AvailabilityManager({ meta, notify, onChanged }) {
  const me = meta.me;
  const selfOnly = me.is_doctor && !me.is_admin && !me.front_office;
  const [doctors, setDoctors] = useState(null);
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState(selfOnly ? me.id : '');
  const [schedules, setSchedules] = useState(null);
  const [exceptions, setExceptions] = useState(null);
  const [editing, setEditing] = useState(null);
  const [leaveFor, setLeaveFor] = useState(null);
  const [affected, setAffected] = useState(null);
  const [preview, setPreview] = useState(false);
  const HOLIDAYS = '__holidays';

  const loadDoctors = useCallback(() => {
    api('/api/schedules/doctors')
      .then((rows) => {
        const list = selfOnly ? rows.filter((d) => d.id === me.id) : rows;
        setDoctors(list);
        setSelectedId((cur) => cur || list[0]?.id || '');
      })
      .catch((e) => notify.error('Could not load doctors', errorMessage(e)));
  }, [selfOnly, me.id, notify]);

  const loadDoctor = useCallback(() => {
    if (!selectedId) return;
    setSchedules(null);
    setExceptions(null);
    const isHol = selectedId === HOLIDAYS;
    Promise.all([
      isHol ? Promise.resolve([]) : api(`/api/schedules?doctor_id=${selectedId}`),
      api(`/api/schedules/exceptions?from=${meta.today}${isHol ? '' : `&doctor_id=${selectedId}`}`),
    ])
      .then(([s, ex]) => {
        setSchedules(s);
        setExceptions(isHol ? ex.filter((e) => !e.doctor_id) : ex);
      })
      .catch((e) => notify.error('Could not load schedule', errorMessage(e)));
  }, [selectedId, meta.today, notify]);

  useEffect(loadDoctors, [loadDoctors]);
  useEffect(loadDoctor, [loadDoctor]);

  const doctor = doctors?.find((d) => d.id === selectedId);
  const canEditSchedule = Boolean(doctor) && (me.is_admin || (me.is_doctor && doctor.id === me.id));
  const canEditLeave = Boolean(doctor) && (me.is_admin || me.front_office || (me.is_doctor && doctor.id === me.id));

  const filteredDoctors = useMemo(
    () => (doctors || []).filter((d) => !q.trim() || d.full_name.toLowerCase().includes(q.trim().toLowerCase())),
    [doctors, q]
  );

  const afterChange = (aff) => {
    setEditing(null);
    setLeaveFor(null);
    loadDoctor();
    loadDoctors();
    onChanged?.();
    if (aff?.length) setAffected(aff);
  };

  const removeSchedule = async (s) => {
    if (!window.confirm(`Delete the ${s.label || 'OPD'} session (${fmtClock(s.start_time)}–${fmtClock(s.end_time)})? Existing bookings are kept.`)) return;
    try {
      const r = await api(`/api/schedules/${s.id}`, { method: 'DELETE' });
      notify.success('Session deleted');
      afterChange(r.uncovered);
    } catch (e) {
      notify.error('Could not delete', errorMessage(e));
    }
  };

  const duplicate = (s) => setEditing({ ...s, id: undefined, label: `${s.label || 'OPD'} (copy)`, weekdays: [] });

  const removeException = async (ex) => {
    try {
      await api(`/api/schedules/exceptions/${ex.id}`, { method: 'DELETE' });
      notify.success('Removed');
      loadDoctor();
      onChanged?.();
    } catch (e) {
      notify.error('Could not remove', errorMessage(e));
    }
  };

  if (!doctors) return <Skeleton height={160} count={2} />;

  return (
    <div className="ap-avail">
      {!selfOnly ? (
        <aside className="ap-side">
          <div style={{ position: 'relative' }}>
            <Search size={14} style={{ position: 'absolute', left: 9, top: 10, color: 'var(--text-muted)' }} />
            <input className="form-input" style={{ paddingLeft: 28 }} placeholder="Find doctor" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {me.is_admin ? (
            <button type="button" className={`ap-side-item${selectedId === HOLIDAYS ? ' on' : ''}`} onClick={() => setSelectedId(HOLIDAYS)}>
              <span className="ap-avatar sm" style={{ background: 'var(--warning)' }}><Umbrella size={14} /></span>
              <span><b>Hospital holidays</b><small>Closes OPD for everyone</small></span>
            </button>
          ) : null}
          {filteredDoctors.map((d) => (
            <button key={d.id} type="button" className={`ap-side-item${selectedId === d.id ? ' on' : ''}`} onClick={() => setSelectedId(d.id)}>
              <span className="ap-avatar sm">{initials(d.full_name)}</span>
              <span style={{ minWidth: 0 }}>
                <b>{doctorName(d.full_name)}</b>
                <small>{d.session_count ? `${d.session_count} session(s)` : 'No schedule yet'} · {d.departments.map((x) => x.name).join(', ') || 'No department'}</small>
              </span>
            </button>
          ))}
          {!filteredDoctors.length ? <span className="ap-faint" style={{ padding: 8 }}>No doctors found.</span> : null}
        </aside>
      ) : null}

      <div style={selfOnly ? { gridColumn: '1 / -1' } : undefined}>
        {selectedId === HOLIDAYS ? (
          <section className="ap-section">
            <div className="ap-section-head">
              <div>
                <h3>Hospital holidays</h3>
                <p>OPD is closed for all doctors. Emergency and IPD are not affected.</p>
              </div>
              <button type="button" className="btn ap-inline-btn" onClick={() => setLeaveFor({ holiday: true })}><Plus size={15} /> Add holiday</button>
            </div>
            {!exceptions ? <Skeleton count={2} height={44} /> : exceptions.length ? exceptions.map((ex) => (
              <div key={ex.id} className="ap-exc">
                <div className="ap-exc-date">{fmtDate(ex.date_from, meta.timezone)}{ex.date_to !== ex.date_from ? ` – ${fmtDate(ex.date_to, meta.timezone)}` : ''}</div>
                <div className="ap-exc-main">{ex.reason || 'Holiday'}</div>
                <button type="button" className="rx-icon-btn danger" onClick={() => removeException(ex)} aria-label="Remove"><Trash2 size={14} /></button>
              </div>
            )) : <Empty small>No upcoming holidays.</Empty>}
          </section>
        ) : !doctor ? (
          <Empty title="Select a doctor" />
        ) : (
          <>
            <section className="ap-section">
              <div className="ap-section-head">
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <span className="ap-avatar">{initials(doctor.full_name)}</span>
                  <div>
                    <h3>{doctorName(doctor.full_name)}</h3>
                    <p>{doctor.departments.map((x) => x.name).join(', ') || 'Not mapped to a department'}</p>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn btn-secondary ap-inline-btn" onClick={() => setPreview((v) => !v)}><Eye size={15} /> {preview ? 'Hide' : 'Preview'} slots</button>
                  {canEditLeave ? (
                    <button type="button" className="btn btn-secondary ap-inline-btn" onClick={() => setLeaveFor({ holiday: false })}><CalendarOff size={15} /> Leave / block</button>
                  ) : null}
                  {canEditSchedule ? (
                    <button type="button" className="btn ap-inline-btn" disabled={!doctor.departments.length} onClick={() => setEditing({})}><Plus size={15} /> Add session</button>
                  ) : null}
                </div>
              </div>
              {!doctor.departments.length ? (
                <Banner tone="warn">Map this doctor to a department (Staff page) before adding OPD sessions.</Banner>
              ) : null}
              {!schedules ? (
                <Skeleton height={200} count={1} />
              ) : schedules.length ? (
                <WeeklyTimeline schedules={schedules} onEdit={canEditSchedule ? setEditing : null} />
              ) : (
                <Empty title="No weekly schedule yet">
                  {canEditSchedule ? 'Add the OPD sessions this doctor runs each week — e.g. Mon–Sat 9 AM to 1 PM, 15-minute slots.' : 'An admin or the doctor can set this up.'}
                </Empty>
              )}
            </section>

            {preview ? (
              <section className="ap-section">
                <div className="ap-section-head">
                  <div>
                    <h3>Live availability</h3>
                    <p>Exactly what the booking desk sees, including leave and existing bookings.</p>
                  </div>
                </div>
                <SlotPicker doctorId={doctor.id} today={meta.today} tz={meta.timezone} value={null} onChange={() => {}} />
              </section>
            ) : null}

            {schedules?.length ? (
              <section className="ap-section">
                <div className="ap-section-head">
                  <div>
                    <h3>Sessions</h3>
                    <p>Each session generates bookable slots or tokens on its days.</p>
                  </div>
                </div>
                <div className="ap-sched-list">
                  {schedules.map((s) => (
                    <div key={s.id} className={`ap-sched${s.is_active ? '' : ' inactive'}`}>
                      <div className="ap-sched-top">
                        <div>
                          <b>{s.label || 'OPD'}</b>
                          <div className="ap-sched-time">{fmtClock(s.start_time)} – {fmtClock(s.end_time)}</div>
                        </div>
                        {canEditSchedule ? (
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button type="button" className="rx-icon-btn" title="Edit" onClick={() => setEditing(s)}><Pencil size={14} /></button>
                            <button type="button" className="rx-icon-btn" title="Duplicate for other days" onClick={() => duplicate(s)}><Copy size={14} /></button>
                            <button type="button" className="rx-icon-btn danger" title="Delete" onClick={() => removeSchedule(s)}><Trash2 size={14} /></button>
                          </div>
                        ) : null}
                      </div>
                      <div className="ap-wds">
                        {WEEKDAY_ORDER.map((d) => <span key={d} className={`ap-wd static${s.weekdays.includes(d) ? ' on' : ''}`}>{WEEKDAYS[d]}</span>)}
                      </div>
                      <div className="ap-card-meta">
                        <span className="ap-chip"><Clock size={11} /> {s.booking_mode === 'SLOT' ? `${s.slot_minutes}-min slots${s.capacity_per_slot > 1 ? ` × ${s.capacity_per_slot}` : ''}` : `Tokens · ${s.session_capacity || '—'} per session`}</span>
                        {s.walkin_reserve ? <span className="ap-chip walkin">{s.walkin_reserve} walk-in reserve</span> : null}
                        {s.online_enabled ? <span className="ap-chip online">Online{s.online_quota != null ? ` ≤ ${s.online_quota}` : ''}</span> : <span className="ap-chip">Staff only</span>}
                        {s.room ? <span className="ap-chip">{s.room}</span> : null}
                        {s.consult_fee != null ? <span className="ap-chip">₹{Number(s.consult_fee)}</span> : null}
                        <span className="ap-chip">{s.department_name}</span>
                      </div>
                      {s.valid_from > meta.today || s.valid_to ? (
                        <div className="ap-faint">
                          {s.valid_from > meta.today ? `From ${fmtDate(s.valid_from, meta.timezone)}` : ''}
                          {s.valid_to ? ` until ${fmtDate(s.valid_to, meta.timezone)}` : ''}
                        </div>
                      ) : null}
                      {!s.is_active ? <span className="ap-pill muted">Inactive</span> : null}
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="ap-section">
              <div className="ap-section-head">
                <div>
                  <h3>Upcoming leave &amp; blocked time</h3>
                  <p>Includes hospital holidays.</p>
                </div>
              </div>
              {!exceptions ? (
                <Skeleton count={2} height={44} />
              ) : exceptions.length ? (
                exceptions.map((ex) => (
                  <div key={ex.id} className="ap-exc">
                    <div className="ap-exc-date">
                      {fmtDate(ex.date_from, meta.timezone)}
                      {ex.date_to !== ex.date_from ? ` – ${fmtDate(ex.date_to, meta.timezone)}` : ''}
                    </div>
                    <div className="ap-exc-main">
                      <span className={`ap-pill ${ex.kind === 'HOLIDAY' ? 'warning' : ex.kind === 'BLOCK' ? 'info' : 'danger'}`}>
                        {ex.kind === 'HOLIDAY' ? 'Holiday' : ex.kind === 'BLOCK' ? 'Blocked' : 'Leave'}
                      </span>{' '}
                      {ex.start_time ? `${fmtClock(ex.start_time)}–${fmtClock(ex.end_time)} · ` : 'Full day · '}
                      {ex.reason || '—'}
                      {ex.created_by_name ? <span className="ap-faint"> · added by {ex.created_by_name}</span> : null}
                    </div>
                    {(ex.doctor_id ? canEditLeave : me.is_admin) ? (
                      <button type="button" className="rx-icon-btn danger" onClick={() => removeException(ex)} aria-label="Remove"><Trash2 size={14} /></button>
                    ) : null}
                  </div>
                ))
              ) : (
                <Empty small>No leave planned. Use “Leave / block” to mark days off or time away (e.g. surgery).</Empty>
              )}
            </section>
          </>
        )}
      </div>

      {editing && doctor ? (
        <SessionForm doctor={doctor} initial={editing.id ? editing : { ...editing }} notify={notify} onClose={() => setEditing(null)} onSaved={afterChange} />
      ) : null}
      {leaveFor ? (
        <LeaveForm doctor={doctor} holiday={leaveFor.holiday} notify={notify} onClose={() => setLeaveFor(null)} onSaved={afterChange} />
      ) : null}
      {affected ? (
        <AffectedDialog
          affected={affected}
          meta={meta}
          notify={notify}
          excludeDoctorId={selectedId === HOLIDAYS ? null : selectedId}
          onClose={() => setAffected(null)}
          onDone={() => {
            setAffected(null);
            onChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}

