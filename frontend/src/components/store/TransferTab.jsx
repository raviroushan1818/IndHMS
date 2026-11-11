import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Trash2, ArrowLeftRight } from 'lucide-react';
import { api } from '../../api/client';
import { ItemPicker } from './ItemPicker';
import { ScanField } from './ScanField';
import { errMsg, fmtDateTime, fmtQty, n } from './storeUtils';

export function TransferTab({ notify, locationId, location, locations, items, refresh, version }) {
  const [toId, setToId] = useState('');
  const [cart, setCart] = useState([]);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState([]);
  const itemById = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const targets = locations.filter((l) => l.id !== locationId);

  useEffect(() => {
    if (toId === locationId) setToId('');
  }, [locationId, toId]);

  useEffect(() => {
    api(`/api/store/transactions?type=TRANSFER_OUT&limit=12&location_id=${encodeURIComponent(locationId)}`)
      .then((r) => setRecent(Array.isArray(r) ? r : []))
      .catch(() => {});
  }, [locationId, version]);

  const add = (item) => {
    if (n(item.qty_on_hand) <= 0) {
      notify.warning('Out of stock', `${item.name} has no stock at ${location?.name}.`);
      return;
    }
    setCart((c) => (c.some((l) => l.store_item_id === item.id) ? c : [...c, { store_item_id: item.id, qty: '1' }]));
  };

  const onBarcode = async (code) => {
    try {
      add(await api(`/api/store/items/lookup?code=${encodeURIComponent(code)}&location_id=${encodeURIComponent(locationId)}`));
    } catch (e) {
      notify.warning('Not found', errMsg(e));
    }
  };

  const submit = async () => {
    const short = cart.find((l) => n(l.qty) > n(itemById[l.store_item_id]?.qty_on_hand));
    if (short) {
      notify.warning('Not enough stock', `${itemById[short.store_item_id]?.name}: only ${fmtQty(itemById[short.store_item_id]?.qty_on_hand)} available.`);
      return;
    }
    setBusy(true);
    try {
      const res = await api('/api/store/transfers', {
        method: 'POST',
        body: JSON.stringify({
          from_location_id: locationId,
          to_location_id: toId,
          notes: notes.trim() || null,
          lines: cart.filter((l) => n(l.qty) > 0).map((l) => ({ store_item_id: l.store_item_id, qty: n(l.qty) })),
        }),
      });
      const to = locations.find((l) => l.id === toId)?.name;
      notify.success('Transferred', `${res.lines} item(s) moved to ${to} · ${res.reference}`);
      setCart([]);
      setNotes('');
      refresh();
    } catch (e) {
      notify.error('Transfer failed', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="st-split">
      <div className="st-card">
        <div className="st-transfer-route">
          <div className="st-field">
            <span>From</span>
            <div className="st-route-box">{location?.name}</div>
          </div>
          <ArrowRight size={20} className="st-muted" />
          <label className="st-field">
            <span>To</span>
            <select className="st-input" value={toId} onChange={(e) => setToId(e.target.value)}>
              <option value="">Choose destination</option>
              {targets.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <ScanField onCode={onBarcode} placeholder="Scan item barcode" />
        <div className="st-mt">
          <ItemPicker items={items} value="" onChange={add} placeholder="…or search items to move" />
        </div>

        {cart.length ? (
          <table className="st-table compact st-mt">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Available</th>
                <th className="num">Move</th>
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
                    <td className={`num ${short ? 'st-text-danger' : 'st-muted'}`}>{fmtQty(it.qty_on_hand)}</td>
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
                    <td>
                      <button type="button" className="st-icon-btn danger" onClick={() => setCart((c) => c.filter((x) => x !== l))} aria-label="Remove">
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
            <ArrowLeftRight size={22} />
            <p>Add items to move between stores — e.g. Central Store → ICU pantry.</p>
          </div>
        )}

        <label className="st-field st-mt">
          <span>Note</span>
          <input className="st-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional — indent no., reason" />
        </label>
        <p className="st-small st-muted">Batch numbers and expiry dates travel with the stock.</p>
        <div className="st-actions-bar">
          <button type="button" className="st-btn st-btn-primary st-btn-lg" onClick={submit} disabled={busy || !toId || !cart.length}>
            {busy ? 'Transferring…' : 'Transfer stock'}
          </button>
        </div>
      </div>

      <div className="st-card">
        <h3 className="st-card-title">Recent transfers out</h3>
        {recent.length ? (
          <ul className="st-timeline">
            {recent.map((t) => (
              <li key={t.id}>
                <span className="st-delta out">{fmtQty(t.qty_change)}</span>
                <div>
                  <div className="st-strong">{t.item_name}</div>
                  <div className="st-muted st-small">
                    {t.notes} · {fmtDateTime(t.created_at)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="st-muted">No transfers yet.</p>
        )}
      </div>
    </div>
  );
}
