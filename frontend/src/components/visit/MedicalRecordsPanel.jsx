import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { formatINR, humanizeHospitalError } from '../notify/NotifyContext';
import { PdfViewerModal } from '../pdf/PdfViewer';
import { formatVitalsRecorder } from './vitalsMeta';
import './visit.css';

function ageFromDob(dob) {
  if (!dob) return '—';
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return '—';
  const years = Math.floor((Date.now() - birth.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
  return `${years}y`;
}

function fmtWhen(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function statusBadge(visit) {
  if (visit.discharge_type === 'Referred' || Number(visit.referral_count) > 0) return 'referred';
  if (visit.status === 'DISCHARGED' || visit.visit_status === 'COMPLETED') return 'done';
  if (visit.visit_status === 'IN_CONSULT') return 'consult';
  return 'waiting';
}

function outcomeLabel(visit) {
  if (visit?.discharge_type) return visit.discharge_type;
  if (Number(visit?.referral_count) > 0) return 'Referred';
  return visit?.visit_status || visit?.status || '—';
}

function isReferredVisit(visit) {
  return visit?.discharge_type === 'Referred' || Number(visit?.referral_count) > 0;
}

export function MedicalRecordsPanel({ notify }) {
  const [query, setQuery] = useState('');
  const [patients, setPatients] = useState([]);
  const [recent, setRecent] = useState([]);
  const [selectedUhid, setSelectedUhid] = useState('');
  const [chart, setChart] = useState(null);
  const [visitDetail, setVisitDetail] = useState(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState('recent'); // recent | patient
  const [pdf, setPdf] = useState({ open: false, path: '', title: '', filename: '' });

  const openPdf = (path, title, filename) => {
    setPdf({ open: true, path, title, filename });
  };

  const loadRecent = useCallback(async () => {
    try {
      const rows = await api('/api/records/recent?limit=40');
      setRecent(Array.isArray(rows) ? rows : []);
    } catch (e) {
      notify.error('Could not load recent records', humanizeHospitalError(e));
    }
  }, [notify]);

  const searchPatients = useCallback(
    async (q) => {
      try {
        const rows = await api(`/api/records/patients?q=${encodeURIComponent(q || '')}&limit=30`);
        setPatients(Array.isArray(rows) ? rows : []);
      } catch (e) {
        notify.error('Patient search failed', humanizeHospitalError(e));
      }
    },
    [notify]
  );

  useEffect(() => {
    loadRecent();
    searchPatients('');
  }, [loadRecent, searchPatients]);

  useEffect(() => {
    const t = setTimeout(() => searchPatients(query), 250);
    return () => clearTimeout(t);
  }, [query, searchPatients]);

  const openPatient = async (uhid) => {
    try {
      setLoading(true);
      setMode('patient');
      setSelectedUhid(uhid);
      setVisitDetail(null);
      const data = await api(`/api/records/patients/${encodeURIComponent(uhid)}`);
      setChart(data);
    } catch (e) {
      notify.error('Could not open patient chart', humanizeHospitalError(e));
    } finally {
      setLoading(false);
    }
  };

  const openVisit = async (encounterId) => {
    try {
      setLoading(true);
      const data = await api(`/api/records/visits/${encounterId}`);
      setVisitDetail(data);
    } catch (e) {
      notify.error('Could not open visit record', humanizeHospitalError(e));
    } finally {
      setLoading(false);
    }
  };

  const patient = chart?.patient;
  const visits = chart?.visits || [];

  return (
    <div className="records-panel" data-tour="panel-records">
      <div className="panel-header visit-desk-header">
        <div>
          <h2>Medical records</h2>
          <p>
            Hospital-wide clinical accountability — search patients, review visit timelines, and open full
            encounter records (vitals, diagnosis, medicines, services, labs, billing).
          </p>
        </div>
      </div>

      <div className="records-layout">
        <aside className="records-sidebar">
          <div className="form-group" style={{ marginBottom: 12 }}>
            <label>Search UHID / name / phone / ABHA</label>
            <input
              className="form-input"
              placeholder="Type to search…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="records-side-actions">
            <button
              type="button"
              className={`schedule-btn ${mode === 'recent' ? 'on' : ''}`}
              onClick={() => {
                setMode('recent');
                setVisitDetail(null);
                loadRecent();
              }}
            >
              Recent visits
            </button>
          </div>
          <div className="visit-queue-title" style={{ marginTop: 12 }}>
            Patients
          </div>
          <div className="visit-queue-list">
            {patients.length === 0 && <div className="visit-empty">No patients matched.</div>}
            {patients.map((p) => (
              <button
                key={p.uhid}
                type="button"
                className={`visit-queue-item ${selectedUhid === p.uhid && mode === 'patient' ? 'active' : ''}`}
                onClick={() => openPatient(p.uhid)}
              >
                <div className="visit-queue-name">{p.full_name}</div>
                <div className="visit-queue-meta">
                  {p.uhid} · {ageFromDob(p.date_of_birth)} · {p.gender}
                </div>
                <div className="visit-queue-meta">
                  {p.visit_count || 0} visit(s)
                  {p.last_visit_at ? ` · last ${fmtWhen(p.last_visit_at)}` : ''}
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="records-main">
          {loading && <div className="visit-empty">Loading…</div>}

          {!loading && mode === 'recent' && !visitDetail && (
            <div>
              <h3 className="records-section-title">Recent hospital visits</h3>
              <div className="table-container">
                <table className="custom-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Patient</th>
                      <th>Type</th>
                      <th>Doctor</th>
                      <th>Diagnosis</th>
                      <th>Status</th>
                      <th>Bill</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {recent.length === 0 && (
                      <tr>
                        <td colSpan={8} style={{ color: 'var(--text-muted)' }}>
                          No encounters yet.
                        </td>
                      </tr>
                    )}
                    {recent.map((r) => (
                      <tr key={r.encounter_id}>
                        <td>{fmtWhen(r.discharged_at || r.admitted_at)}</td>
                        <td>
                          <strong>{r.full_name}</strong>
                          <div className="visit-queue-meta">{r.uhid}</div>
                        </td>
                        <td>{r.encounter_type}</td>
                        <td>{r.doctor_name || '—'}</td>
                        <td style={{ maxWidth: 180 }}>{r.diagnoses_summary || r.chief_complaint || '—'}</td>
                        <td>
                          <span className={`visit-pill ${statusBadge(r)}`}>
                            {outcomeLabel(r)}
                          </span>
                          {r.referred_to ? (
                            <div className="visit-queue-meta">→ {r.referred_to}</div>
                          ) : null}
                        </td>
                        <td>{formatINR(r.total_amount || 0)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            onClick={() => {
                              setSelectedUhid(r.uhid);
                              openVisit(r.encounter_id);
                            }}
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {!loading && mode === 'patient' && patient && !visitDetail && (
            <div>
              <div className="visit-patient-bar">
                <div>
                  <strong>{patient.full_name}</strong>
                  <div className="visit-queue-meta">
                    UHID {patient.uhid} · {ageFromDob(patient.date_of_birth)} · {patient.gender}
                    {patient.phone_number ? ` · ${patient.phone_number}` : ''}
                    {patient.abha_id ? ` · ABHA ${patient.abha_id}` : ''}
                  </div>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setMode('recent')}>
                  Back to recent
                </button>
              </div>

              <h3 className="records-section-title">Visit timeline ({visits.length})</h3>
              {visits.length === 0 && <div className="visit-empty">No encounters for this patient.</div>}
              <div className="records-timeline">
                {visits.map((v) => (
                  <button
                    key={v.encounter_id}
                    type="button"
                    className="records-timeline-item"
                    onClick={() => openVisit(v.encounter_id)}
                  >
                    <div className="records-timeline-when">{fmtWhen(v.discharged_at || v.admitted_at)}</div>
                    <div>
                      <strong>
                        {v.encounter_type} · {v.visit_status || v.status}
                      </strong>
                      <div className="visit-queue-meta">
                        Dr. {v.doctor_name || '—'}
                        {v.diagnoses_summary ? ` · ${v.diagnoses_summary}` : ''}
                        {v.chief_complaint && !v.diagnoses_summary ? ` · ${v.chief_complaint}` : ''}
                      </div>
                      {(isReferredVisit(v) || v.referred_to) && (
                        <div className="visit-queue-meta records-referred-line">
                          Referred{v.referred_to ? ` → ${v.referred_to}` : ' to another hospital'}
                          {Number(v.referral_count) > 0
                            ? ` · ${v.referral_count} letter(s)`
                            : ''}
                        </div>
                      )}
                      <div className="visit-queue-meta">
                        {v.prescription_count || 0} prescription(s) · {v.lab_count || 0} lab(s) ·{' '}
                        {v.service_count || 0} service(s) · Bill {formatINR(v.total_amount || 0)}
                      </div>
                    </div>
                    <span className={`visit-pill ${statusBadge(v)}`}>{outcomeLabel(v)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!loading && visitDetail && (
            <div className="records-detail">
              <div className="visit-patient-bar">
                <div>
                  <strong>{visitDetail.patient.full_name}</strong>
                  <div className="visit-queue-meta">
                    UHID {visitDetail.patient.uhid} · {visitDetail.encounter.encounter_type} ·{' '}
                    {fmtWhen(visitDetail.encounter.admitted_at)}
                    {visitDetail.encounter.doctor_name
                      ? ` · Dr. ${visitDetail.encounter.doctor_name}`
                      : ''}
                    {visitDetail.encounter.discharge_type
                      ? ` · Outcome: ${visitDetail.encounter.discharge_type}`
                      : ''}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setVisitDetail(null);
                      if (selectedUhid) openPatient(selectedUhid);
                      else setMode('recent');
                    }}
                  >
                    Back
                  </button>
                </div>
              </div>

              {(isReferredVisit(visitDetail.encounter) ||
                (visitDetail.referrals || []).some((r) => r.status !== 'CANCELLED')) && (
                <div className="records-referred-banner">
                  <div>
                    <span className="rx-selected-label">Referral outcome</span>
                    <strong>
                      {visitDetail.encounter.discharge_type === 'Referred'
                        ? 'Discharged as Referred to another hospital'
                        : 'Inter-hospital referral on record'}
                    </strong>
                    {(visitDetail.referrals || [])
                      .filter((r) => r.status !== 'CANCELLED')
                      .slice(0, 1)
                      .map((r) => (
                        <div key={r.id} className="visit-queue-meta">
                          {r.referral_no} → {r.destination_hospital}
                          {r.specialty ? ` · ${r.specialty}` : ''}
                          {r.urgency ? ` · ${r.urgency}` : ''}
                        </div>
                      ))}
                    {!(visitDetail.referrals || []).some((r) => r.status !== 'CANCELLED') &&
                      visitDetail.encounter.discharge_type === 'Referred' && (
                        <div className="visit-queue-meta">
                          No referral letter on file for this visit — outcome recorded at discharge.
                        </div>
                      )}
                  </div>
                </div>
              )}

              <div className="records-detail-grid">
                <section className="visit-section">
                  <h3>Complaints</h3>
                  {(visitDetail.complaints || []).length === 0 && !visitDetail.encounter.chief_complaint ? (
                    <div className="visit-empty">None recorded</div>
                  ) : (
                    <ul className="lab-mini-list">
                      {(visitDetail.complaints || []).map((c) => (
                        <li key={c.id || c.text}>{c.text}</li>
                      ))}
                      {!visitDetail.complaints?.length && visitDetail.encounter.chief_complaint && (
                        <li>{visitDetail.encounter.chief_complaint}</li>
                      )}
                    </ul>
                  )}
                </section>

                <section className="visit-section">
                  <h3>Diagnosis</h3>
                  {(visitDetail.diagnoses || []).length === 0 ? (
                    <div className="visit-empty">None recorded</div>
                  ) : (
                    <ul className="lab-mini-list">
                      {visitDetail.diagnoses.map((d) => (
                        <li key={d.id || d.code}>
                          <strong>{d.code}</strong> — {d.label}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {visitDetail.vitals && (
                  <section className="visit-section">
                    <h3>Vital signs</h3>
                    {formatVitalsRecorder(visitDetail.vitals) && (
                      <p className="vitals-recorder">{formatVitalsRecorder(visitDetail.vitals)}</p>
                    )}
                    <div className="vitals-grid">
                      {[
                        ['weight_kg', 'Weight (kg)'],
                        ['temp_c', 'Temp (°C)'],
                        ['pulse_bpm', 'Pulse'],
                        ['bp_systolic', 'BP Sys'],
                        ['bp_diastolic', 'BP Dia'],
                        ['spo2', 'SpO2'],
                      ].map(([key, label]) => (
                        <div key={key} className="vital-field">
                          <span>{label}</span>
                          <strong>{visitDetail.vitals[key] ?? '—'}</strong>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className="visit-section">
                  <h3>Clinical notes</h3>
                  <p style={{ color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
                    {visitDetail.encounter.clinical_notes || '—'}
                  </p>
                </section>

                <section className="visit-section">
                  <h3>Medicines / prescriptions</h3>
                  {(visitDetail.prescriptions || []).length === 0 ? (
                    <div className="visit-empty">No prescriptions</div>
                  ) : (
                    visitDetail.prescriptions.map((pr) => (
                      <div key={pr.id} className="rx-list" style={{ marginBottom: 12 }}>
                        <div className="visit-queue-meta" style={{ marginBottom: 6 }}>
                          {fmtWhen(pr.created_at)} · {pr.status}
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ marginLeft: 8, padding: '2px 8px', fontSize: '0.72rem' }}
                            onClick={() =>
                              openPdf(
                                `/api/prescriptions/${pr.id}/pdf`,
                                'Prescription',
                                `prescription-${visitDetail.patient.uhid}.pdf`
                              )
                            }
                          >
                            View PDF
                          </button>
                        </div>
                        {(Array.isArray(pr.items) ? pr.items : []).map((it) => (
                          <div key={it.id || it.name} className="rx-row">
                            <div>
                              <strong>{it.name}</strong>
                              <div className="visit-queue-meta">
                                {[
                                  it.formLabel || it.form,
                                  [it.dose, it.doseUnit].filter(Boolean).join(' '),
                                  it.days || it.defaultDays
                                    ? `${it.days || it.defaultDays} day(s)`
                                    : '',
                                  it.route,
                                  it.timing
                                    ? String(it.timing).replace(/_/g, ' ').toLowerCase()
                                    : '',
                                  it.quantity || it.qty ? `Dispense ${it.quantity || it.qty}` : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                              {it.instructions ? (
                                <div className="rx-row-note">{it.instructions}</div>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    ))
                  )}
                </section>

                <section className="visit-section">
                  <h3>Services</h3>
                  {(visitDetail.services || []).length === 0 ? (
                    <div className="visit-empty">No services</div>
                  ) : (
                    <div className="rx-list">
                      {visitDetail.services.map((s) => (
                        <div key={s.id} className="rx-row">
                          <div>
                            <strong>{s.name}</strong>
                            <div className="visit-queue-meta">
                              {s.sessions} session(s) · {formatINR(Number(s.amount) * Number(s.sessions || 1))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="visit-section">
                  <h3>Investigations</h3>
                  {(visitDetail.lab_orders || []).length === 0 ? (
                    <div className="visit-empty">No lab orders</div>
                  ) : (
                    <ul className="lab-mini-list">
                      {visitDetail.lab_orders.map((o) => (
                        <li key={o.id}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span>
                              {o.test_name} ({o.test_code}){' '}
                              <span className="badge warning">{o.status}</span>
                            </span>
                            {o.status === 'RESULTED' && (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                                onClick={() =>
                                  openPdf(
                                    `/api/lab-orders/${o.id}/pdf`,
                                    `${o.test_name} — Lab Report`,
                                    `lab-report-${visitDetail.patient.uhid}-${o.test_code}.pdf`
                                  )
                                }
                              >
                                View report
                              </button>
                            )}
                          </div>
                          {o.result_data?.format === 'panel' && Array.isArray(o.result_data.components) && (
                            <div className="visit-queue-meta" style={{ marginTop: 4 }}>
                              {o.result_data.components
                                .filter((c) => c.value !== '' && c.value != null)
                                .slice(0, 4)
                                .map((c) => `${c.name}: ${c.value}${c.unit ? ` ${c.unit}` : ''}`)
                                .join(' · ')}
                            </div>
                          )}
                          {o.result_data?.format === 'text' && o.result_data?.value && (
                            <div className="visit-queue-meta" style={{ marginTop: 4 }}>
                              {String(o.result_data.value).slice(0, 160)}
                            </div>
                          )}
                          {o.result_data?.value && !o.result_data?.format && (
                            <div className="visit-queue-meta" style={{ marginTop: 4 }}>
                              {String(o.result_data.value).slice(0, 160)}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="visit-section">
                  <h3>Referrals</h3>
                  {(visitDetail.referrals || []).length === 0 &&
                  visitDetail.encounter.discharge_type !== 'Referred' ? (
                    <div className="visit-empty">No inter-hospital referrals</div>
                  ) : (
                    <div className="rx-list">
                      {visitDetail.encounter.discharge_type === 'Referred' &&
                        !(visitDetail.referrals || []).length && (
                          <div className="rx-row">
                            <div>
                              <strong>Referred (discharge outcome)</strong>
                              <div className="visit-queue-meta">
                                Facility exit recorded as Referred
                                {visitDetail.encounter.discharged_at
                                  ? ` · ${fmtWhen(visitDetail.encounter.discharged_at)}`
                                  : ''}
                              </div>
                            </div>
                            <span className="visit-pill referred">Referred</span>
                          </div>
                        )}
                      {(visitDetail.referrals || []).map((r) => (
                        <div key={r.id} className="rx-row">
                          <div>
                            <strong>{r.referral_no}</strong>{' '}
                            <span className="badge info">{r.status}</span>
                            <div className="visit-queue-meta">
                              {r.urgency} · Referred to {r.destination_hospital}
                              {r.specialty ? ` · ${r.specialty}` : ''}
                              {r.issued_at
                                ? ` · ${new Date(r.issued_at).toLocaleString('en-IN')}`
                                : ''}
                            </div>
                            {r.reason ? <div className="rx-row-note">{r.reason}</div> : null}
                          </div>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                            onClick={() =>
                              openPdf(
                                `/api/referrals/${r.id}/pdf`,
                                `Referral ${r.referral_no}`,
                                `referral-${r.referral_no}.pdf`
                              )
                            }
                          >
                            View letter
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="visit-section">
                  <h3>Billing summary</h3>
                  <div className="visit-queue-meta">
                    Total {formatINR(visitDetail.suggested_total || visitDetail.bill?.total_amount || 0)} ·
                    Paid {formatINR(visitDetail.bill?.paid_amount || 0)} · Status{' '}
                    {visitDetail.bill?.status || '—'}
                  </div>
                  {visitDetail.billing_doc && (
                    <div className="visit-queue-meta" style={{ marginTop: 6 }}>
                      Tax invoice {visitDetail.billing_doc.bill_no || '—'} ·{' '}
                      {visitDetail.billing_doc.payment_status || visitDetail.billing_doc.status || '—'}
                      {visitDetail.billing_doc.grand_total != null
                        ? ` · ₹${Number(visitDetail.billing_doc.grand_total).toFixed(2)}`
                        : ''}
                      {visitDetail.billing_doc.amount_paid != null
                        ? ` · paid ₹${Number(visitDetail.billing_doc.amount_paid).toFixed(2)}`
                        : ''}
                    </div>
                  )}
                  {visitDetail.bill_details && (
                    <ul className="lab-mini-list">
                      {Object.entries(visitDetail.bill_details).map(([k, v]) => (
                        <li key={k}>
                          {k.replace(/_/g, ' ')}: {formatINR(v)}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}
        </main>
      </div>

      <PdfViewerModal
        open={pdf.open}
        path={pdf.path}
        title={pdf.title}
        filename={pdf.filename}
        onClose={() => setPdf({ open: false, path: '', title: '', filename: '' })}
      />
    </div>
  );
}
