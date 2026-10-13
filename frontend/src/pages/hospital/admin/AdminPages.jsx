import React, { useEffect, useState } from 'react';
import { api } from '../../../api/client';
import { PageHeader, Card, Table, Button, Input, Select, Badge, Toast } from '../../../components/ui';

export function StaffPage() {
  const [rows, setRows] = useState([]);
  const [roles, setRoles] = useState([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('reception');
  const [invite, setInvite] = useState(null);
  const [toast, setToast] = useState('');

  const load = () => api('/api/hospital-admin/staff').then(setRows);
  useEffect(() => {
    load().catch((e) => setToast(e.message));
    api('/api/hospital-admin/roles').then(setRoles).catch(() => {});
  }, []);

  const inviteStaff = async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/hospital-admin/staff/invite', {
        method: 'POST',
        body: JSON.stringify({ email, role }),
      });
      setInvite(data);
      setToast('Invite created');
      load();
    } catch (err) {
      setToast(err.message);
    }
  };

  const disable = async (membershipId) => {
    await api(`/api/hospital-admin/staff/${membershipId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'disabled' }),
    });
    load();
  };

  return (
    <div className="stack">
      <PageHeader title="Staff" subtitle="Invite and manage hospital credentials" />
      <Card title="Invite staff">
        <form className="row" onSubmit={inviteStaff}>
          <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Select label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <div style={{ alignSelf: 'end' }}>
            <Button type="submit">Send invite</Button>
          </div>
        </form>
        {invite && (
          <p className="muted">
            Invite: <a href={invite.inviteUrl}>{invite.inviteUrl}</a>
          </p>
        )}
      </Card>
      <Card title="Directory">
        <Table
          columns={[
            { key: 'full_name', label: 'Name' },
            { key: 'email', label: 'Email' },
            { key: 'role', label: 'Role' },
            {
              key: 'mfa_enabled',
              label: 'MFA',
              render: (r) => <Badge tone={r.mfa_enabled ? 'success' : 'warning'}>{r.mfa_enabled ? 'On' : 'Off'}</Badge>,
            },
            {
              key: 'membership_status',
              label: 'Status',
              render: (r) => <Badge>{r.membership_status}</Badge>,
            },
            {
              key: 'actions',
              label: '',
              render: (r) =>
                r.membership_status === 'active' ? (
                  <Button type="button" variant="secondary" onClick={() => disable(r.membership_id)}>
                    Disable
                  </Button>
                ) : null,
            },
          ]}
          rows={rows}
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}

export function SettingsPage() {
  const [settings, setSettings] = useState(null);
  const [domains, setDomains] = useState('');
  const [toast, setToast] = useState('');
  const [sessions, setSessions] = useState([]);
  const [tariffs, setTariffs] = useState({});
  const [tariffLabels, setTariffLabels] = useState({});
  const [billingLink, setBillingLink] = useState({
    client_id: '',
    api_key: '',
    embed_url: '',
    webhook_secret: '',
    enabled: true,
  });
  const [billingMeta, setBillingMeta] = useState(null);
  const [abdmLink, setAbdmLink] = useState({
    environment: 'sandbox',
    client_id: '',
    client_secret: '',
    hip_id: '',
    cm_id: '',
    enabled: true,
  });
  const [abdmMeta, setAbdmMeta] = useState(null);

  useEffect(() => {
    api('/api/hospital-admin/settings').then((s) => {
      setSettings(s);
      setDomains((s.config?.allowed_sso_domains || []).join(', '));
    });
    api('/api/auth/sessions')
      .then((d) => setSessions(d.sessions || []))
      .catch(() => {});
    api('/api/hospital-admin/tariffs')
      .then((d) => {
        setTariffs(d.tariffs || {});
        setTariffLabels(d.labels || {});
      })
      .catch(() => {});
    api('/api/billing/bridge/link')
      .then((d) => {
        setBillingMeta(d);
        setBillingLink((prev) => ({
          ...prev,
          client_id: d.link?.client_id || '',
          embed_url: d.link?.embed_url || d.defaults?.embedUrl || '',
          enabled: d.link?.enabled !== false,
          api_key: d.link?.has_api_key ? '••••••••••••' : '',
          webhook_secret: d.link?.has_webhook_secret ? '••••••••••••' : '',
        }));
      })
      .catch(() => {});
    api('/api/abdm/link')
      .then((d) => {
        setAbdmMeta(d);
        setAbdmLink((prev) => ({
          ...prev,
          environment: d.link?.environment || 'sandbox',
          client_id: d.link?.client_id || '',
          hip_id: d.link?.hip_id || '',
          cm_id: d.link?.cm_id || '',
          enabled: d.link?.enabled !== false,
          client_secret: d.link?.has_client_secret ? '••••••••••••' : '',
        }));
      })
      .catch(() => {});
  }, []);

  const saveBillingLink = async (e) => {
    e.preventDefault();
    try {
      const body = {
        client_id: billingLink.client_id,
        embed_url: billingLink.embed_url,
        enabled: billingLink.enabled,
      };
      if (billingLink.api_key && !billingLink.api_key.includes('••')) {
        body.api_key = billingLink.api_key;
      }
      if (billingLink.webhook_secret && !billingLink.webhook_secret.includes('••')) {
        body.webhook_secret = billingLink.webhook_secret;
      }
      const saved = await api('/api/billing/bridge/link', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      setBillingMeta((m) => ({ ...m, link: saved.link }));
      setToast('Billing SaaS link saved');
    } catch (err) {
      setToast(err.message);
    }
  };

  const testBilling = async () => {
    try {
      const r = await api('/api/billing/bridge/link/test', { method: 'POST' });
      setToast(r.message || 'Connection OK');
    } catch (err) {
      setToast(err.message);
    }
  };

  const syncMasters = async () => {
    try {
      const r = await api('/api/billing/bridge/sync/masters', { method: 'POST' });
      setToast(`Synced ${r.synced || 0} catalogue items to billing`);
    } catch (err) {
      setToast(err.message);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    const config = {
      ...(settings.config || {}),
      allowed_sso_domains: domains
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean),
      mfa_policy: settings.config?.mfa_policy || { enforce_admins: true, enforce_clinical: false },
      vitals_enabled: settings.config?.vitals_enabled !== false,
      address: settings.config?.address || '',
      phone: settings.config?.phone || '',
      consultation_timings: settings.config?.consultation_timings || '',
      logo_path: settings.config?.logo_path || undefined,
    };
    const updated = await api('/api/hospital-admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ config, license_number: settings.license_number }),
    });
    setSettings(updated);
    setToast('Settings saved');
  };

  const saveAbdmLink = async (e) => {
    e.preventDefault();
    try {
      const body = {
        environment: abdmLink.environment,
        client_id: abdmLink.client_id,
        hip_id: abdmLink.hip_id,
        cm_id: abdmLink.cm_id,
        enabled: abdmLink.enabled,
      };
      if (abdmLink.client_secret && !abdmLink.client_secret.includes('••')) {
        body.client_secret = abdmLink.client_secret;
      }
      const saved = await api('/api/abdm/link', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      setAbdmMeta((m) => ({ ...m, link: saved.link, configured: Boolean(saved.link?.has_client_secret) }));
      setAbdmLink((prev) => ({
        ...prev,
        client_secret: saved.link?.has_client_secret ? '••••••••••••' : '',
      }));
      setToast('ABDM / ABHA credentials saved');
    } catch (err) {
      setToast(err.data?.message || err.message);
    }
  };

  const testAbdm = async () => {
    try {
      const r = await api('/api/abdm/link/test', { method: 'POST' });
      setToast(r.message || 'ABDM session OK');
    } catch (err) {
      setToast(err.data?.message || err.message);
    }
  };

  const registerBridgeUrl = async () => {
    try {
      const r = await api('/api/abdm/bridge/register-url', {
        method: 'POST',
        body: JSON.stringify({ url: abdmMeta?.defaults?.bridgeUrl || undefined }),
      });
      setAbdmMeta((m) => ({
        ...m,
        link: r.link || m?.link,
        bridge_url: r.bridge_url,
        configured: true,
      }));
      setToast(r.message || 'Bridge URL registered');
    } catch (err) {
      setToast(err.data?.message || err.message);
    }
  };

  const registerHipService = async () => {
    try {
      if (!abdmLink.hip_id?.trim()) {
        setToast('Enter a HIP ID first, then Save ABDM credentials, then Register HIP.');
        return;
      }
      const r = await api('/api/abdm/bridge/register-hip', {
        method: 'POST',
        body: JSON.stringify({ hip_id: abdmLink.hip_id.trim() }),
      });
      setAbdmMeta((m) => ({ ...m, link: r.link || m?.link }));
      setAbdmLink((prev) => ({ ...prev, hip_id: r.service?.id || prev.hip_id }));
      setToast(r.message || 'HIP service registered');
    } catch (err) {
      setToast(err.data?.message || err.message);
    }
  };

  const viewBridgeServices = async () => {
    try {
      const r = await api('/api/abdm/bridge/services');
      const summary =
        typeof r.services === 'string'
          ? r.services
          : JSON.stringify(r.services || {}, null, 0).slice(0, 280);
      setToast(`Bridge services OK · ${summary}`);
    } catch (err) {
      setToast(err.data?.message || err.message);
    }
  };

  const saveTariffs = async (e) => {
    e.preventDefault();
    const updated = await api('/api/hospital-admin/tariffs', {
      method: 'PUT',
      body: JSON.stringify({ tariffs }),
    });
    setTariffs(updated.tariffs || tariffs);
    setToast('Hospital tariffs saved (INR)');
  };

  const revoke = async (id) => {
    await api(`/api/auth/sessions/${id}`, { method: 'DELETE' });
    setSessions((s) => s.filter((x) => x.id !== id));
  };

  if (!settings) return <p>Loading…</p>;

  return (
    <div className="stack">
      <PageHeader title="Hospital settings" subtitle={settings.name} />
      <Card>
        <form onSubmit={save}>
          <Input
            label="License number"
            value={settings.license_number || ''}
            onChange={(e) => setSettings({ ...settings, license_number: e.target.value })}
          />
          <Input
            label="Allowed SSO domains (comma-separated)"
            value={domains}
            onChange={(e) => setDomains(e.target.value)}
            placeholder="hospital.org, clinic.in"
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '12px 0' }}>
            <input
              type="checkbox"
              checked={settings.config?.vitals_enabled !== false}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  config: { ...(settings.config || {}), vitals_enabled: e.target.checked },
                })
              }
            />
            <span>Enable vital signs on OPD visit (Weight, Temp, Pulse, BP, SpO2)</span>
          </label>

          <h3 style={{ marginBottom: 8 }}>Hospital letterhead</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Used on printed PDFs such as referral letters (address, phone, timings, logo).
          </p>
          <Input
            label="Hospital address"
            value={settings.config?.address || ''}
            onChange={(e) =>
              setSettings({
                ...settings,
                config: { ...(settings.config || {}), address: e.target.value },
              })
            }
          />
          <Input
            label="Phone"
            value={settings.config?.phone || ''}
            onChange={(e) =>
              setSettings({
                ...settings,
                config: { ...(settings.config || {}), phone: e.target.value },
              })
            }
          />
          <Input
            label="Consultation timings"
            value={settings.config?.consultation_timings || ''}
            placeholder="10:00 AM – 02:00 PM | 07:00 PM – 09:00 PM"
            onChange={(e) =>
              setSettings({
                ...settings,
                config: { ...(settings.config || {}), consultation_timings: e.target.value },
              })
            }
          />
          <div style={{ margin: '12px 0' }}>
            <label className="muted">Hospital logo</label>
            <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const fd = new FormData();
                    fd.append('logo', file);
                    const updated = await api('/api/hospital-admin/settings/logo', {
                      method: 'POST',
                      body: fd,
                    });
                    setSettings(updated);
                    setToast('Logo uploaded');
                  } catch (err) {
                    setToast(err.message || 'Logo upload failed');
                  }
                }}
              />
              {settings.config?.logo_path ? (
                <>
                  <span className="muted" style={{ fontSize: '0.8rem' }}>
                    Logo on file
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        const updated = await api('/api/hospital-admin/settings/logo', {
                          method: 'DELETE',
                        });
                        setSettings(updated);
                        setToast('Logo removed');
                      } catch (err) {
                        setToast(err.message);
                      }
                    }}
                  >
                    Remove logo
                  </Button>
                </>
              ) : (
                <span className="muted">No logo uploaded</span>
              )}
            </div>
          </div>

          <Button type="submit">Save</Button>
        </form>
      </Card>

      <Card title="GST Billing SaaS">
        <p className="muted" style={{ marginTop: 0 }}>
          Link this hospital to{' '}
          <a href={billingMeta?.defaults?.embedUrl || '#'} target="_blank" rel="noreferrer">
            billing.indiansoftwareservices.com
          </a>{' '}
          (HOSPITAL profile). Generate an API key in billing → Integrations / HMS, then paste Client
          ID, API key, and webhook secret here. Set HMS base URL on the billing side to this IndHMS
          URL for payment webhooks.
        </p>
        <form className="stack" onSubmit={saveBillingLink}>
          <Input
            label="Billing Client ID"
            value={billingLink.client_id}
            onChange={(e) => setBillingLink({ ...billingLink, client_id: e.target.value })}
            placeholder="CLI-XXXXXXXX"
            required
          />
          <Input
            label="API key"
            value={billingLink.api_key}
            onChange={(e) => setBillingLink({ ...billingLink, api_key: e.target.value })}
            placeholder="hms_…"
          />
          <Input
            label="Webhook / SSO secret"
            value={billingLink.webhook_secret}
            onChange={(e) => setBillingLink({ ...billingLink, webhook_secret: e.target.value })}
          />
          <Input
            label="Embed URL"
            value={billingLink.embed_url}
            onChange={(e) => setBillingLink({ ...billingLink, embed_url: e.target.value })}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="checkbox"
              checked={billingLink.enabled}
              onChange={(e) => setBillingLink({ ...billingLink, enabled: e.target.checked })}
            />
            <span>Enable billing sync</span>
          </label>
          <div className="row" style={{ gap: 8 }}>
            <Button type="submit">Save billing link</Button>
            <Button type="button" variant="secondary" onClick={testBilling}>
              Test connection
            </Button>
            <Button type="button" variant="secondary" onClick={syncMasters}>
              Sync masters → billing
            </Button>
          </div>
        </form>
      </Card>

      <Card title="ABDM / ABHA (NHA)">
        <p className="muted" style={{ marginTop: 0 }}>
          Paste the sandbox <strong>Client ID</strong> and <strong>Client secret</strong> from NHA.
          After <strong>Test session</strong>, register the HTTPS <strong>Bridge URL</strong> so the
          gateway can call IndHMS. Add a <strong>HIP ID</strong> (sandbox facility id) then{' '}
          <strong>Register HIP</strong>. Callbacks currently ACK with HTTP 202; full discover / FHIR
          push is Milestone 2.
        </p>
        {abdmMeta?.configured && (
          <p className="muted">
            Linked{abdmMeta.link?.last_session_at ? ` · last session ${abdmMeta.link.last_session_at}` : ''}
            {abdmMeta.link?.bridge_url || abdmMeta.bridge_url
              ? ` · bridge ${abdmMeta.link?.bridge_url || abdmMeta.bridge_url}`
              : ''}
            {abdmMeta.link?.bridge_registered_at
              ? ` · registered ${abdmMeta.link.bridge_registered_at}`
              : ''}
            {abdmMeta.link?.last_error ? ` · Last error: ${abdmMeta.link.last_error}` : ''}
          </p>
        )}
        <form className="stack" onSubmit={saveAbdmLink}>
          <Select
            label="Environment"
            value={abdmLink.environment}
            onChange={(e) => setAbdmLink({ ...abdmLink, environment: e.target.value })}
          >
            <option value="sandbox">Sandbox (SBXID_…)</option>
            <option value="production">Production</option>
          </Select>
          <Input
            label="Client ID"
            value={abdmLink.client_id}
            onChange={(e) => setAbdmLink({ ...abdmLink, client_id: e.target.value })}
            placeholder="SBXID_XXXXXX"
            required
          />
          <Input
            label="Client secret"
            value={abdmLink.client_secret}
            onChange={(e) => setAbdmLink({ ...abdmLink, client_secret: e.target.value })}
            placeholder="UUID from NHA approval email"
          />
          <Input
            label="HIP ID (facility id for bridge service)"
            value={abdmLink.hip_id}
            onChange={(e) => setAbdmLink({ ...abdmLink, hip_id: e.target.value })}
            placeholder="e.g. IN000001 until HFR issues the real id"
          />
          <Input
            label="CM ID (optional)"
            value={abdmLink.cm_id}
            onChange={(e) => setAbdmLink({ ...abdmLink, cm_id: e.target.value })}
            placeholder="Leave blank: sbx for sandbox"
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <input
              type="checkbox"
              checked={abdmLink.enabled}
              onChange={(e) => setAbdmLink({ ...abdmLink, enabled: e.target.checked })}
            />
            <span>Enable ABHA scan / consent for this hospital</span>
          </label>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button type="submit">Save ABDM credentials</Button>
            <Button type="button" variant="secondary" onClick={testAbdm}>
              Test session
            </Button>
            <Button type="button" variant="secondary" onClick={registerBridgeUrl}>
              Register bridge URL
            </Button>
            <Button type="button" variant="secondary" onClick={registerHipService}>
              Register HIP
            </Button>
            <Button type="button" variant="secondary" onClick={viewBridgeServices}>
              View bridge services
            </Button>
          </div>
          <p className="muted" style={{ marginBottom: 0, fontSize: '0.85rem' }}>
            Bridge URL that will be sent to NHA:{' '}
            <code>{abdmMeta?.defaults?.bridgeUrl || 'https://indhms.indiansoftwareservices.com'}</code>
          </p>
        </form>
      </Card>

      <Card title="Billing tariffs (INR)">
        <p className="muted" style={{ marginTop: 0 }}>
          These rates drive ward bed-day charges and fallback prices when a medicine / lab item has no catalogue price.
          Item-level prices are managed under Masters.
        </p>
        <form className="stack" onSubmit={saveTariffs}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {Object.keys(tariffs).map((key) => (
              <Input
                key={key}
                label={tariffLabels[key] || key}
                type="number"
                min="0"
                step="0.01"
                value={tariffs[key]}
                onChange={(e) => setTariffs({ ...tariffs, [key]: e.target.value })}
              />
            ))}
          </div>
          <Button type="submit">Save tariffs</Button>
        </form>
      </Card>

      <Card title="Active sessions">
        <Table
          columns={[
            { key: 'createdAt', label: 'Created', render: (r) => r.createdAt },
            { key: 'ip', label: 'IP' },
            { key: 'userAgent', label: 'Agent', render: (r) => (r.userAgent || '').slice(0, 48) },
            {
              key: 'actions',
              label: '',
              render: (r) => (
                <Button type="button" variant="secondary" onClick={() => revoke(r.id)}>
                  Revoke
                </Button>
              ),
            },
          ]}
          rows={sessions}
          empty="No sessions"
        />
      </Card>
      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}
