import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../../api/client';
import { Empty, Skeleton } from './ApptKit';
import { WEEKDAYS, addDays, doctorName, errorMessage, fmtClock, fmtDate, fmtTime, startOfWeek, weekdayOf } from './apptUtils';

export function WeekView({ meta, notify, onPickDay, refreshKey }) {
  const tz = meta.timezone;
  const defaultDoctor =
    (meta.me.is_doctor && meta.doctors.find((d) => d.id === meta.me.id)?.id) ||
    meta.doctors.find((d) => d.has_schedule)?.id ||
    meta.doctors[0]?.id ||
    '';
  const [doctorId, setDoctorId] = useState(defaultDoctor);
  const [weekStart, setWeekStart] = useState(startOfWeek(meta.today));
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!doctorId) return;
    setData(null);
    const to = addDays(weekStart, 6);
    Promise.all([
      api(`/api/appointments/availability?doctor_id=${doctorId}&date=${weekStart}&days=7`),
      api(`/api/appointments?from=${weekStart}&to=${to}&doctor_id=${doctorId}`),
    ])
      .then(([av, list]) => setData({ days: av.doctors?.[0]?.days || [], hasSchedule: av.doctors?.[0]?.has_schedule, list }))
      .catch((e) => notify.error('Could not load week', errorMessage(e)));
  }, [doctorId, weekStart, refreshKey, notify]);

  const byDate = useMemo(() => {
    const m = {};
    for (const a of data?.list || []) {
      const d = new Date(a.scheduled_at).toLocaleDateString('en-CA', { timeZone: tz });
      (m[d] ||= []).push(a);
    }
    return m;
  }, [data, tz]);

  const totals = useMemo(() => {
    if (!data) return null;
    const cap = data.days.reduce((s, d) => s + d.sessions.reduce((x, se) => x + se.capacity, 0), 0);
    const booked = (data.list || []).filter((a) => a.status !== 'CANCELLED').length;
    return { cap, booked, pct: cap ? Math.round((Math.min(booked, cap) / cap) * 100) : null };
  }, [data]);

  if (!meta.doctors.length) return <Empty title="No doctors yet">Add doctors under Staff to schedule appointments.</Empty>;

  return (
    <>
      <div className="ap-toolbar">
        <select className="form-select" value={doctorId} onChange={(e) => setDoctorId(e.target.value)} aria-label="Doctor">
          {meta.doctors.map((d) => <option key={d.id} value={d.id}>{doctorName(d.full_name)}</option>)}
        </select>
        <div className="ap-datenav">
          <button type="button" onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="Previous week"><ChevronLeft size={16} /></button>
          <span className="ap-datenav-label">{fmtDate(weekStart, tz, { weekday: false })} – {fmtDate(addDays(weekStart, 6), tz, { weekday: false })}</span>
          <button type="button" onClick={() => setWeekStart(addDays(weekStart, 7))} aria-label="Next week"><ChevronRight size={16} /></button>
        </div>
        {weekStart !== startOfWeek(meta.today) ? (
          <button type="button" className="ap-act" onClick={() => setWeekStart(startOfWeek(meta.today))}>This week</button>
        ) : null}
        {totals ? (
          <span className="ap-muted" style={{ marginLeft: 'auto' }}>
            <b className="ap-num" style={{ color: 'var(--text-primary)' }}>{totals.booked}</b> booked
            {totals.cap ? <> of <b className="ap-num">{totals.cap}</b> capacity · {totals.pct}% utilised</> : null}
          </span>
        ) : null}
      </div>

      {!data ? (
        <Skeleton height={180} count={1} />
      ) : (
        <>
          {!data.hasSchedule ? (
            <Empty small>This doctor has no weekly OPD schedule yet — set it up under Availability.</Empty>
          ) : null}
          <div className="ap-week">
            {Array.from({ length: 7 }).map((_, i) => {
              const date = addDays(weekStart, i);
              const day = data.days.find((d) => d.date === date);
              const items = (byDate[date] || []).filter((a) => a.status !== 'CANCELLED');
              return (
                <div key={date} className={`ap-week-day${date === meta.today ? ' today' : ''}`}>
                  <button type="button" className="ap-week-day-head" onClick={() => onPickDay(date, doctorId)} title="Open day board">
                    <span className="ap-faint" style={{ fontWeight: 700, textTransform: 'uppercase' }}>{WEEKDAYS[weekdayOf(date)]}</span>
                    <b>{Number(date.slice(8))}</b>
                  </button>
                  {day?.sessions.map((s) =>
                    ['LEAVE', 'HOLIDAY'].includes(s.status) ? (
                      <span key={s.schedule_id} className="ap-pill warning" title={s.reason || ''}>{s.status === 'HOLIDAY' ? 'Holiday' : 'Leave'}</span>
                    ) : (
                      <div key={s.schedule_id} className="ap-faint">
                        {fmtClock(s.start_time)}–{fmtClock(s.end_time)} · <b className="ap-num">{s.booked}/{s.capacity}</b>
                        <div className={`ap-capbar${s.capacity && s.booked / s.capacity >= 0.85 ? ' hot' : ''}`}>
                          <span style={{ width: `${s.capacity ? Math.min(100, (s.booked / s.capacity) * 100) : 0}%` }} />
                        </div>
                      </div>
                    )
                  )}
                  {!day?.sessions.length ? <span className="ap-faint">No OPD</span> : null}
                  {items.slice(0, 8).map((a) => (
                    <div key={a.id} className={`ap-week-item ${a.status}`} title={`${a.full_name} · ${a.reason || ''}`}>
                      <b className="ap-num">{a.booking_mode === 'TOKEN' && a.token_no ? `#${a.token_no}` : fmtTime(a.scheduled_at, tz).replace(/\s?[ap]m$/i, '')}</b>
                      <span>{a.full_name}</span>
                    </div>
                  ))}
                  {items.length > 8 ? (
                    <button type="button" className="ap-act" onClick={() => onPickDay(date, doctorId)}>+{items.length - 8} more</button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
