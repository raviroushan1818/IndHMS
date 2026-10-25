import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, Globe, Phone, ShieldCheck, UserPlus, X } from 'lucide-react';
import { api } from '../../api/client';
import { Modal } from '../rx/Modal';
import { Banner, Empty, Field, Skeleton } from './ApptKit';
import { ageFromDob, doctorName, errorMessage, fmtDate, fmtDateTime, fmtTime } from './apptUtils';

const TABS = [
  ['PENDING', 'Pending'],
  ['CONFIRMED', 'Confirmed'],
  ['REJECTED', 'Rejected'],
  ['', 'All'],
];

const STATUS_TONE = { PENDING: 'warning', CONFIRMED: 'success', REJECTED: 'danger', CANCELLED: 'muted', EXPIRED: 'muted' };

function approxDob(age) {
  if (age == null || age === '') return '';
  return `${new Date().getFullYear() - Number(age)}-01-01`;
}

function RequestCard({ r, tz, notify, onDone }) {
  const [choice, setChoice] = useState(r.matches?.[0]?.uhid || 'NEW');
  const [reg, setReg] = useState({
    full_name: r.patient_name,
    phone_number: r.phone?.slice(-10) || '',
    gender: r.gender || 'Male',
    date_of_birth: approxDob(r.age_years),
  });
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const pending = r.status === 'PENDING';

  const confirm = async (overbook = false) => {
    setBusy(true);
    setConflict('');
    try {
      let uhid = choice;
      if (choice === 'NEW') {
        if (!reg.full_name.trim() || !reg.date_of_birth) {
          notify.warning('Name and date of birth are required to register');
          setBusy(false);
          return;
        }
        const p = await api('/api/patients', { method: 'POST', body: JSON.stringify(reg) });
        uhid = p.uhid;
        setChoice(uhid);
      }
      const appt = await api(`/api/appointments/online-requests/${r.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ uhid, overbook }),
      });
      notify.success('Booking confirmed', `${r.patient_name} · ${fmtDateTime(appt.scheduled_at, tz)}`);
      onDone();
    } catch (e) {
      if (e.status === 409) setConflict(errorMessage(e));
      else notify.error('Could not confirm', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    setBusy(true);
    try {
      await api(`/api/appointments/online-requests/${r.id}/reject`, { method: 'POST', body: JSON.stringify({ note }) });
      notify.success('Request declined', r.patient_name);
      setRejecting(false);
      onDone();
    } catch (e) {
      notify.error('Could not decline', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ap-req">
      <div className="ap-card-row">
        <div>
          <b style={{ fontSize: '0.98rem' }}>{r.patient_name}</b>
          <div className="ap-card-meta">
            <span><Phone size={11} /> {r.phone}</span>
            {r.gender ? <span>· {r.gender}</span> : null}
            {r.age_years != null ? <span>· {r.age_years}y</span> : null}
            {r.phone_verified ? <span className="ap-chip online"><ShieldCheck size={11} /> Verified</span> : null}
          </div>
        </div>
        <span className={`ap-pill ${STATUS_TONE[r.status] || 'muted'}`}>{r.status.toLowerCase()}</span>
      </div>
      <div className="ap-req-when">
        <CalendarClock size={18} style={{ color: 'var(--primary)' }} />
        <div>
          <b>{fmtDate(r.scheduled_at, tz)} · {fmtTime(r.scheduled_at, tz)}</b>
          <div className="ap-faint">{doctorName(r.doctor_name)} · {r.department_name}</div>
        </div>
      </div>
      {r.reason ? <div className="ap-muted">“{r.reason}”</div> : null}
      <div className="ap-faint">
        {r.reference} · requested {fmtDateTime(r.created_at, tz)}
        {r.decided_by_name ? ` · handled by ${r.decided_by_name}` : ''}
        {r.decision_note ? ` · ${r.decision_note}` : ''}
      </div>

      {pending ? (
        <>
          <div>
            <span className="ap-faint" style={{ fontWeight: 700 }}>Link to patient record</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
              {(r.matches || []).map((m) => (
                <label key={m.uhid} className={`ap-match${choice === m.uhid ? ' on' : ''}`}>
                  <input type="radio" name={`m-${r.id}`} checked={choice === m.uhid} onChange={() => setChoice(m.uhid)} />
                  <span>
                    <b>{m.full_name}</b> <span className="ap-faint">· {m.uhid}{ageFromDob(m.date_of_birth) != null ? ` · ${ageFromDob(m.date_of_birth)}y` : ''}</span>
                  </span>
                </label>
              ))}
              <label className={`ap-match${choice === 'NEW' ? ' on' : ''}`}>
                <input type="radio" name={`m-${r.id}`} checked={choice === 'NEW'} onChange={() => setChoice('NEW')} />
                <UserPlus size={13} /> <span>Register as a new patient</span>
              </label>
            </div>
          </div>
          {choice === 'NEW' ? (
            <div className="ap-grid-2">
              <Field label="Name"><input className="form-input" value={reg.full_name} onChange={(e) => setReg({ ...reg, full_name: e.target.value })} /></Field>
              <Field label="Mobile"><input className="form-input" value={reg.phone_number} onChange={(e) => setReg({ ...reg, phone_number: e.target.value })} /></Field>
              <Field label="Gender">
                <select className="form-select" value={reg.gender} onChange={(e) => setReg({ ...reg, gender: e.target.value })}>
                  <option>Male</option><option>Female</option><option>Other</option>
                </select>
              </Field>
              <Field label="Date of birth" hint={r.age_years != null ? `Approx. from age ${r.age_years}` : undefined}>
                <input type="date" className="form-input" value={reg.date_of_birth} onChange={(e) => setReg({ ...reg, date_of_birth: e.target.value })} />
              </Field>
            </div>
          ) : null}
          {conflict ? (
            <Banner tone="warn">
              {conflict}
              <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                <button type="button" className="ap-act" disabled={busy} onClick={() => confirm(true)}>Confirm as overbook</button>
                <button type="button" className="ap-act warn" onClick={() => setRejecting(true)}>Decline instead</button>
              </div>
            </Banner>
          ) : null}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary ap-inline-btn" disabled={busy} onClick={() => setRejecting(true)}><X size={15} /> Decline</button>
            <button type="button" className="btn btn-success ap-inline-btn" disabled={busy} onClick={() => confirm(false)}><Check size={15} /> {busy ? 'Confirming…' : 'Confirm booking'}</button>
          </div>
        </>
      ) : null}

      {rejecting ? (
        <Modal
          title="Decline request"
          subtitle={`${r.patient_name} · ${r.reference}`}
          onClose={() => setRejecting(false)}
          width={460}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setRejecting(false)}>Back</button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={reject}>Decline request</button>
            </>
          }
        >
          <Field label="Message to patient (optional)" hint="Sent by WhatsApp/SMS once messaging is configured.">
            <input className="form-input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Doctor unavailable — please call to book another day" autoFocus />
          </Field>
        </Modal>
      ) : null}
    </div>
  );
}

export function OnlineRequests({ meta, notify, refreshKey, onChanged, onOpenSettings }) {
  const [status, setStatus] = useState('PENDING');
  const [rows, setRows] = useState(null);

  const load = useCallback(() => {
    api(`/api/appointments/online-requests${status ? `?status=${status}` : ''}`)
      .then(setRows)
      .catch((e) => {
        notify.error('Could not load requests', errorMessage(e));
        setRows([]);
      });
  }, [status, notify]);

  useEffect(() => {
    setRows(null);
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  return (
    <>
      {!meta.settings.online_enabled ? (
        <Banner tone="info">
          Online booking is switched off, so no new requests will arrive.{' '}
          {meta.me.is_admin ? (
            <button type="button" className="ap-act" onClick={onOpenSettings}>Turn it on in Settings</button>
          ) : 'Ask an admin to enable it.'}
        </Banner>
      ) : (
        <div className="ap-link-box">
          <Globe size={15} />
          <span>{meta.online_url}</span>
          <button type="button" className="ap-act" onClick={() => navigator.clipboard?.writeText(meta.online_url).then(() => notify.success('Link copied'))}>Copy link</button>
          <a className="ap-act" href={meta.online_url} target="_blank" rel="noreferrer">Open</a>
        </div>
      )}
      <div className="ap-toolbar">
        <div className="ap-seg">
          {TABS.map(([k, l]) => (
            <button key={k || 'all'} type="button" className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>
          ))}
        </div>
        <span className="ap-faint">Pending requests hold their slot until confirmed, declined or the time passes.</span>
      </div>
      {!rows ? (
        <Skeleton height={180} count={2} />
      ) : rows.length ? (
        <div className="ap-reqs">
          {rows.map((r) => (
            <RequestCard
              key={r.id}
              r={r}
              tz={meta.timezone}
              notify={notify}
              onDone={() => {
                load();
                onChanged?.();
              }}
            />
          ))}
        </div>
      ) : (
        <Empty icon={Globe} title={status === 'PENDING' ? 'No pending requests' : 'Nothing here'}>
          {status === 'PENDING' ? 'New online bookings will appear here for confirmation.' : null}
        </Empty>
      )}
    </>
  );
}
