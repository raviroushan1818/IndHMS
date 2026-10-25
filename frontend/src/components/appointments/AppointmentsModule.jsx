import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Clock3,
  Globe,
  RefreshCw,
  Repeat,
  Settings2,
} from 'lucide-react';
import { api } from '../../api/client';
import { Banner, Skeleton } from './ApptKit';
import { BookingDrawer } from './BookingDrawer';
import { DayBoard } from './DayBoard';
import { WeekView } from './WeekView';
import { AvailabilityManager } from './AvailabilityManager';
import { OnlineRequests } from './OnlineRequests';
import { FollowUps } from './FollowUps';
import { Insights } from './Insights';
import { AppointmentSettings } from './AppointmentSettings';
import { errorMessage } from './apptUtils';
import '../rx/rx.css';
import './appointments.css';

export function AppointmentsModule({ notify }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [date, setDate] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [booking, setBooking] = useState(null); // { preset } | { reschedule }

  const loadMeta = useCallback(() => {
    return api('/api/appointments/meta')
      .then((m) => {
        setMeta(m);
        setDate((d) => d || m.today);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const tabs = useMemo(() => {
    if (!meta) return [];
    const me = meta.me;
    return [
      ['day', 'Day board', CalendarDays, true],
      ['week', 'Week', CalendarRange, true],
      ['availability', me.is_doctor && !me.is_admin && !me.front_office ? 'My availability' : 'Availability', Clock3, me.is_admin || me.front_office || me.is_doctor],
      ['requests', 'Online requests', Globe, me.front_office],
      ['followups', 'Follow-ups', Repeat, true],
      ['insights', 'Insights', BarChart3, true],
      ['settings', 'Settings', Settings2, me.front_office],
    ].filter((t) => t[3]);
  }, [meta]);

  const requested = searchParams.get('view') || 'day';
  const view = tabs.some((t) => t[0] === requested) ? requested : 'day';
  const setView = (v) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('view', v);
        return next;
      },
      { replace: true }
    );

  const changed = () => {
    setRefreshKey((k) => k + 1);
    loadMeta();
  };

  if (error) return <Banner tone="err">Appointments are unavailable: {error}</Banner>;
  if (!meta || !date) {
    return (
      <div className="ap">
        <Skeleton height={48} count={1} />
        <Skeleton height={140} count={2} />
      </div>
    );
  }

  return (
    <div className="ap" data-tour="panel-appointments-module">
      <div className="ap-header">
        <div>
          <h2>Appointments</h2>
          <p>Doctor schedules, slot &amp; token booking, leave, online requests and patient reminders.</p>
        </div>
        <div className="ap-header-actions">
          <button type="button" className="rx-icon-btn" title="Refresh" onClick={changed} aria-label="Refresh">
            <RefreshCw size={16} />
          </button>
          {meta.me.can_book ? (
            <button type="button" className="btn" onClick={() => setBooking({ preset: { date } })}>
              <CalendarPlus size={16} /> Book appointment
            </button>
          ) : null}
        </div>
      </div>

      <div className="ap-tabs" role="tablist">
        {tabs.map(([k, l, Icon]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} className={`ap-tab${view === k ? ' on' : ''}`} onClick={() => setView(k)}>
            <Icon size={15} /> {l}
            {k === 'requests' && meta.pending_online > 0 ? <span className="ap-count">{meta.pending_online}</span> : null}
          </button>
        ))}
      </div>

      {view === 'day' && (
        <DayBoard
          meta={meta}
          notify={notify}
          date={date}
          setDate={setDate}
          refreshKey={refreshKey}
          onBook={(preset) => setBooking({ preset })}
          onReschedule={(a) => setBooking({ reschedule: a })}
          onChanged={changed}
        />
      )}
      {view === 'week' && (
        <WeekView
          meta={meta}
          notify={notify}
          refreshKey={refreshKey}
          onPickDay={(d) => {
            setDate(d);
            setView('day');
          }}
        />
      )}
      {view === 'availability' && <AvailabilityManager meta={meta} notify={notify} onChanged={changed} />}
      {view === 'requests' && (
        <OnlineRequests meta={meta} notify={notify} refreshKey={refreshKey} onChanged={changed} onOpenSettings={() => setView('settings')} />
      )}
      {view === 'followups' && <FollowUps meta={meta} notify={notify} refreshKey={refreshKey} onBook={(preset) => setBooking({ preset })} />}
      {view === 'insights' && <Insights meta={meta} notify={notify} />}
      {view === 'settings' && <AppointmentSettings meta={meta} notify={notify} onSaved={loadMeta} />}

      {booking ? (
        <BookingDrawer
          meta={meta}
          notify={notify}
          preset={booking.preset || {}}
          reschedule={booking.reschedule || null}
          onClose={() => setBooking(null)}
          onBooked={(appt) => {
            setBooking(null);
            const d = new Date(appt.scheduled_at).toLocaleDateString('en-CA', { timeZone: meta.timezone });
            setDate(d);
            if (view !== 'day' && view !== 'week') setView('day');
            changed();
          }}
        />
      ) : null}
    </div>
  );
}
