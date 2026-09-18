import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api/client';
import { PageHeader, Card, Stat, Table, Badge, Button, Input, Select, Toast } from '../../components/ui';

export function PlatformDashboard() {
  const [data, setData] = useState(null);
  useEffect(() => {
    api('/api/platform/dashboard').then(setData).catch(console.error);
  }, []);
  const totalHospitals = data?.hospitals?.reduce((s, h) => s + h.count, 0) || 0;
  return (
    <div>
      <PageHeader title="Platform overview" subtitle="Multi-hospital control plane" />
      <div className="grid-stats">
        <Stat label="Hospitals" value={totalHospitals} />
        <Stat label="Users" value={data?.users ?? '—'} />
        <Stat label="Active encounters" value={data?.activeEncounters ?? '—'} />
      </div>
      <Card title="Hospital status">
        <Table
          columns={[
            { key: 'status', label: 'Status' },
            { key: 'count', label: 'Count' },
          ]}
          rows={data?.hospitals || []}
        />
      </Card>
    </div>
  );
}

export function HospitalsPage() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ name: '', code: '', license_number: '', admin_email: '' });
  const [invite, setInvite] = useState(null);
  const [toast, setToast] = useState('');
  const navigate = useNavigate();

  const load = () => api(`/api/platform/hospitals?q=${encodeURIComponent(q)}`).then(setRows);

  useEffect(() => {
    load().catch((e) => setToast(e.message));
  }, []);

  const create = async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/platform/hospitals', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setInvite(data.invite);
      setToast('Hospital created');
      setForm({ name: '', code: '', license_number: '', admin_email: '' });
      load();
    } catch (err) {
      setToast(err.message);
    }
  };

  return (
    <div className="stack">
      <PageHeader title="Hospitals" subtitle="Provision and manage tenant hospitals" />
      <Card title="Create hospital">
        <form className="form-grid" onSubmit={create}>
          <Input label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <Input label="Code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required />
          <Input
            label="License"
            value={form.license_number}
            onChange={(e) => setForm({ ...form, license_number: e.target.value })}
          />
          <Input
            label="Admin email"
            type="email"
            value={form.admin_email}
            onChange={(e) => setForm({ ...form, admin_email: e.target.value })}
            required
          />
          <div style={{ alignSelf: 'end' }}>
            <Button type="submit">Create & invite admin</Button>
          </div>
        </form>
        {invite && (
          <p className="muted">
            Invite URL: <a href={invite.inviteUrl}>{invite.inviteUrl}</a>
          </p>
        )}
      </Card>
      <Card
        title="All hospitals"
        actions={
          <div className="row">
            <Input label="" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button type="button" variant="secondary" onClick={() => load()}>
              Search
            </Button>
          </div>
        }
      >
        <Table
          columns={[
            { key: 'name', label: 'Name', render: (r) => <Link to={`/platform/hospitals/${r.id}`}>{r.name}</Link> },
            { key: 'code', label: 'Code' },
            {
              key: 'status',
              label: 'Status',
              render: (r) => (
                <Badge tone={r.status === 'active' ? 'success' : r.status === 'suspended' ? 'danger' : 'warning'}>
                  {r.status}
                </Badge>
              ),
            },
            { key: 'staff_count', label: 'Staff' },
            { key: 'patient_count', label: 'Patients' },
            {
              key: 'actions',
              label: '',
              render: (r) => (
                <Button type="button" variant="secondary" onClick={() => navigate(`/platform/hospitals/${r.id}`)}>
                  Open
                </Button>
              ),
            },
          ]}
          rows={rows}
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function HospitalDetailPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [toast, setToast] = useState('');

  const load = () => api(`/api/platform/hospitals/${id}`).then(setData);
  useEffect(() => {
    load().catch((e) => setToast(e.message));
  }, [id]);

  const suspend = async () => {
    await api(`/api/platform/hospitals/${id}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Suspended by superadmin' }),
    });
    load();
  };
  const activate = async () => {
    await api(`/api/platform/hospitals/${id}/activate`, { method: 'POST', body: '{}' });
    load();
  };

  if (!data) return <p>Loading…</p>;
  const h = data.hospital;

  return (
    <div className="stack">
      <PageHeader
        title={h.name}
        subtitle={`${h.code} · ${h.license_number || 'No license'}`}
        actions={
          <div className="row">
            {h.status !== 'suspended' ? (
              <Button variant="danger" onClick={suspend}>
                Suspend
              </Button>
            ) : (
              <Button onClick={activate}>Activate</Button>
            )}
          </div>
        }
      />
      <Card title="Staff">
        <Table
          columns={[
            { key: 'full_name', label: 'Name' },
            { key: 'email', label: 'Email' },
            { key: 'role', label: 'Role' },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <Badge>{r.membership_status}</Badge>,
            },
          ]}
          rows={data.staff}
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function PlatformAuditPage() {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    api('/api/platform/audit').then(setRows).catch(console.error);
  }, []);
  return (
    <div>
      <PageHeader title="Platform audit" />
      <Card>
        <Table
          columns={[
            { key: 'timestamp', label: 'When', render: (r) => new Date(r.timestamp).toLocaleString() },
            { key: 'user_email', label: 'User' },
            { key: 'action', label: 'Action' },
            { key: 'tenant_name', label: 'Hospital' },
          ]}
          rows={rows}
        />
      </Card>
    </div>
  );
}
