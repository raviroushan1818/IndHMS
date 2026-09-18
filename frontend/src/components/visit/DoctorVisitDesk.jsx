import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { AlertBanner, humanizeHospitalError } from '../notify/NotifyContext';
import { PdfViewerModal } from '../pdf/PdfViewer';
import { TransferPatientModal } from './TransferPatientModal';
import { groupVacantBedsByWardType } from '../../layouts/clinicalNav';
import { formatVitalsRecorder } from './vitalsMeta';
import { deriveTemplateFormSpec, emptyRxForm, mergeRxForm } from '../../utils/rxTemplateForm';
import './visit.css';

const EMPTY_VITALS = {
  weight_kg: '',
  temp_c: '',
  pulse_bpm: '',
  bp_systolic: '',
  bp_diastolic: '',
  spo2: '',
};

const SCHEDULE_KEYS = [
  { key: 'morning', label: 'Morning' },
  { key: 'noon', label: 'Noon' },
  { key: 'evening', label: 'Evening' },
  { key: 'night', label: 'Night' },
  { key: 'alternate', label: 'Alternate Day' },
  { key: 'local', label: 'Local Apply' },
];

const TIMING_LABELS = {
  AFTER_MEAL: 'After meal',
  BEFORE_MEAL: 'Before meal',
  WITH_MEAL: 'With meal',
  EMPTY_STOMACH: 'Empty stomach',
};

const DOSAGE_FORMS = [
  { value: 'TABLET', label: 'Tablet', doseUnit: 'tab', route: 'Oral', qtyLabel: 'Nos', defaultDose: '1' },
  { value: 'CAPSULE', label: 'Capsule', doseUnit: 'cap', route: 'Oral', qtyLabel: 'Nos', defaultDose: '1' },
  { value: 'SYRUP', label: 'Syrup', doseUnit: 'ml', route: 'Oral', qtyLabel: 'Bottles', defaultDose: '5' },
  { value: 'SUSPENSION', label: 'Suspension', doseUnit: 'ml', route: 'Oral', qtyLabel: 'Bottles', defaultDose: '5' },
  { value: 'SACHET', label: 'Sachet', doseUnit: 'sachet', route: 'Oral', qtyLabel: 'Sachets', defaultDose: '1' },
  { value: 'DROP', label: 'Drops', doseUnit: 'drops', route: 'Oral', qtyLabel: 'Bottles', defaultDose: '2' },
  { value: 'INJECTION', label: 'Injection', doseUnit: 'ml', route: 'IM/IV', qtyLabel: 'Vials', defaultDose: '1' },
  { value: 'OINTMENT', label: 'Ointment', doseUnit: 'apply', route: 'Topical', qtyLabel: 'Tubes', defaultDose: '1' },
  { value: 'CREAM', label: 'Cream', doseUnit: 'apply', route: 'Topical', qtyLabel: 'Tubes', defaultDose: '1' },
  { value: 'GEL', label: 'Gel', doseUnit: 'apply', route: 'Topical', qtyLabel: 'Tubes', defaultDose: '1' },
  { value: 'INHALER', label: 'Inhaler', doseUnit: 'puff', route: 'Inhalation', qtyLabel: 'Nos', defaultDose: '2' },
  { value: 'POWDER', label: 'Powder', doseUnit: 'g', route: 'Oral', qtyLabel: 'Packs', defaultDose: '1' },
  { value: 'PATCH', label: 'Patch', doseUnit: 'patch', route: 'Transdermal', qtyLabel: 'Nos', defaultDose: '1' },
  { value: 'OTHER', label: 'Other', doseUnit: 'unit', route: 'As directed', qtyLabel: 'Nos', defaultDose: '1' },
];

const DEFAULT_RX_DRAFT = {
  query: '',
  form: 'TABLET',
  dose: '1',
  doseUnit: 'tab',
  route: 'Oral',
  days: 5,
  qty: 1,
  timing: 'AFTER_MEAL',
  instructions: '',
  schedule: {
    morning: true,
    noon: false,
    evening: false,
    night: false,
    alternate: false,
    local: false,
  },
};

function dosageFormMeta(value) {
  return DOSAGE_FORMS.find((f) => f.value === value) || DOSAGE_FORMS[0];
}

function inferDosageForm(name, unit) {
  const n = `${name || ''} ${unit || ''}`.toLowerCase();
  if (/\bsachet/.test(n)) return 'SACHET';
  if (/\bsyrup|\bsyp\b|\bsy\./.test(n)) return 'SYRUP';
  if (/\bsusp|\bsuspension/.test(n)) return 'SUSPENSION';
  if (/\bcapsule|\bcap\b|\bcaps\b/.test(n)) return 'CAPSULE';
  if (/\binjection|\binj\b|\bvial|\bampoule|\bamp\b/.test(n)) return 'INJECTION';
  if (/\bointment|\boint\b/.test(n)) return 'OINTMENT';
  if (/\bcream\b/.test(n)) return 'CREAM';
  if (/\bgel\b/.test(n)) return 'GEL';
  if (/\binhaler|\bpuff\b|\bmdi\b/.test(n)) return 'INHALER';
  if (/\bdrop|\bgtt\b|\beye drop|\bear drop/.test(n)) return 'DROP';
  if (/\bpowder|\bpowd\b/.test(n)) return 'POWDER';
  if (/\bpatch\b/.test(n)) return 'PATCH';
  if (/\btab\b|\btablet|\bmg\b/.test(n)) return 'TABLET';
  if (/\bml\b|\bbottle/.test(n)) return 'SYRUP';
  return 'TABLET';
}

function applyFormToDraft(draft, formValue) {
  const meta = dosageFormMeta(formValue);
  return {
    ...draft,
    form: meta.value,
    doseUnit: meta.doseUnit,
    route: meta.route,
    dose: draft.dose && String(draft.dose).trim() ? draft.dose : meta.defaultDose,
  };
}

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

function scheduleSummary(schedule) {
  if (!schedule || typeof schedule !== 'object') return '';
  return SCHEDULE_KEYS.filter(({ key }) => schedule[key])
    .map(({ label }) => label)
    .join(', ');
}

function hasAnySchedule(schedule) {
  if (!schedule || typeof schedule !== 'object') return false;
  return Object.values(schedule).some(Boolean);
}

function ageFromDob(dob) {
  if (!dob) return '—';
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return '—';
  const years = Math.floor((Date.now() - birth.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
  return `${years}y`;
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
  const [queueFilter, setQueueFilter] = useState('all'); // all | opd | admitted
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
  const [rxDraft, setRxDraft] = useState(() => ({ ...DEFAULT_RX_DRAFT }));
  const [selectedMedicine, setSelectedMedicine] = useState(null);
  const [drugSuggestions, setDrugSuggestions] = useState([]);
  const [prescriptionItems, setPrescriptionItems] = useState([]);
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
  const [lastPrescriptionId, setLastPrescriptionId] = useState('');
  const [rxTemplates, setRxTemplates] = useState([]);
  const [rxTemplateId, setRxTemplateId] = useState(() => {
    try {
      return sessionStorage.getItem('indhms.rxTemplateId') || '';
    } catch {
      return '';
    }
  });
  const [rxForm, setRxForm] = useState(() => emptyRxForm());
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

  const loadQueue = useCallback(async () => {
    try {
      // Show all active OPD + admitted patients (not only "assigned to me")
      const params = new URLSearchParams();
      if (departmentFilter) params.set('department_id', departmentFilter);
      if (specialtyFilter) params.set('specialty_id', specialtyFilter);
      const rows = await api(`/api/visits/queue${params.toString() ? `?${params.toString()}` : ''}`);
      setQueue(Array.isArray(rows) ? rows : []);
    } catch (e) {
      notify.error('Doctor queue unavailable', humanizeHospitalError(e));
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
        setRxForm(mergeRxForm(data.encounter?.rx_form));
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
        const latestRx = (data.prescriptions || [])[0];
        if (latestRx?.items) {
          setPrescriptionItems(
            (Array.isArray(latestRx.items) ? latestRx.items : []).map((it) => ({
              ...it,
              id: it.id || it.drug_id || it.code,
              quantity: it.quantity || it.qty || 1,
              days: it.days != null ? it.days : it.defaultDays != null ? it.defaultDays : '',
              form: it.form || inferDosageForm(it.name, it.unit),
              dose: it.dose || '',
              doseUnit: it.doseUnit || it.unit || '',
              route: it.route || '',
              instructions: it.instructions || '',
              timing: it.timing || 'AFTER_MEAL',
              schedule: it.schedule || {},
            }))
          );
          if (latestRx.id) setLastPrescriptionId(latestRx.id);
        } else {
          setPrescriptionItems([]);
          setLastPrescriptionId('');
        }
        setSelectedMedicine(null);
        setRxDraft({ ...DEFAULT_RX_DRAFT });
        setDrugSuggestions([]);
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
    api('/api/prescription-templates')
      .then((rows) => {
        const list = Array.isArray(rows) ? rows.filter((t) => t.is_active !== false) : [];
        setRxTemplates(list);
        setRxTemplateId((cur) => {
          if (cur && list.some((t) => t.id === cur)) return cur;
          const def = list.find((t) => t.is_default) || list[0];
          return def?.id || '';
        });
      })
      .catch(() => setRxTemplates([]));
  }, [loadQueue]);

  const selectedTemplate = useMemo(
    () => rxTemplates.find((t) => t.id === rxTemplateId) || null,
    [rxTemplates, rxTemplateId]
  );
  const templateFormSpec = useMemo(
    () => deriveTemplateFormSpec(selectedTemplate?.layout),
    [selectedTemplate]
  );

  const setTemplateChoice = (id) => {
    setRxTemplateId(id);
    try {
      sessionStorage.setItem('indhms.rxTemplateId', id || '');
    } catch {
      /* ignore */
    }
  };

  const patchRxForm = (patch) => {
    setRxForm((prev) => ({ ...prev, ...patch }));
  };

  const patchHistory = (key, value) => {
    setRxForm((prev) => ({ ...prev, history: { ...prev.history, [key]: value } }));
  };

  const patchFieldValue = (fieldId, value) => {
    setRxForm((prev) => ({ ...prev, fields: { ...prev.fields, [fieldId]: value } }));
  };

  const prescriptionPdfPath = (prescriptionId) => {
    const q = rxTemplateId ? `?template_id=${encodeURIComponent(rxTemplateId)}` : '';
    return `/api/prescriptions/${prescriptionId}/pdf${q}`;
  };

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
    if (!rxDraft.query.trim()) {
      setDrugSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/drugs/suggest?q=${encodeURIComponent(rxDraft.query)}`)
        .then(setDrugSuggestions)
        .catch(() => setDrugSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [rxDraft.query]);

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
  const visibleQueue = useMemo(() => {
    if (queueFilter === 'opd') return opdQueue;
    if (queueFilter === 'admitted') return admittedQueue;
    return queue;
  }, [queueFilter, opdQueue, admittedQueue, queue]);
  const waitingCount = useMemo(
    () => opdQueue.filter((q) => q.visit_status === 'WAITING').length,
    [opdQueue]
  );

  const saveDraft = async () => {
    if (!selectedId) return;
    try {
      setBusy(true);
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
          follow_up_at: followUpAt || null,
          complaints,
          diagnoses,
          items: prescriptionItems,
          rx_form: rxForm,
          template_id: rxTemplateId || undefined,
        }),
      });
      setVisit({
        ...data,
        vitals: savedVitals || data.vitals,
      });
      const latestRx = (data.prescriptions || [])[0];
      if (latestRx?.id) setLastPrescriptionId(latestRx.id);
      notify.success(
        'Visit draft saved',
        savedVitals?.recorded_by_name
          ? `Draft saved. Vitals attributed to ${savedVitals.recorded_by_name}.`
          : 'Complaints, diagnosis, notes, and medicines stored.'
      );
    } catch (e) {
      notify.error('Save failed', humanizeHospitalError(e));
    } finally {
      setBusy(false);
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

  const selectMedicine = (drug) => {
    if (!drug) return;
    const form = inferDosageForm(drug.name, drug.unit);
    const meta = dosageFormMeta(form);
    setSelectedMedicine(drug);
    setRxDraft((d) =>
      applyFormToDraft(
        {
          ...d,
          query: drug.name || '',
          days: Number(drug.defaultDays) > 0 ? Number(drug.defaultDays) : d.days || 5,
          qty: Number(d.qty) || 1,
          dose: meta.defaultDose,
        },
        form
      )
    );
    setDrugSuggestions([]);
  };

  const selectCustomMedicine = () => {
    const name = rxDraft.query.trim();
    if (!name) return;
    const exact = drugSuggestions.find(
      (d) =>
        String(d.name || '').toLowerCase() === name.toLowerCase() ||
        String(d.generic || '').toLowerCase() === name.toLowerCase()
    );
    if (exact) {
      selectMedicine(exact);
      return;
    }
    selectMedicine({
      id: `custom:${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`}`,
      name,
      generic: name,
      custom: true,
      source: 'custom',
    });
  };

  const clearSelectedMedicine = () => {
    setSelectedMedicine(null);
    setRxDraft({ ...DEFAULT_RX_DRAFT });
    setDrugSuggestions([]);
  };

  const setDosageForm = (formValue) => {
    setRxDraft((d) => {
      const next = applyFormToDraft(d, formValue);
      const meta = dosageFormMeta(formValue);
      return { ...next, dose: meta.defaultDose };
    });
  };

  const addMedicineToPrescription = () => {
    if (!selectedMedicine) return;
    if (!hasAnySchedule(rxDraft.schedule)) {
      notify.error('Choose timing', 'Select at least one schedule (Morning, Noon, etc.).');
      return;
    }
    const days = Math.max(1, parseInt(rxDraft.days, 10) || 1);
    const dose = String(rxDraft.dose || '').trim();
    if (!dose) {
      notify.error('Enter dose', 'Specify how much to take each time (e.g. 1 tab, 5 ml).');
      return;
    }
    const schedule = { ...rxDraft.schedule };
    const formMeta = dosageFormMeta(rxDraft.form);
    const drug = selectedMedicine;
    setPrescriptionItems((prev) => [
      ...prev.filter((x) => x.id !== drug.id),
      {
        ...drug,
        form: formMeta.value,
        formLabel: formMeta.label,
        dose,
        doseUnit: rxDraft.doseUnit || formMeta.doseUnit,
        route: rxDraft.route || formMeta.route,
        days,
        defaultDays: days,
        quantity: Number(rxDraft.qty) || 1,
        unit: formMeta.qtyLabel,
        timing: rxDraft.timing,
        schedule,
        instructions: String(rxDraft.instructions || '').trim(),
        frequency:
          Object.entries(schedule)
            .filter(([, on]) => on)
            .map(([k]) => k)
            .join(',') || drug.frequency,
      },
    ]);
    setSelectedMedicine(null);
    setRxDraft({ ...DEFAULT_RX_DRAFT });
    setDrugSuggestions([]);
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
        'Diet prescribed',
        order.synced_to_ward
          ? 'Saved and synced to the ward care chart / kitchen plan.'
          : 'Saved with this visit — included on the prescription PDF.'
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
    const formFilled =
      Object.values(rxForm.history || {}).some((v) => String(v || '').trim()) ||
      Object.keys(rxForm.general_exam || {}).length > 0 ||
      Object.values(rxForm.systemic || {}).some((v) => String(v || '').trim()) ||
      String(rxForm.local_findings || '').trim() ||
      Object.keys(rxForm.fields || {}).length > 0 ||
      Object.values(rxForm.diagram_notes || {}).some((v) => String(v || '').trim());
    const hasClinical =
      prescriptionItems.length ||
      services.length ||
      labOrders.length ||
      clinicalNotes.trim() ||
      complaints.length ||
      diagnoses.length ||
      formFilled;
    if (!hasClinical) {
      notify.warning(
        'Add clinical content',
        'Enter complaints, diagnosis, template fields, notes, medicines, services, or investigations before completing.'
      );
      return;
    }
    try {
      setBusy(true);
      const res = await api(`/api/visits/${selectedId}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          clinical_notes: clinicalNotes,
          chief_complaint: complaints.map((c) => c.text || c.name).join('; '),
          complaints,
          diagnoses,
          items: prescriptionItems.length ? prescriptionItems : undefined,
          follow_up_at: followUpAt || null,
          vitals: vitalsEnabled ? vitals : undefined,
          template_id: rxTemplateId || undefined,
          rx_form: rxForm,
          uhid: patient?.uhid,
        }),
      });
      if (res.prescriptionId) setLastPrescriptionId(res.prescriptionId);
      setVisit(res.visit);
      notify.success(res.message || 'Visit completed');
      await loadQueue();
      onVisitCompleted?.();
      if (res.prescriptionId) {
        setPdf({
          open: true,
          path: prescriptionPdfPath(res.prescriptionId),
          title: 'Prescription',
          filename: `prescription-${patient?.uhid || 'prescription'}.pdf`,
        });
      }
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
            OPD queue plus admitted ward patients — vitals, diagnosis, prescription, diet, and ward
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
          <div className="visit-queue-filters">
            {[
              { id: 'all', label: 'All' },
              { id: 'opd', label: 'OPD' },
              { id: 'admitted', label: 'Admitted' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`visit-filter-btn ${queueFilter === f.id ? 'on' : ''}`}
                onClick={() => setQueueFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="visit-queue-filters" style={{ gap: 8, marginTop: 8 }}>
            <select className="form-select" value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)}>
              <option value="">All departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select className="form-select" value={specialtyFilter} onChange={(e) => setSpecialtyFilter(e.target.value)}>
              <option value="">All specialties</option>
              {specialties.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="visit-queue-list">
            {visibleQueue.length === 0 && (
              <div className="visit-empty">
                {queueFilter === 'admitted'
                  ? 'No admitted patients assigned. Admit from Front Desk or ask admin to assign you as primary doctor.'
                  : queueFilter === 'opd'
                    ? 'No OPD patients waiting. Check-in from Front Desk.'
                    : 'No patients in queue. OPD check-ins and IPD admissions appear here.'}
              </div>
            )}
            {queueFilter === 'all' && opdQueue.length > 0 && (
              <div className="visit-queue-section-label">Today&apos;s OPD / Emergency</div>
            )}
            {(queueFilter === 'all' ? opdQueue : queueFilter === 'opd' ? opdQueue : []).map((q) => (
              <button
                key={q.id}
                type="button"
                className={`visit-queue-item ${selectedId === q.id ? 'active' : ''}`}
                onClick={() => setSelectedId(q.id)}
              >
                <div className="visit-queue-name">{q.full_name}</div>
                <div className="visit-queue-meta">
                  {q.uhid} · {ageFromDob(q.date_of_birth)} · {q.gender}
                </div>
                <div className="visit-queue-tags">
                  <span className="visit-type-pill opd">{q.encounter_type}</span>
                  {q.department_name && <span className="visit-type-pill">{q.department_name}</span>}
                  {q.specialty_name && <span className="visit-type-pill">{q.specialty_name}</span>}
                  <span className={statusClass(q.visit_status)}>{q.visit_status || 'WAITING'}</span>
                </div>
              </button>
            ))}
            {(queueFilter === 'all' || queueFilter === 'admitted') && admittedQueue.length > 0 && (
              <div className="visit-queue-section-label">Admitted / assigned</div>
            )}
            {(queueFilter === 'all' || queueFilter === 'admitted' ? admittedQueue : []).map((q) => (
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
                <div className="visit-queue-tags">
                  <span className="visit-type-pill ipd">{q.encounter_type}</span>
                  {q.department_name && <span className="visit-type-pill">{q.department_name}</span>}
                  {q.specialty_name && <span className="visit-type-pill">{q.specialty_name}</span>}
                  {!q.primary_doctor_id && <span className="visit-type-pill unassigned">Unassigned</span>}
                  <span className={statusClass(q.visit_status)}>{q.visit_status || 'ON WARD'}</span>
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
                  {rxTemplates.length > 0 && (
                    <label className="visit-rx-template">
                      <span>Rx template</span>
                      <select
                        className="form-select"
                        value={rxTemplateId}
                        onChange={(e) => setTemplateChoice(e.target.value)}
                      >
                        {rxTemplates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.is_default ? ' (default)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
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

              {templateFormSpec.hasAny && (
                <section className="visit-section rx-template-form">
                  <h3>
                    Template clinical fields{' '}
                    <span className="muted">
                      ({selectedTemplate?.name || 'Rx template'} — prints on prescription)
                    </span>
                  </h3>

                  {templateFormSpec.generalExam && (
                    <div className="rx-form-block">
                      <div className="rx-form-block-title">{templateFormSpec.generalExam.label}</div>
                      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                        {templateFormSpec.generalExam.items.map((item) => (
                          <label key={item} className="row" style={{ gap: 6 }}>
                            <input
                              type="checkbox"
                              checked={rxForm.general_exam?.[item] === true}
                              onChange={(e) =>
                                patchRxForm({
                                  general_exam: {
                                    ...rxForm.general_exam,
                                    [item]: e.target.checked,
                                  },
                                })
                              }
                            />
                            {item}
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {templateFormSpec.history.length > 0 && (
                    <div className="rx-form-block">
                      <div className="rx-form-block-title">Clinical history</div>
                      <div className="rx-form-grid">
                        {templateFormSpec.history.map((h) => (
                          <label key={h.key} className="stack" style={{ gap: 4 }}>
                            <span>{h.label}</span>
                            <textarea
                              className="form-input"
                              rows={2}
                              value={rxForm.history?.[h.key] || ''}
                              onChange={(e) => patchHistory(h.key, e.target.value)}
                              placeholder="Enter to print on Rx (leave blank for ruled lines)"
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {templateFormSpec.systemic && (
                    <div className="rx-form-block">
                      <div className="rx-form-block-title">{templateFormSpec.systemic.label}</div>
                      <div className="rx-form-grid">
                        {templateFormSpec.systemic.systems.map((sys) => (
                          <label key={sys} className="stack" style={{ gap: 4 }}>
                            <span>{sys}</span>
                            <input
                              className="form-input"
                              value={rxForm.systemic?.[sys] || ''}
                              onChange={(e) =>
                                patchRxForm({
                                  systemic: { ...rxForm.systemic, [sys]: e.target.value },
                                })
                              }
                              placeholder="e.g. NAD / S1S2 normal"
                            />
                          </label>
                        ))}
                      </div>
                      {templateFormSpec.systemic.showLocal && (
                        <label className="stack" style={{ gap: 4, marginTop: 8 }}>
                          <span>{templateFormSpec.systemic.localLabel}</span>
                          <textarea
                            className="form-input"
                            rows={2}
                            value={rxForm.local_findings || ''}
                            onChange={(e) => patchRxForm({ local_findings: e.target.value })}
                          />
                        </label>
                      )}
                    </div>
                  )}

                  {templateFormSpec.customSections.map((sec) => (
                    <div key={sec.id} className="rx-form-block">
                      <div className="rx-form-block-title">{sec.label}</div>
                      <div className={sec.columns === 2 ? 'rx-form-grid' : 'stack'} style={{ gap: 8 }}>
                        {sec.fields.map((f) =>
                          f.kind === 'checkbox' ? (
                            <label key={f.id} className="row" style={{ gap: 6 }}>
                              <input
                                type="checkbox"
                                checked={rxForm.fields?.[f.id] === true}
                                onChange={(e) => patchFieldValue(f.id, e.target.checked)}
                              />
                              {f.label}
                              {f.required ? ' *' : ''}
                            </label>
                          ) : f.kind === 'lines' ? (
                            <label key={f.id} className="stack" style={{ gap: 4 }}>
                              <span>
                                {f.label}
                                {f.required ? ' *' : ''}
                              </span>
                              <textarea
                                className="form-input"
                                rows={Math.min(4, Math.max(2, Number(f.lines) || 2))}
                                value={rxForm.fields?.[f.id] || ''}
                                onChange={(e) => patchFieldValue(f.id, e.target.value)}
                              />
                            </label>
                          ) : (
                            <label key={f.id} className="stack" style={{ gap: 4 }}>
                              <span>
                                {f.label}
                                {f.required ? ' *' : ''}
                              </span>
                              <input
                                className="form-input"
                                value={rxForm.fields?.[f.id] || ''}
                                onChange={(e) => patchFieldValue(f.id, e.target.value)}
                              />
                            </label>
                          )
                        )}
                      </div>
                    </div>
                  ))}

                  {templateFormSpec.extras.map((ex, i) => (
                    <div key={`ex-${i}`} className="rx-form-block">
                      <div className="rx-form-block-title">Extra — {ex.sectionLabel}</div>
                      <div className="stack" style={{ gap: 8 }}>
                        {ex.fields.map((f) =>
                          f.kind === 'checkbox' ? (
                            <label key={f.id} className="row" style={{ gap: 6 }}>
                              <input
                                type="checkbox"
                                checked={rxForm.fields?.[f.id] === true}
                                onChange={(e) => patchFieldValue(f.id, e.target.checked)}
                              />
                              {f.label}
                            </label>
                          ) : f.kind === 'lines' ? (
                            <label key={f.id} className="stack" style={{ gap: 4 }}>
                              <span>{f.label}</span>
                              <textarea
                                className="form-input"
                                rows={2}
                                value={rxForm.fields?.[f.id] || ''}
                                onChange={(e) => patchFieldValue(f.id, e.target.value)}
                              />
                            </label>
                          ) : (
                            <label key={f.id} className="stack" style={{ gap: 4 }}>
                              <span>{f.label}</span>
                              <input
                                className="form-input"
                                value={rxForm.fields?.[f.id] || ''}
                                onChange={(e) => patchFieldValue(f.id, e.target.value)}
                              />
                            </label>
                          )
                        )}
                      </div>
                    </div>
                  ))}

                  {templateFormSpec.diagrams.map((d) => (
                    <div key={d.id} className="rx-form-block">
                      <div className="rx-form-block-title">{d.label} notes</div>
                      {d.caption ? <p className="muted" style={{ margin: '0 0 6px' }}>{d.caption}</p> : null}
                      <textarea
                        className="form-input"
                        rows={2}
                        value={rxForm.diagram_notes?.[d.id] || ''}
                        onChange={(e) =>
                          patchRxForm({
                            diagram_notes: { ...rxForm.diagram_notes, [d.id]: e.target.value },
                          })
                        }
                        placeholder="Findings / notes for diagram on Rx"
                      />
                    </div>
                  ))}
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
                <textarea
                  className="form-textarea"
                  rows={3}
                  value={clinicalNotes}
                  onChange={(e) => setClinicalNotes(e.target.value)}
                  placeholder="Examination findings, advice, counselling notes"
                />
                <div className="form-group" style={{ marginTop: 12, marginBottom: 0 }}>
                  <label>Follow-up date</label>
                  <input
                    type="date"
                    className="form-input"
                    value={followUpAt}
                    onChange={(e) => setFollowUpAt(e.target.value)}
                  />
                </div>
              </section>

              <section className="visit-section" style={{ position: 'relative' }}>
                <h3>Medicines (prescription)</h3>
                <div className="rx-composer-stack">
                  <div className="rx-search-row">
                    <input
                      className="form-input"
                      placeholder="Search in-house medicine or type a custom name…"
                      value={rxDraft.query}
                      onChange={(e) => {
                        setRxDraft({ ...rxDraft, query: e.target.value });
                        if (selectedMedicine && e.target.value !== selectedMedicine.name) {
                          setSelectedMedicine(null);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && rxDraft.query.trim()) {
                          e.preventDefault();
                          selectCustomMedicine();
                        }
                      }}
                    />
                  </div>
                  {drugSuggestions.length > 0 && !selectedMedicine && (
                    <ul className="suggestions-list rx-suggest-list">
                      {drugSuggestions.map((d) => (
                        <li
                          key={d.id}
                          className="suggestion-item"
                          onClick={() => selectMedicine(d)}
                        >
                          <strong>{d.name}</strong> ({d.generic})
                        </li>
                      ))}
                    </ul>
                  )}
                  {rxDraft.query.trim() && !selectedMedicine ? (
                    <button
                      type="button"
                      className="rx-custom-link"
                      onClick={selectCustomMedicine}
                    >
                      Use custom medicine: “{rxDraft.query.trim()}”
                    </button>
                  ) : null}

                  {selectedMedicine ? (
                    <div className="rx-selected">
                      <div>
                        <span className="rx-selected-label">Selected</span>
                        <strong>{selectedMedicine.name}</strong>
                        {selectedMedicine.custom || String(selectedMedicine.id || '').startsWith('custom:') ? (
                          <span className="rx-badge-custom">Custom</span>
                        ) : selectedMedicine.generic &&
                          selectedMedicine.generic !== selectedMedicine.name ? (
                          <span className="rx-selected-meta">({selectedMedicine.generic})</span>
                        ) : null}
                      </div>
                      <button type="button" className="btn btn-ghost rx-clear-btn" onClick={clearSelectedMedicine}>
                        Clear
                      </button>
                    </div>
                  ) : (
                    <p className="rx-hint">
                      Select a medicine, choose form (tablet / syrup / sachet…), dose, days, and schedule — then add.
                    </p>
                  )}

                  <div className="rx-details-grid">
                    <label className="rx-field">
                      <span>Form</span>
                      <select
                        className="form-select"
                        value={rxDraft.form}
                        onChange={(e) => setDosageForm(e.target.value)}
                      >
                        {DOSAGE_FORMS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="rx-field">
                      <span>Dose</span>
                      <div className="rx-dose-combo">
                        <input
                          className="form-input"
                          type="text"
                          inputMode="decimal"
                          placeholder={dosageFormMeta(rxDraft.form).defaultDose}
                          value={rxDraft.dose}
                          onChange={(e) => setRxDraft({ ...rxDraft, dose: e.target.value })}
                        />
                        <select
                          className="form-select"
                          value={rxDraft.doseUnit}
                          onChange={(e) => setRxDraft({ ...rxDraft, doseUnit: e.target.value })}
                          title="Dose unit"
                        >
                          {[
                            dosageFormMeta(rxDraft.form).doseUnit,
                            'tab',
                            'cap',
                            'ml',
                            'sachet',
                            'drops',
                            'puff',
                            'g',
                            'mg',
                            'apply',
                            'unit',
                          ]
                            .filter((u, i, arr) => arr.indexOf(u) === i)
                            .map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                        </select>
                      </div>
                    </label>
                    <label className="rx-field">
                      <span>Days</span>
                      <input
                        className="form-input"
                        type="number"
                        min="1"
                        max="365"
                        value={rxDraft.days}
                        onChange={(e) => setRxDraft({ ...rxDraft, days: e.target.value })}
                      />
                    </label>
                    <label className="rx-field">
                      <span>Dispense qty</span>
                      <input
                        className="form-input"
                        type="number"
                        min="1"
                        value={rxDraft.qty}
                        onChange={(e) => setRxDraft({ ...rxDraft, qty: e.target.value })}
                        title={`Quantity to dispense (${dosageFormMeta(rxDraft.form).qtyLabel})`}
                      />
                    </label>
                    <label className="rx-field">
                      <span>Route</span>
                      <select
                        className="form-select"
                        value={rxDraft.route}
                        onChange={(e) => setRxDraft({ ...rxDraft, route: e.target.value })}
                      >
                        {['Oral', 'Topical', 'IM/IV', 'Inhalation', 'Transdermal', 'Sublingual', 'Rectal', 'As directed']
                          .concat(rxDraft.route && !['Oral', 'Topical', 'IM/IV', 'Inhalation', 'Transdermal', 'Sublingual', 'Rectal', 'As directed'].includes(rxDraft.route) ? [rxDraft.route] : [])
                          .map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="rx-field">
                      <span>Meal timing</span>
                      <select
                        className="form-select"
                        value={rxDraft.timing}
                        onChange={(e) => setRxDraft({ ...rxDraft, timing: e.target.value })}
                      >
                        <option value="AFTER_MEAL">After Meal</option>
                        <option value="BEFORE_MEAL">Before Meal</option>
                        <option value="WITH_MEAL">With Meal</option>
                        <option value="EMPTY_STOMACH">Empty Stomach</option>
                      </select>
                    </label>
                  </div>

                  <div className="schedule-toggles">
                    {SCHEDULE_KEYS.map(({ key, label }) => (
                      <button
                        key={key}
                        type="button"
                        className={`schedule-btn ${rxDraft.schedule[key] ? 'on' : ''}`}
                        onClick={() =>
                          setRxDraft({
                            ...rxDraft,
                            schedule: { ...rxDraft.schedule, [key]: !rxDraft.schedule[key] },
                          })
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <label className="rx-field">
                    <span>Special instructions (optional)</span>
                    <input
                      className="form-input"
                      placeholder="e.g. shake well, take with water, apply thin layer…"
                      value={rxDraft.instructions}
                      onChange={(e) => setRxDraft({ ...rxDraft, instructions: e.target.value })}
                    />
                  </label>

                  <button
                    type="button"
                    className="btn btn-primary rx-add-btn"
                    disabled={!selectedMedicine || !hasAnySchedule(rxDraft.schedule)}
                    onClick={addMedicineToPrescription}
                  >
                    Add to prescription
                  </button>
                </div>

                <div className="rx-list">
                  {prescriptionItems.length === 0 ? (
                    <div className="visit-empty">No medicines added yet</div>
                  ) : (
                    prescriptionItems.map((item) => {
                      const sched = scheduleSummary(item.schedule);
                      const custom =
                        item.custom || String(item.id || item.source || '').startsWith('custom');
                      const formLabel =
                        item.formLabel || dosageFormMeta(item.form || inferDosageForm(item.name, item.unit)).label;
                      const doseText = [item.dose, item.doseUnit].filter(Boolean).join(' ');
                      return (
                        <div key={item.id} className="rx-row">
                          <div>
                            <div className="rx-row-title">
                              <strong>{item.name}</strong>
                              <span className="rx-badge-form">{formLabel}</span>
                              {custom ? <span className="rx-badge-custom">Custom</span> : null}
                            </div>
                            <div className="visit-queue-meta">
                              {doseText ? `${doseText}` : 'Dose —'}
                              {item.days ? ` · ${item.days} day${Number(item.days) === 1 ? '' : 's'}` : ''}
                              {item.route ? ` · ${item.route}` : ''}
                              {' · '}
                              {TIMING_LABELS[item.timing] || item.timing || 'After meal'}
                              {sched ? ` · ${sched}` : ''}
                              {item.quantity ? ` · Dispense ${item.quantity}` : ''}
                              {item.unit ? ` ${item.unit}` : ''}
                            </div>
                            {item.instructions ? (
                              <div className="rx-row-note">{item.instructions}</div>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            onClick={() =>
                              setPrescriptionItems(prescriptionItems.filter((x) => x.id !== item.id))
                            }
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              <section className="visit-section diet-section" style={{ position: 'relative' }}>
                <h3>Diet advice</h3>
                <p className="rx-hint">
                  {isWardPatient
                    ? 'Prescribe from the hospital diet catalogue. Assignment syncs to the ward care chart for nursing / kitchen.'
                    : 'Prescribe diet advice for this OPD visit — printed on the prescription PDF with medicines.'}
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
                          : 'Linked to this prescription'}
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
                    {isWardPatient ? 'Assign diet to ward' : 'Add diet to prescription'}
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
                    ? 'Save ward visit & Rx'
                    : 'Sign & complete visit'}
                </button>
                {lastPrescriptionId && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() =>
                      setPdf({
                        open: true,
                        path: prescriptionPdfPath(lastPrescriptionId),
                        title: 'Prescription',
                        filename: 'prescription.pdf',
                      })
                    }
                  >
                    View prescription PDF
                  </button>
                )}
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
                {Array.isArray(visit.last_visit.prescriptions) &&
                  visit.last_visit.prescriptions[0]?.items && (
                    <p>
                      <strong>Medicines:</strong>{' '}
                      {(visit.last_visit.prescriptions[0].items || [])
                        .map((i) => {
                          const dose = [i.dose, i.doseUnit].filter(Boolean).join(' ');
                          const days = i.days || i.defaultDays;
                          return [i.name, dose, days ? `${days}d` : ''].filter(Boolean).join(' ');
                        })
                        .filter(Boolean)
                        .slice(0, 5)
                        .join(', ') || '—'}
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
