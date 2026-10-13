import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { Modal } from '../rx/Modal';
import { fmtDateTime } from './OtModule';

export function OtBookingModal({ meta, notify, defaultDate, onClose, onBooked }) {
  const [q, setQ] = useState('');
  const [patients, setPatients] = useState([]);
  const [patient, setPatient] = useState(null);
  const [f, setF] = useState(() => ({
    procedure_id: '',
    procedure_name: '',
    room_id: meta.rooms.find((r) => r.is_active)?.id || '',
    surgeon_id: '',
    anaesthetist_id: '',
    anaesthesia_type: '',
    date: defaultDate,
    time: '09:00',
    duration_min: 60,
    priority: 'ELECTIVE',
    side: 'NA',
    diagnosis: '',
    notes: '',
    team: [],
  }));
  const [conflicts, setConflicts] = useState([]);
  const [busy, setBusy] = useState(false);
  const [canOverride, setCanOverride] = useState(false);
  const t = useRef(null);

  useEffect(() => {
    if (!q.trim()) {
      setPatients([]);
      return undefined;
    }
    const h = setTimeout(() => api(`/api/ot/patients?q=${encodeURIComponent(q)}`).then(setPatients).catch(() => setPatients([])), 220);
    return () => clearTimeout(h);
  }, [q]);

  const start = useMemo(() => (f.date && f.time ? new Date(`${f.date}T${f.time}:00`) : null), [f.date, f.time]);

  useEffect(() => {
    clearTimeout(t.current);
    if (!start || Number.isNaN(start.getTime())) return undefined;
    t.current = setTimeout(() => {
      api('/api/ot/cases/conflicts', {
        method: 'POST',
        body: JSON.stringify({ scheduled_start: start.toISOString(), duration_min: f.duration_min, room_id: f.room_id, surgeon_id: f.surgeon_id, anaesthetist_id: f.anaesthetist_id, uhid: patient?.uhid }),
      })
        .then((r) => setConflicts(r.conflicts || []))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t.current);
  }, [start, f.duration_min, f.room_id, f.surgeon_id, f.anaesthetist_id, patient]);

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const pickProcedure = (id) => {
    const p = meta.procedures.find((x) => x.id === id);
    setF((x) => ({
      ...x,
      procedure_id: id,
      procedure_name: p?.name || x.procedure_name,
      duration_min: p?.default_duration_min || x.duration_min,
      anaesthesia_type: p?.anaesthesia_type || x.anaesthesia_type,
    }));
  };

  const submit = async (override = false) => {
    if (!patient) return notify.warning('Choose a patient', 'Search by name, UHID or phone.');
    try {
      setBusy(true);
      const c = await api('/api/ot/cases', {
        method: 'POST',
        body: JSON.stringify({
          uhid: patient.uhid,
          encounter_id: patient.active_encounter_id || null,
          procedure_id: f.procedure_id || null,
          procedure_name: f.procedure_name,
          room_id: f.room_id,
          surgeon_id: f.surgeon_id,
          anaesthetist_id: f.anaesthetist_id || null,
          anaesthesia_type: f.anaesthesia_type || null,
          scheduled_start: start.toISOString(),
          duration_min: Number(f.duration_min),
          priority: f.priority,
          side: f.side,
          diagnosis: f.diagnosis,
          notes: f.notes,
          team: f.team,
          override_conflicts: override,
        }),
      });
      notify.success('Surgery booked', `${c.case_no} · ${fmtDateTime(c.scheduled_start)}`);
      onBooked(c);
    } catch (e) {
      if (e.status === 409) {
        setConflicts(e.data?.conflicts || []);
        setCanOverride(Boolean(e.data?.can_override));
      }
      notify.error('Could not book', humanizeHospitalError(e));
    } finally {
      setBusy(false);
    }
  };

  const specialties = [...new Set(meta.procedures.filter((p) => p.is_active).map((p) => p.specialty || 'Other'))];

  return (
    <Modal
      title="Book surgery"
      subtitle="Room, surgeon, anaesthetist and patient are checked for clashes."
      onClose={onClose}
      width={860}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          {canOverride && f.priority === 'EMERGENCY' ? (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => submit(true)}>Override clash (emergency)</button>
          ) : null}
          <button type="button" className="btn btn-primary" disabled={busy || !patient || !f.surgeon_id || !f.room_id || !f.procedure_name} onClick={() => submit(false)}>
            Book surgery
          </button>
        </>
      }
    >
      <div className="ot-form">
        <div className="ot-field" style={{ position: 'relative' }}>
          <span>Patient</span>
          {patient ? (
            <div className="ot-picked">
              <b>{patient.full_name}</b> · {patient.age_years}y {patient.gender} · {patient.uhid}
              {patient.active_encounter_id ? <span className="ot-pill ot-completed">{patient.active_encounter_type} visit linked</span> : <span className="ot-pill ot-cancelled">No active visit — admit before billing</span>}
              <button type="button" className="rx-link-btn" onClick={() => { setPatient(null); setQ(''); }}>change</button>
            </div>
          ) : (
            <>
              <input className="form-input" autoFocus placeholder="Search name, UHID or phone" value={q} onChange={(e) => setQ(e.target.value)} />
              {patients.length > 0 && (
                <ul className="rx-suggest">
                  {patients.map((p) => (
                    <li key={p.uhid} onMouseDown={() => { setPatient(p); setPatients([]); }}>
                      <strong>{p.full_name}</strong> <span className="rx-muted">· {p.age_years}y {p.gender} · {p.uhid} · {p.phone_number || ''}</span>
                      {p.active_encounter_type ? <span className="rx-muted"> · active {p.active_encounter_type}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="ot-grid-3">
          <label className="ot-field ot-span-2"><span>Procedure</span>
            <select className="form-select" value={f.procedure_id} onChange={(e) => pickProcedure(e.target.value)}>
              <option value="">Other (type below)</option>
              {specialties.map((sp) => (
                <optgroup key={sp} label={sp}>
                  {meta.procedures.filter((p) => p.is_active && (p.specialty || 'Other') === sp).map((p) => (
                    <option key={p.id} value={p.id}>{p.name} · {p.default_duration_min} min</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="ot-field"><span>Side</span>
            <select className="form-select" value={f.side} onChange={(e) => set('side', e.target.value)}>
              <option value="NA">Not applicable</option><option value="LEFT">Left</option><option value="RIGHT">Right</option><option value="BILATERAL">Bilateral</option>
            </select>
          </label>
        </div>
        {!f.procedure_id && (
          <label className="ot-field"><span>Procedure name</span><input className="form-input" value={f.procedure_name} onChange={(e) => set('procedure_name', e.target.value)} /></label>
        )}
        <label className="ot-field"><span>Pre-operative diagnosis</span><input className="form-input" value={f.diagnosis} onChange={(e) => set('diagnosis', e.target.value)} /></label>

        <div className="ot-grid-3">
          <label className="ot-field"><span>Date</span><input type="date" className="form-input" value={f.date} onChange={(e) => set('date', e.target.value)} /></label>
          <label className="ot-field"><span>Start time</span><input type="time" className="form-input" value={f.time} onChange={(e) => set('time', e.target.value)} /></label>
          <label className="ot-field"><span>Duration (min)</span><input type="number" min={10} step={5} className="form-input" value={f.duration_min} onChange={(e) => set('duration_min', e.target.value)} /></label>
        </div>
        <div className="ot-grid-3">
          <label className="ot-field"><span>OT room</span>
            <select className="form-select" value={f.room_id} onChange={(e) => set('room_id', e.target.value)}>
              {meta.rooms.filter((r) => r.is_active).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="ot-field"><span>Priority</span>
            <select className="form-select" value={f.priority} onChange={(e) => set('priority', e.target.value)}>
              <option value="ELECTIVE">Elective</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option>
            </select>
          </label>
          <label className="ot-field"><span>Anaesthesia</span>
            <select className="form-select" value={f.anaesthesia_type} onChange={(e) => set('anaesthesia_type', e.target.value)}>
              <option value="">To be decided at PAC</option>
              {meta.anaesthesia_types.map((a) => <option key={a} value={a}>{a.replace('_', ' ')}</option>)}
            </select>
          </label>
        </div>
        <div className="ot-grid-3">
          <label className="ot-field"><span>Operating surgeon</span>
            <select className="form-select" value={f.surgeon_id} onChange={(e) => set('surgeon_id', e.target.value)}>
              <option value="">Choose…</option>
              {meta.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
          </label>
          <label className="ot-field"><span>Anaesthetist</span>
            <select className="form-select" value={f.anaesthetist_id} onChange={(e) => set('anaesthetist_id', e.target.value)}>
              <option value="">Choose…</option>
              {meta.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
            </select>
          </label>
          <div className="ot-field"><span>Team</span>
            <button type="button" className="btn btn-secondary rx-sm" onClick={() => set('team', [...f.team, { role: 'Scrub nurse', user_id: '', name: '' }])}><Plus size={14} /> Add member</button>
          </div>
        </div>
        {f.team.map((m, i) => (
          <div key={i} className="ot-grid-3">
            <select className="form-select" value={m.role} onChange={(e) => set('team', f.team.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))}>
              {meta.team_roles.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <select className="form-select" value={m.user_id} onChange={(e) => {
              const u = [...meta.doctors, ...meta.nurses].find((x) => x.id === e.target.value);
              set('team', f.team.map((x, j) => (j === i ? { ...x, user_id: e.target.value, name: u?.full_name || x.name } : x)));
            }}>
              <option value="">Staff member…</option>
              {[...meta.doctors, ...meta.nurses].map((u) => <option key={u.id} value={u.id}>{u.full_name} ({u.role})</option>)}
            </select>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="form-input" placeholder="or name" value={m.name} onChange={(e) => set('team', f.team.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <button type="button" className="rx-icon-btn danger" onClick={() => set('team', f.team.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </div>
          </div>
        ))}
        <label className="ot-field"><span>Notes for OT team</span><textarea className="form-textarea" rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Special equipment, implants to arrange, blood requirement…" /></label>

        {conflicts.length > 0 && (
          <div className="rx-alert rx-alert-major">
            <AlertTriangle size={14} />
            <div>
              <b>Schedule clash:</b>
              {conflicts.map((c) => (
                <div key={c.id}>{c.case_no} · {c.procedure_name} · {fmtDateTime(c.scheduled_start)} — same {c.clash.join(', ')}</div>
              ))}
              {f.priority !== 'EMERGENCY' ? <div>Change time/room/team, or mark as Emergency to override.</div> : null}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
