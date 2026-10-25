import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarCheck2,
  CalendarSearch,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Search,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import { DateStrip, SessionSlots } from '../../components/appointments/SlotPicker';
import { addDays, fmtTime, initials } from '../../components/appointments/apptUtils';
import '../../components/appointments/appointments.css';
import './publicBooking.css';

async function pub(path, options = {}) {
  const res = await fetch(`/api/public/booking/${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(data?.error || 'Something went wrong. Please try again.');
    err.status = res.status;
    throw err;
  }
  return data;
}

const STEPS = ['Doctor', 'Date & time', 'Your details'];
const STATUS_TEXT = {
  PENDING: ['Awaiting confirmation', 'The hospital will confirm your request shortly.'],
  CONFIRMED: ['Confirmed', 'Your appointment is confirmed. Please arrive 10 minutes early.'],
  REJECTED: ['Not confirmed', 'The hospital could not confirm this request.'],
  CANCELLED: ['Cancelled', 'This appointment has been cancelled.'],
  EXPIRED: ['Expired', 'This request was not confirmed before the appointment time.'],
};

function Steps({ step }) {
  return (
    <ol className="pb-steps">
      {STEPS.map((s, i) => (
        <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''}>
          <span>{i < step ? <CheckCircle2 size={14} /> : i + 1}</span>
          {s}
        </li>
      ))}
    </ol>
  );
}

function ManageBooking({ code }) {
  const [ref, setRef] = useState('');
  const [phone, setPhone] = useState('');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const lookup = async (e) => {
    e?.preventDefault();
    setErr('');
    setBusy(true);
    try {
      setResult(await pub(`${code}/requests/${encodeURIComponent(ref.trim())}?phone=${encodeURIComponent(phone)}`));
    } catch (x) {
      setErr(x.message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (!window.confirm('Cancel this appointment?')) return;
    setBusy(true);
    try {
      setResult(await pub(`${code}/requests/${encodeURIComponent(ref.trim())}/cancel`, { method: 'POST', body: JSON.stringify({ phone }) }));
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pb-card">
      <h2>Find my booking</h2>
      <p className="pb-muted">Enter the reference number you received and the mobile number used for booking.</p>
      <form onSubmit={lookup} className="pb-form">
        <label>
          <span>Reference</span>
          <input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="OB-2026-000123" required />
        </label>
        <label>
          <span>Mobile number</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="10-digit mobile" required />
        </label>
        <button type="submit" className="pb-btn" disabled={busy}>{busy ? 'Checking…' : 'Check status'}</button>
      </form>
      {err ? <div className="pb-alert err">{err}</div> : null}
      {result ? (
        <div className={`pb-status ${result.status.toLowerCase()}`}>
          <div className="pb-status-head">
            <b>{STATUS_TEXT[result.status]?.[0] || result.status}</b>
            <span>{result.reference}</span>
          </div>
          <p>{STATUS_TEXT[result.status]?.[1]}</p>
          <dl>
            <dt>Patient</dt><dd>{result.patient_name}</dd>
            <dt>Doctor</dt><dd>{result.doctor_name} · {result.department_name}</dd>
            <dt>When</dt><dd>{result.date} · {result.time}{result.token_no ? ` · Token #${result.token_no}` : ''}</dd>
            {result.note ? (<><dt>Note</dt><dd>{result.note}</dd></>) : null}
          </dl>
          {result.can_cancel ? (
            <button type="button" className="pb-btn ghost" disabled={busy} onClick={cancel}>Cancel appointment</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function PublicBookingPage() {
  const { code } = useParams();
  const [info, setInfo] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [mode, setMode] = useState('book');
  const [step, setStep] = useState(0);
  const [dept, setDept] = useState('');
  const [q, setQ] = useState('');
  const [doctor, setDoctor] = useState(null);
  const [from, setFrom] = useState(null);
  const [days, setDays] = useState(null);
  const [date, setDate] = useState(null);
  const [slot, setSlot] = useState(null);
  const [form, setForm] = useState({ patient_name: '', phone: '', gender: '', age_years: '', reason: '', website: '' });
  const [otp, setOtp] = useState({ sent: false, code: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => {
    pub(encodeURIComponent(code))
      .then((d) => {
        setInfo(d);
        setFrom(d.today);
        setDate(d.today);
        document.title = `Book an appointment · ${d.hospital.name}`;
      })
      .catch((e) => setLoadErr(e.message));
  }, [code]);

  const tz = info?.timezone;
  const lastDay = info ? addDays(info.today, info.max_days_ahead) : null;
  const WINDOW = 7;

  useEffect(() => {
    if (!doctor || !from) return;
    setDays(null);
    pub(`${encodeURIComponent(code)}/availability?doctor_id=${doctor.id}&date=${from}&days=${WINDOW}`)
      .then((r) => {
        setDays(r.days);
        const first = r.days.find((d) => d.available > 0);
        setDate((cur) => (r.days.some((d) => d.date === cur) ? cur : first?.date || r.days[0]?.date));
      })
      .catch((e) => setErr(e.message));
  }, [doctor, from, code]);

  const doctors = useMemo(() => {
    if (!info) return [];
    const term = q.trim().toLowerCase();
    return info.doctors.filter(
      (d) =>
        (!dept || d.department_ids.includes(dept)) &&
        (!term || d.name.toLowerCase().includes(term) || d.specialties.some((s) => s.toLowerCase().includes(term)))
    );
  }, [info, dept, q]);

  const day = days?.find((d) => d.date === date) || null;

  const pickDoctor = (d) => {
    setDoctor(d);
    setSlot(null);
    setFrom(info.today);
    setStep(1);
    setErr('');
  };

  const pickSlot = (session, sl) => {
    setSlot({
      schedule_id: session.schedule_id,
      scheduled_at: sl ? sl.start : session.token?.estimated_at,
      mode: session.mode,
      token: session.token?.next,
      label: sl ? fmtTime(sl.start, tz) : `Token #${session.token?.next} (around ${fmtTime(session.token?.estimated_at, tz)})`,
      date,
    });
  };

  const sendOtp = async () => {
    setErr('');
    setBusy(true);
    try {
      await pub(`${encodeURIComponent(code)}/otp`, { method: 'POST', body: JSON.stringify({ phone: form.phone }) });
      setOtp({ sent: true, code: '' });
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (!/^\D*(\d\D*){10,13}$/.test(form.phone)) {
      setErr('Enter a valid 10-digit mobile number.');
      return;
    }
    if (info.require_otp && !otp.code) {
      setErr('Enter the verification code sent to your mobile.');
      return;
    }
    setBusy(true);
    try {
      const r = await pub(`${encodeURIComponent(code)}/requests`, {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          doctor_id: doctor.id,
          schedule_id: slot.schedule_id,
          scheduled_at: slot.mode === 'SLOT' ? slot.scheduled_at : null,
          date: slot.date,
          otp: otp.code || undefined,
        }),
      });
      setDone(r);
    } catch (x) {
      setErr(x.message);
      if (x.status === 409) {
        setSlot(null);
        setStep(1);
        setDays(null);
        pub(`${encodeURIComponent(code)}/availability?doctor_id=${doctor.id}&date=${from}&days=${WINDOW}`).then((res) => setDays(res.days)).catch(() => {});
      }
    } finally {
      setBusy(false);
    }
  };

  const restart = () => {
    setDone(null);
    setDoctor(null);
    setSlot(null);
    setStep(0);
    setOtp({ sent: false, code: '' });
    setForm({ patient_name: '', phone: '', gender: '', age_years: '', reason: '', website: '' });
  };

  if (loadErr) {
    return (
      <div className="pb">
        <div className="pb-shell">
          <div className="pb-card pb-center">
            <CalendarSearch size={36} />
            <h2>Online booking unavailable</h2>
            <p className="pb-muted">{loadErr}</p>
          </div>
        </div>
      </div>
    );
  }
  if (!info) {
    return (
      <div className="pb">
        <div className="pb-shell">
          <div className="ap-skel" style={{ height: 80, marginBottom: 12 }} />
          <div className="ap-skel" style={{ height: 260 }} />
        </div>
      </div>
    );
  }

  return (
    <div className="pb">
      <header className="pb-hero">
        <div className="pb-shell pb-hero-inner">
          <div className="pb-brand">
            {info.hospital.has_logo ? (
              <img src={`/api/public/booking/${encodeURIComponent(code)}/logo`} alt="" />
            ) : (
              <span className="pb-brand-mark"><Stethoscope size={22} /></span>
            )}
            <div>
              <h1>{info.hospital.name}</h1>
              <p>Book a doctor’s appointment online</p>
            </div>
          </div>
          <div className="pb-switch">
            <button type="button" className={mode === 'book' ? 'on' : ''} onClick={() => setMode('book')}>Book</button>
            <button type="button" className={mode === 'manage' ? 'on' : ''} onClick={() => setMode('manage')}>My booking</button>
          </div>
        </div>
      </header>

      <main className="pb-shell pb-main">
        {mode === 'manage' ? (
          <ManageBooking code={encodeURIComponent(code)} />
        ) : done ? (
          <div className="pb-card pb-center">
            <span className="pb-done-icon"><CalendarCheck2 size={30} /></span>
            <h2>Request received</h2>
            <p className="pb-muted">The hospital will confirm your appointment{info.require_otp ? '' : ' and may call you'} shortly.</p>
            <div className="pb-ref">
              <span>Your reference</span>
              <b>{done.reference}</b>
            </div>
            <dl className="pb-summary">
              <dt>Doctor</dt><dd>{done.doctor_name}</dd>
              <dt>When</dt><dd>{done.date} · {done.mode === 'TOKEN' ? `around ${done.time}` : done.time}</dd>
            </dl>
            <p className="pb-muted" style={{ fontSize: '0.85rem' }}>Save this reference to check the status or cancel under “My booking”.</p>
            <button type="button" className="pb-btn" onClick={restart}>Book another appointment</button>
          </div>
        ) : (
          <>
            <Steps step={step} />
            {info.instructions && step === 0 ? <div className="pb-alert info">{info.instructions}</div> : null}
            {err ? <div className="pb-alert err">{err}</div> : null}

            {step === 0 ? (
              <div className="pb-card">
                <h2>Choose a doctor</h2>
                <div className="pb-search">
                  <Search size={16} />
                  <input placeholder="Search doctor or speciality" value={q} onChange={(e) => setQ(e.target.value)} />
                </div>
                {info.departments.length > 1 ? (
                  <div className="pb-chips">
                    <button type="button" className={!dept ? 'on' : ''} onClick={() => setDept('')}>All</button>
                    {info.departments.map((d) => (
                      <button key={d.id} type="button" className={dept === d.id ? 'on' : ''} onClick={() => setDept(d.id)}>{d.name}</button>
                    ))}
                  </div>
                ) : null}
                <div className="pb-doctors">
                  {doctors.map((d) => (
                    <button key={d.id} type="button" className="pb-doctor" onClick={() => pickDoctor(d)}>
                      <span className="pb-avatar">{initials(d.name)}</span>
                      <span className="pb-doctor-main">
                        <b>{d.name}</b>
                        <small>
                          {[d.specialties.join(', '), info.departments.filter((x) => d.department_ids.includes(x.id)).map((x) => x.name).join(', ')]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </span>
                      {d.consult_fee != null ? <span className="pb-fee">₹{d.consult_fee}</span> : null}
                      <ChevronRight size={18} className="pb-chev" />
                    </button>
                  ))}
                  {!doctors.length ? <p className="pb-muted">No doctors match your search.</p> : null}
                </div>
              </div>
            ) : null}

            {step === 1 && doctor ? (
              <div className="pb-card">
                <button type="button" className="pb-back" onClick={() => setStep(0)}><ArrowLeft size={15} /> Change doctor</button>
                <div className="pb-picked">
                  <span className="pb-avatar">{initials(doctor.name)}</span>
                  <div>
                    <b>{doctor.name}</b>
                    <small>{doctor.specialties.join(', ')}</small>
                  </div>
                </div>
                <h2>Pick a date and time</h2>
                <div className="pb-datebar">
                  <button type="button" className="pb-icon" disabled={from <= info.today} onClick={() => setFrom(addDays(from, -WINDOW) < info.today ? info.today : addDays(from, -WINDOW))} aria-label="Earlier">
                    <ChevronLeft size={18} />
                  </button>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {days ? <DateStrip days={days} value={date} onChange={(d) => { setDate(d); setSlot(null); }} today={info.today} /> : <div className="ap-skel" style={{ height: 70 }} />}
                  </div>
                  <button type="button" className="pb-icon" disabled={addDays(from, WINDOW) > lastDay} onClick={() => setFrom(addDays(from, WINDOW))} aria-label="Later">
                    <ChevronRight size={18} />
                  </button>
                </div>
                {days ? (
                  day && day.available === 0 && day.sessions.length && !day.sessions.some((s) => ['LEAVE', 'HOLIDAY'].includes(s.status)) ? (
                    <div className="pb-alert info">No free slots on this day — please try another date.</div>
                  ) : (
                    <SessionSlots day={day} tz={tz} selected={slot} onSelect={pickSlot} publicMode />
                  )
                ) : null}
                <div className="pb-actions">
                  <span className="pb-muted">{slot ? <><Clock size={14} /> {slot.label}</> : 'Select a time'}</span>
                  <button type="button" className="pb-btn" disabled={!slot} onClick={() => { setErr(''); setStep(2); }}>Continue</button>
                </div>
              </div>
            ) : null}

            {step === 2 && slot ? (
              <form className="pb-card" onSubmit={submit}>
                <button type="button" className="pb-back" onClick={() => setStep(1)}><ArrowLeft size={15} /> Change time</button>
                <div className="pb-picked">
                  <span className="pb-avatar">{initials(doctor.name)}</span>
                  <div>
                    <b>{doctor.name}</b>
                    <small>{new Date(`${slot.date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })} · {slot.label}</small>
                  </div>
                </div>
                <h2>Patient details</h2>
                <div className="pb-form">
                  <label className="wide">
                    <span>Patient’s full name</span>
                    <input value={form.patient_name} onChange={(e) => setForm({ ...form, patient_name: e.target.value })} required autoComplete="name" />
                  </label>
                  <label>
                    <span>Mobile number</span>
                    <input value={form.phone} onChange={(e) => { setForm({ ...form, phone: e.target.value }); setOtp({ sent: false, code: '' }); }} inputMode="tel" autoComplete="tel" required placeholder="10-digit mobile" />
                  </label>
                  <label>
                    <span>Age</span>
                    <input type="number" min="0" max="120" value={form.age_years} onChange={(e) => setForm({ ...form, age_years: e.target.value })} />
                  </label>
                  <label>
                    <span>Gender</span>
                    <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
                      <option value="">Prefer not to say</option>
                      <option>Female</option>
                      <option>Male</option>
                      <option>Other</option>
                    </select>
                  </label>
                  <label className="wide">
                    <span>Reason for visit (optional)</span>
                    <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Fever, follow-up, check-up" />
                  </label>
                  <input className="pb-hp" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} aria-hidden="true" />
                </div>
                {info.require_otp ? (
                  <div className="pb-otp">
                    <ShieldCheck size={18} />
                    {otp.sent ? (
                      <>
                        <input value={otp.code} onChange={(e) => setOtp({ ...otp, code: e.target.value })} inputMode="numeric" maxLength={6} placeholder="6-digit code" />
                        <button type="button" className="pb-link" disabled={busy} onClick={sendOtp}>Resend</button>
                      </>
                    ) : (
                      <>
                        <span>We’ll send a code to verify your mobile.</span>
                        <button type="button" className="pb-btn ghost" disabled={busy || !form.phone} onClick={sendOtp}>Send code</button>
                      </>
                    )}
                  </div>
                ) : null}
                <div className="pb-actions">
                  <span className="pb-muted" style={{ fontSize: '0.8rem' }}>Your details are shared only with {info.hospital.name}.</span>
                  <button type="submit" className="pb-btn" disabled={busy}>{busy ? 'Sending…' : 'Request appointment'}</button>
                </div>
              </form>
            ) : null}
          </>
        )}
      </main>
      <footer className="pb-foot">Powered by IndHMS</footer>
    </div>
  );
}
