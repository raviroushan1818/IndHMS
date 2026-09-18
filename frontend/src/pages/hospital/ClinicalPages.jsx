import React, { useCallback, useEffect, useState } from 'react';
import { api, getAccessToken, getTenantId } from '../../api/client';
import { PageHeader, Card, Stat, Table, Button, Input, Select, Badge, Toast } from '../../components/ui';

function useHospitalRealtime(onEvent) {
  useEffect(() => {
    const token = getAccessToken();
    const tenantId = getTenantId();
    if (!token || !tenantId) return undefined;
    const ws = new WebSocket(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/?token=${encodeURIComponent(token)}&tenantId=${tenantId}`
    );
    ws.onmessage = (ev) => {
      try {
        onEvent(JSON.parse(ev.data));
      } catch {
        /* ignore */
      }
    };
    return () => ws.close();
  }, [onEvent]);
}

export function HospitalDashboard() {
  const [data, setData] = useState(null);
  const load = useCallback(() => {
    api('/api/hospital/summary').then(setData).catch(console.error);
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useHospitalRealtime(load);

  return (
    <div>
      <PageHeader
        title={data?.hospital?.name || 'Hospital dashboard'}
        subtitle="Operational snapshot"
      />
      <div className="grid-stats">
        <Stat label="Vacant beds" value={data?.vacantBeds ?? '—'} />
        <Stat label="Active encounters" value={data?.activeEncounters ?? '—'} />
        <Stat label="Pending labs" value={data?.pendingLabs ?? '—'} />
        <Stat label="Open bills" value={data?.unpaidBills ?? '—'} />
      </div>
    </div>
  );
}

export function ReceptionPage() {
  const [patients, setPatients] = useState([]);
  const [beds, setBeds] = useState([]);
  const [toast, setToast] = useState('');
  const [reg, setReg] = useState({
    full_name: '',
    gender: 'Male',
    date_of_birth: '',
    phone_number: '',
    abha_id: '',
    abha_number: '',
  });
  const [admit, setAdmit] = useState({ uhid: '', encounter_type: 'OPD', bed_id: '' });

  const load = useCallback(async () => {
    const [p, b] = await Promise.all([api('/api/patients'), api('/api/beds')]);
    setPatients(p);
    setBeds(b.filter((x) => x.bed_status === 'VACANT'));
  }, []);

  useEffect(() => {
    load().catch((e) => setToast(e.message));
  }, [load]);
  useHospitalRealtime(load);

  const register = async (e) => {
    e.preventDefault();
    try {
      const created = await api('/api/patients', { method: 'POST', body: JSON.stringify(reg) });
      setToast(`Registered ${created.uhid}`);
      setAdmit((a) => ({ ...a, uhid: created.uhid }));
      load();
    } catch (err) {
      setToast(err.message);
    }
  };

  const abha = async () => {
    const profile = await api('/api/abdm/share', { method: 'POST', body: '{}' });
    setReg((r) => ({ ...r, ...profile }));
  };

  const doAdmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/encounters', { method: 'POST', body: JSON.stringify(admit) });
      setToast('Admission created');
      load();
    } catch (err) {
      setToast(err.message);
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Reception" subtitle="Registration and admission" />
      <Card title="Register patient" actions={<Button type="button" variant="secondary" onClick={abha}>Scan ABHA</Button>}>
        <form className="form-grid" onSubmit={register}>
          <Input label="Full name" value={reg.full_name} onChange={(e) => setReg({ ...reg, full_name: e.target.value })} required />
          <Select label="Gender" value={reg.gender} onChange={(e) => setReg({ ...reg, gender: e.target.value })}>
            <option>Male</option>
            <option>Female</option>
            <option>Other</option>
          </Select>
          <Input label="DOB" type="date" value={reg.date_of_birth} onChange={(e) => setReg({ ...reg, date_of_birth: e.target.value })} required />
          <Input label="Phone" value={reg.phone_number} onChange={(e) => setReg({ ...reg, phone_number: e.target.value })} />
          <Input label="ABHA ID" value={reg.abha_id} onChange={(e) => setReg({ ...reg, abha_id: e.target.value })} />
          <Input label="ABHA number" value={reg.abha_number} onChange={(e) => setReg({ ...reg, abha_number: e.target.value })} />
          <div style={{ alignSelf: 'end' }}>
            <Button type="submit">Register</Button>
          </div>
        </form>
      </Card>
      <Card title="Admit / create encounter">
        <form className="form-grid" onSubmit={doAdmit}>
          <Input label="UHID" value={admit.uhid} onChange={(e) => setAdmit({ ...admit, uhid: e.target.value })} required />
          <Select
            label="Type"
            value={admit.encounter_type}
            onChange={(e) => setAdmit({ ...admit, encounter_type: e.target.value })}
          >
            <option value="OPD">OPD</option>
            <option value="IPD">IPD</option>
            <option value="EMERGENCY">EMERGENCY</option>
          </Select>
          {(admit.encounter_type === 'IPD' || admit.encounter_type === 'EMERGENCY') && (
            <Select label="Bed" value={admit.bed_id} onChange={(e) => setAdmit({ ...admit, bed_id: e.target.value })}>
              <option value="">Select bed</option>
              {beds.map((b) => (
                <option key={b.bed_id} value={b.bed_id}>
                  {b.ward_name} / {b.bed_number}
                </option>
              ))}
            </Select>
          )}
          <div style={{ alignSelf: 'end' }}>
            <Button type="submit">Admit</Button>
          </div>
        </form>
      </Card>
      <Card title="Recent patients">
        <Table
          columns={[
            { key: 'uhid', label: 'UHID' },
            { key: 'full_name', label: 'Name' },
            { key: 'phone_number', label: 'Phone' },
            { key: 'abha_id', label: 'ABHA' },
          ]}
          rows={patients}
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function WardsPage() {
  const [beds, setBeds] = useState([]);
  const [toast, setToast] = useState('');
  const load = useCallback(() => api('/api/beds').then(setBeds), []);
  useEffect(() => {
    load().catch((e) => setToast(e.message));
  }, [load]);
  useHospitalRealtime(load);

  const clean = async (id) => {
    try {
      await api(`/api/beds/${id}/clean`, { method: 'POST', body: '{}' });
      load();
    } catch (e) {
      setToast(e.message);
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Wards & beds" />
      <Card>
        <Table
          columns={[
            { key: 'ward_name', label: 'Ward' },
            { key: 'bed_number', label: 'Bed' },
            {
              key: 'bed_status',
              label: 'Status',
              render: (r) => (
                <Badge
                  tone={
                    r.bed_status === 'VACANT' ? 'success' : r.bed_status === 'OCCUPIED' ? 'info' : 'warning'
                  }
                >
                  {r.bed_status}
                </Badge>
              ),
            },
            { key: 'patient_name', label: 'Patient' },
            { key: 'uhid', label: 'UHID' },
            {
              key: 'actions',
              label: '',
              render: (r) =>
                r.bed_status === 'PENDING_CLEANING' ? (
                  <Button type="button" variant="secondary" onClick={() => clean(r.bed_id)}>
                    Mark clean
                  </Button>
                ) : null,
            },
          ]}
          rows={beds}
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function DoctorPage() {
  const [encounters, setEncounters] = useState([]);
  const [selected, setSelected] = useState('');
  const [drugQ, setDrugQ] = useState('');
  const [drugs, setDrugs] = useState([]);
  const [items, setItems] = useState([]);
  const [notes, setNotes] = useState('');
  const [testQ, setTestQ] = useState('');
  const [tests, setTests] = useState([]);
  const [toast, setToast] = useState('');

  useEffect(() => {
    api('/api/encounters/active').then(setEncounters).catch((e) => setToast(e.message));
  }, []);

  useEffect(() => {
    if (!drugQ) return setDrugs([]);
    const t = setTimeout(() => {
      api(`/api/drugs/suggest?q=${encodeURIComponent(drugQ)}`).then(setDrugs);
    }, 200);
    return () => clearTimeout(t);
  }, [drugQ]);

  useEffect(() => {
    if (!testQ) return setTests([]);
    const t = setTimeout(() => {
      api(`/api/tests/suggest?q=${encodeURIComponent(testQ)}`).then(setTests);
    }, 200);
    return () => clearTimeout(t);
  }, [testQ]);

  const enc = encounters.find((e) => e.id === selected);

  const saveRx = async () => {
    if (!enc) return;
    try {
      await api('/api/prescriptions', {
        method: 'POST',
        body: JSON.stringify({
          encounter_id: enc.id,
          uhid: enc.uhid,
          items,
          clinical_notes: notes,
        }),
      });
      setToast('Prescription saved');
      setItems([]);
      setNotes('');
    } catch (e) {
      setToast(e.message);
    }
  };

  const orderLab = async (test) => {
    if (!enc) return;
    try {
      await api('/api/lab-orders', {
        method: 'POST',
        body: JSON.stringify({
          encounter_id: enc.id,
          uhid: enc.uhid,
          test_code: test.code,
          test_name: test.name,
        }),
      });
      setToast(`Ordered ${test.name}`);
    } catch (e) {
      setToast(e.message);
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Doctor workstation" subtitle="Prescriptions and lab orders" />
      <Card title="Active encounters">
        <Select label="Encounter" value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Select</option>
          {encounters.map((e) => (
            <option key={e.id} value={e.id}>
              {e.uhid} — {e.full_name} ({e.encounter_type})
            </option>
          ))}
        </Select>
      </Card>
      {enc && (
        <>
          <Card title="Write prescription">
            <Input label="Find drug" value={drugQ} onChange={(e) => setDrugQ(e.target.value)} />
            <div className="row">
              {drugs.map((d) => (
                <Button
                  key={d.id}
                  type="button"
                  variant="secondary"
                  onClick={() => setItems([...items, { drug_id: d.id, name: d.name, dose: '1', route: d.route, frequency: d.frequency, days: d.defaultDays }])}
                >
                  + {d.name}
                </Button>
              ))}
            </div>
            <Table
              columns={[
                { key: 'name', label: 'Drug' },
                { key: 'frequency', label: 'Freq' },
                { key: 'days', label: 'Days' },
              ]}
              rows={items}
              empty="No drugs added"
            />
            <Input label="Clinical notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <Button type="button" onClick={saveRx} disabled={!items.length}>
              Save prescription
            </Button>
          </Card>
          <Card title="Order lab test">
            <Input label="Find test" value={testQ} onChange={(e) => setTestQ(e.target.value)} />
            <div className="row">
              {tests.map((t) => (
                <Button key={t.code} type="button" variant="secondary" onClick={() => orderLab(t)}>
                  {t.name}
                </Button>
              ))}
            </div>
          </Card>
        </>
      )}
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function LabPage() {
  const [orders, setOrders] = useState([]);
  const [toast, setToast] = useState('');
  const [resultVal, setResultVal] = useState('');

  const load = useCallback(() => api('/api/lab-orders').then(setOrders), []);
  useEffect(() => {
    load().catch((e) => setToast(e.message));
  }, [load]);
  useHospitalRealtime(load);

  const act = async (id, action, body = {}) => {
    try {
      await api(`/api/lab-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) });
      load();
    } catch (e) {
      setToast(e.message);
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Laboratory" />
      <Card>
        <Table
          columns={[
            { key: 'uhid', label: 'UHID' },
            { key: 'test_name', label: 'Test' },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <Badge>{r.status}</Badge>,
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div className="row">
                  {r.status === 'ORDERED' && (
                    <>
                      <Button type="button" variant="secondary" onClick={() => act(r.id, 'accept')}>
                        Accept
                      </Button>
                      <Button type="button" variant="danger" onClick={() => act(r.id, 'cancel')}>
                        Cancel
                      </Button>
                    </>
                  )}
                  {(r.status === 'ACCEPTED' || r.status === 'ORDERED') && r.status !== 'ORDERED' && (
                    <>
                      <Input
                        label=""
                        placeholder="Result"
                        value={resultVal}
                        onChange={(e) => setResultVal(e.target.value)}
                      />
                      <Button
                        type="button"
                        onClick={() => act(r.id, 'result', { result_data: { value: resultVal } })}
                      >
                        Submit
                      </Button>
                    </>
                  )}
                  {r.status === 'ACCEPTED' && (
                    <Button
                      type="button"
                      onClick={() => act(r.id, 'result', { result_data: { value: resultVal || 'Normal' } })}
                    >
                      Result
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
          rows={orders}
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function BillingPage() {
  const [encounters, setEncounters] = useState([]);
  const [selected, setSelected] = useState('');
  const [bill, setBill] = useState(null);
  const [amount, setAmount] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    api('/api/encounters/active').then(setEncounters).catch((e) => setToast(e.message));
  }, []);

  const loadBill = async (id) => {
    setSelected(id);
    if (!id) return setBill(null);
    try {
      setBill(await api(`/api/billing/encounter/${id}`));
    } catch (e) {
      setToast(e.message);
    }
  };

  const pay = async () => {
    try {
      await api(`/api/billing/encounter/${selected}/pay`, {
        method: 'POST',
        body: JSON.stringify({ amount: parseFloat(amount) }),
      });
      setToast('Payment recorded');
      loadBill(selected);
    } catch (e) {
      setToast(e.message);
    }
  };

  const discharge = async () => {
    try {
      await api(`/api/encounters/${selected}/discharge`, {
        method: 'POST',
        body: JSON.stringify({ discharge_type: 'Normal Discharge' }),
      });
      setToast('Discharged');
      setEncounters(await api('/api/encounters/active'));
      setBill(null);
    } catch (e) {
      setToast(e.message);
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Billing" subtitle="Payments and discharge gate" />
      <Card>
        <Select label="Active encounter" value={selected} onChange={(e) => loadBill(e.target.value)}>
          <option value="">Select</option>
          {encounters.map((e) => (
            <option key={e.id} value={e.id}>
              {e.uhid} — {e.full_name}
            </option>
          ))}
        </Select>
        {bill && (
          <div className="stack">
            <div className="grid-stats">
              <Stat label="Total" value={`₹${bill.total_amount}`} />
              <Stat label="Paid" value={`₹${bill.paid_amount}`} />
              <Stat label="Status" value={bill.status} />
            </div>
            <div className="row">
              <Input label="Pay amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <div style={{ alignSelf: 'end' }}>
                <Button type="button" onClick={pay}>
                  Record payment
                </Button>
              </div>
              <div style={{ alignSelf: 'end' }}>
                <Button type="button" variant="secondary" onClick={discharge}>
                  Discharge
                </Button>
              </div>
            </div>
          </div>
        )}
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}
