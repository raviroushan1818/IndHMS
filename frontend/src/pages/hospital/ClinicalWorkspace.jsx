import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, getAccessToken, getTenantId } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { useTour } from '../../components/tour/TourContext';
import {
  useNotify,
  AlertBanner,
  formatINR,
  humanizeHospitalError,
} from '../../components/notify/NotifyContext';
import { DoctorVisitDesk } from '../../components/visit/DoctorVisitDesk';
import { FrontDeskPanel } from '../../components/visit/FrontDeskPanel';
import { MedicalRecordsPanel } from '../../components/visit/MedicalRecordsPanel';
import { LabDeskPanel } from '../../components/visit/LabDeskPanel';
import { NurseVitalsPanel } from '../../components/visit/NurseVitalsPanel';
import { WardBedPanel } from '../../components/visit/WardBedPanel';
import { BillingWorkspacePanel } from '../../components/visit/BillingWorkspacePanel';
import { StorePanel } from '../../components/visit/StorePanel';
import { PdfViewerModal } from '../../components/pdf/PdfViewer';
import { BrandLogo } from '../../components/brand/BrandLogo';
import {
  allowedTabsForRoles,
  defaultHomeForRoles,
  normalizeClinicalTab,
} from '../../layouts/clinicalNav';
import '../../styles/clinical.css';

export function ClinicalWorkspace({ initialTab }) {
  const { user, memberships, tenantId } = useAuth();
  const { registerClinicalTabSetter } = useTour();
  const notify = useNotify();
  const [searchParams, setSearchParams] = useSearchParams();
  const roles = useMemo(() => {
    const r = memberships.filter((m) => m.tenant_id === tenantId).map((m) => m.role);
    if (user?.is_superadmin && !r.length) return ['hospital_admin'];
    return r;
  }, [memberships, tenantId, user]);
  const allowedTabs = useMemo(() => allowedTabsForRoles(roles), [roles]);
  const homeTab = useMemo(
    () => initialTab || defaultHomeForRoles(roles),
    [initialTab, roles]
  );

  const tabFromUrl = normalizeClinicalTab(searchParams.get('tab') || homeTab, homeTab);
  const activeTab = allowedTabs.includes(tabFromUrl)
    ? tabFromUrl
    : homeTab && allowedTabs.includes(homeTab)
      ? homeTab
      : allowedTabs[0] || homeTab;

  const setActiveTab = useCallback(
    (nextTab) => {
      const mapped = normalizeClinicalTab(nextTab, homeTab);
      const target = allowedTabs.includes(mapped)
        ? mapped
        : allowedTabs.includes(homeTab)
          ? homeTab
          : allowedTabs[0];
      if (!target) return;
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', target);
          return next;
        },
        { replace: true }
      );
    },
    [allowedTabs, homeTab, setSearchParams]
  );

  useEffect(() => registerClinicalTabSetter(setActiveTab), [registerClinicalTabSetter, setActiveTab]);

  const urlTab = searchParams.get('tab');
  useEffect(() => {
    if (!allowedTabs.length) return;
    const mapped = normalizeClinicalTab(urlTab || homeTab, homeTab);
    if (!urlTab || !allowedTabs.includes(mapped)) {
      const target = allowedTabs.includes(mapped)
        ? mapped
        : allowedTabs.includes(homeTab)
          ? homeTab
          : allowedTabs[0];
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', target);
          return next;
        },
        { replace: true }
      );
    }
  }, [allowedTabs, urlTab, setSearchParams, homeTab]);

  const [isConnected, setIsConnected] = useState(false);
  const [beds, setBeds] = useState([]);
  const [patients, setPatients] = useState([]);
  const [activeEncounters, setActiveEncounters] = useState([]);

  // Doctor Form State
  const [selectedEnc, setSelectedEnc] = useState('');
  const [complaint, setComplaint] = useState('');
  const [diagnosisQuery, setDiagnosisQuery] = useState('');
  const [diagnosisSuggestions, setDiagnosisSuggestions] = useState([]);
  const [selectedDiagnoses, setSelectedDiagnoses] = useState([]);
  const [drugQuery, setDrugQuery] = useState('');
  const [drugSuggestions, setDrugSuggestions] = useState([]);
  const [prescriptionItems, setPrescriptionItems] = useState([]);
  const [clinicalNotes, setClinicalNotes] = useState('');
  
  // Lab Order State within Doctor station
  const [testQuery, setTestQuery] = useState('');
  const [testSuggestions, setTestSuggestions] = useState([]);
  const [doctorLabOrders, setDoctorLabOrders] = useState([]);
  const [dupWarning, setDupWarning] = useState(null); // { test_code, test_name, order }
  const [tempTestToOrder, setTempTestToOrder] = useState(null);

  // Billing State
  const [billingEncId, setBillingEncId] = useState('');
  const [billDetails, setBillDetails] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [billingMessage, setBillingMessage] = useState({ type: '', text: '' });
  const [billingList, setBillingList] = useState([]);
  const [dischargeReferralNotice, setDischargeReferralNotice] = useState(null);

  // Deep-link from Patient Arrival → Billing tab (?encounter=)
  useEffect(() => {
    const enc = searchParams.get('encounter');
    if (enc && activeTab === 'billing') {
      setBillingEncId(enc);
    }
  }, [searchParams, activeTab]);

  // Pharmacy State
  const [pharmacyQueue, setPharmacyQueue] = useState([]);
  const [pharmacyBusyId, setPharmacyBusyId] = useState('');
  const [lastPrescriptionId, setLastPrescriptionId] = useState('');
  const [pdf, setPdf] = useState({ open: false, path: '', title: '', filename: '' });

  // WebSockets Ref
  const wsRef = useRef(null);

  // Fetch beds, patients, and encounters helper
  const loadInitialData = async () => {
    try {
      const settled = await Promise.allSettled([
        api('/api/beds'),
        api('/api/patients'),
        api('/api/encounters/active'),
      ]);
      const [bRes, pRes, encRes] = settled;
      if (bRes.status === 'fulfilled') setBeds(bRes.value);
      if (pRes.status === 'fulfilled') setPatients(pRes.value);
      if (encRes.status === 'fulfilled') {
        setActiveEncounters(encRes.value.map((e) => ({
          encounter_id: e.id,
          id: e.id,
          uhid: e.uhid,
          patient_name: e.full_name,
          full_name: e.full_name,
          encounter_type: e.encounter_type,
          bed_number: e.bed_number,
        })));
      }
    } catch (e) {
      console.error('Error fetching dashboard states:', e);
    }
  };

  useEffect(() => {
    loadInitialData();
    // Connect WebSockets
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/`;
    
    const connectWS = () => {
      console.log('Connecting to WebSocket:', wsUrl);
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setIsConnected(true);
        console.log('WS Connection established');
      };

      ws.onmessage = (event) => {
        const payload = JSON.parse(event.data);
        console.log('Received WebSocket broadcast event:', payload);
        loadInitialData(); // Reload data when any state changes
        if (payload.event === 'PRESCRIPTION_CREATED' || payload.event === 'PRESCRIPTION_DISPENSED') {
          fetchPharmacyQueue();
        }
      };

      ws.onclose = () => {
        setIsConnected(false);
        console.log('WS Connection closed, retrying in 5s...');
        setTimeout(connectWS, 5000);
      };
    };

    connectWS();

    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const fetchPharmacyQueue = async () => {
    try {
      const data = await api('/api/pharmacy/queue');
      setPharmacyQueue(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed fetching pharmacy queue', err);
      notify.error('Pharmacy queue unavailable', err.message);
    }
  };

  const handlePharmacyDispense = async (prescriptionId) => {
    setPharmacyBusyId(prescriptionId);
    try {
      await api(`/api/pharmacy/${prescriptionId}/dispense`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notify.success('Dispensed', 'Medicines / hospital items issued from pharmacy.');
      fetchPharmacyQueue();
    } catch (err) {
      notify.error('Dispense failed', err.message);
    } finally {
      setPharmacyBusyId('');
    }
  };

  // Run on tab switch to pharmacy
  useEffect(() => {
    if (activeTab === 'pharmacy') {
      fetchPharmacyQueue();
    }
  }, [activeTab]);

  // ================= CLINICAL DECISION SUPPORT & SUGGESTIONS =================

  // Suggest Diagnosis
  useEffect(() => {
    if (diagnosisQuery.trim().length > 1) {
      api(`/api/diagnoses/suggest?q=${encodeURIComponent(diagnosisQuery)}`)
        .then(data => setDiagnosisSuggestions(data))
        .catch(console.error);
    } else {
      setDiagnosisSuggestions([]);
    }
  }, [diagnosisQuery]);

  // Suggest Drugs
  useEffect(() => {
    if (drugQuery.trim().length > 1) {
      api(`/api/drugs/suggest?q=${encodeURIComponent(drugQuery)}`)
        .then(data => setDrugSuggestions(data))
        .catch(console.error);
    } else {
      setDrugSuggestions([]);
    }
  }, [drugQuery]);

  // Suggest Tests
  useEffect(() => {
    if (testQuery.trim().length > 1) {
      api(`/api/tests/suggest?q=${encodeURIComponent(testQuery)}`)
        .then(data => setTestSuggestions(data))
        .catch(console.error);
    } else {
      setTestSuggestions([]);
    }
  }, [testQuery]);

  // Add Lab Test (With SAME-DAY DUPLICATE WARNING check)
  const handleAddLabTestRequest = async (test) => {
    if (!selectedEnc) {
      notify.warning('Select an admission', 'Choose an active OPD/IPD encounter before ordering investigations.');
      return;
    }
    const enc = activeEncounters.find(e => e.encounter_id === selectedEnc);
    if (!enc) return;

    try {
      let res; try { const _data = await api(`/api/lab-orders/check-duplicate?uhid=${encodeURIComponent(enc.uhid)}&test_code=${encodeURIComponent(test.code)}`); res = { ok: true, json: async () => _data }; } catch (e) { res = { ok: false, json: async () => ({ error: e.message }) }; }
      const check = await res.json();
      
      if (check.duplicate) {
        setDupWarning({
          test_code: test.code,
          test_name: test.name,
          order: check.order
        });
        setTempTestToOrder(test);
        notify.warning('Possible duplicate investigation', `${test.name} may already be ordered today for this UHID.`);
      } else {
        executeLabOrder(enc.encounter_id, enc.uhid, test.code, test.name);
      }
    } catch (e) {
      console.error(e);
      notify.error('Lab order check failed', e.message);
    }
    setTestQuery('');
    setTestSuggestions([]);
  };

  const executeLabOrder = async (encounterId, uhid, testCode, testName) => {
    try {
      let res; try { const _data = await api('/api/lab-orders', { method: 'POST', body: JSON.stringify({
          encounter_id: encounterId,
          uhid,
          test_code: testCode,
          test_name: testName
        }) }); res = { ok: true, json: async () => _data }; } catch (e) { res = { ok: false, json: async () => ({ error: e.message }) }; }
      if (res.ok) {
        setDoctorLabOrders([...doctorLabOrders, { test_code: testCode, test_name: testName, status: 'ORDERED' }]);
        setDupWarning(null);
        setTempTestToOrder(null);
        notify.success('Investigation ordered', `${testName} sent to pathology / LIS.`);
      } else {
        const err = await res.json();
        notify.error('Lab order failed', err.error);
      }
    } catch (e) {
      notify.error('Lab order failed', 'Unable to place investigation order.');
    }
  };

  // Submit Prescription
  const handleSubmitPrescription = async (e) => {
    e.preventDefault();
    if (!selectedEnc) {
      notify.warning('Select an admission', 'Choose the patient encounter before signing the prescription.');
      return;
    }
    const enc = activeEncounters.find(e => e.encounter_id === selectedEnc);
    if (!enc) return;

    try {
      let res; try {
        const enc = activeEncounters.find(e => e.encounter_id === selectedEnc);
        const _data = await api('/api/prescriptions', { method: 'POST', body: JSON.stringify({
          encounter_id: selectedEnc,
          uhid: enc?.uhid,
          items: prescriptionItems,
          clinical_notes: clinicalNotes,
        })});
        res = { ok: true, json: async () => _data };
      } catch (e) { res = { ok: false, json: async () => ({ error: e.message }) }; }
      if (res.ok) {
        const created = await res.json();
        setLastPrescriptionId(created.prescriptionId || '');
        notify.success('Prescription signed', 'Order sent to hospital pharmacy. Open the prescription PDF to view or print.');
        if (created.prescriptionId) {
          setPdf({
            open: true,
            path: `/api/prescriptions/${created.prescriptionId}/pdf`,
            title: 'Prescription',
            filename: `prescription-${enc?.uhid || 'prescription'}.pdf`,
          });
        }
        setComplaint('');
        setSelectedDiagnoses([]);
        setPrescriptionItems([]);
        setClinicalNotes('');
        setDoctorLabOrders([]);
        setSelectedEnc('');
      } else {
        const err = await res.json();
        notify.error('Prescription not saved', err.error);
      }
    } catch (err) {
      notify.error('Prescription not saved', 'Unable to submit clinical prescription.');
    }
  };

  // ================= BILLING & DISCHARGE INTERACTION =================
  const loadBillingList = useCallback(async () => {
    try {
      const rows = await api('/api/billing/active');
      setBillingList(Array.isArray(rows) ? rows : []);
    } catch (e) {
      console.error(e);
      setBillingList([]);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'billing' || activeTab === 'discharge') {
      loadBillingList();
    }
  }, [activeTab, loadBillingList]);

  const selectBillingEncounter = async (encId) => {
    setBillingEncId(encId || '');
    setBillingMessage({ type: '', text: '' });
    setDischargeReferralNotice(null);
    if (encId) {
      fetchBillSummary(encId);
      try {
        const rows = await api(
          `/api/referrals?encounter_id=${encodeURIComponent(encId)}&status=ISSUED`
        );
        const open = Array.isArray(rows) ? rows.filter((r) => r.status === 'ISSUED') : [];
        setDischargeReferralNotice(open[0] || null);
      } catch {
        setDischargeReferralNotice(null);
      }
    } else {
      setBillDetails(null);
    }
  };

  const fetchBillSummary = async (encId) => {
    setBillingMessage({ type: '', text: '' });
    try {
      let res; try { const _data = await api(`/api/billing/encounter/${encId}`); res = { ok: true, json: async () => _data }; } catch (e) { res = { ok: false, json: async () => ({ error: e.message }) }; }
      if (res.ok) {
        const data = await res.json();
        setBillDetails(data);
      } else {
        setBillDetails(null);
        notify.warning('Bill not found', 'No consolidated bill exists for this admission yet.');
      }
    } catch (e) {
      console.error(e);
      notify.error('Billing enquiry failed', e.message);
    }
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!billingEncId || !payAmount) {
      notify.warning('Payment incomplete', 'Select an admission and enter the amount collected (INR).');
      return;
    }
    try {
      let res; try {
        const _data = await api(`/api/billing/encounter/${billingEncId}/pay`, { method: 'POST', body: JSON.stringify({ amount: parseFloat(payAmount) }) });
        res = { ok: true, json: async () => _data };
      } catch (e) { res = { ok: false, json: async () => ({ error: e.message }) }; }
      if (res.ok) {
        const text = `Payment of ${formatINR(payAmount)} recorded in the hospital ledger.`;
        setBillingMessage({ type: 'success', text });
        notify.success('Payment recorded', text);
        setPayAmount('');
        fetchBillSummary(billingEncId);
        loadBillingList();
        loadInitialData();
      } else {
        const err = await res.json();
        const text = humanizeHospitalError(err.error);
        setBillingMessage({ type: 'error', text });
        notify.error('Payment not recorded', text);
      }
    } catch (e) {
      const text = 'Unable to post payment. Check network and retry.';
      setBillingMessage({ type: 'error', text });
      notify.error('Payment not recorded', text);
    }
  };

  // Finalize discharge (Enforces HARD BILLING GATE)
  const handleFinalizeDischarge = async (dischargeType) => {
    if (!billingEncId) {
      notify.warning('Select an admission', 'Choose the patient encounter before initiating discharge.');
      return;
    }
    setBillingMessage({ type: '', text: '' });
    try {
      // Pull latest payment status from billing SaaS before gate
      try {
        await api(`/api/billing/bridge/sync/encounter/${billingEncId}/refresh`, {
          method: 'POST',
        });
        await fetchBillSummary(billingEncId);
      } catch {
        /* local bill still used if bridge offline */
      }
      let res; try { const _data = await api(`/api/encounters/${billingEncId}/discharge`, { method: 'POST', body: JSON.stringify({ discharge_type: dischargeType }) }); res = { ok: true, json: async () => _data }; } catch (e) { res = { ok: false, json: async () => ({ error: e.message }) }; }
      if (res.ok) {
        const text =
          dischargeType === 'Death'
            ? 'Death discharge completed. Ward bed moved to housekeeping.'
            : dischargeType === 'DAMA'
              ? 'DAMA discharge completed. Ward bed released for cleaning.'
              : dischargeType === 'LAMA'
                ? 'LAMA discharge completed. Ward bed released for cleaning.'
                : dischargeType === 'Referred'
                  ? 'Referred discharge completed. Ward bed released for cleaning.'
                  : 'Patient discharged. Ward bed released to housekeeping.';
        setBillingMessage({ type: 'success', text });
        notify.success('Discharge completed', text);
        loadInitialData();
        loadBillingList();
        setBillDetails(null);
        setBillingEncId('');
      } else {
        const err = await res.json();
        const text = humanizeHospitalError(err.error);
        setBillingMessage({ type: 'error', text });
        notify.error('Discharge blocked', text);
      }
    } catch (e) {
      const text = 'Unable to complete discharge. Please retry from billing desk.';
      setBillingMessage({ type: 'error', text });
      notify.error('Discharge failed', text);
    }
  };

  const formatAdmitAt = (value) => {
    if (!value) return '—';
    try {
      return new Date(value).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return String(value);
    }
  };

  const renderAdmissionsList = () => (
    <div className="sub-card" style={{ marginTop: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 12, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>Active admissions</h3>
        <button type="button" className="btn btn-secondary" onClick={loadBillingList}>
          Refresh list
        </button>
      </div>
      {billingList.length === 0 ? (
        <div style={{ color: 'var(--text-muted)' }}>No active OPD/IPD admissions right now.</div>
      ) : (
        <div className="billing-list-wrap">
          <table className="custom-table billing-list-table">
            <thead>
              <tr>
                <th>Patient</th>
                <th>UHID</th>
                <th>Type</th>
                <th>Bed / ward</th>
                <th>Admitted</th>
                <th>Outstanding</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {billingList.map((row) => {
                const selected = billingEncId === row.encounter_id;
                const due = Number(row.outstanding) || 0;
                return (
                  <tr
                    key={row.encounter_id}
                    className={selected ? 'selected' : ''}
                    onClick={() => selectBillingEncounter(row.encounter_id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td>
                      <strong>{row.patient_name}</strong>
                    </td>
                    <td>{row.uhid}</td>
                    <td>{row.encounter_type}</td>
                    <td>{row.bed_label || '—'}</td>
                    <td>{formatAdmitAt(row.admitted_at)}</td>
                    <td style={{ color: due > 0 ? 'var(--danger)' : 'var(--success)', fontWeight: 600 }}>
                      {formatINR(due)}
                    </td>
                    <td>{due > 0 ? 'Dues pending' : 'Cleared'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  // Helper Stats calculations
  const totalBeds = beds.length;
  const occupiedBeds = beds.filter(b => b.bed_status === 'OCCUPIED').length;
  const vacantBeds = beds.filter(b => b.bed_status === 'VACANT').length;
  const cleaningBeds = beds.filter(b => b.bed_status === 'PENDING_CLEANING').length;
  
  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <div className="brand-section">
          <BrandLogo
            variant="lockup"
            size="md"
            subtitle={
              memberships.find((m) => m.tenant_id === tenantId)?.tenant_name ||
              'Hospital Management Suite'
            }
          />
        </div>
        <div className="connection-badge">
          <span className={`connection-dot ${isConnected ? 'connected' : ''}`}></span>
          {isConnected ? 'Hospital sync online' : 'Sync offline — reconnecting…'}
        </div>
      </header>

      {/* Stats Ribbon */}
      <section className="stats-ribbon" data-tour="clinical-stats">
        <div className="stat-card">
          <div className="stat-label">Total Ward Beds</div>
          <div className="stat-val primary">{totalBeds}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Occupied Beds</div>
          <div className="stat-val danger">{occupiedBeds}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Vacant Beds</div>
          <div className="stat-val success">{vacantBeds}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Pending Cleaning</div>
          <div className="stat-val warning">{cleaningBeds}</div>
        </div>
      </section>

      
      {/* Occupancy chart */}
      <section className="charts-row">
        <div className="chart-card">
          <h3>Bed Occupancy</h3>
          <div className="bar-chart">
            <div className="bar-track"><div className="bar-fill occupied" style={{width: `${totalBeds ? (occupiedBeds/totalBeds)*100 : 0}%`}} /></div>
            <div className="bar-legend"><span className="lg occupied"/> Occupied {occupiedBeds}</div>
            <div className="bar-track"><div className="bar-fill vacant" style={{width: `${totalBeds ? (vacantBeds/totalBeds)*100 : 0}%`}} /></div>
            <div className="bar-legend"><span className="lg vacant"/> Vacant {vacantBeds}</div>
            <div className="bar-track"><div className="bar-fill cleaning" style={{width: `${totalBeds ? (cleaningBeds/totalBeds)*100 : 0}%`}} /></div>
            <div className="bar-legend"><span className="lg cleaning"/> Cleaning {cleaningBeds}</div>
          </div>
        </div>
        <div className="chart-card">
          <h3>Ward Mix</h3>
          <div className="donut-wrap">
            <svg viewBox="0 0 42 42" className="donut">
              <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="var(--chart-ring)" strokeWidth="4" />
              <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#ef4444" strokeWidth="4"
                strokeDasharray={`${totalBeds ? (occupiedBeds/totalBeds)*100 : 0} ${totalBeds ? 100-(occupiedBeds/totalBeds)*100 : 100}`}
                strokeDashoffset="25" />
              <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#10b981" strokeWidth="4"
                strokeDasharray={`${totalBeds ? (vacantBeds/totalBeds)*100 : 0} ${totalBeds ? 100-(vacantBeds/totalBeds)*100 : 100}`}
                strokeDashoffset={String(25 - (totalBeds ? (occupiedBeds/totalBeds)*100 : 0))} />
            </svg>
            <div className="donut-center">{totalBeds ? Math.round((occupiedBeds/totalBeds)*100) : 0}%</div>
          </div>
        </div>
      </section>

      {/* Main Workspace Panels — module switcher is HospitalShell sidebar */}
      <main className="panel-content">

        {activeTab === 'frontdesk' && (
          <FrontDeskPanel
            patients={patients}
            beds={beds}
            notify={notify}
            onDataChanged={loadInitialData}
          />
        )}

        {activeTab === 'wards' && (
          <WardBedPanel
            beds={beds}
            roles={roles}
            notify={notify}
            onBedsChanged={loadInitialData}
          />
        )}

        {activeTab === 'vitals' && <NurseVitalsPanel notify={notify} />}

        {/* DOCTOR STATION PANEL */}
        {activeTab === 'doctor' && (
          <DoctorVisitDesk
            notify={notify}
            beds={beds}
            onVisitCompleted={loadInitialData}
            onDataChanged={loadInitialData}
            onReferIssued={({ encounterId }) => {
              setActiveTab('discharge');
              if (encounterId) selectBillingEncounter(encounterId);
            }}
          />
        )}

        {activeTab === 'records' && <MedicalRecordsPanel notify={notify} />}

        {/* LAB DESK (LIS) PANEL */}
        {activeTab === 'lab' && <LabDeskPanel notify={notify} />}

        {/* BILLING DESK — GST billing SaaS workspace */}
        {activeTab === 'billing' && (
          <BillingWorkspacePanel
            notify={notify}
            billingList={billingList}
            activeEncounters={activeEncounters}
            billingEncId={billingEncId}
            onSelectEncounter={selectBillingEncounter}
            billDetails={billDetails}
            loadBillingList={loadBillingList}
            formatINR={formatINR}
          />
        )}

        {/* DISCHARGE DESK */}
        {activeTab === 'discharge' && (
          <div>
            <div className="panel-header">
              <h2>Hospital Discharge</h2>
              <p>
                Clear dues at Billing first (except Death). Standard, DAMA, and LAMA require zero outstanding balance.
              </p>
            </div>

            {billingMessage.text && (
              <AlertBanner
                tone={billingMessage.type === 'success' ? 'success' : 'error'}
                title={billingMessage.type === 'success' ? 'Discharge update' : 'Discharge / billing gate'}
                onClose={() => setBillingMessage({ type: '', text: '' })}
              >
                {billingMessage.text}
              </AlertBanner>
            )}

            <div className="grid-2col">
              <div className="sub-card">
                <h3>Selected admission</h3>
                <div className="form-group">
                  <label>Select active admission (UHID)</label>
                  <select
                    className="form-select"
                    value={billingEncId}
                    onChange={(e) => selectBillingEncounter(e.target.value)}
                  >
                    <option value="">— Choose patient admission —</option>
                    {(billingList.length ? billingList : activeEncounters).map((e) => (
                      <option key={e.encounter_id} value={e.encounter_id}>
                        {e.patient_name} ({e.uhid}) — {e.bed_label || e.bed_number || e.encounter_type || 'OPD'}
                      </option>
                    ))}
                  </select>
                </div>

                {billDetails ? (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <span>Total bill</span>
                      <strong>{formatINR(billDetails.total_amount)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <span>Amount received</span>
                      <strong style={{ color: 'var(--success)' }}>{formatINR(billDetails.paid_amount)}</strong>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '1.1rem',
                        fontWeight: 700,
                        color:
                          billDetails.total_amount - billDetails.paid_amount > 0
                            ? 'var(--danger)'
                            : 'var(--success)',
                        borderTop: '2px dashed var(--border-color)',
                        paddingTop: 8,
                      }}
                    >
                      <span>Outstanding</span>
                      <span>{formatINR(billDetails.total_amount - billDetails.paid_amount)}</span>
                    </div>
                    {billDetails.total_amount - billDetails.paid_amount > 0 && (
                      <AlertBanner tone="warning" title="Clear dues first">
                        Collect payment in the <strong>Billing</strong> tab (GST billing workspace — sync charges, then Cash/UPI/Card
            in the embedded billing app) before Normal, DAMA, LAMA, or Referred discharge.
                      </AlertBanner>
                    )}
                  </div>
                ) : (
                  <div style={{ color: 'var(--text-muted)', marginTop: 16 }}>
                    Select a patient from the list below to review dues and discharge.
                  </div>
                )}
              </div>

              <div className="sub-card">
                <h3>Discharge desk</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '20px' }}>
                  Discharge validates the hospital bill in real time. Death discharge may proceed without clearing dues as per hospital policy.
                  Use <strong>Referred</strong> after a doctor has issued an inter-hospital referral letter.
                </p>

                {dischargeReferralNotice && (
                  <AlertBanner tone="info" title="Open referral on file">
                    {dischargeReferralNotice.referral_no} → {dischargeReferralNotice.destination_hospital}
                    {dischargeReferralNotice.specialty ? ` (${dischargeReferralNotice.specialty})` : ''}.
                    Discharge as <strong>Referred</strong> is recommended.
                  </AlertBanner>
                )}

                <button
                  className="btn btn-full btn-danger"
                  style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('Normal Discharge')}
                >
                  Normal discharge
                </button>
                <button
                  className="btn btn-full btn-primary"
                  style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('Referred')}
                >
                  Referred (to another hospital)
                </button>
                <button
                  className="btn btn-full btn-secondary"
                  style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('DAMA')}
                >
                  DAMA (discharge against medical advice)
                </button>
                <button
                  className="btn btn-full btn-secondary"
                  style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('LAMA')}
                >
                  LAMA (leave against medical advice)
                </button>
                <button
                  className="btn btn-full btn-secondary"
                  style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('Death')}
                >
                  Death discharge (billing gate bypass)
                </button>
              </div>
            </div>

            {renderAdmissionsList()}
          </div>
        )}
      
        {activeTab === 'pharmacy' && (
          <div>
            <div className="panel-header">
              <h2>Hospital pharmacy</h2>
              <p>Dispense signed prescriptions — medicines and equipment/consumables issued against UHID.</p>
            </div>
            <AlertBanner tone="info" title="How this works">
              Doctors add items from the hospital formulary (Masters). Signed prescriptions appear here as pending until pharmacy dispenses.
            </AlertBanner>
            <div className="sub-card">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h3>Pending dispense queue</h3>
                <button type="button" className="btn btn-secondary" onClick={fetchPharmacyQueue}>Refresh</button>
              </div>
              {pharmacyQueue.length === 0 ? (
                <div style={{ color: 'var(--text-muted)' }}>No pending prescriptions. New orders from Doctor Station will appear here.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {pharmacyQueue.map((rx) => {
                    const items = Array.isArray(rx.items) ? rx.items : [];
                    return (
                      <div key={rx.id} style={{ border: '1px solid var(--border-color)', borderRadius: 10, padding: 14 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                          <div>
                            <strong>{rx.patient_name}</strong>
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                              UHID {rx.uhid} · {rx.encounter_type} · Dr. {rx.doctor_name || '—'} · {new Date(rx.created_at).toLocaleString('en-IN')}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn btn-success"
                            disabled={pharmacyBusyId === rx.id}
                            onClick={() => handlePharmacyDispense(rx.id)}
                          >
                            {pharmacyBusyId === rx.id ? 'Dispensing…' : 'Dispense all'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() =>
                              setPdf({
                                open: true,
                                path: `/api/prescriptions/${rx.id}/pdf`,
                                title: 'Prescription',
                                filename: `prescription-${rx.uhid}.pdf`,
                              })
                            }
                          >
                            View prescription
                          </button>
                        </div>
                        <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: '0.85rem' }}>
                          {items.map((it, idx) => (
                            <li key={`${rx.id}-${idx}`}>
                              {it.name || it.drug_id} — {it.route || '—'} / {it.frequency || '—'} / {it.defaultDays || 1} days
                              {it.category === 'equipment' ? ' (equipment)' : ''}
                            </li>
                          ))}
                        </ul>
                        {rx.clinical_notes && (
                          <div style={{ marginTop: 8, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                            Notes: {rx.clinical_notes}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'store' && <StorePanel notify={notify} />}

      </main>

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
