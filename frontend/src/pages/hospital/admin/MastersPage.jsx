import React, { useEffect, useState } from 'react';
import { api } from '../../../api/client';
import { PageHeader, Card, Table, Button, Input, Select, Badge, Toast } from '../../../components/ui';
import { useNotify } from '../../../components/notify/NotifyContext';
import { useAuth } from '../../../auth/AuthContext';

const ALL_TYPES = [
  { value: 'medicine', label: 'Medicine / formulary' },
  { value: 'equipment', label: 'Equipment / consumable' },
  { value: 'store_consumable', label: 'Store consumable' },
  { value: 'store_linen', label: 'Store linen' },
  { value: 'lab_test', label: 'Lab / radiology test' },
  { value: 'diagnosis', label: 'Diagnosis (ICD)' },
  { value: 'service', label: 'OPD service / procedure' },
  { value: 'complaint', label: 'Complaint / symptom' },
];

const EMPTY_COMPONENT = { code: '', name: '', unit: '', ref_low: '', ref_high: '', ref_note: '' };

function defaultForm(type) {
  return {
    code: '',
    name: '',
    generic: '',
    route: type === 'equipment' ? 'Issue' : 'Oral',
    frequency: type === 'equipment' ? 'STAT' : 'OD',
    defaultDays: type === 'equipment' ? 1 : 5,
    unit: type === 'equipment' ? 'Nos' : 'Tab',
    reorderLevel: '',
    is_chargeable: type === 'store_linen' ? false : true,
    price: '',
    section: 'Laboratory',
  };
}

function buildMeta(type, form, components) {
  if (type === 'lab_test') {
    const cleanComponents = components
      .map((c) => ({
        code: String(c.code || '').trim(),
        name: String(c.name || '').trim(),
        unit: String(c.unit || '').trim(),
        ref_low: c.ref_low === '' || c.ref_low == null ? null : Number(c.ref_low),
        ref_high: c.ref_high === '' || c.ref_high == null ? null : Number(c.ref_high),
        ref_note: String(c.ref_note || '').trim() || undefined,
      }))
      .filter((c) => c.code && c.name);
    return {
      section: form.section || 'Laboratory',
      components: cleanComponents,
      freeform: cleanComponents.length === 0,
      ...(form.price !== '' ? { price: Number(form.price) } : {}),
    };
  }
  if (type === 'medicine' || type === 'equipment' || type === 'store_consumable' || type === 'store_linen') {
    return {
      generic: form.generic || form.name,
      route: form.route || (type.includes('store') ? 'Issue' : 'Oral'),
      frequency: form.frequency || 'STAT',
      defaultDays: Number(form.defaultDays) || 1,
      unit: form.unit,
      category: type,
      reorderLevel:
        form.reorderLevel === '' || form.reorderLevel == null ? undefined : Number(form.reorderLevel),
      is_chargeable: Boolean(form.is_chargeable),
      ...(form.price !== '' ? { price: Number(form.price) } : {}),
    };
  }
  if (type === 'service') {
    return form.price !== '' ? { price: Number(form.price) } : {};
  }
  return {};
}

export function MastersPage() {
  const notify = useNotify();
  const { memberships, tenantId, isSuperadmin } = useAuth();
  const roles = memberships.filter((m) => m.tenant_id === tenantId).map((m) => m.role);
  const isAdmin = roles.includes('hospital_admin') || isSuperadmin;
  const isLabOnly = roles.includes('lab') && !isAdmin;

  const TYPES = isLabOnly ? ALL_TYPES.filter((t) => t.value === 'lab_test') : ALL_TYPES;

  const [type, setType] = useState(isLabOnly ? 'lab_test' : 'medicine');
  const [rows, setRows] = useState([]);
  const [hiddenRows, setHiddenRows] = useState([]);
  const [form, setForm] = useState(defaultForm(isLabOnly ? 'lab_test' : 'medicine'));
  const [components, setComponents] = useState([{ ...EMPTY_COMPONENT }]);
  const [editingCode, setEditingCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [diets, setDiets] = useState([]);
  const [dietForm, setDietForm] = useState({ code: '', name: '', description: '' });
  const [departments, setDepartments] = useState([]);
  const [specialties, setSpecialties] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [doctorMapId, setDoctorMapId] = useState('');
  const [mapping, setMapping] = useState({ departments: [], specialties: [], primaryDepartmentId: '' });
  const [deptForm, setDeptForm] = useState({ code: '', name: '' });
  const [specForm, setSpecForm] = useState({ code: '', name: '', department_id: '' });

  const loadDiets = async () => {
    if (!isAdmin) return;
    const list = await api('/api/diets?active=0').catch(() => []);
    setDiets(Array.isArray(list) ? list : []);
  };

  const load = async (itemType = type) => {
    const [active, hidden] = await Promise.all([
      api(`/api/masters?type=${encodeURIComponent(itemType)}`),
      api(`/api/masters/hidden?type=${encodeURIComponent(itemType)}`).catch(() => []),
    ]);
    setRows(Array.isArray(active) ? active : []);
    setHiddenRows(Array.isArray(hidden) ? hidden : []);
  };

  useEffect(() => {
    load().catch((e) => {
      setToast(e.message);
      notify.error('Could not load masters', e.message);
    });
  }, [type]);

  useEffect(() => {
    loadDiets().catch(() => {});
  }, [isAdmin, tenantId]);

  const loadTaxonomy = async () => {
    if (!isAdmin) return;
    const [tax, docs] = await Promise.all([
      api('/api/hospital-admin/taxonomy').catch(() => ({ departments: [], specialties: [] })),
      api('/api/hospital-admin/taxonomy/doctors').catch(() => []),
    ]);
    setDepartments(Array.isArray(tax.departments) ? tax.departments : []);
    setSpecialties(Array.isArray(tax.specialties) ? tax.specialties : []);
    setDoctors(Array.isArray(docs) ? docs : []);
    if (!doctorMapId && Array.isArray(docs) && docs.length) setDoctorMapId(docs[0].id);
  };

  useEffect(() => {
    loadTaxonomy().catch(() => {});
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin || !doctorMapId) return;
    api(`/api/hospital-admin/taxonomy/doctors/${encodeURIComponent(doctorMapId)}/mappings`)
      .then((d) =>
        setMapping({
          departments: (d.departments || []).map((x) => x.department_id),
          specialties: (d.specialties || []).map((x) => x.specialty_id),
          primaryDepartmentId: (d.departments || []).find((x) => x.is_primary)?.department_id || '',
        })
      )
      .catch(() => setMapping({ departments: [], specialties: [], primaryDepartmentId: '' }));
  }, [isAdmin, doctorMapId]);

  const resetForm = () => {
    setForm(defaultForm(type));
    setComponents([{ ...EMPTY_COMPONENT }]);
    setEditingCode('');
  };

  const startEdit = async (row) => {
    setEditingCode(row.code);
    const m = row.meta || {};
    setForm({
      code: row.code,
      name: row.name || '',
      generic: m.generic || '',
      route: m.route || (type === 'equipment' ? 'Issue' : 'Oral'),
      frequency: m.frequency || (type === 'equipment' ? 'STAT' : 'OD'),
              defaultDays: m.defaultDays != null ? m.defaultDays : type === 'equipment' ? 1 : 5,
              unit: m.unit || (type === 'equipment' ? 'Nos' : 'Tab'),
              reorderLevel: m.reorderLevel != null ? String(m.reorderLevel) : '',
              is_chargeable: m.is_chargeable !== false,
      price: m.price != null ? String(m.price) : '',
      section: m.section || 'Laboratory',
    });

    if (type === 'lab_test') {
      try {
        const panel = await api(`/api/lab-orders/panels/${encodeURIComponent(row.code)}`);
        if (panel.section) {
          setForm((f) => ({ ...f, section: panel.section, name: panel.name || f.name }));
        }
        if (panel.components?.length) {
          setComponents(
            panel.components.map((c) => ({
              code: c.code || '',
              name: c.name || '',
              unit: c.unit || '',
              ref_low: c.ref_low != null ? String(c.ref_low) : '',
              ref_high: c.ref_high != null ? String(c.ref_high) : '',
              ref_note: c.ref_note || '',
            }))
          );
        } else if (Array.isArray(m.components) && m.components.length) {
          setComponents(
            m.components.map((c) => ({
              code: c.code || '',
              name: c.name || '',
              unit: c.unit || '',
              ref_low: c.ref_low != null ? String(c.ref_low) : '',
              ref_high: c.ref_high != null ? String(c.ref_high) : '',
              ref_note: c.ref_note || '',
            }))
          );
        } else {
          setComponents([{ ...EMPTY_COMPONENT }]);
        }
      } catch {
        setComponents(
          Array.isArray(m.components) && m.components.length
            ? m.components.map((c) => ({
                code: c.code || '',
                name: c.name || '',
                unit: c.unit || '',
                ref_low: c.ref_low != null ? String(c.ref_low) : '',
                ref_high: c.ref_high != null ? String(c.ref_high) : '',
                ref_note: c.ref_note || '',
              }))
            : [{ ...EMPTY_COMPONENT }]
        );
      }
    } else {
      setComponents([{ ...EMPTY_COMPONENT }]);
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const meta = buildMeta(type, form, components);
      if (type === 'lab_test') {
        await api(`/api/lab-orders/panels/${encodeURIComponent(form.code)}`, {
          method: 'PUT',
          body: JSON.stringify({
            name: form.name,
            section: meta.section,
            components: meta.components,
            freeform: meta.freeform,
            price: meta.price,
          }),
        });
      } else {
        await api('/api/masters', {
          method: 'POST',
          body: JSON.stringify({
            item_type: type,
            code: form.code,
            name: form.name,
            meta,
          }),
        });
      }
      notify.success(
        editingCode ? 'Catalogue item updated' : 'Catalogue item saved',
        `${form.name} is now active for this hospital.`
      );
      resetForm();
      await load();
    } catch (err) {
      notify.error('Save failed', err.message);
      setToast(err.message);
    } finally {
      setBusy(false);
    }
  };

  const hideItem = async (row) => {
    if (!window.confirm(`Hide “${row.name}” from clinical search for this hospital?`)) return;
    try {
      await api('/api/masters/hide', {
        method: 'POST',
        body: JSON.stringify({ item_type: type, code: row.code, name: row.name }),
      });
      notify.success('Hidden', `${row.name} removed from doctor / lab search.`);
      if (editingCode === row.code) resetForm();
      await load();
    } catch (err) {
      notify.error('Could not hide item', err.message);
    }
  };

  const restoreItem = async (row) => {
    try {
      await api('/api/masters/restore', {
        method: 'POST',
        body: JSON.stringify({ item_type: type, code: row.code }),
      });
      notify.success('Restored', `${row.name} is available again.`);
      await load();
    } catch (err) {
      notify.error('Could not restore item', err.message);
    }
  };

  const typeLabel = TYPES.find((t) => t.value === type)?.label || type;

  return (
    <div className="stack">
      <PageHeader
        title={isLabOnly ? 'Lab test formats' : 'Hospital masters'}
        subtitle="Every built-in and hospital item is editable. Saving creates a hospital override so your catalogue stays under your control."
      />

      <Card title="Catalogue editor">
        <form className="stack" onSubmit={save}>
          {!isLabOnly && (
            <Select
              label="Catalogue type"
              value={type}
              onChange={(e) => {
                const next = e.target.value;
                setType(next);
                setForm(defaultForm(next));
                setComponents([{ ...EMPTY_COMPONENT }]);
                setEditingCode('');
              }}
            >
              {TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          )}

          {editingCode && (
            <div className="muted" style={{ marginBottom: 4 }}>
              Editing <strong>{editingCode}</strong>
              {rows.find((r) => r.code === editingCode)?.source === 'builtin'
                ? ' (built-in — save will create a hospital override)'
                : ' (hospital override)'}
            </div>
          )}

          <div className="row">
            <Input
              label={type === 'diagnosis' || type === 'lab_test' || type === 'complaint' ? 'Code' : 'Item code'}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
              placeholder={type === 'lab_test' ? 'e.g. CBC' : type === 'diagnosis' ? 'e.g. I20.9' : 'e.g. pcm-650'}
              required
              disabled={Boolean(editingCode)}
            />
            <Input
              label="Display name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Name shown to doctors / lab"
              required
            />
          </div>

          {(type === 'medicine' || type === 'equipment' || type === 'store_consumable' || type === 'store_linen') && (
            <div className="row">
              <Input
                label="Generic / short name"
                value={form.generic}
                onChange={(e) => setForm({ ...form, generic: e.target.value })}
              />
              <Input
                label="Route / issue"
                value={form.route}
                onChange={(e) => setForm({ ...form, route: e.target.value })}
              />
              <Input
                label="Frequency"
                value={form.frequency}
                onChange={(e) => setForm({ ...form, frequency: e.target.value })}
              />
              <Input
                label="Default days / qty"
                type="number"
                value={form.defaultDays}
                onChange={(e) => setForm({ ...form, defaultDays: e.target.value })}
              />
              <Input
                label="Unit"
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
              />
              <Input
                label="Price (INR)"
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
              />
              {(type === 'store_consumable' || type === 'store_linen') && (
                <>
                  <Input
                    label="Reorder level"
                    type="number"
                    min="0"
                    value={form.reorderLevel}
                    onChange={(e) => setForm({ ...form, reorderLevel: e.target.value })}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(form.is_chargeable)}
                      onChange={(e) => setForm({ ...form, is_chargeable: e.target.checked })}
                    />
                    Chargeable on patient bill
                  </label>
                </>
              )}
            </div>
          )}

          {(type === 'lab_test' || type === 'service') && (
            <div className="row">
              {type === 'lab_test' && (
                <Input
                  label="Report section"
                  value={form.section}
                  onChange={(e) => setForm({ ...form, section: e.target.value })}
                  placeholder="e.g. Hematology"
                />
              )}
              <Input
                label="Price (INR)"
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                placeholder="Used in hospital billing"
              />
            </div>
          )}

          {type === 'lab_test' && (
            <div className="stack" style={{ gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>Result components (lab report format)</strong>
                <Button
                  type="button"
                  onClick={() => setComponents((prev) => [...prev, { ...EMPTY_COMPONENT }])}
                >
                  Add component
                </Button>
              </div>
              <p className="muted" style={{ margin: 0 }}>
                Rows for Pathology result entry and the lab report PDF. Leave empty for free-text results.
              </p>
              {components.map((c, idx) => (
                <div key={idx} className="row" style={{ alignItems: 'flex-end' }}>
                  <Input
                    label="Code"
                    value={c.code}
                    onChange={(e) => {
                      const next = [...components];
                      next[idx] = { ...next[idx], code: e.target.value };
                      setComponents(next);
                    }}
                    placeholder="WBC"
                  />
                  <Input
                    label="Name"
                    value={c.name}
                    onChange={(e) => {
                      const next = [...components];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setComponents(next);
                    }}
                    placeholder="WBC Count (TC)"
                  />
                  <Input
                    label="Unit"
                    value={c.unit}
                    onChange={(e) => {
                      const next = [...components];
                      next[idx] = { ...next[idx], unit: e.target.value };
                      setComponents(next);
                    }}
                  />
                  <Input
                    label="Ref low"
                    value={c.ref_low}
                    onChange={(e) => {
                      const next = [...components];
                      next[idx] = { ...next[idx], ref_low: e.target.value };
                      setComponents(next);
                    }}
                  />
                  <Input
                    label="Ref high"
                    value={c.ref_high}
                    onChange={(e) => {
                      const next = [...components];
                      next[idx] = { ...next[idx], ref_high: e.target.value };
                      setComponents(next);
                    }}
                  />
                  <Input
                    label="Ref note"
                    value={c.ref_note}
                    onChange={(e) => {
                      const next = [...components];
                      next[idx] = { ...next[idx], ref_note: e.target.value };
                      setComponents(next);
                    }}
                  />
                  <Button
                    type="button"
                    onClick={() => setComponents((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="row" style={{ gap: 8 }}>
            <Button type="submit" disabled={busy}>
              {editingCode ? 'Save changes' : 'Add to hospital catalogue'}
            </Button>
            {editingCode && (
              <Button type="button" onClick={resetForm}>
                Cancel edit
              </Button>
            )}
          </div>
        </form>
      </Card>

      <Card title={`Active ${typeLabel} list`}>
        <Table
          columns={[
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Name' },
            {
              key: 'source',
              label: 'Source',
              render: (r) => (
                <Badge tone={r.source === 'hospital' ? 'success' : 'neutral'}>
                  {r.source === 'hospital' ? 'Hospital' : 'Built-in'}
                </Badge>
              ),
            },
            {
              key: 'meta',
              label: 'Details',
              render: (r) => {
                const m = r.meta || {};
                const price = m.price != null ? `₹${m.price}` : '';
                if (type === 'medicine' || type === 'equipment') {
                  return `${m.route || '—'} · ${m.frequency || '—'} · ${m.unit || ''}${price ? ` · ${price}` : ''}`;
                }
                if (type === 'lab_test') {
                  const n = Array.isArray(m.components) ? m.components.length : null;
                  const section = m.section ? `${m.section} · ` : '';
                  if (n != null) return `${section}${n} components${price ? ` · ${price}` : ''}`;
                  return price || 'Default panel / free-text';
                }
                if (type === 'service' && price) return price;
                return '—';
              },
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (r) => (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <Button type="button" onClick={() => startEdit(r)}>
                    Edit
                  </Button>
                  <Button type="button" onClick={() => hideItem(r)}>
                    Hide
                  </Button>
                </div>
              ),
            },
          ]}
          rows={rows}
          empty="No items in this catalogue yet"
        />
      </Card>

      {hiddenRows.length > 0 && (
        <Card title={`Hidden ${typeLabel} (restore anytime)`}>
          <Table
            columns={[
              { key: 'code', label: 'Code' },
              { key: 'name', label: 'Name' },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Button type="button" onClick={() => restoreItem(r)}>
                      Restore
                    </Button>
                    <Button type="button" onClick={() => startEdit({ ...r, source: 'hospital' })}>
                      Edit
                    </Button>
                  </div>
                ),
              },
            ]}
            rows={hiddenRows}
            empty="No hidden items"
          />
        </Card>
      )}

      {isAdmin && (
        <Card title="Ward diet catalogue">
          <p style={{ marginTop: 0, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Admin-managed diet types for Doctor Station and the Ward Bed Care Chart (Normal, Soft,
            Diabetic, NPO, etc.).
          </p>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                setBusy(true);
                await api('/api/diets', {
                  method: 'POST',
                  body: JSON.stringify(dietForm),
                });
                setDietForm({ code: '', name: '', description: '' });
                await loadDiets();
                notify.success('Diet saved', 'Diet type is available on ward charts.');
              } catch (err) {
                notify.error('Could not save diet', err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Input
                label="Code"
                value={dietForm.code}
                onChange={(e) => setDietForm({ ...dietForm, code: e.target.value })}
                placeholder="SOFT"
                required
              />
              <Input
                label="Name"
                value={dietForm.name}
                onChange={(e) => setDietForm({ ...dietForm, name: e.target.value })}
                placeholder="Soft diet"
                required
              />
              <Input
                label="Description"
                value={dietForm.description}
                onChange={(e) => setDietForm({ ...dietForm, description: e.target.value })}
                placeholder="Optional"
              />
              <Button type="submit" disabled={busy}>
                Save diet
              </Button>
            </div>
          </form>
          <Table
            columns={[
              { key: 'code', label: 'Code' },
              { key: 'name', label: 'Name' },
              { key: 'description', label: 'Description' },
              {
                key: 'is_active',
                label: 'Status',
                render: (r) => (
                  <Badge tone={r.is_active ? 'success' : 'neutral'}>
                    {r.is_active ? 'Active' : 'Inactive'}
                  </Badge>
                ),
              },
              {
                key: 'actions',
                label: 'Actions',
                render: (r) => (
                  <Button
                    type="button"
                    onClick={async () => {
                      try {
                        await api(`/api/diets/${r.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ is_active: !r.is_active }),
                        });
                        await loadDiets();
                      } catch (err) {
                        notify.error('Update failed', err.message);
                      }
                    }}
                  >
                    {r.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                ),
              },
            ]}
            rows={diets}
            empty="No diet types yet — seed creates defaults on deploy"
          />
        </Card>
      )}

      {isAdmin && (
        <Card title="Doctor departments & specialties">
          <div className="stack" style={{ gap: 14 }}>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Input label="Department code" value={deptForm.code} onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })} />
              <Input label="Department name" value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} />
              <Button
                type="button"
                onClick={async () => {
                  await api('/api/hospital-admin/taxonomy/departments', {
                    method: 'POST',
                    body: JSON.stringify(deptForm),
                  });
                  setDeptForm({ code: '', name: '' });
                  await loadTaxonomy();
                }}
              >
                Save department
              </Button>
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Input label="Specialty code" value={specForm.code} onChange={(e) => setSpecForm({ ...specForm, code: e.target.value })} />
              <Input label="Specialty name" value={specForm.name} onChange={(e) => setSpecForm({ ...specForm, name: e.target.value })} />
              <Select label="Department (optional)" value={specForm.department_id} onChange={(e) => setSpecForm({ ...specForm, department_id: e.target.value })}>
                <option value="">Any department</option>
                {departments.filter((d) => d.is_active).map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </Select>
              <Button
                type="button"
                onClick={async () => {
                  await api('/api/hospital-admin/taxonomy/specialties', {
                    method: 'POST',
                    body: JSON.stringify(specForm),
                  });
                  setSpecForm({ code: '', name: '', department_id: '' });
                  await loadTaxonomy();
                }}
              >
                Save specialty
              </Button>
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Select label="Doctor" value={doctorMapId} onChange={(e) => setDoctorMapId(e.target.value)}>
                <option value="">Select doctor</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>{d.full_name}</option>
                ))}
              </Select>
              <Select
                label="Primary department"
                value={mapping.primaryDepartmentId}
                onChange={(e) => setMapping((m) => ({ ...m, primaryDepartmentId: e.target.value }))}
              >
                <option value="">None</option>
                {departments.filter((d) => mapping.departments.includes(d.id)).map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </Select>
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {departments.filter((d) => d.is_active).map((d) => (
                <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={mapping.departments.includes(d.id)}
                    onChange={(e) =>
                      setMapping((m) => ({
                        ...m,
                        departments: e.target.checked
                          ? [...m.departments, d.id]
                          : m.departments.filter((id) => id !== d.id),
                      }))
                    }
                  />
                  Dept: {d.name}
                </label>
              ))}
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {specialties.filter((s) => s.is_active).map((s) => (
                <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={mapping.specialties.includes(s.id)}
                    onChange={(e) =>
                      setMapping((m) => ({
                        ...m,
                        specialties: e.target.checked
                          ? [...m.specialties, s.id]
                          : m.specialties.filter((id) => id !== s.id),
                      }))
                    }
                  />
                  Spec: {s.name}
                </label>
              ))}
            </div>
            <Button
              type="button"
              disabled={!doctorMapId}
              onClick={async () => {
                await api(`/api/hospital-admin/taxonomy/doctors/${encodeURIComponent(doctorMapId)}/mappings`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    department_ids: mapping.departments,
                    specialty_ids: mapping.specialties,
                    primary_department_id: mapping.primaryDepartmentId || null,
                  }),
                });
                notify.success('Doctor mapping saved');
              }}
            >
              Save doctor mapping
            </Button>
          </div>
        </Card>
      )}

      <Toast message={toast} onClose={() => setToast('')} />
    </div>
  );
}
