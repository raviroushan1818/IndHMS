import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { AlertBanner, humanizeHospitalError } from '../notify/NotifyContext';
import { formatVitalsRecorder } from './vitalsMeta';
import './visit.css';

const EMPTY_VITALS = {
  weight_kg: '',
  temp_c: '',
  pulse_bpm: '',
  bp_systolic: '',
  bp_diastolic: '',
  spo2: '',
};

const VITAL_FIELDS = [
  ['weight_kg', 'Weight (kg)'],
  ['temp_c', 'Temp (°C)'],
  ['pulse_bpm', 'Pulse (bpm)'],
  ['bp_systolic', 'BP Sys'],
  ['bp_diastolic', 'BP Dia'],
  ['spo2', 'SpO2 (%)'],
];

/**
 * Nurse desk: pick an active OPD/IPD/Emergency admission and record vital signs.
 */
export function NurseVitalsPanel({ notify }) {
  const [patients, setPatients] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [vitalsEnabled, setVitalsEnabled] = useState(true);
  const [vitals, setVitals] = useState(EMPTY_VITALS);
  const [patientMeta, setPatientMeta] = useState(null);
  const [recorderMeta, setRecorderMeta] = useState(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState('');

  const loadList = useCallback(async () => {
    try {
      const [encRows, settings] = await Promise.all([
        api('/api/encounters/active'),
        api('/api/visits/settings/clinical').catch(() => ({ vitals_enabled: true })),
      ]);
      setVitalsEnabled(settings?.vitals_enabled !== false);
      const list = (Array.isArray(encRows) ? encRows : []).map((e) => ({
        id: e.id,
        uhid: e.uhid,
        full_name: e.full_name,
        gender: e.gender,
        phone_number: e.phone_number,
        encounter_type: e.encounter_type,
        visit_status: e.visit_status,
        admitted_at: e.admitted_at,
      }));
      setPatients(list);
    } catch (e) {
      notify.error('Could not load admissions', humanizeHospitalError(e));
      setPatients([]);
    }
  }, [notify]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients;
    return patients.filter(
      (p) =>
        p.full_name?.toLowerCase().includes(q) ||
        p.uhid?.toLowerCase().includes(q) ||
        (p.phone_number || '').toLowerCase().includes(q)
    );
  }, [patients, search]);

  const loadVisit = useCallback(
    async (encounterId) => {
      if (!encounterId) {
        setPatientMeta(null);
        setVitals(EMPTY_VITALS);
        setSavedAt('');
        setRecorderMeta(null);
        return;
      }
      try {
        const data = await api(`/api/visits/${encounterId}`);
        setVitalsEnabled(data.vitals_enabled !== false);
        setPatientMeta({
          uhid: data.patient?.uhid || data.encounter?.uhid,
          full_name: data.patient?.full_name || data.encounter?.full_name,
          gender: data.patient?.gender || data.encounter?.gender,
          encounter_type: data.encounter?.encounter_type,
          visit_status: data.encounter?.visit_status,
        });
        const v = data.vitals || {};
        setVitals({
          weight_kg: v.weight_kg ?? '',
          temp_c: v.temp_c ?? '',
          pulse_bpm: v.pulse_bpm ?? '',
          bp_systolic: v.bp_systolic ?? '',
          bp_diastolic: v.bp_diastolic ?? '',
          spo2: v.spo2 ?? '',
        });
        setSavedAt(v.recorded_at || '');
        setRecorderMeta(v.recorded_by ? v : null);
      } catch (e) {
        notify.error('Could not load visit', humanizeHospitalError(e));
      }
    },
    [notify]
  );

  useEffect(() => {
    loadVisit(selectedId);
  }, [selectedId, loadVisit]);

  const saveVitals = async (e) => {
    e.preventDefault();
    if (!selectedId) {
      notify.warning('Select a patient', 'Choose an active admission from the list.');
      return;
    }
    if (!vitalsEnabled) {
      notify.warning('Vitals disabled', 'Hospital settings have turned off vital signs capture.');
      return;
    }
    setBusy(true);
    try {
      const saved = await api(`/api/visits/${selectedId}/vitals`, {
        method: 'PUT',
        body: JSON.stringify(vitals),
      });
      setSavedAt(saved?.recorded_at || new Date().toISOString());
      setRecorderMeta(saved || null);
      notify.success(
        'Vitals saved',
        saved?.recorded_by_name
          ? `${patientMeta?.full_name || 'Patient'} vitals recorded by ${saved.recorded_by_name}.`
          : `${patientMeta?.full_name || 'Patient'} vital signs updated.`
      );
      loadList();
    } catch (err) {
      notify.error('Vitals not saved', humanizeHospitalError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="visit-desk" data-tour="panel-vitals">
      <div className="panel-header">
        <div>
          <h2>Nurse vitals desk</h2>
          <p>Select an active OPD, IPD, or Emergency patient and record vital signs for the doctor visit.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={loadList}>
          Refresh
        </button>
      </div>

      {!vitalsEnabled && (
        <AlertBanner tone="warning" title="Vital signs disabled">
          An administrator turned off OPD vitals in Settings. Ask them to enable vital signs if nurses should record them.
        </AlertBanner>
      )}

      <div className="visit-layout" style={{ gridTemplateColumns: '260px 1fr' }}>
        <aside className="visit-queue">
          <div className="visit-queue-head">
            <strong>Active patients</strong>
            <span className="muted">{filtered.length}</span>
          </div>
          <input
            className="form-input"
            style={{ marginBottom: 8 }}
            placeholder="Search name / UHID / phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="visit-queue-list">
            {filtered.length === 0 ? (
              <div className="visit-empty">No active admissions.</div>
            ) : (
              filtered.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`visit-queue-item${selectedId === p.id ? ' active' : ''}`}
                  onClick={() => setSelectedId(p.id)}
                >
                  <div className="visit-queue-name">{p.full_name}</div>
                  <div className="visit-queue-meta">
                    {p.uhid} · {p.encounter_type}
                    {p.visit_status ? ` · ${p.visit_status}` : ''}
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        <main className="visit-main">
          {!selectedId ? (
            <div className="visit-empty">Select a patient to record vitals.</div>
          ) : (
            <form onSubmit={saveVitals}>
              <div className="visit-patient-card" style={{ marginBottom: 16 }}>
                <strong>{patientMeta?.full_name || 'Patient'}</strong>
                <div className="muted">
                  UHID {patientMeta?.uhid || '—'}
                  {patientMeta?.gender ? ` · ${patientMeta.gender}` : ''}
                  {patientMeta?.encounter_type ? ` · ${patientMeta.encounter_type}` : ''}
                  {patientMeta?.visit_status ? ` · ${patientMeta.visit_status}` : ''}
                </div>
                {savedAt && (
                  <div className="vitals-recorder" style={{ marginTop: 6 }}>
                    {formatVitalsRecorder(recorderMeta || { recorded_at: savedAt }) ||
                      `Last recorded: ${new Date(savedAt).toLocaleString('en-IN')}`}
                  </div>
                )}
              </div>

              <section className="visit-section">
                <h3>
                  Vital signs <span className="muted">(optional fields)</span>
                </h3>
                <div className="vitals-grid">
                  {VITAL_FIELDS.map(([key, label]) => (
                    <label key={key} className="vital-field">
                      <span>{label}</span>
                      <input
                        className="form-input"
                        type="number"
                        step="any"
                        disabled={!vitalsEnabled || busy}
                        value={vitals[key]}
                        onChange={(e) => setVitals({ ...vitals, [key]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
              </section>

              <div style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="submit" className="btn btn-success" disabled={!vitalsEnabled || busy}>
                  {busy ? 'Saving…' : 'Save vitals'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => loadVisit(selectedId)}
                >
                  Reset form
                </button>
              </div>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}
