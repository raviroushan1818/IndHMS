import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, X, Pencil, Building2, Download } from 'lucide-react';
import { api } from '../../api/client';
import { CameraScanner } from './CameraScanner';
import { GST_RATES, ITEM_TYPES, downloadCsv, errMsg, fmtDate, fmtMoney, fmtQty, itemMatches, n, typeLabel } from './storeUtils';

export function CatalogueTab(props) {
  const [view, setView] = useState('items');
  return (
    <div>
      <div className="st-seg st-mb">
        <button type="button" className={view === 'items' ? 'on' : ''} onClick={() => setView('items')}>
          Items
        </button>
        <button type="button" className={view === 'vendors' ? 'on' : ''} onClick={() => setView('vendors')}>
          Vendors
        </button>
      </div>
      {view === 'items' ? <ItemsView {...props} /> : <VendorsView {...props} />}
    </div>
  );
}

function ItemsView({ notify, can, items, refresh }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState(null); // item | {} for new

  const visible = useMemo(
    () => items.filter((i) => (!category || i.item_type === category) && itemMatches(i, query)),
    [items, category, query]
  );

  return (
    <>
      <div className="st-toolbar">
        <div className="st-search">
          <Search size={15} aria-hidden="true" />
          <input className="st-input" placeholder="Search or scan items" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <label className="st-inline-select">
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {ITEM_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="st-btn st-btn-ghost"
          disabled={!visible.length}
          onClick={() =>
            downloadCsv('item-catalogue.csv', [
              { label: 'Code', value: (r) => r.code },
              { label: 'Name', value: (r) => r.name },
              { label: 'Category', value: (r) => typeLabel(r.item_type) },
              { label: 'Barcode', value: (r) => r.barcode },
              { label: 'UOM', value: (r) => r.uom },
              { label: 'HSN', value: (r) => r.hsn_code },
              { label: 'GST %', value: (r) => n(r.gst_rate) },
              { label: 'MRP', value: (r) => r.mrp ?? '' },
              { label: 'Patient price', value: (r) => r.price ?? '' },
              { label: 'Last cost', value: (r) => r.last_purchase_rate ?? '' },
              { label: 'Reorder level', value: (r) => n(r.reorder_level) },
            ], visible)
          }
        >
          <Download size={15} /> Export
        </button>
        {can.admin && (
          <button type="button" className="st-btn st-btn-primary" onClick={() => setEditing({})}>
            <Plus size={15} /> New item
          </button>
        )}
      </div>

      <div className="st-table-wrap">
        <table className="st-table">
          <thead>
            <tr>
              <th>Item</th>
              <th className="st-hide-sm">Category</th>
              <th className="st-hide-md">Barcode</th>
              <th className="st-hide-lg">HSN / GST</th>
              <th className="num st-hide-md">Last cost</th>
              <th className="num">Patient price</th>
              <th className="num st-hide-sm">Reorder</th>
              <th className="num">Stock</th>
              {can.admin && <th />}
            </tr>
          </thead>
          <tbody>
            {!visible.length && (
              <tr>
                <td colSpan={9} className="st-td-empty">
                  {items.length ? 'No items match.' : 'No items yet. Add your first item, or scan a bill to create them automatically.'}
                </td>
              </tr>
            )}
            {visible.map((i) => (
              <tr key={i.id}>
                <td>
                  <div className="st-item-name">{i.name}</div>
                  <div className="st-item-sub">
                    {i.code}
                    {i.manufacturer ? ` · ${i.manufacturer}` : ''}
                  </div>
                </td>
                <td className="st-hide-sm">{typeLabel(i.item_type)}</td>
                <td className="st-hide-md st-mono">{i.barcode || <span className="st-muted">—</span>}</td>
                <td className="st-hide-lg">
                  {i.hsn_code || '—'} · {n(i.gst_rate)}%
                </td>
                <td className="num st-hide-md">{i.last_purchase_rate ? fmtMoney(i.last_purchase_rate) : '—'}</td>
                <td className="num">
                  {i.is_chargeable === false ? <span className="st-muted">Not billed</span> : i.price != null ? fmtMoney(i.price) : <span className="st-text-warning">Not set</span>}
                </td>
                <td className="num st-hide-sm">{n(i.reorder_level) ? fmtQty(i.reorder_level) : '—'}</td>
                <td className="num st-strong">
                  {fmtQty(i.qty_on_hand)} <small className="st-muted">{i.uom}</small>
                </td>
                {can.admin && (
                  <td className="num">
                    <button type="button" className="st-icon-btn" onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>
                      <Pencil size={15} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <ItemModal
          item={editing}
          notify={notify}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

function ItemModal({ item, notify, onClose, onSaved }) {
  const isNew = !item.id;
  const [f, setF] = useState(() => ({
    name: item.name || '',
    code: item.code || '',
    item_type: item.item_type || 'store_consumable',
    uom: item.uom || 'Nos',
    barcode: item.barcode || '',
    manufacturer: item.manufacturer || '',
    hsn_code: item.hsn_code || '',
    gst_rate: String(n(item.gst_rate)),
    mrp: item.mrp ?? '',
    price: item.price ?? '',
    reorder_level: item.reorder_level != null ? String(n(item.reorder_level)) : '',
    max_level: item.max_level ?? '',
    is_chargeable: item.is_chargeable !== false,
  }));
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = {
      ...f,
      code: f.code.trim() || undefined,
      barcode: f.barcode.trim() || null,
      gst_rate: n(f.gst_rate),
      mrp: f.mrp === '' ? null : n(f.mrp),
      price: f.price === '' ? null : n(f.price),
      reorder_level: n(f.reorder_level),
      max_level: f.max_level === '' ? null : n(f.max_level),
    };
    if (!isNew) delete body.code;
    try {
      await api(isNew ? '/api/store/items' : `/api/store/items/${item.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        body: JSON.stringify(body),
      });
      notify.success(isNew ? 'Item created' : 'Item updated', f.name);
      onSaved();
    } catch (e2) {
      notify.error('Save failed', errMsg(e2));
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async () => {
    if (!window.confirm(`Remove “${item.name}” from the active catalogue? Its history is kept.`)) return;
    try {
      await api(`/api/store/items/${item.id}`, { method: 'PATCH', body: JSON.stringify({ is_active: false }) });
      notify.success('Item archived', item.name);
      onSaved();
    } catch (e) {
      notify.error('Could not archive', errMsg(e));
    }
  };

  return (
    <div className="st-modal-backdrop" onMouseDown={onClose}>
      <form className="st-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={save} role="dialog" aria-modal="true">
        <div className="st-modal-head">
          <h3>{isNew ? 'New item' : `Edit ${item.name}`}</h3>
          <button type="button" className="st-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="st-grid-2">
          <label className="st-field st-span-2">
            <span>Name *</span>
            <input className="st-input" value={f.name} onChange={set('name')} required autoFocus />
          </label>
          <label className="st-field">
            <span>Category</span>
            <select className="st-input" value={f.item_type} onChange={set('item_type')}>
              {ITEM_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="st-field">
            <span>Unit</span>
            <input className="st-input" value={f.uom} onChange={set('uom')} placeholder="Nos, Strip, Box, Roll…" />
          </label>
          <label className="st-field">
            <span>Item code</span>
            <input className="st-input st-mono" value={f.code} onChange={set('code')} disabled={!isNew} placeholder={isNew ? 'Auto-generated if blank' : ''} />
          </label>
          <label className="st-field">
            <span>Barcode</span>
            <div className="st-input-group">
              <input className="st-input st-mono" value={f.barcode} onChange={set('barcode')} placeholder="Scan or type" />
              <button type="button" className="st-btn st-btn-ghost" onClick={() => setScan(true)} title="Scan with camera">
                Scan
              </button>
            </div>
          </label>
          <label className="st-field">
            <span>Manufacturer</span>
            <input className="st-input" value={f.manufacturer} onChange={set('manufacturer')} />
          </label>
          <label className="st-field">
            <span>HSN code</span>
            <input className="st-input st-mono" value={f.hsn_code} onChange={set('hsn_code')} />
          </label>
          <label className="st-field">
            <span>GST rate</span>
            <select className="st-input" value={f.gst_rate} onChange={set('gst_rate')}>
              {[...new Set([...GST_RATES, n(f.gst_rate)])].sort((a, b) => a - b).map((g) => (
                <option key={g} value={String(g)}>
                  {g}%
                </option>
              ))}
            </select>
          </label>
          <label className="st-field">
            <span>MRP (₹)</span>
            <input className="st-input" type="number" min="0" step="0.01" value={f.mrp} onChange={set('mrp')} />
          </label>
          <label className="st-field">
            <span>Patient price (₹)</span>
            <input className="st-input" type="number" min="0" step="0.01" value={f.price} onChange={set('price')} placeholder="Billed per unit issued" />
          </label>
          <label className="st-field">
            <span>Reorder level</span>
            <input className="st-input" type="number" min="0" step="any" value={f.reorder_level} onChange={set('reorder_level')} />
          </label>
          <label className="st-field">
            <span>Max stock level</span>
            <input className="st-input" type="number" min="0" step="any" value={f.max_level} onChange={set('max_level')} placeholder="Optional" />
          </label>
          <label className="st-check st-span-2">
            <input type="checkbox" checked={f.is_chargeable} onChange={set('is_chargeable')} />
            <span>Charge patients when this item is issued</span>
          </label>
        </div>
        <div className="st-actions-bar">
          {!isNew && (
            <button type="button" className="st-btn st-btn-ghost danger" onClick={deactivate}>
              Archive
            </button>
          )}
          <span className="st-grow" />
          <button type="button" className="st-btn st-btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="st-btn st-btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save item'}
          </button>
        </div>
        <CameraScanner
          open={scan}
          onClose={() => setScan(false)}
          onCode={(code) => {
            setScan(false);
            setF((x) => ({ ...x, barcode: code }));
          }}
        />
      </form>
    </div>
  );
}

function VendorsView({ notify, can, version, refresh }) {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState(null);

  useEffect(() => {
    api('/api/store/vendors')
      .then((r) => setRows(Array.isArray(r) ? r : []))
      .catch((e) => notify.error('Vendors unavailable', errMsg(e)));
  }, [version, notify]);

  const save = async (e) => {
    e.preventDefault();
    try {
      await api('/api/store/vendors', { method: 'POST', body: JSON.stringify(form) });
      notify.success('Vendor saved', form.name);
      setForm(null);
      refresh();
    } catch (e2) {
      notify.error('Save failed', errMsg(e2));
    }
  };

  return (
    <>
      <div className="st-toolbar">
        <p className="st-muted st-small st-grow">Vendors are also created automatically when you receive a bill.</p>
        {can.admin && (
          <button type="button" className="st-btn st-btn-primary" onClick={() => setForm({ name: '', gstin: '', phone: '', email: '', address: '' })}>
            <Plus size={15} /> New vendor
          </button>
        )}
      </div>
      {rows.length ? (
        <div className="st-table-wrap">
          <table className="st-table">
            <thead>
              <tr>
                <th>Vendor</th>
                <th className="st-hide-sm">GSTIN</th>
                <th className="st-hide-md">Contact</th>
                <th className="num">Bills</th>
                <th className="num">Purchases</th>
                <th className="st-hide-sm">Last bill</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id} className={can.admin ? 'st-row-click' : ''} onClick={() => can.admin && setForm({ ...v })}>
                  <td className="st-strong">{v.name}</td>
                  <td className="st-hide-sm st-mono">{v.gstin || '—'}</td>
                  <td className="st-hide-md">{[v.phone, v.email].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="num">{v.grn_count}</td>
                  <td className="num">{fmtMoney(v.total_purchases)}</td>
                  <td className="st-hide-sm">{v.last_grn_at ? fmtDate(v.last_grn_at) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="st-empty">
          <Building2 size={28} />
          <p>No vendors yet.</p>
        </div>
      )}

      {form && (
        <div className="st-modal-backdrop" onMouseDown={() => setForm(null)}>
          <form className="st-modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={save}>
            <div className="st-modal-head">
              <h3>{form.id ? form.name : 'New vendor'}</h3>
              <button type="button" className="st-icon-btn" onClick={() => setForm(null)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="st-grid-2">
              <label className="st-field st-span-2">
                <span>Name *</span>
                <input className="st-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required disabled={Boolean(form.id)} />
              </label>
              <label className="st-field">
                <span>GSTIN</span>
                <input className="st-input st-mono" maxLength={15} value={form.gstin || ''} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} />
              </label>
              <label className="st-field">
                <span>Phone</span>
                <input className="st-input" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>
              <label className="st-field st-span-2">
                <span>Email</span>
                <input className="st-input" type="email" value={form.email || ''} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
              <label className="st-field st-span-2">
                <span>Address</span>
                <textarea className="st-input" rows={2} value={form.address || ''} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </label>
            </div>
            <div className="st-actions-bar">
              <button type="button" className="st-btn st-btn-ghost" onClick={() => setForm(null)}>
                Cancel
              </button>
              <button type="submit" className="st-btn st-btn-primary">
                Save vendor
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
