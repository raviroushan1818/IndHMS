import React, { useState, useEffect, useRef } from 'react';

// API Base URL (Proxy handles dev; production maps relative path)
const API_URL = ''; 

export default function App() {
  const [activeTab, setActiveTab] = useState('reception');
  const [isConnected, setIsConnected] = useState(false);
  const [beds, setBeds] = useState([]);
  const [patients, setPatients] = useState([]);
  const [activeEncounters, setActiveEncounters] = useState([]);
  
  // Registration Form State
  const [regForm, setRegForm] = useState({
    full_name: '',
    gender: 'Male',
    date_of_birth: '',
    phone_number: '',
    abha_id: '',
    abha_number: ''
  });
  const [admitForm, setAdmitForm] = useState({
    uhid: '',
    encounter_type: 'OPD',
    bed_id: '',
  });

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

  // LIS State
  const [labOrders, setLabOrders] = useState([]);
  const [selectedLabOrder, setSelectedLabOrder] = useState(null);
  const [labResultVal, setLabResultVal] = useState('');
  const [lisError, setLisError] = useState('');

  // Billing State
  const [billingEncId, setBillingEncId] = useState('');
  const [billDetails, setBillDetails] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [billingMessage, setBillingMessage] = useState({ type: '', text: '' });

  // WebSockets Ref
  const wsRef = useRef(null);

  // Fetch beds, patients, and encounters helper
  const loadInitialData = async () => {
    try {
      const bRes = await fetch(`${API_URL}/api/beds`);
      const bData = await bRes.json();
      setBeds(bData);

      const pRes = await fetch(`${API_URL}/api/patients`);
      const pData = await pRes.json();
      setPatients(pData);

      // Extract active encounters from beds list (or general list)
      const activeEnc = bData
        .filter(b => b.encounter_id)
        .map(b => ({
          encounter_id: b.encounter_id,
          uhid: b.uhid,
          patient_name: b.patient_name,
          bed_number: b.bed_number,
          ward_name: b.ward_name,
          bed_id: b.bed_id
        }));
      
      // Let's also fetch general active encounters from server or build from patients
      setActiveEncounters(activeEnc);
    } catch (e) {
      console.error('Error fetching dashboard states:', e);
    }
  };

  const loadLabOrders = async () => {
    try {
      // Create a local query for all active lab orders (we will mock list it via DB query in backend)
      // Since we don't have a direct GET /api/lab-orders endpoint, let's fetch by querying the database in the backend or we can create it
      // Let's implement client-side fetch:
      const res = await fetch(`${API_URL}/api/beds`);
      const bData = await res.json();
      // To get lab orders, we fetch active encounters and queries
      // Let's query from our backend
      // Wait, we need a way to list lab orders. Let's make a call to get all lab orders.
      // Let's check if the backend has `/api/lab-orders` route? Ah, let's check server.js.
      // In server.js, we don't have GET /api/lab-orders. Wait! We can add a GET /api/lab-orders endpoint, or query it. Let's write a quick request in the app to get active lab orders.
      // Let's verify: did we implement GET /api/lab-orders?
      // In server.js we implemented:
      // app.post('/api/lab-orders')
      // app.post('/api/lab-orders/:id/accept')
      // app.post('/api/lab-orders/:id/result')
      // app.post('/api/lab-orders/:id/cancel')
      // Oh, let's quickly check. We can read all lab orders by adding a query, or fetching from database directly in a custom endpoint.
      // Wait, since we can't edit server.js easily without replace tools, let's look at how we can load lab orders.
      // Oh! We can write an endpoint in server.js or modify it to support listing. Let's see: can we add a GET /api/lab-orders?
      // Yes, we can make an edit later if needed, but let's check what we did. In db.js, we have lab_orders table. In server.js we didn't add a global GET /api/lab-orders.
      // Let's implement one! Or we can query the database or check. Wait, we can modify server.js to add `app.get('/api/lab-orders')`. Let's do that! It will make listing lab orders simple and clean.
    } catch (e) {}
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
        if (payload.event === 'LAB_ORDER_STATUS_CHANGED') {
          fetchLabOrders();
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

  const fetchLabOrders = async () => {
    try {
      const res = await fetch(`${API_URL}/api/lab-orders-list`);
      if (res.ok) {
        const data = await res.json();
        setLabOrders(data);
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Run on tab switch to lab
  useEffect(() => {
    if (activeTab === 'lab') {
      fetchLabOrders();
    }
  }, [activeTab]);

  // ================= ACTION HANDLERS =================

  // Simulates ABDM ABHA Card Scan
  const handleABHAScan = async () => {
    try {
      const res = await fetch(`${API_URL}/api/abdm/share`, { method: 'POST' });
      const profile = await res.json();
      setRegForm({
        full_name: profile.full_name,
        gender: profile.gender,
        date_of_birth: profile.date_of_birth,
        phone_number: profile.phone_number,
        abha_id: profile.abha_id,
        abha_number: profile.abha_number
      });
    } catch (err) {
      alert('Failed to simulate ABDM profile sharing');
    }
  };

  // Submit Patient Registration
  const handleRegisterPatient = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/patients`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...regForm, tenant_code: 'ISS' })
      });
      if (res.ok) {
        const pat = await res.json();
        alert(`Patient registered successfully! Generated UHID: ${pat.uhid}`);
        loadInitialData();
        setAdmitForm({ ...admitForm, uhid: pat.uhid });
        // Clear Form
        setRegForm({
          full_name: '',
          gender: 'Male',
          date_of_birth: '',
          phone_number: '',
          abha_id: '',
          abha_number: ''
        });
      } else {
        const err = await res.json();
        alert('Error: ' + err.error);
      }
    } catch (err) {
      alert('Network error registering patient');
    }
  };

  // Admit patient (Start Encounter)
  const handleAdmitPatient = async (e) => {
    e.preventDefault();
    try {
      const res = await fetch(`${API_URL}/api/encounters`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(admitForm)
      });
      if (res.ok) {
        alert('Patient admitted successfully!');
        loadInitialData();
        setAdmitForm({ uhid: '', encounter_type: 'OPD', bed_id: '' });
      } else {
        const err = await res.json();
        alert('Error: ' + err.error);
      }
    } catch (err) {
      alert('Network error admitting patient');
    }
  };

  // Clean Bed housekeeping confirmation
  const handleCleanBed = async (bedId) => {
    try {
      const res = await fetch(`${API_URL}/api/beds/${bedId}/clean`, { method: 'POST' });
      if (res.ok) {
        loadInitialData();
      } else {
        const err = await res.json();
        alert(err.error);
      }
    } catch (e) {
      alert('Error connecting to server');
    }
  };

  // ================= CLINICAL DECISION SUPPORT & SUGGESTIONS =================

  // Suggest Diagnosis
  useEffect(() => {
    if (diagnosisQuery.trim().length > 1) {
      fetch(`${API_URL}/api/diagnoses/suggest?q=${diagnosisQuery}`)
        .then(res => res.json())
        .then(data => setDiagnosisSuggestions(data));
    } else {
      setDiagnosisSuggestions([]);
    }
  }, [diagnosisQuery]);

  // Suggest Drugs
  useEffect(() => {
    if (drugQuery.trim().length > 1) {
      fetch(`${API_URL}/api/drugs/suggest?q=${drugQuery}`)
        .then(res => res.json())
        .then(data => setDrugSuggestions(data));
    } else {
      setDrugSuggestions([]);
    }
  }, [drugQuery]);

  // Suggest Tests
  useEffect(() => {
    if (testQuery.trim().length > 1) {
      fetch(`${API_URL}/api/tests/suggest?q=${testQuery}`)
        .then(res => res.json())
        .then(data => setTestSuggestions(data));
    } else {
      setTestSuggestions([]);
    }
  }, [testQuery]);

  // Add Lab Test (With SAME-DAY DUPLICATE WARNING check)
  const handleAddLabTestRequest = async (test) => {
    // Check active encounter selection
    if (!selectedEnc) {
      alert('Please select a patient/encounter first');
      return;
    }
    const enc = activeEncounters.find(e => e.encounter_id === selectedEnc);
    if (!enc) return;

    try {
      const res = await fetch(`${API_URL}/api/lab-orders/check-duplicate?uhid=${enc.uhid}&test_code=${test.code}`);
      const check = await res.json();
      
      if (check.duplicate) {
        // Trigger Duplicate Warning alert
        setDupWarning({
          test_code: test.code,
          test_name: test.name,
          order: check.order
        });
        setTempTestToOrder(test);
      } else {
        // Direct order
        executeLabOrder(enc.encounter_id, enc.uhid, test.code, test.name);
      }
    } catch (e) {
      console.error(e);
    }
    setTestQuery('');
    setTestSuggestions([]);
  };

  const executeLabOrder = async (encounterId, uhid, testCode, testName) => {
    try {
      const res = await fetch(`${API_URL}/api/lab-orders`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          encounter_id: encounterId,
          uhid,
          test_code: testCode,
          test_name: testName
        })
      });
      if (res.ok) {
        // Update local doctor panel list
        setDoctorLabOrders([...doctorLabOrders, { test_code: testCode, test_name: testName, status: 'ORDERED' }]);
        setDupWarning(null);
        setTempTestToOrder(null);
      } else {
        const err = await res.json();
        alert('Lab Order failed: ' + err.error);
      }
    } catch (e) {
      alert('Network error ordering lab test');
    }
  };

  // Submit Prescription
  const handleSubmitPrescription = async (e) => {
    e.preventDefault();
    if (!selectedEnc) {
      alert('Select an encounter first');
      return;
    }
    const enc = activeEncounters.find(e => e.encounter_id === selectedEnc);
    if (!enc) return;

    try {
      const res = await fetch(`${API_URL}/api/prescriptions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          encounter_id: enc.encounter_id,
          uhid: enc.uhid,
          items: prescriptionItems,
          clinical_notes: clinicalNotes + '\nDiagnoses: ' + selectedDiagnoses.map(d => `${d.code} (${d.name})`).join(', ')
        })
      });
      if (res.ok) {
        alert('Prescription successfully signed off & added to pharmacy dispense database!');
        // Clear clinical panel
        setComplaint('');
        setSelectedDiagnoses([]);
        setPrescriptionItems([]);
        setClinicalNotes('');
        setDoctorLabOrders([]);
        setSelectedEnc('');
      } else {
        const err = await res.json();
        alert('Prescription error: ' + err.error);
      }
    } catch (err) {
      alert('Failed to submit prescription');
    }
  };

  // ================= LAB TECHNICIAN ACTION LOGIC =================
  const handleAcceptLabOrder = async (id) => {
    setLisError('');
    try {
      const res = await fetch(`${API_URL}/api/lab-orders/${id}/accept`, { method: 'POST' });
      if (res.ok) {
        fetchLabOrders();
        alert('Order accepted. Lab processing locked for nurse cancellation.');
      } else {
        const err = await res.json();
        setLisError(err.error);
      }
    } catch (e) {
      setLisError('Network error accepting lab order');
    }
  };

  const handleResultLabOrder = async (id) => {
    setLisError('');
    if (!labResultVal.trim()) {
      alert('Please enter result readings');
      return;
    }
    try {
      const res = await fetch(`${API_URL}/api/lab-orders/${id}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result_data: { value: labResultVal } })
      });
      if (res.ok) {
        fetchLabOrders();
        setLabResultVal('');
        setSelectedLabOrder(null);
        alert('Results verified and dispatched.');
      } else {
        const err = await res.json();
        setLisError(err.error);
      }
    } catch (e) {
      setLisError('Network error submitting results');
    }
  };

  const handleCancelLabOrder = async (id) => {
    setLisError('');
    try {
      const res = await fetch(`${API_URL}/api/lab-orders/${id}/cancel`, { method: 'POST' });
      if (res.ok) {
        fetchLabOrders();
        alert('Lab order successfully cancelled and removed from billing charges.');
      } else {
        const err = await res.json();
        setLisError(err.error); // Displays LOCK RULE error message
      }
    } catch (e) {
      setLisError('Network error cancelling order');
    }
  };

  // ================= BILLING & DISCHARGE INTERACTION =================
  const fetchBillSummary = async (encId) => {
    setBillingMessage({ type: '', text: '' });
    try {
      const res = await fetch(`${API_URL}/api/billing/encounter/${encId}`);
      if (res.ok) {
        const data = await res.json();
        setBillDetails(data);
      } else {
        setBillDetails(null);
        alert('Bill details not found for this encounter');
      }
    } catch (e) {
      console.error(e);
    }
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!billingEncId || !payAmount) return;
    try {
      const res = await fetch(`${API_URL}/api/billing/encounter/${billingEncId}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: parseFloat(payAmount) })
      });
      if (res.ok) {
        setBillingMessage({ type: 'success', text: `Payment of Rs. ${payAmount} recorded successfully!` });
        setPayAmount('');
        fetchBillSummary(billingEncId);
      } else {
        const err = await res.json();
        setBillingMessage({ type: 'error', text: err.error });
      }
    } catch (e) {
      setBillingMessage({ type: 'error', text: 'Network connection issue' });
    }
  };

  // Finalize discharge (Enforces HARD BILLING GATE)
  const handleFinalizeDischarge = async (dischargeType) => {
    if (!billingEncId) return;
    setBillingMessage({ type: '', text: '' });
    try {
      const res = await fetch(`${API_URL}/api/encounters/${billingEncId}/discharge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ discharge_type: dischargeType })
      });
      if (res.ok) {
        setBillingMessage({
          type: 'success',
          text: 'Patient successfully discharged! Ward bed released to Housecleaning.'
        });
        loadInitialData();
        setBillDetails(null);
        setBillingEncId('');
      } else {
        const err = await res.json();
        // Sets billing warning about dues from the server
        setBillingMessage({ type: 'error', text: err.error });
      }
    } catch (e) {
      setBillingMessage({ type: 'error', text: 'Network error performing discharge request' });
    }
  };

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
          <div className="logo-icon">H</div>
          <div className="brand-title">
            <h1>IndHMS Cloud</h1>
            <span>Enterprise Healthcare Portal</span>
          </div>
        </div>
        <div className="connection-badge">
          <span className={`connection-dot ${isConnected ? 'connected' : ''}`}></span>
          {isConnected ? 'Real-Time Sync Online' : 'Sync Offline (Retrying...)'}
        </div>
      </header>

      {/* Stats Ribbon */}
      <section className="stats-ribbon">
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

      {/* Tabs Menu */}
      <nav className="tabs-navigation">
        <button 
          className={`tab-btn ${activeTab === 'reception' ? 'active' : ''}`}
          onClick={() => setActiveTab('reception')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          OPD/IPD Registration
        </button>
        <button 
          className={`tab-btn ${activeTab === 'wards' ? 'active' : ''}`}
          onClick={() => setActiveTab('wards')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 20h20"/><path d="M5 17V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12"/><path d="M9 20v-4h6v4"/></svg>
          Ward Bed Grid
        </button>
        <button 
          className={`tab-btn ${activeTab === 'doctor' ? 'active' : ''}`}
          onClick={() => setActiveTab('doctor')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m12 14 4-4 4 4-4 4-4-4z"/><path d="M4 20V10c0-2.2 1.8-4 4-4h8c2.2 0 4 1.8 4 4v10"/><path d="M12 4v2"/></svg>
          Doctor Station
        </button>
        <button 
          className={`tab-btn ${activeTab === 'lab' ? 'active' : ''}`}
          onClick={() => setActiveTab('lab')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M22 10v6M2 10v6"/><path d="M6 12h12"/><path d="M12 2v20"/></svg>
          Lab Desk (LIS)
        </button>
        <button 
          className={`tab-btn ${activeTab === 'billing' ? 'active' : ''}`}
          onClick={() => setActiveTab('billing')}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
          Billing & Discharge
        </button>
      </nav>

      {/* Main Workspace Panels */}
      <main className="panel-content">
        
        {/* RECEPTION PANEL */}
        {activeTab === 'reception' && (
          <div>
            <div className="panel-header">
              <h2>OPD & IPD Registration Desk</h2>
              <p>Scan ABHA details, register patient identities, and initiate clinical encounters.</p>
            </div>
            
            <div className="grid-2col">
              {/* Form Register */}
              <div className="sub-card">
                <h3>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                  Patient Demographics
                </h3>
                <div style={{ marginBottom: '15px' }}>
                  <button className="btn btn-secondary btn-full" onClick={handleABHAScan}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/></svg>
                    Simulate ABDM Scan ABHA QR Card
                  </button>
                </div>
                
                <form onSubmit={handleRegisterPatient}>
                  <div className="form-group">
                    <label>Full Name</label>
                    <input 
                      type="text" className="form-input" required 
                      value={regForm.full_name} 
                      onChange={(e) => setRegForm({...regForm, full_name: e.target.value})} 
                    />
                  </div>
                  <div className="grid-2col" style={{ gap: '12px', gridTemplateColumns: '1fr 1fr' }}>
                    <div className="form-group">
                      <label>Gender</label>
                      <select 
                        className="form-select"
                        value={regForm.gender} 
                        onChange={(e) => setRegForm({...regForm, gender: e.target.value})}
                      >
                        <option>Male</option>
                        <option>Female</option>
                        <option>Other</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label>DOB (YYYY-MM-DD)</label>
                      <input 
                        type="date" className="form-input" required 
                        value={regForm.date_of_birth} 
                        onChange={(e) => setRegForm({...regForm, date_of_birth: e.target.value})} 
                      />
                    </div>
                  </div>
                  <div className="form-group">
                    <label>Mobile Number</label>
                    <input 
                      type="text" className="form-input" required 
                      value={regForm.phone_number} 
                      onChange={(e) => setRegForm({...regForm, phone_number: e.target.value})} 
                    />
                  </div>
                  <div className="grid-2col" style={{ gap: '12px', gridTemplateColumns: '1fr 1fr' }}>
                    <div className="form-group">
                      <label>ABHA ID (ABDM Address)</label>
                      <input 
                        type="text" className="form-input" placeholder="user@abha"
                        value={regForm.abha_id} 
                        onChange={(e) => setRegForm({...regForm, abha_id: e.target.value})} 
                      />
                    </div>
                    <div className="form-group">
                      <label>ABHA Number</label>
                      <input 
                        type="text" className="form-input" placeholder="91-XXXX-XXXX-XXXX"
                        value={regForm.abha_number} 
                        onChange={(e) => setRegForm({...regForm, abha_number: e.target.value})} 
                      />
                    </div>
                  </div>
                  <button type="submit" className="btn btn-full">Register & Generate UHID</button>
                </form>
              </div>

              {/* Form Encounter */}
              <div className="sub-card">
                <h3>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                  Admit Patient (Encounter Manager)
                </h3>
                <form onSubmit={handleAdmitPatient}>
                  <div className="form-group">
                    <label>Select Patient (UHID/Name)</label>
                    <select 
                      className="form-select" required
                      value={admitForm.uhid}
                      onChange={(e) => setAdmitForm({...admitForm, uhid: e.target.value})}
                    >
                      <option value="">-- Choose Patient --</option>
                      {patients.map(p => (
                        <option key={p.uhid} value={p.uhid}>{p.uhid} - {p.full_name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Encounter Pathway</label>
                    <select 
                      className="form-select"
                      value={admitForm.encounter_type}
                      onChange={(e) => setAdmitForm({...admitForm, encounter_type: e.target.value})}
                    >
                      <option value="OPD">Outpatient (OPD)</option>
                      <option value="IPD">Inpatient (IPD Admission)</option>
                      <option value="EMERGENCY">Emergency Triage</option>
                    </select>
                  </div>
                  {(admitForm.encounter_type === 'IPD' || admitForm.encounter_type === 'EMERGENCY') && (
                    <div className="form-group">
                      <label>Select Ward Bed Allocation</label>
                      <select 
                        className="form-select" required
                        value={admitForm.bed_id}
                        onChange={(e) => setAdmitForm({...admitForm, bed_id: e.target.value})}
                      >
                        <option value="">-- Select Vacant Bed --</option>
                        {beds.filter(b => b.bed_status === 'VACANT').map(b => (
                          <option key={b.bed_id} value={b.bed_id}>{b.ward_name} -- Bed {b.bed_number}</option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button type="submit" className="btn btn-full btn-success">Initialize encounter</button>
                </form>
              </div>
            </div>
          </div>
        )}

        {/* WARD BED GRID */}
        {activeTab === 'wards' && (
          <div>
            <div className="panel-header">
              <h2>Ward Real-time Bed Grid</h2>
              <p>Visual map of hospital wards. Click on any cleaning bed to confirm disinfection housekeeping.</p>
            </div>
            
            {/* Group beds by ward name */}
            {['ICU Ward A', 'General Medical Ward', 'Emergency Triage', 'OT Recovery Room'].map(wardName => {
              const wardBeds = beds.filter(b => b.ward_name === wardName);
              return (
                <div key={wardName} style={{ marginBottom: '30px' }}>
                  <h3 style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '6px', color: 'var(--primary)' }}>
                    {wardName} ({wardBeds.filter(b => b.bed_status === 'VACANT').length} / {wardBeds.length} Vacant)
                  </h3>
                  
                  <div className="beds-grid">
                    {wardBeds.map(b => (
                      <div 
                        key={b.bed_id} 
                        className={`bed-item ${b.bed_status.toLowerCase()}`}
                        onClick={() => b.bed_status === 'PENDING_CLEANING' && handleCleanBed(b.bed_id)}
                      >
                        <div className="bed-number">{b.bed_number}</div>
                        <span className="bed-status-pill">{b.bed_status.replace('_', ' ')}</span>
                        {b.patient_name ? (
                          <div className="bed-patient" title={b.patient_name}>{b.patient_name}</div>
                        ) : b.bed_status === 'PENDING_CLEANING' ? (
                          <div className="bed-patient" style={{ color: 'var(--warning)', fontSize: '0.65rem', fontWeight: 600 }}>Click to Clean</div>
                        ) : (
                          <div className="bed-patient" style={{ color: 'var(--text-muted)' }}>Empty</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* DOCTOR STATION PANEL */}
        {activeTab === 'doctor' && (
          <div>
            <div className="panel-header">
              <h2>Doctor's EMR & Clinical Prescriptions Station</h2>
              <p>Write clinical notes, diagnosis codes, order lab tests with same-day duplicate warnings, and write prescriptions.</p>
            </div>

            <form onSubmit={handleSubmitPrescription}>
              <div className="grid-2col" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
                {/* EMR Writing */}
                <div className="sub-card">
                  <h3>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                    Clinical Notes & Assessments
                  </h3>

                  <div className="form-group">
                    <label>Active Admission/Encounter Patient</label>
                    <select 
                      className="form-select" required
                      value={selectedEnc}
                      onChange={(e) => {
                        setSelectedEnc(e.target.value);
                        setDoctorLabOrders([]);
                      }}
                    >
                      <option value="">-- Select Active Admitted Patient --</option>
                      {activeEncounters.map(e => (
                        <option key={e.encounter_id} value={e.encounter_id}>
                          {e.patient_name} ({e.uhid}) -- Bed: {e.bed_number} ({e.ward_name})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Chief Complaints</label>
                    <input 
                      type="text" className="form-input" placeholder="e.g. Chest tightness, fever, dyspnea"
                      value={complaint}
                      onChange={(e) => setComplaint(e.target.value)}
                    />
                  </div>

                  {/* Diagnosis Autosuggest */}
                  <div className="form-group" style={{ position: 'relative' }}>
                    <label>ICD-10 Diagnosis search</label>
                    <input 
                      type="text" className="form-input" placeholder="Type to search (e.g. Angina, Myocardial)"
                      value={diagnosisQuery}
                      onChange={(e) => setDiagnosisQuery(e.target.value)}
                    />
                    {diagnosisSuggestions.length > 0 && (
                      <ul className="suggestions-list">
                        {diagnosisSuggestions.map(d => (
                          <li 
                            key={d.code} className="suggestion-item"
                            onClick={() => {
                              if (!selectedDiagnoses.some(x => x.code === d.code)) {
                                setSelectedDiagnoses([...selectedDiagnoses, d]);
                              }
                              setDiagnosisQuery('');
                              setDiagnosisSuggestions([]);
                            }}
                          >
                            <strong>{d.code}</strong> - {d.name}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div style={{ marginTop: '10px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      {selectedDiagnoses.map(d => (
                        <span key={d.code} className="badge info" style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                          {d.code}: {d.name}
                          <button 
                            type="button" style={{ background: 'none', border: 'none', color: 'red', cursor: 'pointer', fontWeight: 'bold' }}
                            onClick={() => setSelectedDiagnoses(selectedDiagnoses.filter(x => x.code !== d.code))}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="form-group">
                    <label>Clinical Notes</label>
                    <textarea 
                      className="form-textarea" rows="4" placeholder="Enter findings, systemic exam findings, recommendations"
                      value={clinicalNotes}
                      onChange={(e) => setClinicalNotes(e.target.value)}
                    ></textarea>
                  </div>
                </div>

                {/* Prescription & Diagnostics */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  
                  {/* Diagnostics Lab Ordering */}
                  <div className="sub-card" style={{ position: 'relative' }}>
                    <h3>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>
                      Order Lab Investigations
                    </h3>

                    {/* Real-time duplicate test warning */}
                    {dupWarning && (
                      <div className="warning-alert">
                        <div>
                          <strong>⚠️ Same-Day Duplicate Ordered:</strong><br />
                          The test <strong>{dupWarning.test_name} ({dupWarning.test_code})</strong> was already ordered today at {new Date(dupWarning.order.ordered_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})} (Status: {dupWarning.order.status}).
                        </div>
                        <div style={{ marginTop: '8px', display: 'flex', gap: '10px' }}>
                          <button 
                            type="button" className="btn btn-danger" style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            onClick={() => {
                              const enc = activeEncounters.find(e => e.encounter_id === selectedEnc);
                              executeLabOrder(enc.encounter_id, enc.uhid, tempTestToOrder.code, tempTestToOrder.name);
                            }}
                          >
                            Order Anyway
                          </button>
                          <button 
                            type="button" className="btn btn-secondary" style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            onClick={() => {
                              setDupWarning(null);
                              setTempTestToOrder(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="form-group">
                      <label>Search Laboratory Test</label>
                      <input 
                        type="text" className="form-input" placeholder="Search tests (e.g. CBC, Troponin, ECG)"
                        value={testQuery}
                        onChange={(e) => setTestQuery(e.target.value)}
                      />
                      {testSuggestions.length > 0 && (
                        <ul className="suggestions-list">
                          {testSuggestions.map(t => (
                            <li 
                              key={t.code} className="suggestion-item"
                              onClick={() => handleAddLabTestRequest(t)}
                            >
                              {t.name} ({t.code})
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      <strong>Active Orders:</strong>
                      {doctorLabOrders.length === 0 ? (
                        <div style={{ color: 'var(--text-muted)', italic: 'true' }}>None ordered in this session</div>
                      ) : (
                        <ul style={{ paddingLeft: '20px', marginTop: '6px' }}>
                          {doctorLabOrders.map((o, idx) => (
                            <li key={idx}>
                              {o.test_name} -- <span className="badge warning">{o.status}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  {/* Drug Prescriptions */}
                  <div className="sub-card" style={{ position: 'relative' }}>
                    <h3>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                      Medications
                    </h3>

                    <div className="form-group">
                      <label>Add Medication</label>
                      <input 
                        type="text" className="form-input" placeholder="Search drug name (e.g. Aspirin, Heparin)"
                        value={drugQuery}
                        onChange={(e) => setDrugQuery(e.target.value)}
                      />
                      {drugSuggestions.length > 0 && (
                        <ul className="suggestions-list">
                          {drugSuggestions.map(d => (
                            <li 
                              key={d.id} className="suggestion-item"
                              onClick={() => {
                                if (!prescriptionItems.some(x => x.id === d.id)) {
                                  setPrescriptionItems([...prescriptionItems, d]);
                                }
                                setDrugQuery('');
                                setDrugSuggestions([]);
                              }}
                            >
                              <strong>{d.name}</strong> ({d.generic}) -- {d.route} | {d.frequency}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      <strong>Prescription List:</strong>
                      {prescriptionItems.length === 0 ? (
                        <div style={{ color: 'var(--text-muted)' }}>No drugs added yet</div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                          {prescriptionItems.map(item => (
                            <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', background: 'rgba(255,255,255,0.03)', padding: '6px 10px', borderRadius: '6px' }}>
                              <div>
                                <div><strong>{item.name}</strong></div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{item.route} - {item.frequency} - For {item.defaultDays} Days</div>
                              </div>
                              <button 
                                type="button" className="btn btn-danger" style={{ padding: '3px 8px', fontSize: '0.7rem' }}
                                onClick={() => setPrescriptionItems(prescriptionItems.filter(x => x.id !== item.id))}
                              >
                                Remove
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <button type="submit" className="btn btn-full btn-success">Sign & Release Prescription</button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* LAB DESK (LIS) PANEL */}
        {activeTab === 'lab' && (
          <div>
            <div className="panel-header">
              <h2>LIS - Lab Diagnostics Desk</h2>
              <p>Review diagnostic orders, process samples, input test metrics, and verify results. Cancel rules are enforced.</p>
            </div>

            {lisError && (
              <div className="error-alert">
                <strong>🚫 Policy Access Alert:</strong> {lisError}
              </div>
            )}

            <div className="grid-2col" style={{ gridTemplateColumns: '1.2fr 0.8fr' }}>
              {/* Lab Orders Queue */}
              <div className="sub-card">
                <h3>Lab Orders Queue</h3>
                <div className="table-container">
                  <table className="custom-table">
                    <thead>
                      <tr>
                        <th>Patient (UHID)</th>
                        <th>Investigation</th>
                        <th>Status</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {labOrders.length === 0 ? (
                        <tr>
                          <td colSpan="4" style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '20px' }}>No diagnostic orders currently in queue</td>
                        </tr>
                      ) : (
                        labOrders.map(order => (
                          <tr key={order.id}>
                            <td>{order.uhid}</td>
                            <td><strong>{order.test_name}</strong> ({order.test_code})</td>
                            <td>
                              <span className={`badge ${order.status === 'ORDERED' ? 'warning' : order.status === 'ACCEPTED' ? 'info' : order.status === 'RESULTED' ? 'success' : 'danger'}`}>
                                {order.status}
                              </span>
                            </td>
                            <td>
                              <div style={{ display: 'flex', gap: '6px' }}>
                                {order.status === 'ORDERED' && (
                                  <>
                                    <button className="btn btn-success" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => handleAcceptLabOrder(order.id)}>
                                      Accept
                                    </button>
                                    <button className="btn btn-danger" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => handleCancelLabOrder(order.id)}>
                                      Cancel
                                    </button>
                                  </>
                                )}
                                {order.status === 'ACCEPTED' && (
                                  <>
                                    <button className="btn" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => setSelectedLabOrder(order)}>
                                      Add Result
                                    </button>
                                    <button className="btn btn-danger" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => handleCancelLabOrder(order.id)}>
                                      Cancel (Fails)
                                    </button>
                                  </>
                                )}
                                {order.status === 'RESULTED' && (
                                  <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>Completed</span>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Lab Result Entry Form */}
              <div className="sub-card">
                <h3>Result Verification</h3>
                {selectedLabOrder ? (
                  <div>
                    <div style={{ background: 'rgba(255,255,255,0.03)', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
                      <strong>Test:</strong> {selectedLabOrder.test_name} ({selectedLabOrder.test_code})<br />
                      <strong>Patient UHID:</strong> {selectedLabOrder.uhid}
                    </div>
                    
                    <div className="form-group">
                      <label>Test Result Readings / Analysis</label>
                      <textarea 
                        className="form-textarea" rows="5" placeholder="e.g. Troponin-T levels: 0.12 ng/mL (Elevated - Critical Alert)"
                        value={labResultVal}
                        onChange={(e) => setLabResultVal(e.target.value)}
                      ></textarea>
                    </div>

                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button className="btn btn-success btn-full" onClick={() => handleResultLabOrder(selectedLabOrder.id)}>
                        Submit & Lock Results
                      </button>
                      <button className="btn btn-secondary" onClick={() => setSelectedLabOrder(null)}>
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '40px 0' }}>
                    Select an "Accepted" order from the queue to input lab report values.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* BILLING & DISCHARGE DESK */}
        {activeTab === 'billing' && (
          <div>
            <div className="panel-header">
              <h2>Billing Ledger & Discharge Desk</h2>
              <p>Verify outstanding charges, clear medical dues, and finalize discharges. Hard billing gates are active.</p>
            </div>

            {billingMessage.text && (
              <div className={billingMessage.type === 'success' ? 'warning-alert' : 'error-alert'} style={{ borderColor: billingMessage.type === 'success' ? 'var(--success)' : 'var(--danger)', color: billingMessage.type === 'success' ? '#6ee7b7' : '#fca5a5', background: billingMessage.type === 'success' ? 'var(--success-light)' : 'var(--danger-light)' }}>
                <strong>{billingMessage.type === 'success' ? '✔️ Action Succeeded: ' : '🚫 Hard Billing Gate Blocked: '}</strong> {billingMessage.text}
              </div>
            )}

            <div className="grid-2col">
              {/* Bills Inquiry */}
              <div className="sub-card">
                <h3>Billing Ledger Inquiry</h3>
                <div className="form-group">
                  <label>Select Active Admission/Encounter</label>
                  <select 
                    className="form-select" required
                    value={billingEncId}
                    onChange={(e) => {
                      setBillingEncId(e.target.value);
                      if (e.target.value) {
                        fetchBillSummary(e.target.value);
                      } else {
                        setBillDetails(null);
                      }
                    }}
                  >
                    <option value="">-- Choose Encounter --</option>
                    {activeEncounters.map(e => (
                      <option key={e.encounter_id} value={e.encounter_id}>
                        {e.patient_name} ({e.uhid}) -- Bed: {e.bed_number}
                      </option>
                    ))}
                  </select>
                </div>

                {billDetails ? (
                  <div style={{ marginTop: '20px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px', marginBottom: '8px' }}>
                      <span>Diagnostic Tests Charges:</span>
                      <span>Rs. {billDetails.details.lab_tests_cost.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px', marginBottom: '8px' }}>
                      <span>Clinical / Prescriptions:</span>
                      <span>Rs. {billDetails.details.prescriptions_cost.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px', marginBottom: '12px' }}>
                      <span>Bed Ward Occupancy Dues:</span>
                      <span>Rs. {billDetails.details.bed_occupancy_cost.toFixed(2)}</span>
                    </div>
                    
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--primary)', marginBottom: '8px' }}>
                      <span>Total Invoice Amount:</span>
                      <span>Rs. {billDetails.total_amount.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.1rem', color: 'var(--success)', marginBottom: '8px' }}>
                      <span>Total Amount Settled:</span>
                      <span>Rs. {billDetails.paid_amount.toFixed(2)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.2rem', fontWeight: 'bold', color: billDetails.total_amount - billDetails.paid_amount > 0 ? 'var(--danger)' : 'var(--success)', borderTop: '2px dashed var(--border-color)', paddingTop: '8px', marginBottom: '20px' }}>
                      <span>Outstanding Balance:</span>
                      <span>Rs. {(billDetails.total_amount - billDetails.paid_amount).toFixed(2)}</span>
                    </div>

                    {billDetails.total_amount - billDetails.paid_amount > 0 ? (
                      <form onSubmit={handleRecordPayment} style={{ border: '1px solid var(--border-color)', padding: '12px', borderRadius: '8px' }}>
                        <div className="form-group">
                          <label>Receive Cash/UPI Payment</label>
                          <input 
                            type="number" className="form-input" placeholder="Enter amount to pay" required
                            value={payAmount}
                            onChange={(e) => setPayAmount(e.target.value)}
                          />
                        </div>
                        <button type="submit" className="btn btn-full btn-success">Record Payment Receipt</button>
                      </form>
                    ) : (
                      <div className="warning-alert" style={{ background: 'var(--success-light)', border: '1px solid var(--success)', color: 'var(--success)' }}>
                        ✔️ Dues completely cleared. Discharge is unblocked.
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ color: 'var(--text-muted)', textAlign: 'center', marginTop: '40px' }}>
                    Select an active encounter to inspect the consolidated billing summary.
                  </div>
                )}
              </div>

              {/* Discharge Controls */}
              <div className="sub-card">
                <h3>Encounter Discharge Finalizer</h3>
                <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginBottom: '20px' }}>
                  Finalizing discharge checks medical bills in real time. For patient deaths, billing gate is bypassed.
                </p>

                <button 
                  className="btn btn-full btn-danger" style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('Normal Discharge')}
                >
                  Request Standard Discharge (Normal)
                </button>
                <button 
                  className="btn btn-full btn-secondary" style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('DAMA')}
                >
                  Discharge Against Medical Advice (DAMA)
                </button>
                <button 
                  className="btn btn-full btn-secondary" style={{ marginBottom: '12px' }}
                  disabled={!billingEncId}
                  onClick={() => handleFinalizeDischarge('Death')}
                >
                  Discharge on Death (Bypasses Gate)
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
