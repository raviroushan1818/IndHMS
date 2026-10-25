import React, { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { api } from '../../api/client';
import { Empty, Skeleton } from './ApptKit';
import { addDays, doctorName, errorMessage } from './apptUtils';

const RANGES = [
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['next7', 'Next 7 days'],
];

export function Insights({ meta, notify }) {
  const [range, setRange] = useState('30');
  const [data, setData] = useState(null);

  useEffect(() => {
    const t = meta.today;
    const [from, to] = range === 'next7' ? [t, addDays(t, 6)] : [addDays(t, -(Number(range) - 1)), t];
    setData(null);
    api(`/api/appointments/stats?from=${from}&to=${to}`)
      .then(setData)
      .catch((e) => notify.error('Could not load insights', errorMessage(e)));
  }, [range, meta.today, notify]);

  const tiles = data
    ? [
        ['Booked', data.totals.booked, 'var(--primary)'],
        ['Seen', data.totals.seen, 'var(--success)'],
        ['No-show', data.totals.no_show, 'var(--danger)'],
        ['No-show rate', data.totals.no_show_pct != null ? `${data.totals.no_show_pct}%` : '—', 'var(--danger)'],
        ['Cancelled', data.totals.cancelled, 'var(--text-muted)'],
        ['Online', data.totals.online, 'var(--info)'],
        ['Walk-in', data.totals.walk_in, 'var(--warning)'],
      ]
    : [];

  return (
    <>
      <div className="ap-toolbar">
        <div className="ap-seg">
          {RANGES.map(([k, l]) => (
            <button key={k} type="button" className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>
          ))}
        </div>
      </div>
      {!data ? (
        <Skeleton height={80} count={3} />
      ) : (
        <>
          <div className="ap-kpis">
            {tiles.map(([l, v, c]) => (
              <div key={l} className="ap-kpi" style={{ '--kpi': c }}>
                <div className="ap-kpi-num">{v}</div>
                <div className="ap-kpi-label">{l}</div>
              </div>
            ))}
          </div>
          {data.doctors.length ? (
            <div className="ap-table-wrap">
              <table className="ap-table">
                <thead>
                  <tr>
                    <th>Doctor</th>
                    <th>Booked</th>
                    <th>Capacity</th>
                    <th>Utilisation</th>
                    <th>Seen</th>
                    <th>No-show</th>
                    <th>Cancelled</th>
                    <th>Online</th>
                    <th>Walk-in</th>
                    <th>Overbooked</th>
                  </tr>
                </thead>
                <tbody>
                  {data.doctors.map((d) => (
                    <tr key={d.doctor_id || 'none'}>
                      <td><b>{d.doctor_id ? doctorName(d.doctor_name) : 'Unassigned'}</b></td>
                      <td className="ap-num">{d.booked}</td>
                      <td className="ap-num">{d.capacity || '—'}</td>
                      <td className="ap-num">
                        {d.utilisation_pct != null ? (
                          <>
                            <span className="ap-bar"><span style={{ width: `${d.utilisation_pct}%` }} /></span>
                            {d.utilisation_pct}%
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="ap-num">{d.seen}</td>
                      <td className="ap-num">{d.no_show}{d.no_show_pct != null ? <span className="ap-faint"> ({d.no_show_pct}%)</span> : null}</td>
                      <td className="ap-num">{d.cancelled}</td>
                      <td className="ap-num">{d.online}</td>
                      <td className="ap-num">{d.walk_in}</td>
                      <td className="ap-num">{d.overbooked}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={BarChart3} title="No appointments in this period" />
          )}
          <p className="ap-faint">Utilisation = booked ÷ bookable capacity from OPD schedules (leave and holidays excluded). No-show rate = no-shows ÷ (seen + no-shows).</p>
        </>
      )}
    </>
  );
}
