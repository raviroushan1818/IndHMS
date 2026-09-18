import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import './visit.css';

function todayLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function defaultSlot() {
  const d = new Date();
  d.setMinutes(d.getMinutes() + 30 - (d.getMinutes() % 15));
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AppointmentsPanel({ patients = [], notify, onCheckedIn }) {
  const [date, setDate] = useState(todayLocal());
  const [appointments, setAppointments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [busyId, setBusyId] = useState('');
  const [form, setForm] = useState({
    uhid: '',
    doctor_id: '',
    scheduled_at: defaultSlot(),
    duration_min: 15,
    reason: '',
  });

  const load = useCallback(async () => {
    try {
      const [rows, docs] = await Promise.all([
        api(`/api/appointments?date=${encodeURIComponent(date)}`),
        api('/api/appointments/doctors'),
      ]);
      setAppointments(Array.isArray(rows) ? rows : []);
      setDoctors(Array.isArray(docs) ? docs : []);
    } catch (e) {
      notify.error('Appointments unavailable', humanizeHospitalError(e));
    }
  }, [date, notify]);

  useEffect(() => {
    load();
  }, [load]);

  const book = async (e) => {
    e.preventDefault();
    if (!form.uhid || !form.scheduled_at) {
      notify.warning('Select patient and appointment time');
      return;
    }
    try {
      await api('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          uhid: form.uhid,
          doctor_id: form.doctor_id || null,
          scheduled_at: new Date(form.scheduled_at).toISOString(),
          duration_min: Number(form.duration_min) || 15,
          reason: form.reason || null,
        }),
      });
      notify.success('Appointment booked');
      setForm((f) => ({ ...f, reason: '', scheduled_at: defaultSlot() }));
      await load();
    } catch (err) {
      notify.error('Booking failed', humanizeHospitalError(err));
    }
  };

  const patchStatus = async (id, status) => {
    try {
      setBusyId(id);
      await api(`/api/appointments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (err) {
      notify.error('Update failed', humanizeHospitalError(err));
    } finally {
      setBusyId('');
    }
  };

  const checkIn = async (id) => {
    try {
      setBusyId(id);
      const res = await api(`/api/appointments/${id}/check-in`, { method: 'POST' });
      notify.success(res.message || 'Patient checked in');
      await load();
      onCheckedIn?.(res);
    } catch (err) {
      notify.error('Check-in failed', humanizeHospitalError(err));
    } finally {
      setBusyId('');
    }
  };

  return (
    <div data-tour="panel-appointments">
      <div className="panel-header">
        <h2>OPD Appointments</h2>
        <p>Book slots, mark arrival, and check in patients to the doctor waiting queue.</p>
      </div>

      <div className="grid-2col" style={{ gridTemplateColumns: '1fr 1.2fr', gap: 20 }}>
        <form className="sub-card" onSubmit={book}>
          <h3>Book appointment</h3>
          <div className="form-group">
            <label>Patient (UHID)</label>
            <select
              className="form-select"
              required
              value={form.uhid}
              onChange={(e) => setForm({ ...form, uhid: e.target.value })}
            >
              <option value="">— Select registered patient —</option>
              {patients.map((p) => (
                <option key={p.uhid} value={p.uhid}>
                  {p.full_name} ({p.uhid})
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label>Doctor</label>
            <select
              className="form-select"
              value={form.doctor_id}
              onChange={(e) => setForm({ ...form, doctor_id: e.target.value })}
            >
              <option value="">— Any / assign later —</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label>Date &amp; time</label>
            <input
              type="datetime-local"
              className="form-input"
              required
              value={form.scheduled_at}
              onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label>Duration (minutes)</label>
            <input
              type="number"
              className="form-input"
              min="5"
              value={form.duration_min}
              onChange={(e) => setForm({ ...form, duration_min: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label>Reason / chief complaint</label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Fever, follow-up BP"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </div>
          <button type="submit" className="btn btn-full">
            Book appointment
          </button>
        </form>

        <div className="sub-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <h3 style={{ margin: 0 }}>Day list</h3>
            <input
              type="date"
              className="form-input"
              style={{ width: 'auto' }}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="table-container" style={{ marginTop: 14 }}>
            <table className="custom-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Patient</th>
                  <th>Doctor</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {appointments.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ color: 'var(--text-muted)' }}>
                      No appointments for this date.
                    </td>
                  </tr>
                )}
                {appointments.map((a) => (
                  <tr key={a.id}>
                    <td>
                      {new Date(a.scheduled_at).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td>
                      <strong>{a.full_name}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{a.uhid}</div>
                      {a.reason ? (
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{a.reason}</div>
                      ) : null}
                    </td>
                    <td>{a.doctor_name || '—'}</td>
                    <td>
                      <span className="badge info">{a.status}</span>
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {['SCHEDULED'].includes(a.status) && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                            disabled={busyId === a.id}
                            onClick={() => patchStatus(a.id, 'ARRIVED')}
                          >
                            Arrived
                          </button>
                        )}
                        {['SCHEDULED', 'ARRIVED'].includes(a.status) && (
                          <button
                            type="button"
                            className="btn btn-success"
                            style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                            disabled={busyId === a.id}
                            onClick={() => checkIn(a.id)}
                          >
                            Check in
                          </button>
                        )}
                        {['SCHEDULED', 'ARRIVED'].includes(a.status) && (
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                            disabled={busyId === a.id}
                            onClick={() => patchStatus(a.id, 'CANCELLED')}
                          >
                            Cancel
                          </button>
                        )}
                        {a.status === 'CHECKED_IN' && (
                          <span style={{ fontSize: '0.75rem', color: 'var(--success)' }}>In doctor queue</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
