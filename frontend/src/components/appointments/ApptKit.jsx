import React, { useEffect, useState } from 'react';
import { AlertTriangle, CalendarX2, Info, X } from 'lucide-react';
import { api } from '../../api/client';
import { Modal } from '../rx/Modal';
import {
  EVENT_LABEL,
  SOURCE_LABEL,
  STATUS_META,
  VISIT_TYPE_LABEL,
  doctorName,
  errorMessage,
  fmtDateTime,
} from './apptUtils';

export function Drawer({ title, subtitle, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="ap-drawer-backdrop" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <aside className="ap-drawer">
        <header className="ap-drawer-head">
          <div>
            <h3>{title}</h3>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button type="button" className="rx-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div className="ap-drawer-body">{children}</div>
        {footer ? <footer className="ap-drawer-foot">{footer}</footer> : null}
      </aside>
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <label className="ap-switch">
      <input type="checkbox" checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="ap-switch-track" />
      {label ? <span>{label}</span> : null}
    </label>
  );
}

export function Field({ label, hint, children }) {
  return (
    <label className="ap-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Empty({ icon: Icon = CalendarX2, title, children, small }) {
  return (
    <div className={`ap-empty${small ? ' sm' : ''}`}>
      {!small && <Icon size={28} />}
      {title ? <b>{title}</b> : null}
      {children ? <div>{children}</div> : null}
    </div>
  );
}

export function Banner({ tone = 'info', children }) {
  const Icon = tone === 'info' || tone === 'ok' ? Info : AlertTriangle;
  return (
    <div className={`ap-banner ${tone}`}>
      <Icon size={16} />
      <div>{children}</div>
    </div>
  );
}

export function StatusPill({ status }) {
  const meta = STATUS_META[status] || { label: status, tone: 'muted' };
  return <span className={`ap-pill ${meta.tone}`}>{meta.label}</span>;
}

export function SourceChip({ source, overbook }) {
  return (
    <>
      {source && source !== 'FRONT_DESK' ? (
        <span className={`ap-chip ${source === 'ONLINE' ? 'online' : source === 'WALK_IN' ? 'walkin' : ''}`}>{SOURCE_LABEL[source] || source}</span>
      ) : null}
      {overbook ? <span className="ap-chip over">Overbook</span> : null}
    </>
  );
}

export function Skeleton({ height = 64, count = 3 }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="ap-skel" style={{ height }} />
      ))}
    </div>
  );
}

const CANCEL_REASONS = ['Patient request', 'Doctor unavailable', 'Booked by mistake', 'Rescheduled by phone', 'Duplicate booking'];

export function CancelDialog({ appointment, tz, notify, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [sendMsg, setSendMsg] = useState(true);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 3) {
      notify.warning('Add a reason', 'A short cancellation reason is required.');
      return;
    }
    setBusy(true);
    try {
      await api(`/api/appointments/${appointment.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim(), notify: sendMsg }),
      });
      notify.success('Appointment cancelled', `${appointment.full_name} · ${fmtDateTime(appointment.scheduled_at, tz)}`);
      onDone?.();
    } catch (e) {
      notify.error('Could not cancel', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Cancel appointment"
      subtitle={`${appointment.full_name} · ${doctorName(appointment.doctor_name)} · ${fmtDateTime(appointment.scheduled_at, tz)}`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Keep appointment</button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={submit}>{busy ? 'Cancelling…' : 'Cancel appointment'}</button>
        </>
      }
    >
      <div className="ap-presets" style={{ marginBottom: 10 }}>
        {CANCEL_REASONS.map((r) => (
          <button key={r} type="button" className={reason === r ? 'on' : ''} onClick={() => setReason(r)}>{r}</button>
        ))}
      </div>
      <Field label="Reason">
        <input className="form-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this being cancelled?" autoFocus />
      </Field>
      <Switch checked={sendMsg} onChange={setSendMsg} label="Notify the patient (when messaging is configured)" />
    </Modal>
  );
}

export function AppointmentDetail({ id, tz, onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api(`/api/appointments/${id}`).then(setData).catch((e) => setErr(errorMessage(e)));
  }, [id]);
  return (
    <Modal title="Appointment details" subtitle={data ? `${data.full_name} · ${data.uhid}` : ''} onClose={onClose} width={560}>
      {err ? <Banner tone="err">{err}</Banner> : null}
      {!data && !err ? <Skeleton count={3} /> : null}
      {data ? (
        <>
          <dl className="ap-summary" style={{ marginBottom: 16 }}>
            <dt>When</dt>
            <dd>{fmtDateTime(data.scheduled_at, tz)}{data.booking_mode === 'TOKEN' && data.token_no ? ` · Token ${data.token_no}` : ''}</dd>
            <dt>Doctor</dt>
            <dd>{doctorName(data.doctor_name)} · {data.department_name}</dd>
            {data.session_label || data.room ? (
              <>
                <dt>Session</dt>
                <dd>{[data.session_label, data.room].filter(Boolean).join(' · ')}</dd>
              </>
            ) : null}
            <dt>Status</dt>
            <dd><StatusPill status={data.status} /> <SourceChip source={data.booking_source} overbook={data.is_overbook} /></dd>
            <dt>Visit</dt>
            <dd>{VISIT_TYPE_LABEL[data.visit_type] || data.visit_type}{data.reason ? ` · ${data.reason}` : ''}</dd>
            {data.phone_number ? (
              <>
                <dt>Phone</dt>
                <dd>{data.phone_number}</dd>
              </>
            ) : null}
            {data.cancel_reason ? (
              <>
                <dt>Cancelled</dt>
                <dd>{data.cancel_reason}</dd>
              </>
            ) : null}
            {data.notes ? (
              <>
                <dt>Notes</dt>
                <dd>{data.notes}</dd>
              </>
            ) : null}
          </dl>
          <h4 style={{ fontSize: '0.86rem', marginBottom: 10 }}>History</h4>
          <div className="ap-history">
            {data.events.map((ev, i) => (
              <div key={i} className="ap-history-item">
                <span className="ap-history-dot" />
                <div>
                  <b style={{ fontSize: '0.84rem' }}>{EVENT_LABEL[ev.event] || ev.event}</b>
                  <div className="ap-faint">
                    {fmtDateTime(ev.created_at, tz)}
                    {ev.actor_name ? ` · ${ev.actor_name}` : ev.details?.auto ? ' · automatic' : ''}
                    {ev.details?.source ? ` · ${SOURCE_LABEL[ev.details.source] || ev.details.source}` : ''}
                    {ev.details?.reason ? ` · ${ev.details.reason}` : ''}
                  </div>
                </div>
              </div>
            ))}
          </div>
          {data.messages?.length ? (
            <>
              <h4 style={{ fontSize: '0.86rem', margin: '6px 0 8px' }}>Messages</h4>
              {data.messages.map((m, i) => (
                <div key={i} className="ap-faint" style={{ marginBottom: 4 }}>
                  {m.event} · {m.channel} · <b>{m.status}</b>{m.last_error ? ` (${m.last_error})` : ''}
                </div>
              ))}
            </>
          ) : null}
        </>
      ) : null}
    </Modal>
  );
}
