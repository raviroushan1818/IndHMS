import React, { useEffect, useMemo, useState } from 'react';
import { Search, UserRound, X, Trash2, PackageMinus } from 'lucide-react';
import { api } from '../../api/client';
import { ItemPicker } from './ItemPicker';
import { ScanField } from './ScanField';
import { errMsg, fmtDateTime, fmtMoney, fmtQty, n } from './storeUtils';

function age(dob) {
  if (!dob) return '';
  const y = Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 86400000));
  return Number.isFinite(y) ? `${y}y` : '';
}

export function PatientSearch({ value, onChange, notify }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/store/encounters/search?s=${encodeURIComponent(term)}`)
        .then((r) => {
          setResults(Array.isArray(r) ? r : []);
          setOpen(true);
        })
        .catch((e) => notify.error('Patient search failed', errMsg(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [q, notify]);

  if (value) {
    return (
      <div className="st-patient">
        <UserRound size={20} />
        <div>
          <div className="st-strong">{value.full_name}</div>
          <div className="st-muted st-small">
            {value.uhid} · {age(value.date_of_birth)} {value.gender} · {value.encounter_type}
            {value.bed_number ? ` · ${value.ward_name || 'Ward'} bed ${value.bed_number}` : ''}
          </div>
        </div>
        <button type="button" className="st-icon-btn" onClick={() => onChange(null)} aria-label="Change patient">
          <X size={16} />
        </button>
      </div>
    );
  }

  return (
    <div className="st-picker">
      <div className="st-search">
        <Search size={15} aria-hidden="true" />
        <input
          className="st-input"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => results.length && setOpen(true)}
          placeholder="Find admitted / active patient: name, UHID, phone or bed"
          aria-label="Search patient"
        />
      </div>
      {open && q.trim().length >= 2 && (
        <div className="st-picker-menu">
          {results.map((r) => (
            <button
              type="button"
              key={r.id}
              className="st-picker-opt"
              onClick={() => {
                onChange(r);
                setQ('');
                setOpen(false);
              }}
            >
              <span className="st-picker-name">
                {r.full_name}
                <small>
                  {r.uhid} · {r.encounter_type}
                  {r.bed_number ? ` · bed ${r.bed_number}` : ''}
                  {r.phone_number ? ` · ${r.phone_number}` : ''}
                </small>
              </span>
            </button>
          ))}
          {!results.length && <div className="st-picker-empty">No active patient found</div>}
        </div>
      )}
    </div>
  );
}

export function IssueTab({ notify, locationId, location, items, refresh, version }) {
  const [patient, setPatient] = useState(null);
  const [cart, setCart] = useState([]);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState([]);
  const itemById = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);

  useEffect(() => {
    api(`/api/store/transactions?type=ISSUE&limit=12&location_id=${encodeURIComponent(locationId)}`)
      .then((r) => setRecent(Array.isArray(r) ? r : []))
      .catch(() => {});
  }, [locationId, version]);

  const add = (item) => {
    if (n(item.qty_on_hand) <= 0) {
      notify.warning('Out of stock', `${item.name} has no stock at ${location?.name || 'this location'}.`);
      return;
    }
    setCart((c) => {
      const hit = c.find((l) => l.store_item_id === item.id);
      if (hit) return c.map((l) => (l.store_item_id === item.id ? { ...l, qty: String(n(l.qty) + 1) } : l));
      return [...c, { store_item_id: item.id, qty: '1' }];
    });
  };

  const onBarcode = async (code) => {
    try {
      const it = await api(`/api/store/items/lookup?code=${encodeURIComponent(code)}&location_id=${encodeURIComponent(locationId)}`);
      add(it);
    } catch (e) {
      notify.warning('Not found', errMsg(e));
    }
  };

  const cartTotal = cart.reduce((s, l) => s + n(l.qty) * n(itemById[l.store_item_id]?.price), 0);
  const overStock = cart.find((l) => n(l.qty) > n(itemById[l.store_item_id]?.qty_on_hand));

  const submit = async () => {
    if (!patient || !cart.length) return;
    if (overStock) {
      notify.warning('Not enough stock', `${itemById[overStock.store_item_id]?.name}: only ${fmtQty(itemById[overStock.store_item_id]?.qty_on_hand)} available.`);
      return;
    }
    setBusy(true);
    try {
      await api('/api/store/issues', {
        method: 'POST',
        body: JSON.stringify({
          location_id: locationId,
          encounter_id: patient.id,
          notes: notes.trim() || 'Issued from Hospital Store',
          lines: cart.filter((l) => n(l.qty) > 0).map((l) => ({ store_item_id: l.store_item_id, qty: n(l.qty) })),
        }),
      });
      notify.success('Issued', `${cart.length} item(s) issued to ${patient.full_name} and added to the bill.`);
      setCart([]);
      setNotes('');
      refresh();
    } catch (e) {
      notify.error('Issue failed', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="st-split">
      <div className="st-card">
        <h3 className="st-card-title">1 · Patient</h3>
        <PatientSearch value={patient} onChange={setPatient} notify={notify} />

        <h3 className="st-card-title st-mt-lg">2 · Items</h3>
        <ScanField onCode={onBarcode} placeholder="Scan item barcode" />
        <div className="st-mt">
          <ItemPicker items={items} value="" onChange={add} placeholder="…or search items in this store" />
        </div>

        {cart.length > 0 ? (
          <table className="st-table compact st-mt">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Available</th>
                <th className="num">Qty</th>
                <th className="num">Price</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cart.map((l) => {
                const it = itemById[l.store_item_id] || {};
                const short = n(l.qty) > n(it.qty_on_hand);
                return (
                  <tr key={l.store_item_id}>
                    <td>
                      <div className="st-item-name">{it.name}</div>
                      <div className="st-item-sub">{it.code}</div>
                    </td>
                    <td className={`num ${short ? 'st-text-danger' : 'st-muted'}`}>
                      {fmtQty(it.qty_on_hand)} {it.uom}
                    </td>
                    <td className="num">
                      <input
                        className={`st-input st-w-num ${short ? 'invalid' : ''}`}
                        type="number"
                        min="0.001"
                        step="any"
                        value={l.qty}
                        onChange={(e) => setCart((c) => c.map((x) => (x.store_item_id === l.store_item_id ? { ...x, qty: e.target.value } : x)))}
                      />
                    </td>
                    <td className="num">{it.is_chargeable === false ? <span className="st-muted">Free</span> : it.price != null ? fmtMoney(n(it.price) * n(l.qty)) : '—'}</td>
                    <td>
                      <button
                        type="button"
                        className="st-icon-btn danger"
                        onClick={() => setCart((c) => c.filter((x) => x.store_item_id !== l.store_item_id))}
                        aria-label="Remove"
                      >
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="st-empty small">
            <PackageMinus size={22} />
            <p>Scan or search items to build the issue.</p>
          </div>
        )}

        <label className="st-field st-mt">
          <span>Note</span>
          <input className="st-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional — e.g. dressing change, OT pack" />
        </label>
        <p className="st-small st-muted">
          Stock is taken earliest-expiry first; expired batches are never issued. Chargeable items post to the patient’s bill automatically.
        </p>
        <div className="st-actions-bar">
          {cartTotal > 0 && <span className="st-muted">Bill impact ≈ {fmtMoney(cartTotal)}</span>}
          <button type="button" className="st-btn st-btn-primary st-btn-lg" onClick={submit} disabled={busy || !patient || !cart.length}>
            {busy ? 'Issuing…' : !patient ? 'Select a patient' : `Issue ${cart.length} item${cart.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>

      <div className="st-card">
        <h3 className="st-card-title">Recent issues · {location?.name}</h3>
        {recent.length ? (
          <ul className="st-timeline">
            {recent.map((t) => (
              <li key={t.id}>
                <span className="st-delta out">{fmtQty(t.qty_change)}</span>
                <div>
                  <div className="st-strong">{t.item_name}</div>
                  <div className="st-muted st-small">
                    {t.patient_name || 'No patient'} · {fmtDateTime(t.created_at)}
                    {t.batch_no ? ` · ${t.batch_no}` : ''}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="st-muted">No issues yet.</p>
        )}
      </div>
    </div>
  );
}
