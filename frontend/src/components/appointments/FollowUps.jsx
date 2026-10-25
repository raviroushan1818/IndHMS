import React, { useEffect, useState } from 'react';
import { CalendarPlus, Repeat } from 'lucide-react';
import { api } from '../../api/client';
import { Empty, Skeleton } from './ApptKit';
import { addDays, ageFromDob, doctorName, errorMessage, fmtDate } from './apptUtils';

/** Follow-up dates set by doctors (Rx / visit) that nobody has booked yet. */
export function FollowUps({ meta, notify, refreshKey, onBook }) {
  const tz = meta.timezone;
  const [from, setFrom] = useState(addDays(meta.today, -7));
  const [to, setTo] = useState(addDays(meta.today, 14));
  const [rows, setRows] = useState(null);

  useEffect(() => {
    setRows(null);
    const p = new URLSearchParams({ from, to });
    if (meta.me.is_doctor && !meta.me.front_office) p.set('doctor_id', meta.me.id);
    api(`/api/appointments/follow-ups?${p}`)
      .then(setRows)
      .catch((e) => {
        notify.error('Could not load follow-ups', errorMessage(e));
        setRows([]);
      });
  }, [from, to, refreshKey, meta.me, notify]);

  return (
    <>
      <div className="ap-toolbar">
        <label className="ap-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          From <input type="date" className="form-input" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        </label>
        <label className="ap-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          To <input type="date" className="form-input" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} />
        </label>
        <span className="ap-faint">Patients whose doctor asked for a review visit but who have no booking yet.</span>
      </div>
      {!rows ? (
        <Skeleton height={56} count={4} />
      ) : rows.length ? (
        <div className="ap-table-wrap">
          <table className="ap-table">
            <thead>
              <tr>
                <th>Follow-up due</th>
                <th>Patient</th>
                <th>Doctor</th>
                <th>Contact</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.encounter_id}>
                  <td>
                    <b>{fmtDate(r.follow_up_date, tz)}</b>{' '}
                    {r.overdue ? <span className="ap-pill danger">Overdue</span> : r.follow_up_date === meta.today ? <span className="ap-pill warning">Today</span> : null}
                  </td>
                  <td>
                    <b>{r.full_name}</b>
                    <div className="ap-faint">{r.uhid}{ageFromDob(r.date_of_birth) != null ? ` · ${ageFromDob(r.date_of_birth)}y` : ''}</div>
                  </td>
                  <td>
                    {doctorName(r.doctor_name)}
                    <div className="ap-faint">{r.department_name}</div>
                  </td>
                  <td>{r.phone_number || <span className="ap-faint">No phone</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {meta.me.can_book ? (
                      <button
                        type="button"
                        className="ap-act go"
                        onClick={() =>
                          onBook({
                            patient: { uhid: r.uhid, full_name: r.full_name, phone_number: r.phone_number, gender: r.gender, date_of_birth: r.date_of_birth },
                            doctor_id: r.doctor_id,
                            department_id: r.department_id,
                            date: r.follow_up_date < meta.today ? meta.today : r.follow_up_date,
                            visit_type: 'FOLLOW_UP',
                            booking_source: 'FOLLOW_UP',
                            source_encounter_id: r.encounter_id,
                            reason: 'Follow-up visit',
                          })
                        }
                      >
                        <CalendarPlus size={12} /> Book
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={Repeat} title="All follow-ups are booked">No pending follow-ups in this period.</Empty>
      )}
    </>
  );
}
