import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { AlertBanner, humanizeHospitalError } from '../notify/NotifyContext';
import { PdfViewerModal } from '../pdf/PdfViewer';
import { TransferPatientModal } from './TransferPatientModal';
import { groupVacantBedsByWardType } from '../../layouts/clinicalNav';
import { formatVitalsRecorder } from './vitalsMeta';
import { PrescriptionPanel } from '../rx/PrescriptionPanel';
import { VoiceTextarea } from '../voice/MicButton';
import './visit.css';

const EMPTY_VITALS = {
  weight_kg: '',
  temp_c: '',
  pulse_bpm: '',
  bp_systolic: '',
  bp_diastolic: '',
  spo2: '',
};

function customDiagnosisCode(label) {
  const slug = String(label || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `CUSTOM-${slug || 'dx'}-${suffix}`;
}

function isCustomDiagnosis(d) {
  return Boolean(d?.custom) || String(d?.code || '').startsWith('CUSTOM-');
}

function ageFromDob(dob) {
  if (!dob) return '—';
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return '—';
  const years = Math.floor((Date.now() - birth.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
  return `${years}y`;
}

const QUEUE_SORT_KEY = 'indhms.doctorQueue.sort';
const QUEUE_SORTS = [
  { id: 'latest', label: 'Latest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'appointment', label: 'Appointment time' },
  { id: 'token', label: 'Token number' },
  { id: 'status', label: 'In consult first' },
  { id: 'name', label: 'Name (A–Z)' },
];

function readStoredSort() {
  try {
    const v = window.localStorage.getItem(QUEUE_SORT_KEY);
    return QUEUE_SORTS.some((o) => o.id === v) ? v : 'latest';
  } catch {
    return 'latest';
  }
}

/** When the patient joined the queue: check-in / admission, else booking time. */
function arrivalTs(q) {
  const t = new Date(q.admitted_at || q.booked_at || 0).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function tsOrNull(v) {
  if (!v) return null;
  const t = new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

function isSameLocalDay(v, ref = new Date()) {
  if (!v) return false;
  const d = new Date(v);
  return (
    !Number.isNaN(d.getTime()) &&
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

function isTodayEntry(q) {
  return isSameLocalDay(q.admitted_at) || isSameLocalDay(q.appointment_at) || isSameLocalDay(q.booked_at);
}

function formatQueueTime(v) {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  if (isSameLocalDay(d)) return `Today ${time}`;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameLocalDay(d, yesterday)) return `Yesterday ${time}`;
  return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
}

const STATUS_RANK = { IN_CONSULT: 0, WAITING: 1 };

function compareQueue(sortBy) {
  const latest = (a, b) => arrivalTs(b) - arrivalTs(a);
  const nullsLast = (x, y) => {
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return x - y;
  };
  switch (sortBy) {
    case 'oldest':
      return (a, b) => arrivalTs(a) - arrivalTs(b);
    case 'appointment':
      return (a, b) =>
        nullsLast(tsOrNull(a.appointment_at), tsOrNull(b.appointment_at)) ||
        nullsLast(a.token_no ?? null, b.token_no ?? null) ||
        latest(a, b);
    case 'token':
      return (a, b) =>
        nullsLast(a.token_no ?? null, b.token_no ?? null) ||
        nullsLast(tsOrNull(a.appointment_at), tsOrNull(b.appointment_at)) ||
        latest(a, b);
    case 'status':
      return (a, b) =>
        (STATUS_RANK[a.visit_status] ?? 2) - (STATUS_RANK[b.visit_status] ?? 2) || latest(a, b);
    case 'name':
      return (a, b) =>
        String(a.full_name || '').localeCompare(String(b.full_name || ''), 'en', { sensitivity: 'base' }) ||
        latest(a, b);
    default:
      return latest;
  }
}

const STATUS_LABELS = {
  WAITING: 'Waiting',
  IN_CONSULT: 'In consult',
  COMPLETED: 'Completed',
  REFERRED: 'Referred',
  ON_WARD: 'On ward',
};

function statusLabel(status, fallback = 'WAITING') {
  const key = status || fallback;
  return STATUS_LABELS[key] || String(key).replace(/_/g, ' ').toLowerCase().replace(/^./, (m) => m.toUpperCase());
}

/** "Appt 28 Oct, 12:07 am · Checked in 12:09 am" without repeating the date. */
function opdTimeLine(q) {
  if (!q.appointment_at) return q.admitted_at ? `Checked in ${formatQueueTime(q.admitted_at)}` : '';
  const appt = `Appt ${formatQueueTime(q.appointment_at)}`;
  if (!q.admitted_at) return appt;
  const inTime = isSameLocalDay(q.admitted_at, new Date(q.appointment_at))
    ? new Date(q.admitted_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
    : formatQueueTime(q.admitted_at);
  return `${appt} · Checked in ${inTime}`;
}

function statusClass(status) {
  if (status === 'IN_CONSULT') return 'visit-pill consult';
  if (status === 'COMPLETED') return 'visit-pill done';
  return 'visit-pill waiting';
}

export function DoctorVisitDesk({ notify, beds = [], onVisitCompleted, onDataChanged, onReferIssued }) {
  const [queue, setQueue] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [specialties, setSpecialties] = useState([]);
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [specialtyFilter, setSpecialtyFilter] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [queueFilter, setQueueFilter] = useState('all'); // all | today | opd | admitted
  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatus, setQueueStatus] = useState(''); // '' | WAITING | IN_CONSULT | UNASSIGNED
  const [queueSort, setQueueSort] = useState(readStoredSort);
  const [queueUpdatedAt, setQueueUpdatedAt] = useState(null);
  const [queueFiltersOpen, setQueueFiltersOpen] = useState(false);
  const [visit, setVisit] = useState(null);
  const [vitalsEnabled, setVitalsEnabled] = useState(true);
  const [vitals, setVitals] = useState(EMPTY_VITALS);
  const [complaints, setComplaints] = useState([]);
  const [complaintQuery, setComplaintQuery] = useState('');
  const [complaintSuggestions, setComplaintSuggestions] = useState([]);
  const [diagnoses, setDiagnoses] = useState([]);
  const [diagnosisQuery, setDiagnosisQuery] = useState('');
  const [diagnosisSuggestions, setDiagnosisSuggestions] = useState([]);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [followUpAt, setFollowUpAt] = useState('');
  const [serviceDraft, setServiceDraft] = useState({ query: '', sessions: 1, amount: '' });
  const [serviceSuggestions, setServiceSuggestions] = useState([]);
  const [services, setServices] = useState([]);
  const [testQuery, setTestQuery] = useState('');
  const [testSuggestions, setTestSuggestions] = useState([]);
  const [labOrders, setLabOrders] = useState([]);
  const [dietOrder, setDietOrder] = useState(null);
  const [dietQuery, setDietQuery] = useState('');
  const [dietNotes, setDietNotes] = useState('');
  const [dietSuggestions, setDietSuggestions] = useState([]);
  const [selectedDiet, setSelectedDiet] = useState(null);
  const [dupWarning, setDupWarning] = useState(null);
  const [tempTest, setTempTest] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState({ open: false, path: '', title: '', filename: '' });
  const [referrals, setReferrals] = useState([]);
  const [referOpen, setReferOpen] = useState(false);
  const [referBusy, setReferBusy] = useState(false);
  const [hospitalSuggestions, setHospitalSuggestions] = useState([]);
  const [referPrompt, setReferPrompt] = useState(null); // { needs_discharge, referral }
  const [admitReferOpen, setAdmitReferOpen] = useState(false);
  const [admitReferType, setAdmitReferType] = useState('IPD'); // IPD | EMERGENCY
  const [admitReferBusy, setAdmitReferBusy] = useState(false);
  const [admitReferBedId, setAdmitReferBedId] = useState('');
  const [admitReferReason, setAdmitReferReason] = useState('');
  const [transferOpen, setTransferOpen] = useState(false);
  const rxRef = useRef(null);
  const [referForm, setReferForm] = useState({
    destination_hospital: '',
    destination_department: '',
    destination_doctor: '',
    specialty: '',
    urgency: 'ROUTINE',
    reason: '',
    clinical_summary: '',
    advice_given: '',
    contact_phone: '',
  });

  const loadQueue = useCallback(async ({ silent = false } = {}) => {
    try {
      // Show all active OPD + admitted patients (not only "assigned to me")
      const params = new URLSearchParams();
      if (departmentFilter) params.set('department_id', departmentFilter);
      if (specialtyFilter) params.set('specialty_id', specialtyFilter);
      const rows = await api(`/api/visits/queue${params.toString() ? `?${params.toString()}` : ''}`);
      setQueue(Array.isArray(rows) ? rows : []);
      setQueueUpdatedAt(new Date());
    } catch (e) {
      if (!silent) notify.error('Doctor queue unavailable', humanizeHospitalError(e));
    }
  }, [notify, departmentFilter, specialtyFilter]);

  const loadVisit = useCallback(
    async (encounterId) => {
      if (!encounterId) {
        setVisit(null);
        setReferrals([]);
        return;
      }
      try {
        const data = await api(`/api/visits/${encounterId}`);
        setVisit(data);
        setVitalsEnabled(data.vitals_enabled !== false);
        const v = data.vitals || {};
        setVitals({
          weight_kg: v.weight_kg ?? '',
          temp_c: v.temp_c ?? '',
          pulse_bpm: v.pulse_bpm ?? '',
          bp_systolic: v.bp_systolic ?? '',
          bp_diastolic: v.bp_diastolic ?? '',
          spo2: v.spo2 ?? '',
        });
        setComplaints(
          (data.complaints || []).map((c) => ({ code: c.code, text: c.text, name: c.text }))
        );
        setDiagnoses(
          (data.diagnoses || []).map((d) => ({
            code: d.code,
            name: d.label,
            label: d.label,
            custom: String(d.code || '').startsWith('CUSTOM-'),
          }))
        );
        setClinicalNotes(data.encounter?.clinical_notes || '');
        setFollowUpAt(
          data.encounter?.follow_up_at
            ? new Date(data.encounter.follow_up_at).toISOString().slice(0, 10)
            : ''
        );
        setServices(data.services || []);
        setLabOrders(data.lab_orders || []);
        setDietOrder(data.diet_order || null);
        setDietNotes(data.diet_order?.notes || '');
        setDietQuery(data.diet_order?.diet_name || '');
        setSelectedDiet(
          data.diet_order
            ? {
                id: data.diet_order.diet_id,
                name: data.diet_order.diet_name,
                code: data.diet_order.diet_code,
                description: data.diet_order.diet_description,
                source: data.diet_order.source,
              }
            : null
        );
        setDietSuggestions([]);
        try {
          const refRows = await api(`/api/referrals?encounter_id=${encodeURIComponent(encounterId)}`);
          setReferrals(Array.isArray(refRows) ? refRows : []);
        } catch {
          setReferrals([]);
        }
        if (
          data.encounter?.visit_status === 'WAITING' ||
          (data.encounter?.encounter_type === 'IPD' && data.encounter?.visit_status === 'COMPLETED')
        ) {
          await api(`/api/visits/${encounterId}`, {
            method: 'PATCH',
            body: JSON.stringify({ start_consult: true }),
          });
          await loadQueue();
        }
      } catch (e) {
        notify.error('Could not open visit', humanizeHospitalError(e));
      }
    },
    [notify, loadQueue]
  );

  useEffect(() => {
    loadQueue();
    api('/api/visits/settings/clinical')
      .then((s) => setVitalsEnabled(s.vitals_enabled !== false))
      .catch(() => {});
    api('/api/appointments/taxonomy')
      .then((tax) => {
        setDepartments(Array.isArray(tax?.departments) ? tax.departments : []);
        setSpecialties(Array.isArray(tax?.specialties) ? tax.specialties : []);
      })
      .catch(() => {});
  }, [loadQueue]);

  useEffect(() => {
    if (!departmentFilter) return;
    api(`/api/appointments/taxonomy?department_id=${encodeURIComponent(departmentFilter)}`)
      .then((tax) => setSpecialties(Array.isArray(tax?.specialties) ? tax.specialties : []))
      .catch(() => setSpecialties([]));
    if (specialtyFilter) setSpecialtyFilter('');
  }, [departmentFilter]);

  useEffect(() => {
    if (selectedId) loadVisit(selectedId);
  }, [selectedId, loadVisit]);

  useEffect(() => {
    if (!complaintQuery.trim()) {
      setComplaintSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/visits/complaints/suggest?q=${encodeURIComponent(complaintQuery)}`)
        .then(setComplaintSuggestions)
        .catch(() => setComplaintSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [complaintQuery]);

  useEffect(() => {
    if (!diagnosisQuery.trim()) {
      setDiagnosisSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/diagnoses/suggest?q=${encodeURIComponent(diagnosisQuery)}`)
        .then(setDiagnosisSuggestions)
        .catch(() => setDiagnosisSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [diagnosisQuery]);

  useEffect(() => {
    if (!serviceDraft.query.trim()) {
      setServiceSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/visits/services/suggest?q=${encodeURIComponent(serviceDraft.query)}`)
        .then(setServiceSuggestions)
        .catch(() => setServiceSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [serviceDraft.query]);

  useEffect(() => {
    if (!dietQuery.trim() || selectedDiet) {
      setDietSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/diets?q=${encodeURIComponent(dietQuery.trim())}`)
        .then((rows) => setDietSuggestions(Array.isArray(rows) ? rows.slice(0, 12) : []))
        .catch(() => setDietSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [dietQuery, selectedDiet]);

  useEffect(() => {
    if (!referOpen || !referForm.destination_hospital.trim()) {
      setHospitalSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/referrals/suggest/hospitals?q=${encodeURIComponent(referForm.destination_hospital.trim())}`)
        .then((rows) => setHospitalSuggestions(Array.isArray(rows) ? rows : []))
        .catch(() => setHospitalSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [referOpen, referForm.destination_hospital]);

  useEffect(() => {
    if (!testQuery.trim()) {
      setTestSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/tests/suggest?q=${encodeURIComponent(testQuery)}`)
        .then(setTestSuggestions)
        .catch(() => setTestSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [testQuery]);

  const patient = visit?.encounter;
  const isWardPatient =
    patient?.encounter_type === 'IPD' ||
    (patient?.encounter_type === 'EMERGENCY' && Boolean(patient?.bed_number));
  const canReferToIpd = Boolean(patient) && patient.encounter_type !== 'IPD';
  const canReferToEmergency =
    Boolean(patient) &&
    (patient.encounter_type === 'OPD' ||
      (patient.encounter_type === 'EMERGENCY' && !patient.bed_number));
  const vacantBeds = useMemo(
    () => (Array.isArray(beds) ? beds.filter((b) => b.bed_status === 'VACANT') : []),
    [beds]
  );
  const vacantBedGroups = useMemo(() => groupVacantBedsByWardType(beds), [beds]);
  const canTransferBed =
    Boolean(patient) &&
    Boolean(patient.bed_number) &&
    (patient.encounter_type === 'IPD' || patient.encounter_type === 'EMERGENCY');
  const opdQueue = useMemo(
    () => queue.filter((q) => (q.queue_group || 'opd') === 'opd'),
    [queue]
  );
  const admittedQueue = useMemo(
    () => queue.filter((q) => q.queue_group === 'admitted' || q.encounter_type === 'IPD'),
    [queue]
  );
  const todayQueue = useMemo(() => queue.filter(isTodayEntry), [queue]);
  const tabCounts = useMemo(
    () => ({
      all: queue.length,
      today: todayQueue.length,
      opd: opdQueue.length,
      admitted: admittedQueue.length,
    }),
    [queue, todayQueue, opdQueue, admittedQueue]
  );
  const visibleQueue = useMemo(() => {
    let rows =
      queueFilter === 'opd'
        ? opdQueue
        : queueFilter === 'admitted'
          ? admittedQueue
          : queueFilter === 'today'
            ? todayQueue
            : queue;
    if (queueStatus === 'UNASSIGNED') rows = rows.filter((q) => !q.primary_doctor_id);
    else if (queueStatus) rows = rows.filter((q) => (q.visit_status || 'WAITING') === queueStatus);
    const needle = queueSearch.trim().toLowerCase();
    if (needle) {
      rows = rows.filter((q) =>
        [q.full_name, q.uhid, q.phone_number, q.token_no != null ? `#${q.token_no}` : '', q.bed_number]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(needle))
      );
    }
    return [...rows].sort(compareQueue(queueSort));
  }, [queueFilter, queueStatus, queueSearch, queueSort, opdQueue, admittedQueue, todayQueue, queue]);
  const visibleOpd = useMemo(
    () => visibleQueue.filter((q) => (q.queue_group || 'opd') === 'opd'),
    [visibleQueue]
  );
  const visibleAdmitted = useMemo(
    () => visibleQueue.filter((q) => q.queue_group === 'admitted' || q.encounter_type === 'IPD'),
    [visibleQueue]
  );
  const queueRefined = Boolean(queueSearch.trim() || queueStatus);
  const activeFilterCount = [queueStatus, departmentFilter, specialtyFilter].filter(Boolean).length;

  useEffect(() => {
    try {
      window.localStorage.setItem(QUEUE_SORT_KEY, queueSort);
    } catch {
      /* storage unavailable — sort just won't persist */
    }
  }, [queueSort]);

  // Keep the queue fresh so new check-ins / bookings surface without a manual reload.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadQueue({ silent: true });
    }, 30000);
    return () => window.clearInterval(id);
  }, [loadQueue]);
  const waitingCount = useMemo(
    () => opdQueue.filter((q) => q.visit_status === 'WAITING').length,
    [opdQueue]
  );

  const saveDraft = async ({ silent = false } = {}) => {
    if (!selectedId) return;
    try {
      if (!silent) setBusy(true);
      let savedVitals = null;
      if (vitalsEnabled) {
        savedVitals = await api(`/api/visits/${selectedId}/vitals`, {
          method: 'PUT',
          body: JSON.stringify(vitals),
        });
      }
      const data = await api(`/api/visits/${selectedId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          clinical_notes: clinicalNotes,
          chief_complaint: complaints.map((c) => c.text || c.name).join('; '),
          complaints,
          diagnoses,
        }),
      });
      setVisit({
        ...data,
        vitals: savedVitals || data.vitals,
      });
      if (silent) return;
      notify.success(
        'Visit draft saved',
        savedVitals?.recorded_by_name
          ? `Draft saved. Vitals attributed to ${savedVitals.recorded_by_name}.`
          : 'Complaints, diagnosis, and notes stored.'
      );
    } catch (e) {
      if (silent) throw e;
      notify.error('Save failed', humanizeHospitalError(e));
    } finally {
      if (!silent) setBusy(false);
    }
  };

  /** Apply an AI-structured draft (scribe / structure notes) to the visit fields. */
  const applyStructured = (s) => {
    if (Array.isArray(s.complaints) && s.complaints.length) {
      setComplaints((prev) => {
        const have = new Set(prev.map((c) => (c.text || c.name || '').toLowerCase()));
        return [...prev, ...s.complaints.filter((t) => t && !have.has(String(t).toLowerCase())).map((t) => ({ text: t, name: t }))];
      });
    }
    if (Array.isArray(s.diagnoses) && s.diagnoses.length) {
      setDiagnoses((prev) => {
        const have = new Set(prev.map((d) => (d.label || d.name || '').toLowerCase()));
        const add = s.diagnoses
          .filter((d) => d?.label && !have.has(d.label.toLowerCase()))
          .map((d) => {
            const code = d.code && /^[A-Z]\d/.test(d.code) ? d.code : customDiagnosisCode(d.label);
            return { code, name: d.label, label: d.label, custom: code.startsWith('CUSTOM-') };
          });
        return [...prev, ...add];
      });
    }
    if (s.vitals && typeof s.vitals === 'object') {
      setVitals((prev) => {
        const next = { ...prev };
        for (const [k, v] of Object.entries(s.vitals)) {
          if (v != null && v !== '' && (prev[k] === '' || prev[k] == null) && k in prev) next[k] = v;
        }
        return next;
      });
    }
    if (s.clinical_notes) {
      setClinicalNotes((prev) => (prev?.trim() ? prev : s.clinical_notes));
    }
  };

  const addDiagnosisFromCatalogue = (d) => {
    if (!d?.code) return;
    if (!diagnoses.some((x) => x.code === d.code)) {
      setDiagnoses([...diagnoses, { ...d, label: d.name, custom: false }]);
    }
    setDiagnosisQuery('');
    setDiagnosisSuggestions([]);
  };

  const addCustomDiagnosis = (rawText) => {
    const text = String(rawText || diagnosisQuery).trim();
    if (!text) return;
    const exact = diagnosisSuggestions.find(
      (d) => String(d.name || '').toLowerCase() === text.toLowerCase()
    );
    if (exact) {
      addDiagnosisFromCatalogue(exact);
      return;
    }
    if (diagnoses.some((x) => (x.label || x.name || '').toLowerCase() === text.toLowerCase())) {
      setDiagnosisQuery('');
      setDiagnosisSuggestions([]);
      return;
    }
    setDiagnoses([
      ...diagnoses,
      {
        code: customDiagnosisCode(text),
        name: text,
        label: text,
        custom: true,
      },
    ]);
    setDiagnosisQuery('');
    setDiagnosisSuggestions([]);
  };

  const addServiceFromSuggest = async (svc) => {
    if (!selectedId || !svc) return;
    try {
      const res = await api(`/api/visits/${selectedId}/services`, {
        method: 'POST',
        body: JSON.stringify({
          code: svc.code,
          name: svc.name,
          sessions: Number(serviceDraft.sessions) || 1,
          amount: svc.price || 0,
        }),
      });
      setServices((prev) => [...prev, res.service]);
      setServiceDraft({ query: '', sessions: 1, amount: '' });
      setServiceSuggestions([]);
    } catch (e) {
      notify.error('Could not add service', humanizeHospitalError(e));
    }
  };

  const removeService = async (serviceId) => {
    try {
      await api(`/api/visits/${selectedId}/services/${serviceId}`, { method: 'DELETE' });
      setServices((prev) => prev.filter((s) => s.id !== serviceId));
    } catch (e) {
      notify.error('Could not remove service', humanizeHospitalError(e));
    }
  };

  const assignDiet = async () => {
    if (!selectedId) return;
    if (!selectedDiet?.id && !selectedDiet?.custom && !dietQuery.trim()) {
      notify.error('Select a diet', 'Search the catalogue or enter a custom diet name.');
      return;
    }
    try {
      const body =
        selectedDiet?.custom || (!selectedDiet?.id && dietQuery.trim())
          ? {
              custom_name: selectedDiet?.name || dietQuery.trim(),
              source: selectedDiet?.source || 'outside',
              notes: dietNotes,
            }
          : {
              diet_id: selectedDiet?.id,
              notes: dietNotes,
            };
      const order = await api(`/api/visits/${selectedId}/diet`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      setDietOrder(order);
      setSelectedDiet({
        id: order.diet_id,
        name: order.diet_name,
        code: order.diet_code,
        description: order.diet_description,
        source: order.source || order.diet_source,
      });
      setDietQuery(order.diet_name || '');
      setDietSuggestions([]);
      notify.success(
        'Diet saved',
        order.synced_to_ward
          ? 'Saved and synced to the ward care chart / kitchen plan.'
          : 'Saved with this visit.'
      );
    } catch (e) {
      notify.error('Could not assign diet', humanizeHospitalError(e));
    }
  };

  const clearDiet = async () => {
    if (!selectedId) return;
    try {
      const res = await api(`/api/visits/${selectedId}/diet`, { method: 'DELETE' });
      setDietOrder(null);
      setSelectedDiet(null);
      setDietQuery('');
      setDietNotes('');
      setDietSuggestions([]);
      notify.success(
        'Diet cleared',
        res.synced_to_ward ? 'Removed from visit and ward chart.' : 'Removed from this visit.'
      );
    } catch (e) {
      notify.error('Could not clear diet', humanizeHospitalError(e));
    }
  };

  const openReferModal = () => {
    if (!selectedId || !patient) return;
    const dx = diagnoses.map((d) => `${d.code || ''} ${d.name || d.label || ''}`.trim()).filter(Boolean);
    const cc = complaints.map((c) => c.text || c.name).filter(Boolean);
    const summaryParts = [];
    if (patient.chief_complaint) summaryParts.push(`Chief complaint: ${patient.chief_complaint}`);
    if (cc.length) summaryParts.push(`Symptoms: ${cc.join('; ')}`);
    if (dx.length) summaryParts.push(`Diagnosis: ${dx.join('; ')}`);
    if (clinicalNotes) summaryParts.push(`Notes: ${clinicalNotes}`);
    setReferForm({
      destination_hospital: '',
      destination_department: '',
      destination_doctor: '',
      specialty: '',
      urgency: 'ROUTINE',
      reason: '',
      clinical_summary: summaryParts.join('\n'),
      advice_given: '',
      contact_phone: patient.phone_number || '',
    });
    setHospitalSuggestions([]);
    setReferOpen(true);
  };

  const openAdmitReferModal = (type) => {
    if (!selectedId || !patient) return;
    setAdmitReferType(type);
    setAdmitReferBedId('');
    setAdmitReferReason('');
    setAdmitReferOpen(true);
  };

  const submitAdmitRefer = async () => {
    if (!selectedId) return;
    if (!admitReferBedId) {
      notify.error('Select a bed', 'Choose a vacant ward bed for this admission.');
      return;
    }
    try {
      setAdmitReferBusy(true);
      const res = await api(`/api/encounters/${selectedId}/refer-admit`, {
        method: 'POST',
        body: JSON.stringify({
          encounter_type: admitReferType,
          bed_id: admitReferBedId,
          reason: admitReferReason.trim() || undefined,
        }),
      });
      setAdmitReferOpen(false);
      notify.success(
        admitReferType === 'EMERGENCY' ? 'Referred to Emergency' : 'Referred to IPD',
        res.message || res.bed_label || 'Patient admitted to ward.'
      );
      await loadVisit(selectedId);
      await loadQueue();
      onDataChanged?.();
      onVisitCompleted?.();
    } catch (e) {
      notify.error('Could not refer for admission', humanizeHospitalError(e));
    } finally {
      setAdmitReferBusy(false);
    }
  };

  const submitReferral = async () => {
    if (!selectedId) return;
    if (!referForm.destination_hospital.trim() || !referForm.reason.trim()) {
      notify.error('Incomplete referral', 'Destination hospital and reason are required.');
      return;
    }
    try {
      setReferBusy(true);
      const res = await api('/api/referrals', {
        method: 'POST',
        body: JSON.stringify({
          encounter_id: selectedId,
          ...referForm,
          destination_hospital: referForm.destination_hospital.trim(),
          reason: referForm.reason.trim(),
        }),
      });
      setReferOpen(false);
      if (res.referral) {
        setReferrals((prev) => [res.referral, ...prev.filter((r) => r.id !== res.referral.id)]);
      }
      if (res.pdfUrl) {
        setPdf({
          open: true,
          path: res.pdfUrl,
          title: 'Referral letter',
          filename: `referral-${res.referral?.referral_no || 'letter'}.pdf`,
        });
      }
      notify.success('Referral issued', res.message || 'Referral letter ready.');
      if (res.needs_discharge) {
        setReferPrompt({
          needs_discharge: true,
          referral: res.referral,
          encounterId: selectedId,
          uhid: patient?.uhid,
        });
      }
    } catch (e) {
      notify.error('Referral failed', humanizeHospitalError(e));
    } finally {
      setReferBusy(false);
    }
  };

  const cancelReferral = async (referralId) => {
    const reason = window.prompt('Reason for cancelling this referral?');
    if (!reason || !String(reason).trim()) return;
    try {
      const updated = await api(`/api/referrals/${referralId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'CANCELLED', cancel_reason: String(reason).trim() }),
      });
      setReferrals((prev) => prev.map((r) => (r.id === referralId ? { ...r, ...updated } : r)));
      notify.success('Referral cancelled');
    } catch (e) {
      notify.error('Could not cancel referral', humanizeHospitalError(e));
    }
  };

  const executeLabOrder = async (test) => {
    if (!selectedId || !patient) return;
    try {
      await api('/api/lab-orders', {
        method: 'POST',
        body: JSON.stringify({
          encounter_id: selectedId,
          uhid: patient.uhid,
          test_code: test.code,
          test_name: test.name,
        }),
      });
      setLabOrders((prev) => [
        ...prev,
        { test_code: test.code, test_name: test.name, status: 'ORDERED' },
      ]);
      setTestQuery('');
      setTestSuggestions([]);
      setDupWarning(null);
      setTempTest(null);
      notify.success('Investigation ordered');
    } catch (e) {
      notify.error('Lab order failed', humanizeHospitalError(e));
    }
  };

  const handleAddLab = async (test) => {
    if (!patient) return;
    try {
      const dup = await api(
        `/api/lab-orders/check-duplicate?uhid=${encodeURIComponent(patient.uhid)}&test_code=${encodeURIComponent(test.code)}`
      );
      if (dup?.duplicate) {
        setDupWarning({ test_code: test.code, test_name: test.name, order: dup.order });
        setTempTest(test);
        return;
      }
      await executeLabOrder(test);
    } catch {
      await executeLabOrder(test);
    }
  };

  const completeVisit = async () => {
    if (!selectedId) return;
    const hasClinical =
      services.length ||
      labOrders.length ||
      clinicalNotes.trim() ||
      complaints.length ||
      diagnoses.length;
    if (!hasClinical) {
      notify.warning(
        'Add clinical content',
        'Enter complaints, diagnosis, notes, services, or investigations before completing.'
      );
      return;
    }
    try {
      setBusy(true);
      try {
        await rxRef.current?.saveDraft();
      } catch {
        /* Rx draft save errors are shown by the Rx panel */
      }
      const res = await api(`/api/visits/${selectedId}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          clinical_notes: clinicalNotes,
          chief_complaint: complaints.map((c) => c.text || c.name).join('; '),
          complaints,
          diagnoses,
          vitals: vitalsEnabled ? vitals : undefined,
          uhid: patient?.uhid,
        }),
      });
      setVisit(res.visit);
      notify.success(res.message || 'Visit completed');
      await loadQueue();
      onVisitCompleted?.();
    } catch (e) {
      notify.error('Could not complete visit', humanizeHospitalError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="visit-desk" data-tour="panel-doctor">
      <div className="panel-header visit-desk-header">
        <div>
          <h2>Doctor Station</h2>
          <p>
            OPD queue plus admitted ward patients — vitals, diagnosis, diet, and ward
            visit notes.
          </p>
        </div>
      </div>

      <div className="visit-layout">
        <aside className="visit-queue">
          <div className="visit-queue-title">
            Patients
            <span className="badge info">{waitingCount} OPD waiting</span>
            {admittedQueue.length > 0 && (
              <span className="badge warning">{admittedQueue.length} admitted</span>
            )}
          </div>
          <div className="visit-queue-controls">
            <div className="visit-queue-tabs" role="tablist" aria-label="Patient list">
              {[
                { id: 'all', label: 'All' },
                { id: 'today', label: 'Today' },
                { id: 'opd', label: 'OPD' },
                { id: 'admitted', label: 'Admitted' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={queueFilter === f.id}
                  className={`visit-queue-tab ${queueFilter === f.id ? 'on' : ''}`}
                  onClick={() => setQueueFilter(f.id)}
                >
                  <span className="visit-queue-tab-count">{tabCounts[f.id]}</span>
                  <span className="visit-queue-tab-label">{f.label}</span>
                </button>
              ))}
            </div>

            <div className="visit-queue-search-wrap">
              <svg className="visit-queue-search-icon" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                <path d="m20 20-3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                className="visit-queue-search"
                placeholder="Search name, UHID, phone, token"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                aria-label="Search patients"
              />
            </div>

            <div className="visit-queue-toolbar">
              <select
                className="visit-queue-select"
                value={queueSort}
                onChange={(e) => setQueueSort(e.target.value)}
                aria-label="Sort patients"
                title="Sort patients"
              >
                {QUEUE_SORTS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`visit-queue-filter-toggle ${queueFiltersOpen || activeFilterCount ? 'on' : ''}`}
                onClick={() => setQueueFiltersOpen((v) => !v)}
                aria-expanded={queueFiltersOpen}
              >
                Filters
                {activeFilterCount > 0 && <span className="visit-queue-filter-badge">{activeFilterCount}</span>}
                <span className={`visit-queue-chevron ${queueFiltersOpen ? 'open' : ''}`} aria-hidden="true">
                  ▾
                </span>
              </button>
            </div>

            {queueFiltersOpen && (
              <div className="visit-queue-filter-panel">
                <label className="visit-queue-field">
                  <span>Status</span>
                  <select className="visit-queue-select" value={queueStatus} onChange={(e) => setQueueStatus(e.target.value)}>
                    <option value="">All statuses</option>
                    <option value="WAITING">Waiting</option>
                    <option value="IN_CONSULT">In consult</option>
                    <option value="UNASSIGNED">No doctor assigned</option>
                  </select>
                </label>
                <label className="visit-queue-field">
                  <span>Department</span>
                  <select className="visit-queue-select" value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)}>
                    <option value="">All departments</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="visit-queue-field">
                  <span>Specialty</span>
                  <select className="visit-queue-select" value={specialtyFilter} onChange={(e) => setSpecialtyFilter(e.target.value)}>
                    <option value="">All specialties</option>
                    {specialties.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="visit-queue-status-line">
              <span>
                {visibleQueue.length} of {queue.length} patients
                {queueUpdatedAt &&
                  ` · ${queueUpdatedAt.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`}
              </span>
              <span className="visit-queue-actions">
                {(queueRefined || departmentFilter || specialtyFilter) && (
                  <button
                    type="button"
                    className="visit-link-btn"
                    onClick={() => {
                      setQueueSearch('');
                      setQueueStatus('');
                      setDepartmentFilter('');
                      setSpecialtyFilter('');
                    }}
                  >
                    Clear
                  </button>
                )}
                <button type="button" className="visit-link-btn" onClick={() => loadQueue()}>
                  Refresh
                </button>
              </span>
            </div>
          </div>
          <div className="visit-queue-list">
            {visibleQueue.length === 0 && (
              <div className="visit-empty">
                {queueRefined || departmentFilter || specialtyFilter
                  ? 'No patients match these filters.'
                  : queueFilter === 'admitted'
                    ? 'No admitted patients assigned. Admit from Front Desk or ask admin to assign you as primary doctor.'
                    : queueFilter === 'opd'
                      ? 'No OPD patients waiting. Check-in from Front Desk.'
                      : queueFilter === 'today'
                        ? 'No check-ins, appointments or admissions today yet.'
                        : 'No patients in queue. OPD check-ins and IPD admissions appear here.'}
              </div>
            )}
            {queueFilter !== 'admitted' && visibleOpd.length > 0 && (
              <div className="visit-queue-section-label">
                {queueFilter === 'today' ? 'Today’s OPD / Emergency' : 'OPD / Emergency'} ({visibleOpd.length})
              </div>
            )}
            {(queueFilter === 'admitted' ? [] : visibleOpd).map((q) => (
              <button
                key={q.id}
                type="button"
                className={`visit-queue-item ${selectedId === q.id ? 'active' : ''}`}
                onClick={() => setSelectedId(q.id)}
              >
                <div className="visit-queue-row">
                  <div className="visit-queue-name">{q.full_name}</div>
                  {q.token_no != null && <span className="visit-token">#{q.token_no}</span>}
                </div>
                <div className="visit-queue-meta">
                  {q.uhid} · {ageFromDob(q.date_of_birth)} · {q.gender}
                </div>
                <div className="visit-queue-time">{opdTimeLine(q)}</div>
                <div className="visit-queue-tags">
                  <span className="visit-type-pill opd">{q.encounter_type}</span>
                  {q.booking_source === 'ONLINE' && <span className="visit-type-pill online">Online</span>}
                  {q.department_name && <span className="visit-type-pill">{q.department_name}</span>}
                  {q.specialty_name && <span className="visit-type-pill">{q.specialty_name}</span>}
                  <span className={statusClass(q.visit_status)}>{statusLabel(q.visit_status)}</span>
                </div>
              </button>
            ))}
            {queueFilter !== 'opd' && visibleAdmitted.length > 0 && (
              <div className="visit-queue-section-label">
                {queueFilter === 'today' ? 'Admitted today' : 'Admitted / assigned'} ({visibleAdmitted.length})
              </div>
            )}
            {(queueFilter === 'opd' ? [] : visibleAdmitted).map((q) => (
              <button
                key={q.id}
                type="button"
                className={`visit-queue-item admitted ${selectedId === q.id ? 'active' : ''}`}
                onClick={() => setSelectedId(q.id)}
              >
                <div className="visit-queue-name">{q.full_name}</div>
                <div className="visit-queue-meta">
                  {q.uhid} · {ageFromDob(q.date_of_birth)} · {q.gender}
                </div>
                <div className="visit-queue-meta">
                  {[q.ward_name, q.bed_number].filter(Boolean).join(' · ') || 'Ward bed'}
                  {q.doctor_name ? ` · Dr ${q.doctor_name}` : ' · Unassigned'}
                </div>
                {q.admitted_at && <div className="visit-queue-time">Admitted {formatQueueTime(q.admitted_at)}</div>}
                <div className="visit-queue-tags">
                  <span className="visit-type-pill ipd">{q.encounter_type}</span>
                  {q.department_name && <span className="visit-type-pill">{q.department_name}</span>}
                  {q.specialty_name && <span className="visit-type-pill">{q.specialty_name}</span>}
                  {!q.primary_doctor_id && <span className="visit-type-pill unassigned">Unassigned</span>}
                  <span className={statusClass(q.visit_status)}>{statusLabel(q.visit_status, 'ON_WARD')}</span>
                </div>
              </button>
            ))}
          </div>
        </aside>

        <main className="visit-main">
          {!selectedId || !patient ? (
            <div className="visit-empty large">
              Select an OPD patient or an admitted ward patient to start the consultation.
            </div>
          ) : (
            <>
              <div className="visit-patient-bar">
                <div>
                  <strong>{patient.full_name}</strong>
                  <div className="visit-queue-meta">
                    UHID {patient.uhid} · {ageFromDob(patient.date_of_birth)} · {patient.gender}
                    {patient.phone_number ? ` · ${patient.phone_number}` : ''}
                  </div>
                  {(patient.department_name || patient.specialty_name) && (
                    <div className="visit-queue-meta">
                      {patient.department_name || '—'}
                      {patient.specialty_name ? ` · ${patient.specialty_name}` : ''}
                    </div>
                  )}
                  {(patient.ward_name || patient.bed_number) && (
                    <div className="visit-admit-line">
                      <span className="visit-type-pill ipd">{patient.encounter_type}</span>
                      {[patient.ward_name, patient.bed_number].filter(Boolean).join(' · ')}
                      {patient.doctor_name ? ` · Dr ${patient.doctor_name}` : ''}
                      {patient.admitted_at
                        ? ` · Admitted ${new Date(patient.admitted_at).toLocaleString('en-IN', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}`
                        : ''}
                    </div>
                  )}
                </div>
                <div className="visit-patient-bar-actions">
                  <span className={statusClass(patient.visit_status)}>{patient.visit_status}</span>
                </div>
              </div>

              {vitalsEnabled && (
                <section className="visit-section">
                  <h3>
                    Vital signs <span className="muted">(optional)</span>
                  </h3>
                  {formatVitalsRecorder(visit?.vitals) && (
                    <p className="vitals-recorder">{formatVitalsRecorder(visit?.vitals)}</p>
                  )}
                  <div className="vitals-grid">
                    {[
                      ['weight_kg', 'Weight (kg)'],
                      ['temp_c', 'Temp (°C)'],
                      ['pulse_bpm', 'Pulse (bpm)'],
                      ['bp_systolic', 'BP Sys'],
                      ['bp_diastolic', 'BP Dia'],
                      ['spo2', 'SpO2 (%)'],
                    ].map(([key, label]) => (
                      <label key={key} className="vital-field">
                        <span>{label}</span>
                        <input
                          className="form-input"
                          type="number"
                          value={vitals[key]}
                          onChange={(e) => setVitals({ ...vitals, [key]: e.target.value })}
                        />
                      </label>
                    ))}
                  </div>
                </section>
              )}

              <section className="visit-section" style={{ position: 'relative' }}>
                <h3>Complaints</h3>
                <input
                  className="form-input"
                  placeholder="Type or select from suggestions"
                  value={complaintQuery}
                  onChange={(e) => setComplaintQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && complaintQuery.trim()) {
                      e.preventDefault();
                      const text = complaintQuery.trim();
                      if (!complaints.some((c) => (c.text || c.name) === text)) {
                        setComplaints([...complaints, { text, name: text }]);
                      }
                      setComplaintQuery('');
                      setComplaintSuggestions([]);
                    }
                  }}
                />
                {complaintSuggestions.length > 0 && (
                  <ul className="suggestions-list">
                    {complaintSuggestions.map((c) => (
                      <li
                        key={c.code}
                        className="suggestion-item"
                        onClick={() => {
                          if (!complaints.some((x) => x.code === c.code || x.text === c.name)) {
                            setComplaints([...complaints, { code: c.code, text: c.name, name: c.name }]);
                          }
                          setComplaintQuery('');
                          setComplaintSuggestions([]);
                        }}
                      >
                        {c.name}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="chip-row">
                  {complaints.map((c) => (
                    <span key={c.code || c.text} className="badge info chip">
                      {c.text || c.name}
                      <button
                        type="button"
                        onClick={() =>
                          setComplaints(complaints.filter((x) => (x.code || x.text) !== (c.code || c.text)))
                        }
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </section>

              <section className="visit-section" style={{ position: 'relative' }}>
                <h3>Diagnosis (ICD)</h3>
                <input
                  className="form-input"
                  placeholder="Search ICD diagnosis or type a custom diagnosis"
                  value={diagnosisQuery}
                  onChange={(e) => setDiagnosisQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && diagnosisQuery.trim()) {
                      e.preventDefault();
                      addCustomDiagnosis();
                    }
                  }}
                />
                {diagnosisSuggestions.length > 0 && (
                  <ul className="suggestions-list">
                    {diagnosisSuggestions.map((d) => (
                      <li
                        key={d.code}
                        className="suggestion-item"
                        onClick={() => addDiagnosisFromCatalogue(d)}
                      >
                        <strong>{d.code}</strong> — {d.name}
                      </li>
                    ))}
                  </ul>
                )}
                {diagnosisQuery.trim() ? (
                  <button
                    type="button"
                    className="rx-custom-link"
                    onClick={() => addCustomDiagnosis()}
                  >
                    Use custom diagnosis: “{diagnosisQuery.trim()}”
                  </button>
                ) : null}
                <div className="chip-row">
                  {diagnoses.map((d) => (
                    <span
                      key={d.code}
                      className={`badge info chip${isCustomDiagnosis(d) ? ' chip-custom' : ''}`}
                    >
                      {isCustomDiagnosis(d)
                        ? `Custom: ${d.name || d.label}`
                        : `${d.code}: ${d.name || d.label}`}
                      <button
                        type="button"
                        onClick={() => setDiagnoses(diagnoses.filter((x) => x.code !== d.code))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </section>

              <section className="visit-section">
                <h3>Clinical notes</h3>
                <VoiceTextarea
                  rows={4}
                  value={clinicalNotes}
                  onChange={setClinicalNotes}
                  placeholder="Dictate or type the consultation — then use “Structure my notes” in the prescription to fill the case sheet."
                />
              </section>

              <PrescriptionPanel
                ref={rxRef}
                encounterId={selectedId}
                encounter={patient}
                vitals={vitals}
                complaints={complaints}
                diagnoses={diagnoses}
                clinicalNotes={clinicalNotes}
                notify={notify}
                onBeforeSign={() => saveDraft({ silent: true })}
                onApplyStructured={applyStructured}
                onAddDiagnosis={addDiagnosisFromCatalogue}
              />

              <section className="visit-section diet-section" style={{ position: 'relative' }}>
                <h3>Diet advice</h3>
                <p className="rx-hint">
                  {isWardPatient
                    ? 'Choose from the hospital diet catalogue. Assignment syncs to the ward care chart for nursing / kitchen.'
                    : 'Diet advice for this OPD visit — saved with the visit record.'}
                </p>
                {dietOrder && (
                  <div className="diet-current-card">
                    <div>
                      <span className="rx-selected-label">Current plan</span>
                      <strong>{dietOrder.diet_name}</strong>
                      {dietOrder.diet_code ? (
                        <span className="rx-selected-meta">{dietOrder.diet_code}</span>
                      ) : null}
                      {dietOrder.notes ? (
                        <div className="visit-queue-meta">{dietOrder.notes}</div>
                      ) : null}
                      <div className="visit-queue-meta">
                        {isWardPatient || dietOrder.synced_to_ward
                          ? 'Synced with ward diet plan'
                          : 'Linked to this visit'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                      onClick={clearDiet}
                    >
                      Clear
                    </button>
                  </div>
                )}
                <div className="rx-composer-stack">
                  <div className="rx-search-row">
                    <input
                      className="form-input"
                      placeholder="Search diet catalogue (Normal, Soft, Diabetic, NPO…) or type custom…"
                      value={dietQuery}
                      onChange={(e) => {
                        setDietQuery(e.target.value);
                        if (selectedDiet && e.target.value !== selectedDiet.name) {
                          setSelectedDiet(null);
                        }
                      }}
                    />
                  </div>
                  {dietSuggestions.length > 0 && !selectedDiet && (
                    <ul className="suggestions-list rx-suggest-list">
                      {dietSuggestions.map((d) => (
                        <li
                          key={d.id}
                          className="suggestion-item"
                          onClick={() => {
                            setSelectedDiet(d);
                            setDietQuery(d.name);
                            setDietSuggestions([]);
                          }}
                        >
                          <strong>{d.name}</strong>
                          {d.code ? <span className="rx-selected-meta">{d.code}</span> : null}
                          {d.description ? (
                            <div className="visit-queue-meta">{d.description}</div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {dietQuery.trim() && !selectedDiet ? (
                    <button
                      type="button"
                      className="rx-custom-link"
                      onClick={() =>
                        setSelectedDiet({
                          custom: true,
                          name: dietQuery.trim(),
                          source: 'outside',
                        })
                      }
                    >
                      Use custom / home diet: “{dietQuery.trim()}”
                    </button>
                  ) : null}
                  {selectedDiet ? (
                    <div className="rx-selected">
                      <div>
                        <span className="rx-selected-label">Selected diet</span>
                        <strong>{selectedDiet.name}</strong>
                        {selectedDiet.code ? (
                          <span className="rx-selected-meta">{selectedDiet.code}</span>
                        ) : null}
                        {selectedDiet.description ? (
                          <div className="visit-queue-meta">{selectedDiet.description}</div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary rx-clear-btn"
                        onClick={() => {
                          setSelectedDiet(null);
                          setDietQuery('');
                        }}
                      >
                        Change
                      </button>
                    </div>
                  ) : null}
                  <label className="form-field">
                    <span>Special diet instructions (optional)</span>
                    <textarea
                      className="form-input"
                      rows={2}
                      placeholder="e.g. low salt, soft solids only, NPO after midnight…"
                      value={dietNotes}
                      onChange={(e) => setDietNotes(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-primary rx-add-btn"
                    disabled={busy || (!selectedDiet && !dietQuery.trim())}
                    onClick={assignDiet}
                  >
                    {isWardPatient ? 'Assign diet to ward' : 'Add diet to visit'}
                  </button>
                </div>
              </section>

              <section className="visit-section" style={{ position: 'relative' }}>
                <h3>Services</h3>
                <div className="rx-composer">
                  <input
                    className="form-input"
                    placeholder="Search service…"
                    value={serviceDraft.query}
                    onChange={(e) => setServiceDraft({ ...serviceDraft, query: e.target.value })}
                  />
                  <input
                    className="form-input rx-qty"
                    type="number"
                    min="1"
                    title="Sessions"
                    value={serviceDraft.sessions}
                    onChange={(e) => setServiceDraft({ ...serviceDraft, sessions: e.target.value })}
                  />
                </div>
                {serviceSuggestions.length > 0 && (
                  <ul className="suggestions-list">
                    {serviceSuggestions.map((s) => (
                      <li key={s.code} className="suggestion-item" onClick={() => addServiceFromSuggest(s)}>
                        {s.name}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="rx-list">
                  {services.map((s) => (
                    <div key={s.id} className="rx-row">
                      <div>
                        <strong>{s.name}</strong>
                        <div className="visit-queue-meta">{s.sessions} session(s)</div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                        onClick={() => removeService(s.id)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section className="visit-section" style={{ position: 'relative' }}>
                <h3>Investigations</h3>
                {dupWarning && (
                  <AlertBanner
                    tone="warning"
                    title="Same-day duplicate investigation"
                    onClose={() => {
                      setDupWarning(null);
                      setTempTest(null);
                    }}
                  >
                    <div>
                      <strong>
                        {dupWarning.test_name} ({dupWarning.test_code})
                      </strong>{' '}
                      was already ordered today.
                    </div>
                    <div style={{ marginTop: 8, display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-danger"
                        style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                        onClick={() => executeLabOrder(tempTest)}
                      >
                        Order anyway
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                        onClick={() => {
                          setDupWarning(null);
                          setTempTest(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </AlertBanner>
                )}
                <input
                  className="form-input"
                  placeholder="Search lab / radiology test"
                  value={testQuery}
                  onChange={(e) => setTestQuery(e.target.value)}
                />
                {testSuggestions.length > 0 && (
                  <ul className="suggestions-list">
                    {testSuggestions.map((t) => (
                      <li key={t.code} className="suggestion-item" onClick={() => handleAddLab(t)}>
                        {t.name} ({t.code})
                      </li>
                    ))}
                  </ul>
                )}
                <ul className="lab-mini-list">
                  {labOrders.map((o, idx) => (
                    <li key={`${o.test_code}-${idx}`}>
                      {o.test_name} <span className="badge warning">{o.status}</span>
                    </li>
                  ))}
                </ul>
              </section>

              <div className="visit-actions">
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={saveDraft}>
                  Save draft
                </button>
                {canReferToIpd && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => openAdmitReferModal('IPD')}
                  >
                    Refer to IPD
                  </button>
                )}
                {canReferToEmergency && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => openAdmitReferModal('EMERGENCY')}
                  >
                    Refer to Emergency
                  </button>
                )}
                {canTransferBed && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => setTransferOpen(true)}
                  >
                    Transfer bed
                  </button>
                )}
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={openReferModal}>
                  Refer to hospital
                </button>
                <button type="button" className="btn btn-success" disabled={busy} onClick={completeVisit}>
                  {patient?.encounter_type === 'IPD'
                    ? 'Save ward visit'
                    : 'Sign & complete visit'}
                </button>
              </div>

              {referrals.length > 0 && (
                <section className="visit-section referral-list-section">
                  <h3>Referrals</h3>
                  <div className="rx-list">
                    {referrals.map((r) => (
                      <div key={r.id} className="rx-row">
                        <div>
                          <strong>{r.referral_no}</strong>
                          <span className={`badge ${r.status === 'ISSUED' ? 'warning' : 'info'}`}>
                            {r.status}
                          </span>
                          <div className="visit-queue-meta">
                            {r.urgency} · {r.destination_hospital}
                            {r.specialty ? ` · ${r.specialty}` : ''}
                          </div>
                        </div>
                        <div className="referral-row-actions">
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            onClick={() =>
                              setPdf({
                                open: true,
                                path: `/api/referrals/${r.id}/pdf`,
                                title: 'Referral letter',
                                filename: `referral-${r.referral_no}.pdf`,
                              })
                            }
                          >
                            PDF
                          </button>
                          {r.status === 'ISSUED' && (
                            <button
                              type="button"
                              className="btn btn-danger"
                              style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                              onClick={() => cancelReferral(r.id)}
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {referPrompt?.needs_discharge && (
                <AlertBanner
                  tone="warning"
                  title="Referral issued — complete facility exit"
                  onClose={() => setReferPrompt(null)}
                >
                  <p style={{ margin: '0 0 8px' }}>
                    Open Discharge and finalize as <strong>Referred</strong> when billing allows. The
                    ward bed is not released until discharge.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ padding: '6px 12px', fontSize: '0.85rem' }}
                    onClick={() => {
                      onReferIssued?.({
                        encounterId: referPrompt.encounterId,
                        uhid: referPrompt.uhid,
                        referral: referPrompt.referral,
                      });
                      setReferPrompt(null);
                    }}
                  >
                    Go to Discharge (Referred)
                  </button>
                </AlertBanner>
              )}
            </>
          )}
        </main>

        <aside className="visit-sidebar">
          <div className="sub-card">
            <h3>Last visit</h3>
            {!visit?.last_visit ? (
              <div className="visit-empty">No previous visit history found.</div>
            ) : (
              <div className="last-visit-body">
                <div className="visit-queue-meta">
                  {new Date(
                    visit.last_visit.discharged_at || visit.last_visit.admitted_at
                  ).toLocaleString('en-IN')}
                </div>
                {visit.last_visit.chief_complaint && (
                  <p>
                    <strong>Complaints:</strong> {visit.last_visit.chief_complaint}
                  </p>
                )}
                {Array.isArray(visit.last_visit.diagnoses) && visit.last_visit.diagnoses.length > 0 && (
                  <p>
                    <strong>Dx:</strong>{' '}
                    {visit.last_visit.diagnoses.map((d) => d.label || d.code).join(', ')}
                  </p>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>

      {transferOpen && patient && (
        <TransferPatientModal
          open={transferOpen}
          onClose={() => setTransferOpen(false)}
          notify={notify}
          beds={beds}
          encounterId={selectedId}
          patientName={patient.full_name}
          uhid={patient.uhid}
          currentLabel={
            patient.ward_name
              ? `${patient.ward_name} · ${patient.bed_number}`
              : patient.bed_number
          }
          excludeBedId={patient.bed_id}
          onTransferred={async () => {
            setTransferOpen(false);
            await loadVisit(selectedId);
            await loadQueue();
            onDataChanged?.();
          }}
        />
      )}

      {admitReferOpen && (
        <div
          className="referral-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={admitReferType === 'EMERGENCY' ? 'Refer to Emergency' : 'Refer to IPD'}
        >
          <div className="referral-modal">
            <div className="referral-modal-header">
              <div>
                <h3>
                  {admitReferType === 'EMERGENCY' ? 'Refer to Emergency' : 'Refer to IPD'}
                </h3>
                <p>
                  {patient?.full_name} · {patient?.uhid} · currently {patient?.encounter_type}
                  {patient?.bed_number
                    ? ` · bed ${patient.ward_name || ''} ${patient.bed_number}`.trim()
                    : ''}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setAdmitReferOpen(false)}
                disabled={admitReferBusy}
              >
                Close
              </button>
            </div>
            <div className="referral-modal-body">
              <p style={{ margin: '0 0 12px', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
                {admitReferType === 'EMERGENCY'
                  ? 'Moves this visit into Emergency and assigns a bed. The patient stays on the same UHID encounter.'
                  : 'Admits this patient to IPD on a ward bed. Clinical notes and orders on this visit are kept.'}
              </p>
              <label className="form-field">
                <span>Vacant bed *</span>
                <select
                  className="form-input"
                  value={admitReferBedId}
                  onChange={(e) => setAdmitReferBedId(e.target.value)}
                >
                  <option value="">— Select vacant bed —</option>
                  {vacantBedGroups.map((g) => (
                    <optgroup key={g.type} label={g.label}>
                      {g.beds.map((b) => (
                        <option key={b.bed_id} value={b.bed_id}>
                          {b.ward_name} · {b.bed_number}
                          {b.ward_type ? ` (${b.ward_type})` : ''}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                {vacantBeds.length === 0 && (
                  <span className="field-hint" style={{ color: 'var(--danger, #b91c1c)' }}>
                    No vacant beds. Mark a bed clean on Ward Bed Grid, then try again.
                  </span>
                )}
              </label>
              <label className="form-field">
                <span>Reason (optional)</span>
                <textarea
                  className="form-input"
                  rows={2}
                  value={admitReferReason}
                  onChange={(e) => setAdmitReferReason(e.target.value)}
                  placeholder="Why is admission needed?"
                />
              </label>
            </div>
            <div className="referral-modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={admitReferBusy}
                onClick={() => setAdmitReferOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={admitReferBusy || !admitReferBedId}
                onClick={submitAdmitRefer}
              >
                {admitReferBusy
                  ? 'Admitting…'
                  : admitReferType === 'EMERGENCY'
                    ? 'Admit to Emergency'
                    : 'Admit to IPD'}
              </button>
            </div>
          </div>
        </div>
      )}

      {referOpen && (
        <div
          className="referral-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Refer to hospital"
        >
          <div className="referral-modal">
            <div className="referral-modal-header">
              <div>
                <h3>Refer to another hospital</h3>
                <p>
                  {patient?.full_name} · {patient?.uhid} · {patient?.encounter_type}
                  {isWardPatient ? ' · Ward patient — discharge separately as Referred' : ''}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setReferOpen(false)}
                disabled={referBusy}
              >
                Close
              </button>
            </div>
            <div className="referral-modal-body">
              <label className="form-field">
                <span>Destination hospital *</span>
                <input
                  className="form-input"
                  value={referForm.destination_hospital}
                  onChange={(e) =>
                    setReferForm({ ...referForm, destination_hospital: e.target.value })
                  }
                  placeholder="Receiving hospital name"
                />
                {hospitalSuggestions.length > 0 && (
                  <ul className="suggestions-list">
                    {hospitalSuggestions.map((name) => (
                      <li
                        key={name}
                        className="suggestion-item"
                        onClick={() => {
                          setReferForm({ ...referForm, destination_hospital: name });
                          setHospitalSuggestions([]);
                        }}
                      >
                        {name}
                      </li>
                    ))}
                  </ul>
                )}
              </label>
              <div className="referral-form-grid">
                <label className="form-field">
                  <span>Department</span>
                  <input
                    className="form-input"
                    value={referForm.destination_department}
                    onChange={(e) =>
                      setReferForm({ ...referForm, destination_department: e.target.value })
                    }
                    placeholder="e.g. Cardiology"
                  />
                </label>
                <label className="form-field">
                  <span>Specialty</span>
                  <input
                    className="form-input"
                    value={referForm.specialty}
                    onChange={(e) => setReferForm({ ...referForm, specialty: e.target.value })}
                    placeholder="e.g. Interventional cardiology"
                  />
                </label>
                <label className="form-field">
                  <span>Destination doctor</span>
                  <input
                    className="form-input"
                    value={referForm.destination_doctor}
                    onChange={(e) =>
                      setReferForm({ ...referForm, destination_doctor: e.target.value })
                    }
                    placeholder="Optional"
                  />
                </label>
                <label className="form-field">
                  <span>Urgency</span>
                  <select
                    className="form-input"
                    value={referForm.urgency}
                    onChange={(e) => setReferForm({ ...referForm, urgency: e.target.value })}
                  >
                    <option value="ROUTINE">Routine</option>
                    <option value="URGENT">Urgent</option>
                    <option value="EMERGENCY">Emergency</option>
                  </select>
                </label>
              </div>
              <label className="form-field">
                <span>Reason for referral *</span>
                <textarea
                  className="form-input"
                  rows={2}
                  value={referForm.reason}
                  onChange={(e) => setReferForm({ ...referForm, reason: e.target.value })}
                  placeholder="Why is the patient being referred?"
                />
              </label>
              <label className="form-field">
                <span>Clinical summary</span>
                <textarea
                  className="form-input"
                  rows={4}
                  value={referForm.clinical_summary}
                  onChange={(e) => setReferForm({ ...referForm, clinical_summary: e.target.value })}
                />
              </label>
              <label className="form-field">
                <span>Advice / treatment already given</span>
                <textarea
                  className="form-input"
                  rows={2}
                  value={referForm.advice_given}
                  onChange={(e) => setReferForm({ ...referForm, advice_given: e.target.value })}
                />
              </label>
              <label className="form-field">
                <span>Contact phone</span>
                <input
                  className="form-input"
                  value={referForm.contact_phone}
                  onChange={(e) => setReferForm({ ...referForm, contact_phone: e.target.value })}
                />
              </label>
            </div>
            <div className="referral-modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={referBusy}
                onClick={() => setReferOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={referBusy}
                onClick={submitReferral}
              >
                {referBusy ? 'Issuing…' : 'Issue referral letter'}
              </button>
            </div>
          </div>
        </div>
      )}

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
