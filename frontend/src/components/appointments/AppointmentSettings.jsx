import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BellRing, Globe, MessageCircle, MessagesSquare, RotateCcw, Send, Settings2, Smartphone } from 'lucide-react';
import { api } from '../../api/client';
import { Banner, Empty, Field, Skeleton, Switch } from './ApptKit';
import { errorMessage, fmtDateTime } from './apptUtils';

const SECTIONS = [
  ['general', 'Booking rules', Settings2],
  ['online', 'Online booking', Globe],
  ['reminders', 'Reminders & messages', BellRing],
  ['channels', 'WhatsApp & SMS', MessageCircle],
  ['log', 'Message log', MessagesSquare],
];

const EVENT_INFO = {
  BOOKED: ['Booking confirmation', 'Sent when staff book or confirm an online request.'],
  REMINDER: ['Appointment reminder', 'Sent before the appointment (see reminder times).'],
  RESCHEDULED: ['Rescheduled', 'Sent when the time or doctor changes.'],
  CANCELLED: ['Cancelled', 'Sent when the hospital cancels.'],
  ONLINE_RECEIVED: ['Online request received', 'Sent right after a patient books online.'],
  ONLINE_REJECTED: ['Online request declined', 'Sent when front office declines a request.'],
  OTP: ['Verification code', 'Used when online booking requires mobile verification.'],
};

const VARS = ['patient_name', 'doctor_name', 'department', 'hospital_name', 'date', 'time', 'token', 'token_line', 'reference', 'uhid', 'note', 'otp'];
const SAMPLE = {
  patient_name: 'Asha Verma',
  doctor_name: 'Dr. R. Mehta',
  department: 'General OPD',
  hospital_name: 'City Care Hospital',
  date: 'Mon, 03 Nov 2026',
  time: '10:30 am',
  token: '12',
  token_line: ' Your token number is 12.',
  reference: 'APT-1A2B3C4D',
  uhid: 'CCH-2026-00042',
  note: 'Please call to rebook.',
  otp: '482913',
};

const TIMEZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Kathmandu', 'Asia/Dhaka', 'Asia/Colombo', 'Asia/Singapore', 'Europe/London', 'America/New_York'];

function render(tpl) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => SAMPLE[k] ?? '');
}

function GeneralSection({ s, save }) {
  const [f, setF] = useState({
    timezone: s.timezone,
    booking_window_days: s.booking_window_days,
    allow_unscheduled: s.allow_unscheduled,
    auto_no_show: s.auto_no_show,
  });
  return (
    <section className="ap-section">
      <div className="ap-section-head">
        <div>
          <h3>Booking rules</h3>
          <p>Applies to every doctor. Per-session rules (slot length, capacity, walk-in reserve) live in Availability.</p>
        </div>
      </div>
      <div className="ap-grid-2">
        <Field label="Hospital timezone" hint="All slots and reminders use this clock.">
          <input className="form-input" list="ap-tz" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} />
          <datalist id="ap-tz">{TIMEZONES.map((t) => <option key={t} value={t} />)}</datalist>
        </Field>
        <Field label="Default advance window (days)">
          <input type="number" min="1" max="365" className="form-input" value={f.booking_window_days} onChange={(e) => setF({ ...f, booking_window_days: e.target.value })} />
        </Field>
      </div>
      <div className="ap-row-toggle">
        <div>
          <b>Allow booking doctors without a schedule</b>
          <small>When off, a doctor must have OPD sessions before anyone can book them (walk-ins are always allowed).</small>
        </div>
        <Switch checked={f.allow_unscheduled} onChange={(v) => setF({ ...f, allow_unscheduled: v })} />
      </div>
      <div className="ap-row-toggle">
        <div>
          <b>Mark missed appointments as no-show</b>
          <small>Bookings still “Booked” after the day ends become No-show automatically.</small>
        </div>
        <Switch checked={f.auto_no_show} onChange={(v) => setF({ ...f, auto_no_show: v })} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <button type="button" className="btn" onClick={() => save(f)}>Save rules</button>
      </div>
    </section>
  );
}

function OnlineSection({ s, url, anyChannelReady, save, notify }) {
  const [f, setF] = useState({ ...s.online });
  return (
    <section className="ap-section">
      <div className="ap-section-head">
        <div>
          <h3>Online booking</h3>
          <p>A public page where patients pick a doctor and slot. Requests appear under “Online requests” for confirmation.</p>
        </div>
        <Switch checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label={f.enabled ? 'On' : 'Off'} />
      </div>
      <div className="ap-link-box" style={{ marginBottom: 14 }}>
        <Globe size={15} />
        <span>{url}</span>
        <button type="button" className="ap-act" onClick={() => navigator.clipboard?.writeText(url).then(() => notify.success('Link copied'))}>Copy</button>
        <a className="ap-act" href={url} target="_blank" rel="noreferrer">Preview</a>
      </div>
      <div className="ap-grid-2">
        <Field label="Earliest booking (minutes from now)" hint="e.g. 120 = patients can't book within the next 2 hours">
          <input type="number" min="0" className="form-input" value={f.min_lead_minutes} onChange={(e) => setF({ ...f, min_lead_minutes: e.target.value })} />
        </Field>
        <Field label="How far ahead (days)">
          <input type="number" min="1" max="180" className="form-input" value={f.max_days_ahead} onChange={(e) => setF({ ...f, max_days_ahead: e.target.value })} />
        </Field>
      </div>
      <div className="ap-row-toggle">
        <div>
          <b>Verify mobile number with OTP</b>
          <small>{anyChannelReady ? 'Patients receive a 6-digit code by SMS / WhatsApp before booking.' : 'Available once an SMS or WhatsApp provider is configured.'}</small>
        </div>
        <Switch checked={f.require_otp} disabled={!anyChannelReady} onChange={(v) => setF({ ...f, require_otp: v })} />
      </div>
      <Field label="Instructions shown to patients">
        <textarea className="form-textarea" rows={3} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} placeholder="Please carry previous prescriptions. Consultation fee is payable at the counter." />
      </Field>
      <p className="ap-faint">Per-doctor control: in Availability, each session can be offered online or kept staff-only, with an optional online quota.</p>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <button type="button" className="btn" onClick={() => save({ online: f })}>Save online booking</button>
      </div>
    </section>
  );
}

function RemindersSection({ s, defaults, channelsReady, save }) {
  const [f, setF] = useState(() => ({
    enabled: s.reminders.enabled,
    offsets_hours: s.reminders.offsets_hours,
    channels: s.reminders.channels,
    events: { ...s.reminders.events },
    templates: { ...s.reminders.templates },
  }));
  const [open, setOpen] = useState('BOOKED');
  const setTpl = (ev, v) => setF((x) => ({ ...x, templates: { ...x.templates, [ev]: v } }));
  const toggleChannel = (c) => setF((x) => ({ ...x, channels: x.channels.includes(c) ? x.channels.filter((y) => y !== c) : [...x.channels, c] }));
  const setOffset = (i, v) => setF((x) => {
    const arr = [...x.offsets_hours];
    arr[i] = v;
    return { ...x, offsets_hours: arr };
  });

  return (
    <section className="ap-section">
      <div className="ap-section-head">
        <div>
          <h3>Reminders &amp; patient messages</h3>
          <p>Messages are queued in the log. Until a provider is connected they are recorded as “Skipped”, so nothing is lost.</p>
        </div>
        <Switch checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label={f.enabled ? 'On' : 'Off'} />
      </div>
      {!channelsReady ? <Banner tone="info">No WhatsApp or SMS provider is connected yet — set one up under “WhatsApp &amp; SMS” whenever you are ready.</Banner> : null}
      <div className="ap-grid-2" style={{ marginTop: 12 }}>
        <Field label="Send reminders (hours before)" hint="Up to three; e.g. 24 and 2">
          <div style={{ display: 'flex', gap: 6 }}>
            {[0, 1, 2].map((i) => (
              <input key={i} type="number" min="1" max="168" className="form-input" style={{ width: 90 }} value={f.offsets_hours[i] ?? ''} placeholder="—" onChange={(e) => setOffset(i, e.target.value)} />
            ))}
          </div>
        </Field>
        <Field label="Channels">
          <div className="ap-presets">
            <button type="button" className={f.channels.includes('WHATSAPP') ? 'on' : ''} onClick={() => toggleChannel('WHATSAPP')}>WhatsApp</button>
            <button type="button" className={f.channels.includes('SMS') ? 'on' : ''} onClick={() => toggleChannel('SMS')}>SMS</button>
          </div>
        </Field>
      </div>

      {Object.keys(EVENT_INFO).map((ev) => {
        const [title, desc] = EVENT_INFO[ev];
        const value = f.templates[ev] ?? defaults[ev];
        return (
          <div key={ev} className="ap-row-toggle" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <button type="button" style={{ all: 'unset', cursor: 'pointer', flex: 1 }} onClick={() => setOpen(open === ev ? '' : ev)}>
                <b>{title}</b>
                <small>{desc}</small>
              </button>
              {ev !== 'OTP' ? (
                <Switch checked={f.events[ev] !== false} onChange={(v) => setF((x) => ({ ...x, events: { ...x.events, [ev]: v } }))} />
              ) : null}
            </div>
            {open === ev ? (
              <div style={{ marginTop: 10 }}>
                <textarea className="form-textarea" rows={3} value={value} onChange={(e) => setTpl(ev, e.target.value)} />
                <div className="ap-vars">
                  {VARS.map((v) => (
                    <code key={v} onClick={() => setTpl(ev, `${value}{${v}}`)} title="Insert">{`{${v}}`}</code>
                  ))}
                  {value !== defaults[ev] ? (
                    <button type="button" className="ap-act" onClick={() => setTpl(ev, defaults[ev])}><RotateCcw size={11} /> Default</button>
                  ) : null}
                </div>
                <div className="ap-tpl-preview">{render(value)}</div>
                <p className="ap-faint" style={{ marginTop: 6 }}>WhatsApp and Indian SMS (DLT) need pre-approved templates; map them under “WhatsApp &amp; SMS”. This text is used for free-form messages and the log.</p>
              </div>
            ) : null}
          </div>
        );
      })}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <button type="button" className="btn" onClick={() => save({ reminders: { ...f, offsets_hours: f.offsets_hours.filter((h) => h !== '' && h != null) } })}>Save reminders</button>
      </div>
    </section>
  );
}

function ChannelCard({ channel, state, providers, notify, onSaved }) {
  const isWa = channel === 'WHATSAPP';
  const [f, setF] = useState(() => ({ ...state }));
  const [testPhone, setTestPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const provider = providers.find((p) => p.id === f.provider);
  const tplEvents = Object.keys(EVENT_INFO);

  const setTpl = (ev, key, v) =>
    setF((x) => ({ ...x, templates: { ...(x.templates || {}), [ev]: { ...(x.templates?.[ev] || {}), [key]: v } } }));

  const save = async () => {
    setBusy(true);
    try {
      const body = { provider: f.provider, enabled: f.enabled, templates: {} };
      for (const fld of provider?.fields || []) {
        if (f[fld] !== undefined && f[fld] !== '') body[fld] = f[fld];
      }
      for (const ev of tplEvents) {
        const t = f.templates?.[ev];
        if (t?.id) {
          body.templates[ev] = {
            id: t.id,
            language: t.language || '',
            params: typeof t.params === 'string' ? t.params.split(',').map((x) => x.trim()).filter(Boolean) : t.params || [],
          };
        }
      }
      const r = await api(`/api/appointments/messaging/${channel.toLowerCase()}`, { method: 'PUT', body: JSON.stringify(body) });
      notify.success(`${isWa ? 'WhatsApp' : 'SMS'} settings saved`);
      onSaved(r);
    } catch (e) {
      notify.error('Could not save', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      await api('/api/appointments/messaging/test', { method: 'POST', body: JSON.stringify({ channel, phone: testPhone }) });
      notify.success('Test message sent', testPhone);
    } catch (e) {
      notify.error('Test failed', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ap-channel">
      <div className="ap-channel-head">
        <span className={`ap-channel-icon ${isWa ? 'wa' : 'sms'}`}>{isWa ? <MessageCircle size={18} /> : <Smartphone size={18} />}</span>
        <div style={{ flex: 1 }}>
          <b>{isWa ? 'WhatsApp' : 'SMS'}</b>
          <div className="ap-faint">{state.ready ? 'Connected and enabled' : 'Not configured yet'}</div>
        </div>
        <span className={`ap-pill ${state.ready ? 'success' : 'muted'}`}>{state.ready ? 'Ready' : 'Off'}</span>
      </div>
      <div className="ap-grid-2">
        <Field label="Provider">
          <select className="form-select" value={f.provider || ''} onChange={(e) => setF({ ...f, provider: e.target.value })}>
            <option value="">Not connected</option>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <Switch checked={f.enabled} disabled={!f.provider} onChange={(v) => setF({ ...f, enabled: v })} label={f.enabled ? 'Enabled' : 'Disabled'} />
        </Field>
        {(provider?.fields || []).map((fld) => {
          const secret = provider.secret.includes(fld);
          return (
            <Field key={fld} label={fld.replace(/_/g, ' ')} hint={secret && state[`${fld}_set`] ? 'Saved — leave blank to keep' : fld === 'api_version' ? 'Default v20.0' : undefined}>
              <input
                className="form-input"
                type={secret ? 'password' : 'text'}
                autoComplete="off"
                value={secret ? f[fld] || '' : f[fld] || ''}
                placeholder={secret && state[`${fld}_set`] ? '••••••••' : ''}
                onChange={(e) => setF({ ...f, [fld]: e.target.value })}
              />
            </Field>
          );
        })}
      </div>
      {provider ? (
        <details style={{ marginTop: 6 }}>
          <summary className="ap-muted" style={{ cursor: 'pointer', fontWeight: 700 }}>
            Approved templates ({isWa ? 'WhatsApp template name' : 'DLT template id'} per message)
          </summary>
          <div className="ap-table-wrap" style={{ marginTop: 8 }}>
            <table className="ap-table">
              <thead>
                <tr><th>Message</th><th>{isWa ? 'Template name' : 'Template id'}</th>{isWa ? <th>Language</th> : null}<th>Variables in order</th></tr>
              </thead>
              <tbody>
                {tplEvents.map((ev) => {
                  const t = f.templates?.[ev] || {};
                  return (
                    <tr key={ev}>
                      <td>{EVENT_INFO[ev][0]}</td>
                      <td><input className="form-input" value={t.id || ''} onChange={(e) => setTpl(ev, 'id', e.target.value)} /></td>
                      {isWa ? <td><input className="form-input" style={{ width: 80 }} value={t.language || ''} placeholder="en" onChange={(e) => setTpl(ev, 'language', e.target.value)} /></td> : null}
                      <td>
                        <input
                          className="form-input"
                          value={Array.isArray(t.params) ? t.params.join(', ') : t.params || ''}
                          placeholder="patient_name, doctor_name, date, time"
                          onChange={(e) => setTpl(ev, 'params', e.target.value)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="ap-faint" style={{ marginTop: 6 }}>
            {isWa
              ? 'Messages without a mapped template are sent as plain text, which WhatsApp only delivers inside a 24-hour customer-service window.'
              : 'Indian SMS must use a DLT-approved template; messages without a template id will fail and show in the log.'}
          </p>
        </details>
      ) : null}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <input className="form-input" style={{ width: 180 }} placeholder="Test mobile number" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} />
        <button type="button" className="btn btn-secondary ap-inline-btn" disabled={busy || !state.ready || !testPhone} onClick={test}><Send size={14} /> Send test</button>
        <button type="button" className="btn ap-inline-btn" style={{ marginLeft: 'auto' }} disabled={busy} onClick={save}>Save {isWa ? 'WhatsApp' : 'SMS'}</button>
      </div>
    </div>
  );
}

function MessageLog({ notify, tz, isAdmin }) {
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState(null);
  const load = useCallback(() => {
    api(`/api/appointments/outbox${status ? `?status=${status}` : ''}`)
      .then(setRows)
      .catch((e) => notify.error('Could not load log', errorMessage(e)));
  }, [status, notify]);
  useEffect(() => {
    setRows(null);
    load();
  }, [load]);
  const retry = async (id) => {
    try {
      await api(`/api/appointments/outbox/${id}/retry`, { method: 'POST' });
      notify.success('Queued for retry');
      load();
    } catch (e) {
      notify.error('Retry failed', errorMessage(e));
    }
  };
  const tone = { SENT: 'success', QUEUED: 'info', FAILED: 'danger', SKIPPED: 'muted' };
  return (
    <section className="ap-section">
      <div className="ap-section-head">
        <div>
          <h3>Message log</h3>
          <p>Last 300 messages. “Skipped” means the channel wasn’t configured or the patient has no mobile number.</p>
        </div>
        <div className="ap-seg">
          {['', 'SENT', 'QUEUED', 'FAILED', 'SKIPPED'].map((s) => (
            <button key={s || 'all'} type="button" className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>{s ? s.toLowerCase() : 'all'}</button>
          ))}
        </div>
      </div>
      {!rows ? (
        <Skeleton height={44} count={4} />
      ) : rows.length ? (
        <div className="ap-table-wrap">
          <table className="ap-table">
            <thead>
              <tr><th>When</th><th>Message</th><th>To</th><th>Channel</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="ap-num" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(m.created_at, tz)}</td>
                  <td style={{ maxWidth: 420 }}>
                    <b style={{ fontSize: '0.8rem' }}>{EVENT_INFO[m.event]?.[0] || m.event}</b>
                    <div className="ap-faint" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={m.body}>{m.body}</div>
                  </td>
                  <td>{m.patient_name || '—'}<div className="ap-faint">{m.recipient}</div></td>
                  <td>{m.channel === 'WHATSAPP' ? 'WhatsApp' : 'SMS'}</td>
                  <td>
                    <span className={`ap-pill ${tone[m.status]}`}>{m.status.toLowerCase()}</span>
                    {m.last_error ? <div className="ap-faint">{m.last_error}</div> : null}
                  </td>
                  <td>{isAdmin && ['FAILED', 'SKIPPED'].includes(m.status) ? <button type="button" className="ap-act" onClick={() => retry(m.id)}>Retry</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={MessagesSquare} title="No messages yet" />
      )}
    </section>
  );
}

export function AppointmentSettings({ meta, notify, onSaved, initialSection = 'general' }) {
  const [section, setSection] = useState(initialSection);
  const [data, setData] = useState(null);
  const [version, setVersion] = useState(0);
  const isAdmin = meta.me.is_admin;

  useEffect(() => {
    api('/api/appointments/settings')
      .then(setData)
      .catch((e) => notify.error('Could not load settings', errorMessage(e)));
  }, [notify, version]);

  const channelsReady = useMemo(() => Boolean(data?.messaging && Object.values(data.messaging).some((c) => c.ready)), [data]);

  const save = async (patch) => {
    try {
      await api('/api/appointments/settings', { method: 'PATCH', body: JSON.stringify(patch) });
      notify.success('Settings saved');
      setVersion((v) => v + 1);
      onSaved?.();
    } catch (e) {
      notify.error('Could not save settings', errorMessage(e));
    }
  };

  if (!data) return <Skeleton height={120} count={3} />;
  const visible = isAdmin ? SECTIONS : SECTIONS.filter(([k]) => k === 'log');
  const current = visible.some(([k]) => k === section) ? section : visible[0][0];

  return (
    <div className="ap-settings">
      <nav className="ap-settings-nav">
        {visible.map(([k, l, Icon]) => (
          <button key={k} type="button" className={current === k ? 'on' : ''} onClick={() => setSection(k)}>
            <Icon size={15} /> {l}
          </button>
        ))}
      </nav>
      <div key={`${current}:${version}`}>
        {current === 'general' && <GeneralSection s={data.settings} save={save} />}
        {current === 'online' && <OnlineSection s={data.settings} url={data.online_url} anyChannelReady={channelsReady} save={save} notify={notify} />}
        {current === 'reminders' && <RemindersSection s={data.settings} defaults={data.default_templates} channelsReady={channelsReady} save={save} />}
        {current === 'channels' && (
          <section className="ap-section">
            <div className="ap-section-head">
              <div>
                <h3>WhatsApp &amp; SMS providers</h3>
                <p>Connect whenever you are ready — credentials are encrypted and never shown again.</p>
              </div>
            </div>
            {['WHATSAPP', 'SMS'].map((ch) => (
              <ChannelCard
                key={ch}
                channel={ch}
                state={data.messaging[ch]}
                providers={data.providers[ch]}
                notify={notify}
                onSaved={(m) => setData((d) => ({ ...d, messaging: m }))}
              />
            ))}
          </section>
        )}
        {current === 'log' && <MessageLog notify={notify} tz={meta.timezone} isAdmin={isAdmin} />}
      </div>
    </div>
  );
}
