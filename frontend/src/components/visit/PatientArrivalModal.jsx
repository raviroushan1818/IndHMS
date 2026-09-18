import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import {
  GOVT_ID_TYPES,
  VITALS_DEFAULTS,
  BILLING_SKIP_OPTIONS,
  VITALS_SKIP_OPTIONS,
  validatePatientForm,
  formatINR,
} from '../../utils/patientValidation';
import './visit.css';
import './frontDesk.css';
import './patientArrival.css';

const STEPS = [
  { id: 'patient', label: 'Patient' },
  { id: 'doctor', label: 'Doctor' },
  { id: 'billing', label: 'Billing' },
  { id: 'vitals', label: 'Vitals' },
  { id: 'confirm', label: 'Confirm' },
];

const EMPTY_VITALS = {
  weight_kg: '',
  temp_c: '',
  pulse_bpm: '',
  bp_systolic: '',
  bp_diastolic: '',
  spo2: '',
};

function FieldError({ message }) {
  if (!message) return null;
  return <div className="field-error">{message}</div>;
}

function patientFormFrom(appt, patient) {
  const src = patient || appt || {};
  return {
    full_name: src.full_name || '',
    gender: src.gender || 'Male',
    date_of_birth: (src.date_of_birth || '').toString().slice(0, 10),
    phone_number: src.phone_number || '',
    care_of: src.care_of || '',
    govt_id_type: src.govt_id_type || '',
    govt_id_number: src.govt_id_number || '',
    address_line1: src.address_line1 || '',
    address_line2: src.address_line2 || '',
    city: src.city || '',
    state: src.state || '',
    pincode: src.pincode || '',
  };
}

/**
 * Guided Patient Arrival wizard: demographics → doctor → billing → vitals → queue.
 */
export function PatientArrivalModal({ open, appointment, notify, onClose, onCompleted }) {
  const [, setSearchParams] = useSearchParams();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [patientForm, setPatientForm] = useState(() => patientFormFrom(appointment));
  const [departments, setDepartments] = useState([]);
  const [specialties, setSpecialties] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [departmentId, setDepartmentId] = useState('');
  const [specialtyId, setSpecialtyId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [encounterId, setEncounterId] = useState('');
  const [billSummary, setBillSummary] = useState(null);
  const [billingDone, setBillingDone] = useState(false);
  const [billingSkipped, setBillingSkipped] = useState(false);
  const [billingSkipReason, setBillingSkipReason] = useState('');
  const [showBillingSkip, setShowBillingSkip] = useState(false);
  const [vitals, setVitals] = useState({ ...EMPTY_VITALS });
  const [vitalsSkipped, setVitalsSkipped] = useState(false);
  const [vitalsSkipReason, setVitalsSkipReason] = useState('');
  const [showVitalsSkip, setShowVitalsSkip] = useState(false);
  const [vitalsUsedDefaults, setVitalsUsedDefaults] = useState(false);
  const [vitalsRecorded, setVitalsRecorded] = useState(false);

  const started = Boolean(encounterId);
  const stepId = STEPS[step]?.id;

  const resetFromAppointment = useCallback(async (appt) => {
    if (!appt) return;
    setStep(0);
    setErrors({});
    setBusy(false);
    setBillSummary(null);
    setBillingDone(false);
    setBillingSkipped(false);
    setBillingSkipReason('');
    setShowBillingSkip(false);
    setVitals({ ...EMPTY_VITALS });
    setVitalsSkipped(false);
    setVitalsSkipReason('');
    setShowVitalsSkip(false);
    setVitalsUsedDefaults(false);
    setVitalsRecorded(false);
    setDepartmentId(appt.department_id || '');
    setSpecialtyId(appt.specialty_id || '');
    setDoctorId(appt.doctor_id || '');

    const canResume =
      appt.encounter_id &&
      appt.encounter_visit_status === 'ARRIVING' &&
      appt.status !== 'CHECKED_IN';
    setEncounterId(canResume ? appt.encounter_id : '');

    try {
      const patient = await api(`/api/patients/${encodeURIComponent(appt.uhid)}`);
      setPatientForm(patientFormFrom(appt, patient));
    } catch {
      setPatientForm(patientFormFrom(appt));
    }

    if (canResume) {
      setStep(2); // billing
      try {
        const bill = await api(`/api/billing/encounter/${appt.encounter_id}`);
        setBillSummary(bill);
      } catch {
        /* bill may still be zero */
      }
    }
  }, []);

  useEffect(() => {
    if (!open || !appointment) return;
    resetFromAppointment(appointment);
  }, [open, appointment, resetFromAppointment]);

  useEffect(() => {
    if (!open) return;
    api('/api/appointments/taxonomy')
      .then((tax) => {
        setDepartments(Array.isArray(tax?.departments) ? tax.departments : []);
      })
      .catch(() => setDepartments([]));
  }, [open]);

  useEffect(() => {
    if (!departmentId) {
      setDoctors([]);
      setSpecialties([]);
      return;
    }
    api(`/api/appointments/doctors?department_id=${encodeURIComponent(departmentId)}`)
      .then((rows) => setDoctors(Array.isArray(rows) ? rows : []))
      .catch(() => setDoctors([]));
    api(`/api/appointments/taxonomy?department_id=${encodeURIComponent(departmentId)}`)
      .then((tax) => {
        const spec = Array.isArray(tax?.specialties) ? tax.specialties : [];
        setSpecialties(spec);
        if (specialtyId && !spec.some((s) => s.id === specialtyId)) setSpecialtyId('');
      })
      .catch(() => setSpecialties([]));
  }, [departmentId, specialtyId]);

  const doctorName = useMemo(() => {
    const d = doctors.find((x) => x.id === doctorId);
    return d?.full_name || appointment?.doctor_name || '—';
  }, [doctors, doctorId, appointment]);

  const updatePatientField = (key, value) => {
    setPatientForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => {
      if (!e[key]) return e;
      const next = { ...e };
      delete next[key];
      return next;
    });
  };

  const savePatientStep = async () => {
    const { ok, errors: errs } = validatePatientForm(patientForm, { requireCore: true });
    if (!ok) {
      setErrors(errs);
      notify.warning('Check patient details', Object.values(errs)[0]);
      return false;
    }
    setBusy(true);
    try {
      await api(`/api/patients/${encodeURIComponent(appointment.uhid)}`, {
        method: 'PATCH',
        body: JSON.stringify(patientForm),
      });
      setErrors({});
      return true;
    } catch (err) {
      const serverErrors = err.data?.errors;
      if (serverErrors) setErrors(serverErrors);
      notify.error('Could not update patient', humanizeHospitalError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const startArrival = async () => {
    if (!doctorId) {
      notify.warning('Doctor required', 'Select the consulting doctor before continuing.');
      return false;
    }
    if (!departmentId) {
      notify.warning('Department required', 'Select a department.');
      return false;
    }
    setBusy(true);
    try {
      const res = await api(`/api/appointments/${appointment.id}/arrival/start`, {
        method: 'POST',
        body: JSON.stringify({
          doctor_id: doctorId,
          department_id: departmentId,
          specialty_id: specialtyId || null,
        }),
      });
      setEncounterId(res.encounterId);
      try {
        const bill = await api(`/api/billing/encounter/${res.encounterId}`);
        setBillSummary(bill);
      } catch {
        setBillSummary(null);
      }
      notify.success(
        res.resumed ? 'Arrival resumed' : 'Arrival started',
        res.message || 'Continue with billing and vitals.'
      );
      return true;
    } catch (err) {
      notify.error('Could not start arrival', humanizeHospitalError(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const refreshBill = async () => {
    if (!encounterId) return;
    try {
      const bill = await api(`/api/billing/encounter/${encounterId}`);
      setBillSummary(bill);
    } catch (err) {
      notify.error('Bill unavailable', humanizeHospitalError(err));
    }
  };

  const collectAndPrint = async () => {
    if (!encounterId) return;
    setBusy(true);
    try {
      try {
        await api(`/api/billing/bridge/sync/encounter/${encounterId}`, { method: 'POST' });
      } catch {
        /* bridge optional */
      }
      await refreshBill();
      try {
        const data = await api(
          `/api/billing/bridge/sso-url?encounter_id=${encodeURIComponent(encounterId)}`
        );
        if (data?.url) {
          window.open(data.url, '_blank', 'noopener,noreferrer');
          setBillingDone(true);
          setBillingSkipped(false);
          setShowBillingSkip(false);
          notify.success('Billing workspace opened', 'Collect payment and print the receipt there.');
          return;
        }
      } catch {
        /* fall through to local pay hint */
      }
      setBillingDone(true);
      setBillingSkipped(false);
      notify.info(
        'Collect OPD fee',
        'Billing SaaS is not linked. Open the Billing tab to record payment, or skip with a reason.'
      );
    } finally {
      setBusy(false);
    }
  };

  const openBillingTab = () => {
    if (!encounterId) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', 'billing');
      next.set('encounter', encounterId);
      return next;
    });
    setBillingDone(true);
    setBillingSkipped(false);
    notify.info('Billing tab', 'Complete payment in Billing, then return to finish arrival if needed.');
    onClose?.();
  };

  const confirmBillingSkip = () => {
    if (!billingSkipReason) {
      notify.warning('Skip reason required', 'Choose why billing is being skipped.');
      return;
    }
    setBillingSkipped(true);
    setBillingDone(true);
    setShowBillingSkip(false);
    notify.info('Billing skipped', 'Skip reason will be audited when arrival is completed.');
  };

  const applyVitalsDefaults = () => {
    setVitals({ ...VITALS_DEFAULTS });
    setVitalsUsedDefaults(true);
    setVitalsSkipped(false);
    setVitalsRecorded(true);
    setShowVitalsSkip(false);
  };

  const confirmVitalsSkip = () => {
    if (!vitalsSkipReason) {
      notify.warning('Skip reason required', 'Choose why vitals are being skipped.');
      return;
    }
    setVitalsSkipped(true);
    setVitalsRecorded(true);
    setShowVitalsSkip(false);
    notify.info('Vitals skipped', 'Skip reason will be audited when arrival is completed.');
  };

  const saveVitalsLocal = () => {
    const hasAny = Object.values(vitals).some((v) => String(v || '').trim() !== '');
    if (!hasAny) {
      notify.warning('No vitals entered', 'Enter values, set defaults, or skip with a reason.');
      return;
    }
    setVitalsSkipped(false);
    setVitalsRecorded(true);
    notify.success('Vitals ready', 'They will be saved when you confirm arrival.');
  };

  const completeArrival = async () => {
    if (!encounterId) {
      notify.warning('Start arrival first', 'Complete the doctor step first.');
      return;
    }
    if (!billingDone && !billingSkipped) {
      notify.warning('Billing step', 'Collect fees, open billing, or skip with a reason.');
      setStep(2);
      return;
    }
    if (!vitalsRecorded && !vitalsSkipped) {
      notify.warning('Vitals step', 'Record vitals, set defaults, or skip with a reason.');
      setStep(3);
      return;
    }
    setBusy(true);
    try {
      const res = await api(`/api/appointments/${appointment.id}/arrival/complete`, {
        method: 'POST',
        body: JSON.stringify({
          doctor_id: doctorId,
          billing_skipped: billingSkipped,
          billing_skip_reason: billingSkipped ? billingSkipReason : undefined,
          vitals_skipped: vitalsSkipped,
          vitals_skip_reason: vitalsSkipped ? vitalsSkipReason : undefined,
          vitals_used_defaults: vitalsUsedDefaults,
          vitals: vitalsSkipped ? undefined : vitals,
        }),
      });
      notify.success('Patient arrived', res.message || 'Patient is in the doctor waiting queue.');
      onCompleted?.(res);
      onClose?.();
    } catch (err) {
      notify.error('Could not complete arrival', humanizeHospitalError(err));
    } finally {
      setBusy(false);
    }
  };

  const goNext = async () => {
    if (stepId === 'patient') {
      const ok = await savePatientStep();
      if (ok) setStep(1);
      return;
    }
    if (stepId === 'doctor') {
      const ok = await startArrival();
      if (ok) setStep(2);
      return;
    }
    if (stepId === 'billing') {
      if (!billingDone && !billingSkipped) {
        notify.warning('Complete billing', 'Collect & print, open Billing, or skip with a reason.');
        return;
      }
      setStep(3);
      return;
    }
    if (stepId === 'vitals') {
      if (!vitalsRecorded && !vitalsSkipped) {
        notify.warning('Complete vitals', 'Record, set defaults, or skip with a reason.');
        return;
      }
      setStep(4);
      return;
    }
    if (stepId === 'confirm') {
      await completeArrival();
    }
  };

  const goBack = () => {
    if (started && step <= 2) {
      notify.info('Visit started', 'Patient demographics and doctor are locked after the visit starts.');
      return;
    }
    setStep((s) => Math.max(0, s - 1));
  };

  if (!open || !appointment) return null;

  return createPortal(
    <div
      className="referral-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="patient-arrival-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="referral-modal patient-arrival-modal">
        <div className="referral-modal-header">
          <div>
            <h3 id="patient-arrival-title">Patient Arrival</h3>
            <p>
              {appointment.full_name} · {appointment.uhid} ·{' '}
              {new Date(appointment.scheduled_at).toLocaleTimeString('en-IN', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </div>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>

        <nav className="arrival-stepper" aria-label="Arrival steps">
          {STEPS.map((s, i) => (
            <div
              key={s.id}
              className={`arrival-step ${i === step ? 'active' : ''} ${i < step ? 'done' : ''}`}
            >
              <span className="arrival-step-num">{i + 1}</span>
              <span className="arrival-step-label">{s.label}</span>
            </div>
          ))}
        </nav>

        <div className="referral-modal-body">
          {stepId === 'patient' && (
            <div className="arrival-section">
              <h4>Confirm patient details</h4>
              <p className="front-desk-hint">Update care-of, government ID, and address if needed.</p>
              <div className="form-group">
                <label>Full name</label>
                <input
                  className={`form-input ${errors.full_name ? 'invalid' : ''}`}
                  value={patientForm.full_name}
                  onChange={(e) => updatePatientField('full_name', e.target.value)}
                />
                <FieldError message={errors.full_name} />
              </div>
              <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                <div className="form-group">
                  <label>Gender</label>
                  <select
                    className="form-select"
                    value={patientForm.gender}
                    onChange={(e) => updatePatientField('gender', e.target.value)}
                  >
                    <option>Male</option>
                    <option>Female</option>
                    <option>Other</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Date of birth</label>
                  <input
                    type="date"
                    className={`form-input ${errors.date_of_birth ? 'invalid' : ''}`}
                    value={patientForm.date_of_birth}
                    onChange={(e) => updatePatientField('date_of_birth', e.target.value)}
                  />
                  <FieldError message={errors.date_of_birth} />
                </div>
              </div>
              <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                <div className="form-group">
                  <label>Mobile</label>
                  <input
                    className={`form-input ${errors.phone_number ? 'invalid' : ''}`}
                    value={patientForm.phone_number}
                    onChange={(e) => updatePatientField('phone_number', e.target.value)}
                    inputMode="numeric"
                    placeholder="10-digit mobile"
                  />
                  <FieldError message={errors.phone_number} />
                </div>
                <div className="form-group">
                  <label>C/O (care of)</label>
                  <input
                    className={`form-input ${errors.care_of ? 'invalid' : ''}`}
                    value={patientForm.care_of}
                    onChange={(e) => updatePatientField('care_of', e.target.value)}
                    placeholder="Guardian / relative"
                  />
                  <FieldError message={errors.care_of} />
                </div>
              </div>
              <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                <div className="form-group">
                  <label>Govt ID type</label>
                  <select
                    className="form-select"
                    value={patientForm.govt_id_type}
                    onChange={(e) => updatePatientField('govt_id_type', e.target.value)}
                  >
                    <option value="">— Optional —</option>
                    {GOVT_ID_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-group">
                  <label>Govt ID number</label>
                  <input
                    className={`form-input ${errors.govt_id_number ? 'invalid' : ''}`}
                    value={patientForm.govt_id_number}
                    onChange={(e) => updatePatientField('govt_id_number', e.target.value)}
                    placeholder="ID number"
                  />
                  <FieldError message={errors.govt_id_number} />
                </div>
              </div>
              <div className="form-group">
                <label>Address line 1</label>
                <input
                  className={`form-input ${errors.address_line1 ? 'invalid' : ''}`}
                  value={patientForm.address_line1}
                  onChange={(e) => updatePatientField('address_line1', e.target.value)}
                />
                <FieldError message={errors.address_line1} />
              </div>
              <div className="form-group">
                <label>Address line 2</label>
                <input
                  className="form-input"
                  value={patientForm.address_line2}
                  onChange={(e) => updatePatientField('address_line2', e.target.value)}
                />
              </div>
              <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr 1fr' }}>
                <div className="form-group">
                  <label>City</label>
                  <input
                    className={`form-input ${errors.city ? 'invalid' : ''}`}
                    value={patientForm.city}
                    onChange={(e) => updatePatientField('city', e.target.value)}
                  />
                  <FieldError message={errors.city} />
                </div>
                <div className="form-group">
                  <label>State</label>
                  <input
                    className="form-input"
                    value={patientForm.state}
                    onChange={(e) => updatePatientField('state', e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Pincode</label>
                  <input
                    className={`form-input ${errors.pincode ? 'invalid' : ''}`}
                    value={patientForm.pincode}
                    onChange={(e) => updatePatientField('pincode', e.target.value)}
                    inputMode="numeric"
                    maxLength={6}
                  />
                  <FieldError message={errors.pincode} />
                </div>
              </div>
            </div>
          )}

          {stepId === 'doctor' && (
            <div className="arrival-section">
              <h4>Consulting doctor</h4>
              <p className="front-desk-hint">
                Required if not already set on the appointment. Starting the visit creates a holding
                encounter for billing and vitals.
              </p>
              <div className="form-group">
                <label>Department</label>
                <select
                  className="form-select"
                  value={departmentId}
                  onChange={(e) => {
                    setDepartmentId(e.target.value);
                    setDoctorId('');
                  }}
                  disabled={started}
                >
                  <option value="">— Select —</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Specialty (optional)</label>
                <select
                  className="form-select"
                  value={specialtyId}
                  onChange={(e) => setSpecialtyId(e.target.value)}
                  disabled={started}
                >
                  <option value="">— Any —</option>
                  {specialties.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Doctor</label>
                <select
                  className="form-select"
                  value={doctorId}
                  onChange={(e) => setDoctorId(e.target.value)}
                  disabled={started}
                >
                  <option value="">— Select doctor —</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.full_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {stepId === 'billing' && (
            <div className="arrival-section">
              <h4>OPD billing</h4>
              <p className="front-desk-hint">
                Collect consultation fees and print a receipt, or skip with an audited reason.
              </p>
              <div className="arrival-bill-card">
                <div>
                  <span className="arrival-bill-label">Estimated total</span>
                  <strong>{formatINR(billSummary?.total_amount)}</strong>
                </div>
                <div>
                  <span className="arrival-bill-label">Paid</span>
                  <strong>{formatINR(billSummary?.paid_amount)}</strong>
                </div>
                <div>
                  <span className="arrival-bill-label">Status</span>
                  <strong>{billSummary?.status || 'PENDING'}</strong>
                </div>
              </div>
              {Array.isArray(billSummary?.details) && billSummary.details.length > 0 && (
                <ul className="arrival-bill-lines">
                  {billSummary.details.map((line, i) => (
                    <li key={i}>
                      {line.label || line.name || line.code || 'Charge'} — {formatINR(line.amount)}
                    </li>
                  ))}
                </ul>
              )}
              <div className="arrival-action-row">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={collectAndPrint}>
                  Collect &amp; print
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={openBillingTab}>
                  Open Billing tab
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => setShowBillingSkip(true)}
                >
                  Skip / collect later
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={refreshBill}>
                  Refresh
                </button>
              </div>
              {showBillingSkip && (
                <div className="arrival-skip-box">
                  <label>Why is billing being skipped?</label>
                  <select
                    className="form-select"
                    value={billingSkipReason}
                    onChange={(e) => setBillingSkipReason(e.target.value)}
                  >
                    <option value="">— Select reason —</option>
                    {BILLING_SKIP_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <div className="arrival-action-row" style={{ marginTop: 10 }}>
                    <button type="button" className="btn btn-primary" onClick={confirmBillingSkip}>
                      Confirm skip
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowBillingSkip(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              {(billingDone || billingSkipped) && (
                <p className="arrival-status-ok">
                  {billingSkipped
                    ? `Billing skipped (${billingSkipReason.replace(/_/g, ' ')})`
                    : 'Billing step acknowledged'}
                </p>
              )}
            </div>
          )}

          {stepId === 'vitals' && (
            <div className="arrival-section">
              <h4>Record vitals</h4>
              <p className="front-desk-hint">Optional at front desk — skip if taken in the consult room.</p>
              <div className="vitals-grid arrival-vitals-grid">
                {[
                  ['weight_kg', 'Weight (kg)'],
                  ['temp_c', 'Temp (°C)'],
                  ['pulse_bpm', 'Pulse'],
                  ['bp_systolic', 'BP Sys'],
                  ['bp_diastolic', 'BP Dia'],
                  ['spo2', 'SpO₂'],
                ].map(([key, label]) => (
                  <div className="form-group" key={key}>
                    <label>{label}</label>
                    <input
                      className="form-input"
                      type="number"
                      step="any"
                      value={vitals[key]}
                      onChange={(e) => {
                        setVitals({ ...vitals, [key]: e.target.value });
                        setVitalsUsedDefaults(false);
                        setVitalsSkipped(false);
                      }}
                      disabled={vitalsSkipped}
                    />
                  </div>
                ))}
              </div>
              <div className="arrival-action-row">
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={applyVitalsDefaults}>
                  Set to defaults
                </button>
                <button type="button" className="btn btn-primary" disabled={busy || vitalsSkipped} onClick={saveVitalsLocal}>
                  Use these vitals
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => setShowVitalsSkip(true)}
                >
                  Skip vitals
                </button>
              </div>
              {showVitalsSkip && (
                <div className="arrival-skip-box">
                  <label>Why are vitals being skipped?</label>
                  <select
                    className="form-select"
                    value={vitalsSkipReason}
                    onChange={(e) => setVitalsSkipReason(e.target.value)}
                  >
                    <option value="">— Select reason —</option>
                    {VITALS_SKIP_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <div className="arrival-action-row" style={{ marginTop: 10 }}>
                    <button type="button" className="btn btn-primary" onClick={confirmVitalsSkip}>
                      Confirm skip
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setShowVitalsSkip(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              {(vitalsRecorded || vitalsSkipped) && (
                <p className="arrival-status-ok">
                  {vitalsSkipped
                    ? `Vitals skipped (${vitalsSkipReason.replace(/_/g, ' ')})`
                    : vitalsUsedDefaults
                      ? 'Default vitals ready'
                      : 'Vitals ready to save'}
                </p>
              )}
            </div>
          )}

          {stepId === 'confirm' && (
            <div className="arrival-section">
              <h4>Send to doctor queue</h4>
              <p className="front-desk-hint">
                Review and confirm. The patient will be marked arrived and placed in the waiting queue.
              </p>
              <dl className="arrival-summary">
                <div>
                  <dt>Patient</dt>
                  <dd>
                    {patientForm.full_name}
                    {patientForm.care_of ? ` (c/o ${patientForm.care_of})` : ''}
                  </dd>
                </div>
                <div>
                  <dt>Doctor</dt>
                  <dd>{doctorName}</dd>
                </div>
                <div>
                  <dt>Billing</dt>
                  <dd>
                    {billingSkipped
                      ? `Skipped — ${billingSkipReason.replace(/_/g, ' ')}`
                      : `Acknowledged · ${formatINR(billSummary?.total_amount)}`}
                  </dd>
                </div>
                <div>
                  <dt>Vitals</dt>
                  <dd>
                    {vitalsSkipped
                      ? `Skipped — ${vitalsSkipReason.replace(/_/g, ' ')}`
                      : vitalsUsedDefaults
                        ? 'Defaults applied'
                        : 'Recorded'}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>

        <div className="referral-modal-footer">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || step === 0 || (started && step <= 2)}
            onClick={goBack}
          >
            Back
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={goNext}>
            {busy
              ? 'Working…'
              : stepId === 'confirm'
                ? 'Mark arrived & queue'
                : stepId === 'doctor'
                  ? 'Start visit & continue'
                  : 'Continue'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
