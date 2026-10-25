import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Clock, DoorOpen, Ticket } from 'lucide-react';
import { api } from '../../api/client';
import { Banner, Skeleton } from './ApptKit';
import { WEEKDAYS, addDays, dayLabel, errorMessage, fmtClock, fmtTime, weekdayOf } from './apptUtils';

/** Horizontal date strip with per-day availability counts. */
export function DateStrip({ days, value, onChange, today }) {
  return (
    <div className="ap-dates" role="listbox" aria-label="Choose a date">
      {days.map((d) => {
        const hasSessions = d.sessions?.length > 0;
        const allOff = hasSessions && d.sessions.every((s) => ['LEAVE', 'HOLIDAY'].includes(s.status));
        const cls = ['ap-date', value === d.date ? 'on' : '', !hasSessions ? 'none' : '', allOff ? 'off' : ''].join(' ');
        const rel = dayLabel(d.date, today);
        return (
          <button key={d.date} type="button" role="option" aria-selected={value === d.date} className={cls} onClick={() => onChange(d.date)}>
            <small>{rel || WEEKDAYS[weekdayOf(d.date)]}</small>
            <b>{Number(d.date.slice(8, 10))}</b>
            <em>{!hasSessions ? 'No OPD' : allOff ? 'Off' : d.available > 0 ? `${d.available} free` : 'Full'}</em>
          </button>
        );
      })}
    </div>
  );
}

const SLOT_TITLES = {
  OPEN: 'Available',
  FULL: 'Booked',
  TAKEN: 'Not available',
  RESERVED: 'Held for walk-ins',
  BLOCKED: 'Doctor unavailable',
  PAST: 'Already started',
  UNAVAILABLE: 'Not available',
};

/**
 * Sessions of one day with their slots / token.
 * selected: { schedule_id, scheduled_at }
 * allowOverbook: staff may pick FULL / RESERVED slots (flagged as overbook).
 */
export function SessionSlots({ day, tz, selected, onSelect, allowOverbook = false, publicMode = false }) {
  if (!day) return null;
  if (!day.sessions.length) {
    return <Banner tone="info">{day.off ? `Closed${day.off.reason ? ` — ${day.off.reason}` : ''}.` : 'No OPD session on this day.'}</Banner>;
  }
  return (
    <div>
      {day.sessions.map((s) => {
        const offDay = ['LEAVE', 'HOLIDAY'].includes(s.status);
        return (
          <div key={s.schedule_id} className="ap-session">
            <div className="ap-session-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <b>{s.label || 'OPD'}</b>
                <span className="ap-chip"><Clock size={11} /> {fmtClock(s.start_time)} – {fmtClock(s.end_time)}</span>
                {s.room ? <span className="ap-chip"><DoorOpen size={11} /> {s.room}</span> : null}
                {s.mode === 'TOKEN' ? <span className="ap-chip"><Ticket size={11} /> Token</span> : null}
              </div>
              {!publicMode && !offDay ? (
                <span className="ap-faint ap-num">{s.booked}/{s.capacity} booked</span>
              ) : null}
            </div>
            {offDay ? (
              <Banner tone="warn">{s.status === 'HOLIDAY' ? 'Hospital holiday' : 'Doctor on leave'}{s.reason ? ` — ${s.reason}` : ''}</Banner>
            ) : s.mode === 'SLOT' ? (
              <>
                {s.blocks?.length ? (
                  <div className="ap-faint" style={{ marginBottom: 6 }}>
                    Unavailable {s.blocks.map((b) => `${fmtClock(b.start_time)}–${fmtClock(b.end_time)}${b.reason ? ` (${b.reason})` : ''}`).join(', ')}
                  </div>
                ) : null}
                <div className="ap-slots">
                  {s.slots.map((sl) => {
                    const status = sl.status;
                    const isSel = selected?.schedule_id === s.schedule_id && selected?.scheduled_at === sl.start;
                    const pickable = status === 'OPEN' || (allowOverbook && ['FULL', 'RESERVED'].includes(status));
                    return (
                      <button
                        key={sl.start}
                        type="button"
                        className={`ap-slot ${status.toLowerCase()}${isSel ? ' sel' : ''}`}
                        disabled={!pickable}
                        title={SLOT_TITLES[status] || status}
                        onClick={() => onSelect(s, sl)}
                      >
                        {publicMode ? fmtClock(sl.time) : sl.time}
                        {!publicMode && sl.capacity > 1 ? <span className="ap-slot-cap">{sl.booked}/{sl.capacity}</span> : null}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <button
                type="button"
                className={`ap-token${selected?.schedule_id === s.schedule_id ? ' sel' : ''}`}
                disabled={!(s.available > 0 || (allowOverbook && s.status !== 'CLOSED'))}
                onClick={() => onSelect(s, null)}
              >
                <div>
                  <b style={{ display: 'block' }}>
                    {s.available > 0 ? 'Next token' : s.status === 'CLOSED' ? 'Session over' : 'Session full'}
                  </b>
                  <span className="ap-faint">
                    {s.available > 0 && s.token?.estimated_at
                      ? `Expected around ${fmtTime(s.token.estimated_at, tz)}`
                      : allowOverbook && s.status !== 'CLOSED'
                        ? 'Book as overbook'
                        : 'Please pick another day'}
                    {!publicMode && s.available > 0 ? ` · ${s.available} left` : ''}
                  </span>
                </div>
                {s.token?.next && s.available > 0 ? <span className="ap-token-num">#{s.token.next}</span> : null}
              </button>
            )}
          </div>
        );
      })}
      {!publicMode && day.sessions.some((s) => s.mode === 'SLOT') ? (
        <div className="ap-legend">
          <span><i className="open" />Free</span>
          <span><i className="full" />Booked</span>
          <span><i className="reserved" />Walk-in reserve</span>
          <span><i className="blocked" />Unavailable</span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Staff slot picker for one doctor: loads two weeks of availability.
 * value: { date, schedule_id, scheduled_at, overbook, mode, label }
 */
export function SlotPicker({ doctorId, today, tz, value, onChange, allowOverbook, initialDate, refreshKey = 0 }) {
  const [from, setFrom] = useState(() => (initialDate && initialDate > today ? initialDate : today));
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [date, setDate] = useState(initialDate || today);
  const DAYS = 14;

  const load = useCallback(() => {
    if (!doctorId) return;
    setErr('');
    api(`/api/appointments/availability?doctor_id=${doctorId}&date=${from}&days=${DAYS}`)
      .then((r) => setData(r.doctors?.[0] || null))
      .catch((e) => setErr(errorMessage(e)));
  }, [doctorId, from]);

  useEffect(() => {
    setData(null);
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (date < from || date > addDays(from, DAYS - 1)) setDate(from);
  }, [from, date]);

  const day = useMemo(() => data?.days?.find((d) => d.date === date) || null, [data, date]);

  if (err) return <Banner tone="err">{err}</Banner>;
  if (!data) return <Skeleton height={54} count={2} />;

  if (!data.has_schedule) {
    return (
      <div>
        <Banner tone="info">This doctor has no OPD schedule yet. Pick any time — or set up availability under <b>Availability</b>.</Banner>
        <div className="ap-field" style={{ marginTop: 10 }}>
          <span>Date &amp; time</span>
          <input
            type="datetime-local"
            className="form-input"
            value={value?.local || ''}
            onChange={(e) =>
              onChange({ local: e.target.value, scheduled_at: e.target.value ? new Date(e.target.value).toISOString() : null, schedule_id: null, mode: 'FREE', date: e.target.value.slice(0, 10) })
            }
          />
        </div>
      </div>
    );
  }

  const select = (session, slot) => {
    const overbook = slot ? slot.status !== 'OPEN' : session.available <= 0;
    onChange({
      date,
      schedule_id: session.schedule_id,
      scheduled_at: slot ? slot.start : session.token?.estimated_at || session.start,
      mode: session.mode,
      overbook,
      token: slot ? null : session.token?.next,
      label: slot ? slot.time : `Token #${session.token?.next ?? '—'}`,
      room: session.room,
    });
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button type="button" className="rx-icon-btn" disabled={from <= today} onClick={() => setFrom(addDays(from, -7) < today ? today : addDays(from, -7))} aria-label="Earlier dates">
          <ChevronLeft size={16} />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <DateStrip days={data.days} value={date} onChange={setDate} today={today} />
        </div>
        <button type="button" className="rx-icon-btn" onClick={() => setFrom(addDays(from, 7))} aria-label="Later dates">
          <ChevronRight size={16} />
        </button>
      </div>
      <SessionSlots day={day} tz={tz} selected={value} onSelect={select} allowOverbook={allowOverbook} />
    </div>
  );
}
