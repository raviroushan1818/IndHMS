import React, { useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Search, Sparkles, UserPlus, Users } from 'lucide-react';
import { api } from '../../api/client';
import { Banner, Drawer, Field, Switch } from './ApptKit';
import { SlotPicker } from './SlotPicker';
import {
  SOURCE_LABEL,
  VISIT_TYPE_LABEL,
  ageFromDob,
  doctorName,
  errorMessage,
  fmtDate,
  fmtDateTime,
  fmtTime,
  initials,
} from './apptUtils';

const EMPTY_PATIENT = { full_name: '', gender: 'Male', date_of_birth: '', phone_number: '' };

function PatientStep({ patient, setPatient, locked, notify }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [reg, setReg] = useState(EMPTY_PATIENT);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return undefined;
    }
    setSearching(true);
    const t = setTimeout(() => {
      api(`/api/patients?query=${encodeURIComponent(term)}`)
        .then((rows) => setResults(Array.isArray(rows) ? rows.slice(0, 12) : []))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const register = async () => {
    if (!reg.full_name.trim() || !reg.date_of_birth) {
      notify.warning('Name and date of birth are required');
      return;
    }
    setBusy(true);
    try {
      const p = await api('/api/patients', { method: 'POST', body: JSON.stringify(reg) });
      notify.success('Patient registered', `${p.full_name} · ${p.uhid}`);
      setPatient(p);
      setRegistering(false);
      setReg(EMPTY_PATIENT);
    } catch (e) {
      notify.error('Registration failed', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (patient) {
    const age = ageFromDob(patient.date_of_birth);
    return (
      <div className="ap-patient">
        <span className="ap-avatar">{initials(patient.full_name)}</span>
        <div className="ap-patient-main">
          <b>{patient.full_name}</b>
          <span className="ap-muted">
            {patient.uhid}
            {age != null ? ` · ${age}y` : ''}
            {patient.gender ? ` · ${patient.gender}` : ''}
            {patient.phone_number ? ` · ${patient.phone_number}` : ''}
          </span>
        </div>
        {!locked && (
          <button type="button" className="ap-act" onClick={() => setPatient(null)}>Change</button>
        )}
      </div>
    );
  }

  if (registering) {
    return (
      <div>
        <div className="ap-grid-2">
          <Field label="Full name">
            <input className="form-input" value={reg.full_name} onChange={(e) => setReg({ ...reg, full_name: e.target.value })} autoFocus />
          </Field>
          <Field label="Mobile">
            <input className="form-input" inputMode="numeric" value={reg.phone_number} onChange={(e) => setReg({ ...reg, phone_number: e.target.value })} />
          </Field>
          <Field label="Gender">
            <select className="form-select" value={reg.gender} onChange={(e) => setReg({ ...reg, gender: e.target.value })}>
              <option>Male</option>
              <option>Female</option>
              <option>Other</option>
            </select>
          </Field>
          <Field label="Date of birth">
            <input type="date" className="form-input" value={reg.date_of_birth} onChange={(e) => setReg({ ...reg, date_of_birth: e.target.value })} />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={() => setRegistering(false)}>Back to search</button>
          <button type="button" className="btn" disabled={busy} onClick={register}>{busy ? 'Saving…' : 'Register & select'}</button>
        </div>
        <p className="ap-faint" style={{ marginTop: 8 }}>Full registration (address, ID, ABHA) can be completed later at the Front Desk.</p>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search size={15} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-muted)' }} />
          <input
            className="form-input"
            style={{ paddingLeft: 34 }}
            placeholder="Search by name, UHID or mobile"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
        </div>
        <button type="button" className="btn btn-secondary ap-inline-btn" onClick={() => setRegistering(true)}>
          <UserPlus size={15} /> New
        </button>
      </div>
      {q.trim().length >= 2 && (
        <div className="ap-results">
          {searching && !results.length ? <span className="ap-faint">Searching…</span> : null}
          {!searching && !results.length ? <span className="ap-faint">No patients found. Register a new one.</span> : null}
          {results.map((p) => (
            <button key={p.uhid} type="button" className="ap-result" onClick={() => setPatient(p)}>
              <span className="ap-avatar sm">{initials(p.full_name)}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b style={{ fontSize: '0.86rem' }}>{p.full_name}</b>
                <span className="ap-faint" style={{ display: 'block' }}>
                  {p.uhid}
                  {ageFromDob(p.date_of_birth) != null ? ` · ${ageFromDob(p.date_of_birth)}y` : ''}
                  {p.phone_number ? ` · ${p.phone_number}` : ''}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Book a new appointment, or reschedule an existing one (pass `reschedule`).
 * preset: { patient, department_id, doctor_id, date, visit_type, booking_source, source_encounter_id, reason }
 */
export function BookingDrawer({ meta, notify, preset = {}, reschedule = null, onClose, onBooked }) {
  const tz = meta.timezone;
  const today = meta.today;
  const isReschedule = Boolean(reschedule);
  const [patient, setPatient] = useState(
    reschedule ? { uhid: reschedule.uhid, full_name: reschedule.full_name, gender: reschedule.gender, phone_number: reschedule.phone_number, date_of_birth: reschedule.date_of_birth } : preset.patient || null
  );
  const [departmentId, setDepartmentId] = useState(
    reschedule?.department_id || preset.department_id || meta.departments[0]?.id || ''
  );
  const [doctorId, setDoctorId] = useState(reschedule?.doctor_id || preset.doctor_id || '');
  const [slot, setSlot] = useState(null);
  const [pickerSeed, setPickerSeed] = useState({ key: 0, date: preset.date || null });
  const [visitType, setVisitType] = useState(preset.visit_type || reschedule?.visit_type || 'NEW');
  const [source, setSource] = useState(preset.booking_source || 'FRONT_DESK');
  const [reason, setReason] = useState(preset.reason || '');
  const [notes, setNotes] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [notifyPatient, setNotifyPatient] = useState(true);
  const [confirmOverbook, setConfirmOverbook] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);
  const [nextAvail, setNextAvail] = useState(null);
  const [findingNext, setFindingNext] = useState(false);

  const doctors = useMemo(
    () => meta.doctors.filter((d) => !departmentId || (d.department_ids || []).includes(departmentId)),
    [meta.doctors, departmentId]
  );

  useEffect(() => {
    if (doctorId && !doctors.some((d) => d.id === doctorId)) setDoctorId('');
  }, [doctors, doctorId]);

  const chooseDoctor = (id) => {
    setDoctorId(id);
    setSlot(null);
    setFailure(null);
    setConfirmOverbook(false);
  };

  const findNext = async () => {
    if (!departmentId) return;
    setFindingNext(true);
    try {
      const rows = await api(`/api/appointments/next-available?department_id=${departmentId}`);
      setNextAvail(rows);
      if (!rows.length) notify.warning('No open slots', 'No doctor in this department has free slots in the coming weeks.');
    } catch (e) {
      notify.error('Could not search', errorMessage(e));
    } finally {
      setFindingNext(false);
    }
  };

  const pickSuggestion = (s) => {
    chooseDoctor(s.doctor_id);
    setPickerSeed((p) => ({ key: p.key + 1, date: s.date }));
    setSlot({ date: s.date, schedule_id: s.schedule_id, scheduled_at: s.scheduled_at, mode: s.mode, overbook: false, label: s.mode === 'TOKEN' ? `Token #${s.token}` : s.time });
  };

  const pickAlternative = (alt) => {
    setFailure(null);
    setPickerSeed((p) => ({ key: p.key + 1, date: alt.date }));
    setSlot({ date: alt.date, schedule_id: alt.schedule_id, scheduled_at: alt.scheduled_at, mode: alt.mode, overbook: false, label: alt.mode === 'TOKEN' ? `Token #${alt.token}` : alt.time });
  };

  const canSubmit = patient && departmentId && slot?.scheduled_at && (!slot.overbook || confirmOverbook) && !busy;

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setFailure(null);
    const body = {
      doctor_id: doctorId || null,
      department_id: departmentId,
      schedule_id: slot.schedule_id || null,
      scheduled_at: slot.mode === 'TOKEN' ? null : slot.scheduled_at,
      date: slot.date,
      overbook: Boolean(slot.overbook),
    };
    try {
      let appt;
      if (isReschedule) {
        appt = await api(`/api/appointments/${reschedule.id}/reschedule`, {
          method: 'POST',
          body: JSON.stringify({ ...body, reason: changeReason || 'Rescheduled', notify: notifyPatient }),
        });
        notify.success('Appointment rescheduled', `${patient.full_name} → ${fmtDateTime(appt.scheduled_at, tz)}`);
      } else {
        appt = await api('/api/appointments', {
          method: 'POST',
          body: JSON.stringify({
            ...body,
            uhid: patient.uhid,
            visit_type: visitType,
            booking_source: source,
            reason,
            notes,
            source_encounter_id: preset.source_encounter_id || null,
          }),
        });
        notify.success(
          'Appointment booked',
          `${patient.full_name} · ${fmtDate(appt.scheduled_at, tz)} ${slot.mode === 'TOKEN' ? `· Token #${appt.token_no} (≈${fmtTime(appt.scheduled_at, tz)})` : `· ${fmtTime(appt.scheduled_at, tz)}`}`
        );
      }
      onBooked?.(appt);
    } catch (e) {
      setFailure({ message: errorMessage(e), alternatives: e.data?.alternatives || [] });
      setPickerSeed((p) => ({ key: p.key + 1, date: slot.date }));
      setSlot(null);
    } finally {
      setBusy(false);
    }
  };

  const doc = meta.doctors.find((d) => d.id === doctorId);

  return (
    <Drawer
      title={isReschedule ? 'Reschedule appointment' : 'Book appointment'}
      subtitle={
        isReschedule
          ? `Currently ${fmtDateTime(reschedule.scheduled_at, tz)} with ${doctorName(reschedule.doctor_name)}`
          : 'Pick the patient, doctor and a free slot. Availability is checked live.'
      }
      onClose={onClose}
      footer={
        <>
          <div className="ap-muted" style={{ minWidth: 0 }}>
            {slot?.scheduled_at ? (
              <>
                <b style={{ color: 'var(--text-primary)' }}>{fmtDate(slot.date || slot.scheduled_at, tz)}</b> ·{' '}
                {slot.mode === 'TOKEN' ? `${slot.label} (≈${fmtTime(slot.scheduled_at, tz)})` : fmtTime(slot.scheduled_at, tz)}
                {doc ? ` · ${doctorName(doc.full_name)}` : ''}
              </>
            ) : (
              'No slot selected'
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
            <button type="button" className="btn" disabled={!canSubmit} onClick={submit}>
              <CalendarCheck size={16} /> {busy ? 'Saving…' : isReschedule ? 'Confirm new time' : 'Confirm booking'}
            </button>
          </div>
        </>
      }
    >
      <section className="ap-step">
        <div className="ap-step-head">
          <span className={`ap-step-num${patient ? ' done' : ''}`}>1</span>
          <h4>Patient</h4>
        </div>
        <PatientStep patient={patient} setPatient={setPatient} locked={isReschedule} notify={notify} />
      </section>

      <section className="ap-step">
        <div className="ap-step-head">
          <span className={`ap-step-num${doctorId ? ' done' : ''}`}>2</span>
          <h4>Department &amp; doctor</h4>
          <button type="button" className="ap-act ap-step-aside" onClick={findNext} disabled={!departmentId || findingNext}>
            <Sparkles size={13} /> {findingNext ? 'Searching…' : 'Earliest available'}
          </button>
        </div>
        <Field label="Department">
          <select className="form-select" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setNextAvail(null); }}>
            {meta.departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
        </Field>
        {nextAvail?.length ? (
          <div style={{ marginBottom: 10 }}>
            <span className="ap-faint">Earliest open slots</span>
            <div className="ap-alts">
              {nextAvail.slice(0, 6).map((s) => (
                <button key={s.doctor_id} type="button" className="ap-act" onClick={() => pickSuggestion(s)}>
                  {doctorName(s.doctor_name)} · {fmtDate(s.date, tz)} {s.mode === 'TOKEN' ? `Token #${s.token}` : s.time}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {doctors.length ? (
          <div className="ap-doclist">
            {doctors.map((d) => (
              <button key={d.id} type="button" className={`ap-doc${doctorId === d.id ? ' on' : ''}`} onClick={() => chooseDoctor(d.id)}>
                <span className="ap-avatar sm">{initials(d.full_name)}</span>
                <span style={{ minWidth: 0 }}>
                  <b>{doctorName(d.full_name)}</b>
                  <small>{d.has_schedule ? 'OPD schedule set' : 'No schedule yet'}</small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <Banner tone="warn">No doctors are mapped to this department. Map doctors under Staff.</Banner>
        )}
      </section>

      {doctorId ? (
        <section className="ap-step">
          <div className="ap-step-head">
            <span className={`ap-step-num${slot ? ' done' : ''}`}>3</span>
            <h4>Date &amp; slot</h4>
          </div>
          {failure ? (
            <div style={{ marginBottom: 10 }}>
              <Banner tone="err">
                {failure.message}
                {failure.alternatives.length ? (
                  <div className="ap-alts">
                    {failure.alternatives.map((a) => (
                      <button key={`${a.date}-${a.scheduled_at}`} type="button" className="ap-act" onClick={() => pickAlternative(a)}>
                        {fmtDate(a.date, tz)} · {a.mode === 'TOKEN' ? `Token #${a.token}` : a.time}
                      </button>
                    ))}
                  </div>
                ) : null}
              </Banner>
            </div>
          ) : null}
          <SlotPicker
            key={`${doctorId}:${pickerSeed.key}`}
            doctorId={doctorId}
            today={today}
            tz={tz}
            initialDate={pickerSeed.date || undefined}
            value={slot}
            onChange={(v) => {
              setSlot(v);
              setConfirmOverbook(false);
            }}
            allowOverbook={meta.me.front_office}
          />
          {slot?.overbook ? (
            <div style={{ marginTop: 10 }}>
              <Banner tone="warn">
                This slot is already full (or held for walk-ins). Booking it will <b>overbook</b> the doctor.
                <div style={{ marginTop: 8 }}>
                  <Switch checked={confirmOverbook} onChange={setConfirmOverbook} label="I confirm the overbook" />
                </div>
              </Banner>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="ap-step">
        <div className="ap-step-head">
          <span className="ap-step-num">4</span>
          <h4>{isReschedule ? 'Reason for change' : 'Visit details'}</h4>
        </div>
        {isReschedule ? (
          <>
            <Field label="Reason">
              <input className="form-input" value={changeReason} onChange={(e) => setChangeReason(e.target.value)} placeholder="e.g. Patient asked for an evening slot" />
            </Field>
            <Switch checked={notifyPatient} onChange={setNotifyPatient} label="Notify the patient (when messaging is configured)" />
          </>
        ) : (
          <>
            <div className="ap-grid-2">
              <Field label="Visit type">
                <div className="ap-seg">
                  {Object.entries(VISIT_TYPE_LABEL).map(([k, l]) => (
                    <button key={k} type="button" className={visitType === k ? 'on' : ''} onClick={() => setVisitType(k)}>{l}</button>
                  ))}
                </div>
              </Field>
              <Field label="Booked via">
                <select className="form-select" value={source} onChange={(e) => setSource(e.target.value)}>
                  {['FRONT_DESK', 'PHONE', 'FOLLOW_UP'].map((s) => (
                    <option key={s} value={s}>{SOURCE_LABEL[s]}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Reason / chief complaint">
              <input className="form-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Fever for 3 days, BP review" />
            </Field>
            <Field label="Internal note (optional)">
              <input className="form-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Visible to staff only" />
            </Field>
          </>
        )}
      </section>
      {!meta.settings.reminders_enabled && !isReschedule ? (
        <p className="ap-faint" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Users size={13} /> Patient confirmations are off — enable WhatsApp/SMS under Settings → Reminders.
        </p>
      ) : null}
    </Drawer>
  );
}
