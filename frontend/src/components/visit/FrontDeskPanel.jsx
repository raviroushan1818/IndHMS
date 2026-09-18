import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { AbhaScanModal } from './AbhaScanModal';
import { PatientArrivalModal } from './PatientArrivalModal';
import { GOVT_ID_TYPES, validatePatientForm } from '../../utils/patientValidation';
import './visit.css';
import { groupVacantBedsByWardType } from '../../layouts/clinicalNav';
import './frontDesk.css';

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

function nowSlot() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const EMPTY_REG = {
  full_name: '',
  gender: 'Male',
  date_of_birth: '',
  phone_number: '',
  abha_id: '',
  abha_number: '',
  care_of: '',
  govt_id_type: '',
  govt_id_number: '',
  address_line1: '',
  address_line2: '',
  city: '',
  state: '',
  pincode: '',
};

function FieldError({ message }) {
  if (!message) return null;
  return <div className="field-error">{message}</div>;
}

/**
 * Unified Front Desk: find/register patient (manual or ABHA) → pathway → day list.
 */
export function FrontDeskPanel({ patients = [], beds = [], notify, onDataChanged }) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState('find'); // find | register
  const [regForm, setRegForm] = useState(EMPTY_REG);
  const [pathway, setPathway] = useState('walkin'); // walkin | appointment | ipd
  const [admitType, setAdmitType] = useState('OPD'); // OPD | IPD | EMERGENCY
  const [bedId, setBedId] = useState('');
  const [doctors, setDoctors] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [specialties, setSpecialties] = useState([]);
  const [departmentId, setDepartmentId] = useState('');
  const [specialtyId, setSpecialtyId] = useState('');
  const [walkinDoctorId, setWalkinDoctorId] = useState('');
  const [apptForm, setApptForm] = useState({
    doctor_id: '',
    scheduled_at: defaultSlot(),
    duration_min: 15,
    reason: '',
  });
  const [date, setDate] = useState(todayLocal());
  const [appointments, setAppointments] = useState([]);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [abhaOpen, setAbhaOpen] = useState(false);
  const [abhaTab, setAbhaTab] = useState('scan');
  const [regErrors, setRegErrors] = useState({});
  const [arrivalAppt, setArrivalAppt] = useState(null);

  const filteredPatients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return patients.slice(0, 40);
    return patients
      .filter(
        (p) =>
          p.uhid?.toLowerCase().includes(q) ||
          p.full_name?.toLowerCase().includes(q) ||
          (p.phone_number || '').toLowerCase().includes(q) ||
          (p.abha_id || '').toLowerCase().includes(q) ||
          (p.abha_number || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [patients, search]);

  const vacantBedGroups = useMemo(() => groupVacantBedsByWardType(beds), [beds]);

  const loadAppointments = useCallback(async () => {
    try {
      const [rows, tax] = await Promise.all([
        api(`/api/appointments?date=${encodeURIComponent(date)}`),
        api('/api/appointments/taxonomy'),
      ]);
      const dept = Array.isArray(tax?.departments) ? tax.departments : [];
      const spec = Array.isArray(tax?.specialties) ? tax.specialties : [];
      setAppointments(Array.isArray(rows) ? rows : []);
      setDepartments(dept);
      setSpecialties(spec);
      if (!departmentId && dept.length) setDepartmentId(dept[0].id);
    } catch (e) {
      notify.error('Appointments unavailable', humanizeHospitalError(e));
    }
  }, [date, notify, departmentId]);

  useEffect(() => {
    if (!departmentId) {
      setDoctors([]);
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

  useEffect(() => {
    loadAppointments();
  }, [loadAppointments]);

  const selectPatient = (p) => {
    setSelected(p);
    setMode('find');
    setSearch('');
  };

  const clearSelection = () => {
    setSelected(null);
    setBedId('');
    setApptForm((f) => ({ ...f, reason: '', scheduled_at: defaultSlot() }));
  };

  const openAbhaScan = (tab = 'scan') => {
    setMode('register');
    setAbhaTab(tab);
    setAbhaOpen(true);
  };

  const closeAbhaScan = () => {
    setAbhaOpen(false);
  };

  const applyAbhaProfile = (profile) => {
    setRegForm({
      ...EMPTY_REG,
      full_name: profile.full_name || '',
      gender: profile.gender || 'Male',
      date_of_birth: profile.date_of_birth || '',
      phone_number: profile.phone_number || '',
      abha_id: profile.abha_id || '',
      abha_number: profile.abha_number || '',
    });
    setRegErrors({});
    setAbhaOpen(false);
    notify.success(
      'ABHA details captured',
      `${profile.full_name || 'Patient'} · ${profile.abha_id || profile.abha_number || 'QR read'}`
    );
  };

  const requestConsent = async () => {
    const abha = selected?.abha_id || regForm.abha_id;
    if (!abha) {
      notify.warning('ABHA required', 'Select a patient with ABHA ID or fill ABHA before requesting consent.');
      return;
    }
    try {
      const data = await api('/api/abdm/consent/request', {
        method: 'POST',
        body: JSON.stringify({ abha_id: abha, purpose: 'Care Management' }),
      });
      notify.success(
        'ABHA consent requested',
        `${data.message || 'Request sent.'} Ref: ${data.consent_request_id}`
      );
    } catch (e) {
      const msg = e.data?.message || e.message || 'Consent will work once ABDM credentials are added.';
      if (e.status === 503 || e.data?.error === 'ABDM_NOT_CONFIGURED') {
        notify.info('ABHA consent not configured yet', msg);
      } else {
        notify.warning('ABHA consent', msg);
      }
    }
  };

  const registerPatient = async (e) => {
    e.preventDefault();
    const { ok, errors } = validatePatientForm(regForm, { requireCore: true });
    if (!ok) {
      setRegErrors(errors);
      notify.warning('Check registration form', Object.values(errors)[0]);
      return;
    }
    setBusy(true);
    try {
      const pat = await api('/api/patients', {
        method: 'POST',
        body: JSON.stringify(regForm),
      });
      notify.success('Patient registered', `UHID ${pat.uhid} created.`);
      setSelected(pat);
      setMode('find');
      setRegForm(EMPTY_REG);
      setRegErrors({});
      setPathway('walkin');
      setAdmitType('OPD');
      onDataChanged?.();
    } catch (err) {
      if (err.data?.errors) setRegErrors(err.data.errors);
      notify.error('Registration failed', humanizeHospitalError(err));
    } finally {
      setBusy(false);
    }
  };

  const setRegField = (key, value) => {
    setRegForm((f) => ({ ...f, [key]: value }));
    setRegErrors((errs) => {
      if (!errs[key]) return errs;
      const next = { ...errs };
      delete next[key];
      return next;
    });
  };

  const openEncounter = async () => {
    if (!selected?.uhid) {
      notify.warning('Select a patient first');
      return;
    }
    if (!departmentId) {
      notify.warning('Select a department');
      return;
    }
    const type = admitType === 'EMERGENCY' ? 'EMERGENCY' : 'IPD';
    if (!bedId) {
      notify.warning('Select a vacant bed');
      return;
    }
    setBusy(true);
    try {
      await api('/api/encounters', {
        method: 'POST',
        body: JSON.stringify({
          uhid: selected.uhid,
          encounter_type: type,
          bed_id: bedId || undefined,
          doctor_id: null,
          department_id: departmentId,
          specialty_id: specialtyId || null,
        }),
      });
      notify.success(
        type === 'EMERGENCY' ? 'Emergency admission created' : 'IPD admission created',
        'Patient is active on the ward board.'
      );
      setBedId('');
      onDataChanged?.();
      await loadAppointments();
    } catch (err) {
      notify.error('Could not open visit', humanizeHospitalError(err));
    } finally {
      setBusy(false);
    }
  };

  const bookWalkIn = async () => {
    if (!selected?.uhid) {
      notify.warning('Select a patient first');
      return;
    }
    if (!departmentId) {
      notify.warning('Select a department');
      return;
    }
    setBusy(true);
    try {
      await api('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          uhid: selected.uhid,
          doctor_id: walkinDoctorId || null,
          department_id: departmentId,
          specialty_id: specialtyId || null,
          scheduled_at: new Date(nowSlot()).toISOString(),
          duration_min: 15,
          reason: 'Walk-in OPD',
        }),
      });
      const docName = doctors.find((d) => d.id === walkinDoctorId)?.full_name;
      notify.success(
        'Walk-in booked',
        docName
          ? `${selected.full_name} listed for Dr. ${docName}. Use Patient Arrival below.`
          : `${selected.full_name} is on today’s list. Use Patient Arrival for billing and check-in.`
      );
      setWalkinDoctorId('');
      await loadAppointments();
      onDataChanged?.();
    } catch (err) {
      notify.error('Walk-in booking failed', humanizeHospitalError(err));
    } finally {
      setBusy(false);
    }
  };

  const bookAppointment = async (e) => {
    e.preventDefault();
    if (!selected?.uhid) {
      notify.warning('Select a patient first');
      return;
    }
    if (!departmentId) {
      notify.warning('Department is required');
      return;
    }
    setBusy(true);
    try {
      await api('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          uhid: selected.uhid,
          doctor_id: apptForm.doctor_id || null,
          department_id: departmentId,
          specialty_id: specialtyId || null,
          scheduled_at: new Date(apptForm.scheduled_at).toISOString(),
          duration_min: Number(apptForm.duration_min) || 15,
          reason: apptForm.reason || null,
        }),
      });
      notify.success('Appointment booked', `${selected.full_name} scheduled.`);
      setApptForm((f) => ({ ...f, reason: '', scheduled_at: defaultSlot() }));
      await loadAppointments();
      onDataChanged?.();
    } catch (err) {
      notify.error('Booking failed', humanizeHospitalError(err));
    } finally {
      setBusy(false);
    }
  };

  const patchStatus = async (id, status) => {
    try {
      setBusyId(id);
      await api(`/api/appointments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadAppointments();
    } catch (err) {
      notify.error('Update failed', humanizeHospitalError(err));
    } finally {
      setBusyId('');
    }
  };

  const canStartArrival = (a) => {
    if (a.status === 'CHECKED_IN') return false;
    if (['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes(a.status)) return false;
    if (a.encounter_id && a.encounter_visit_status && a.encounter_visit_status !== 'ARRIVING') {
      return false;
    }
    return ['SCHEDULED', 'ARRIVED'].includes(a.status);
  };

  return (
    <div className="front-desk" data-tour="panel-frontdesk">
      <div className="panel-header">
        <h2>Front Desk</h2>
        <p>
          Find or register a patient (manual or ABHA), then book an appointment, open walk-in OPD, or admit
          to IPD — one desk for the full reception flow.
        </p>
      </div>

      <div className="front-desk-grid">
        {/* STEP 1 */}
        <section className="sub-card front-desk-step">
          <div className="front-desk-step-title">
            <span className="front-desk-step-num">1</span>
            <div>
              <h3>Patient</h3>
              <p className="front-desk-hint">Search existing, register new, or scan ABHA</p>
            </div>
          </div>

          {selected ? (
            <div className="front-desk-patient-card">
              <div>
                <strong>{selected.full_name}</strong>
                <div className="front-desk-meta">UHID {selected.uhid}</div>
                <div className="front-desk-meta">
                  {selected.gender || '—'}
                  {selected.phone_number ? ` · ${selected.phone_number}` : ''}
                </div>
                {selected.care_of && (
                  <div className="front-desk-meta">c/o {selected.care_of}</div>
                )}
                {(selected.address_line1 || selected.city) && (
                  <div className="front-desk-meta">
                    {[selected.address_line1, selected.city, selected.pincode]
                      .filter(Boolean)
                      .join(', ')}
                  </div>
                )}
                {(selected.abha_id || selected.abha_number) && (
                  <div className="front-desk-meta">
                    ABHA {selected.abha_id || '—'}
                    {selected.abha_number ? ` · ${selected.abha_number}` : ''}
                  </div>
                )}
              </div>
              <div className="front-desk-patient-actions">
                <button type="button" className="btn btn-secondary" onClick={requestConsent}>
                  Request consent
                </button>
                <button type="button" className="btn btn-secondary" onClick={clearSelection}>
                  Change
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="front-desk-mode-tabs">
                <button
                  type="button"
                  className={mode === 'find' ? 'active' : ''}
                  onClick={() => setMode('find')}
                >
                  Find patient
                </button>
                <button
                  type="button"
                  className={mode === 'register' ? 'active' : ''}
                  onClick={() => setMode('register')}
                >
                  Register new
                </button>
              </div>

              {mode === 'find' && (
                <div>
                  <div className="form-group">
                    <label>Search UHID / name / phone / ABHA</label>
                    <input
                      className="form-input"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Type to filter…"
                      autoFocus
                    />
                  </div>
                  <div className="front-desk-patient-list">
                    {filteredPatients.length === 0 ? (
                      <div className="visit-empty">No match. Register a new patient.</div>
                    ) : (
                      filteredPatients.map((p) => (
                        <button
                          key={p.uhid}
                          type="button"
                          className="front-desk-patient-row"
                          onClick={() => selectPatient(p)}
                        >
                          <strong>{p.full_name}</strong>
                          <span>{p.uhid}</span>
                          <span className="front-desk-meta">{p.phone_number || p.abha_id || '—'}</span>
                        </button>
                      ))
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-full"
                    style={{ marginTop: 10 }}
                    disabled={busy}
                    onClick={() => openAbhaScan('scan')}
                  >
                    Scan ABHA
                  </button>
                </div>
              )}

              {mode === 'register' && (
                <form onSubmit={registerPatient}>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => openAbhaScan('scan')}>
                      Scan ABHA
                    </button>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => openAbhaScan('create')}>
                      Create ABHA
                    </button>
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => openAbhaScan('verify')}>
                      Verify ABHA
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={requestConsent}>
                      Request consent
                    </button>
                  </div>
                  <div className="form-group">
                    <label>Full name</label>
                    <input
                      className={`form-input ${regErrors.full_name ? 'invalid' : ''}`}
                      required
                      value={regForm.full_name}
                      onChange={(e) => setRegField('full_name', e.target.value)}
                    />
                    <FieldError message={regErrors.full_name} />
                  </div>
                  <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                    <div className="form-group">
                      <label>Gender</label>
                      <select
                        className="form-select"
                        value={regForm.gender}
                        onChange={(e) => setRegField('gender', e.target.value)}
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
                        className={`form-input ${regErrors.date_of_birth ? 'invalid' : ''}`}
                        required
                        value={regForm.date_of_birth}
                        onChange={(e) => setRegField('date_of_birth', e.target.value)}
                      />
                      <FieldError message={regErrors.date_of_birth} />
                    </div>
                  </div>
                  <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                    <div className="form-group">
                      <label>Mobile</label>
                      <input
                        className={`form-input ${regErrors.phone_number ? 'invalid' : ''}`}
                        value={regForm.phone_number}
                        onChange={(e) => setRegField('phone_number', e.target.value)}
                        inputMode="numeric"
                        placeholder="10-digit mobile"
                      />
                      <FieldError message={regErrors.phone_number} />
                    </div>
                    <div className="form-group">
                      <label>C/O (care of)</label>
                      <input
                        className={`form-input ${regErrors.care_of ? 'invalid' : ''}`}
                        value={regForm.care_of}
                        onChange={(e) => setRegField('care_of', e.target.value)}
                        placeholder="Guardian / relative"
                      />
                      <FieldError message={regErrors.care_of} />
                    </div>
                  </div>
                  <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                    <div className="form-group">
                      <label>Govt ID type</label>
                      <select
                        className="form-select"
                        value={regForm.govt_id_type}
                        onChange={(e) => setRegField('govt_id_type', e.target.value)}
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
                        className={`form-input ${regErrors.govt_id_number ? 'invalid' : ''}`}
                        value={regForm.govt_id_number}
                        onChange={(e) => setRegField('govt_id_number', e.target.value)}
                        placeholder="ID number"
                      />
                      <FieldError message={regErrors.govt_id_number} />
                    </div>
                  </div>
                  <div className="form-group">
                    <label>Address line 1</label>
                    <input
                      className={`form-input ${regErrors.address_line1 ? 'invalid' : ''}`}
                      value={regForm.address_line1}
                      onChange={(e) => setRegField('address_line1', e.target.value)}
                    />
                    <FieldError message={regErrors.address_line1} />
                  </div>
                  <div className="form-group">
                    <label>Address line 2</label>
                    <input
                      className="form-input"
                      value={regForm.address_line2}
                      onChange={(e) => setRegField('address_line2', e.target.value)}
                    />
                  </div>
                  <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr 1fr' }}>
                    <div className="form-group">
                      <label>City</label>
                      <input
                        className={`form-input ${regErrors.city ? 'invalid' : ''}`}
                        value={regForm.city}
                        onChange={(e) => setRegField('city', e.target.value)}
                      />
                      <FieldError message={regErrors.city} />
                    </div>
                    <div className="form-group">
                      <label>State</label>
                      <input
                        className="form-input"
                        value={regForm.state}
                        onChange={(e) => setRegField('state', e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label>Pincode</label>
                      <input
                        className={`form-input ${regErrors.pincode ? 'invalid' : ''}`}
                        value={regForm.pincode}
                        onChange={(e) => setRegField('pincode', e.target.value)}
                        inputMode="numeric"
                        maxLength={6}
                      />
                      <FieldError message={regErrors.pincode} />
                    </div>
                  </div>
                  <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                    <div className="form-group">
                      <label>ABHA ID</label>
                      <input
                        className={`form-input ${regErrors.abha_id ? 'invalid' : ''}`}
                        placeholder="user@abha"
                        value={regForm.abha_id}
                        onChange={(e) => setRegField('abha_id', e.target.value)}
                      />
                      <FieldError message={regErrors.abha_id} />
                    </div>
                    <div className="form-group">
                      <label>ABHA number</label>
                      <input
                        className={`form-input ${regErrors.abha_number ? 'invalid' : ''}`}
                        placeholder="91-XXXX-XXXX-XXXX"
                        value={regForm.abha_number}
                        onChange={(e) => setRegField('abha_number', e.target.value)}
                      />
                      <FieldError message={regErrors.abha_number} />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-full" disabled={busy}>
                    {busy ? 'Saving…' : 'Save & generate UHID'}
                  </button>
                </form>
              )}
            </>
          )}
        </section>

        {/* STEP 2 */}
        <section className="sub-card front-desk-step">
          <div className="front-desk-step-title">
            <span className="front-desk-step-num">2</span>
            <div>
              <h3>Today&apos;s action</h3>
              <p className="front-desk-hint">Choose pathway for the selected patient</p>
            </div>
          </div>

          {!selected ? (
            <div className="visit-empty">Select or register a patient to continue.</div>
          ) : (
            <>
              {departments.length === 0 && (
                <div className="visit-empty" style={{ marginBottom: 12 }}>
                  Department setup is pending. Ask hospital admin to configure departments in Admin.
                </div>
              )}
              <div className="front-desk-pathway">
                <label className={pathway === 'walkin' ? 'active' : ''}>
                  <input
                    type="radio"
                    name="pathway"
                    checked={pathway === 'walkin'}
                    onChange={() => setPathway('walkin')}
                  />
                  Walk-in OPD
                </label>
                <label className={pathway === 'appointment' ? 'active' : ''}>
                  <input
                    type="radio"
                    name="pathway"
                    checked={pathway === 'appointment'}
                    onChange={() => setPathway('appointment')}
                  />
                  Book appointment
                </label>
                <label className={pathway === 'ipd' ? 'active' : ''}>
                  <input
                    type="radio"
                    name="pathway"
                    checked={pathway === 'ipd'}
                    onChange={() => {
                      setPathway('ipd');
                      setAdmitType('IPD');
                    }}
                  />
                  IPD / Emergency
                </label>
              </div>
              <div className="grid-2col" style={{ gap: 12, gridTemplateColumns: '1fr 1fr' }}>
                <div className="form-group">
                  <label>Department *</label>
                  <select
                    className="form-select"
                    value={departmentId}
                    onChange={(e) => setDepartmentId(e.target.value)}
                    required
                  >
                    <option value="">Select department</option>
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
                  >
                    <option value="">Any specialty</option>
                    {specialties.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {pathway === 'walkin' && (
                <div>
                  <p className="front-desk-hint" style={{ marginBottom: 12 }}>
                    Books a walk-in for today (same list as appointments). Use{' '}
                    <strong>Patient Arrival</strong> below for billing, doctor assignment, and vitals.
                  </p>
                  <div className="form-group">
                    <label>Doctor (optional)</label>
                    <select
                      className="form-select"
                      value={walkinDoctorId}
                      onChange={(e) => setWalkinDoctorId(e.target.value)}
                    >
                      <option value="">— Any / assign later —</option>
                      {doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="btn btn-success btn-full" disabled={busy} onClick={bookWalkIn}>
                    {busy ? 'Booking…' : 'Book walk-in OPD'}
                  </button>
                </div>
              )}

              {pathway === 'appointment' && (
                <form onSubmit={bookAppointment}>
                  <div className="form-group">
                    <label>Doctor</label>
                    <select
                      className="form-select"
                      value={apptForm.doctor_id}
                      onChange={(e) => setApptForm({ ...apptForm, doctor_id: e.target.value })}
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
                      value={apptForm.scheduled_at}
                      onChange={(e) => setApptForm({ ...apptForm, scheduled_at: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Duration (minutes)</label>
                    <input
                      type="number"
                      className="form-input"
                      min="5"
                      value={apptForm.duration_min}
                      onChange={(e) => setApptForm({ ...apptForm, duration_min: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label>Reason / chief complaint</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="e.g. Fever, follow-up BP"
                      value={apptForm.reason}
                      onChange={(e) => setApptForm({ ...apptForm, reason: e.target.value })}
                    />
                  </div>
                  <button type="submit" className="btn btn-full" disabled={busy}>
                    {busy ? 'Booking…' : 'Book appointment'}
                  </button>
                </form>
              )}

              {pathway === 'ipd' && (
                <div>
                  <div className="form-group">
                    <label>Admission type</label>
                    <select
                      className="form-select"
                      value={admitType}
                      onChange={(e) => setAdmitType(e.target.value)}
                    >
                      <option value="IPD">Inpatient (IPD)</option>
                      <option value="EMERGENCY">Emergency</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Ward bed</label>
                    <select
                      className="form-select"
                      required
                      value={bedId}
                      onChange={(e) => setBedId(e.target.value)}
                    >
                      <option value="">— Select vacant bed —</option>
                      {vacantBedGroups.map((g) => (
                        <optgroup key={g.type} label={g.label}>
                          {g.beds.map((b) => (
                            <option key={b.bed_id} value={b.bed_id}>
                              {b.ward_name} — Bed {b.bed_number}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>
                  <button type="button" className="btn btn-success btn-full" disabled={busy} onClick={openEncounter}>
                    {busy ? 'Admitting…' : 'Admit patient'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {/* STEP 3 — day list */}
      <section className="sub-card" style={{ marginTop: 20 }} data-tour="panel-appointments">
        <div className="front-desk-step-title" style={{ marginBottom: 14 }}>
          <span className="front-desk-step-num">3</span>
          <div style={{ flex: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <h3 style={{ margin: 0 }}>Today&apos;s appointments &amp; walk-ins</h3>
              <p className="front-desk-hint">
                Patient Arrival for billing, doctor, and vitals — or cancel
              </p>
            </div>
            <input
              type="date"
              className="form-input"
              style={{ width: 'auto' }}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>

        <div className="table-container">
          <table className="custom-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Patient</th>
                <th>Doctor</th>
                <th>Department</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {appointments.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ color: 'var(--text-muted)' }}>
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
                    {a.department_name || '—'}
                    {a.specialty_name ? (
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{a.specialty_name}</div>
                    ) : null}
                  </td>
                  <td>
                    <span className="badge info">{a.status}</span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {canStartArrival(a) && (
                        <button
                          type="button"
                          className="btn btn-success"
                          style={{ padding: '4px 8px', fontSize: '0.72rem' }}
                          disabled={busyId === a.id}
                          onClick={() => setArrivalAppt(a)}
                        >
                          {a.encounter_visit_status === 'ARRIVING'
                            ? 'Continue arrival'
                            : 'Patient Arrival'}
                        </button>
                      )}
                      {['SCHEDULED', 'ARRIVED'].includes(a.status) &&
                        a.encounter_visit_status !== 'ARRIVING' &&
                        !a.encounter_id && (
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
                      {a.encounter_visit_status === 'ARRIVING' && a.status !== 'CHECKED_IN' && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          Arrival in progress
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <AbhaScanModal
        open={abhaOpen}
        busy={false}
        notify={notify}
        startTab={abhaTab}
        onClose={closeAbhaScan}
        onProfile={applyAbhaProfile}
      />
      <PatientArrivalModal
        open={Boolean(arrivalAppt)}
        appointment={arrivalAppt}
        notify={notify}
        onClose={() => setArrivalAppt(null)}
        onCompleted={async () => {
          setArrivalAppt(null);
          await loadAppointments();
          onDataChanged?.();
        }}
      />
    </div>
  );
}
