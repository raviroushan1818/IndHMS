import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';

export function StorePanel({ notify }) {
  const [locations, setLocations] = useState([]);
  const [locationId, setLocationId] = useState('');
  const [stockRows, setStockRows] = useState([]);
  const [itemQuery, setItemQuery] = useState('');
  const [items, setItems] = useState([]);
  const [encounterId, setEncounterId] = useState('');
  const [issueItemId, setIssueItemId] = useState('');
  const [issueQty, setIssueQty] = useState('1');
  const [requisitions, setRequisitions] = useState([]);
  const [grnLines, setGrnLines] = useState([{ store_item_id: '', qty: '1' }]);
  const [grnVendor, setGrnVendor] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [locs, stock, reqs] = await Promise.all([
      api('/api/store/locations'),
      api('/api/store/stock'),
      api('/api/store/requisitions?status=REQUESTED').catch(() => []),
    ]);
    setLocations(Array.isArray(locs) ? locs : []);
    setStockRows(Array.isArray(stock) ? stock : []);
    setRequisitions(Array.isArray(reqs) ? reqs : []);
    if (!locationId && Array.isArray(locs) && locs.length) setLocationId(locs[0].id);
  };

  useEffect(() => {
    load().catch((e) => notify.error('Store load failed', e.message));
  }, []);

  useEffect(() => {
    const q = itemQuery.trim();
    if (!q) {
      setItems([]);
      return;
    }
    api(`/api/store/items?s=${encodeURIComponent(q)}${locationId ? `&location=${encodeURIComponent(locationId)}` : ''}`)
      .then((rows) => setItems(Array.isArray(rows) ? rows : []))
      .catch((e) => notify.error('Item search failed', e.message));
  }, [itemQuery, locationId]);

  const lowStock = useMemo(
    () => stockRows.filter((r) => Number(r.qty_on_hand || 0) <= Number(r.reorder_level || 0)),
    [stockRows]
  );

  const submitIssue = async (e) => {
    e.preventDefault();
    if (!locationId || !issueItemId || !encounterId) return;
    setBusy(true);
    try {
      await api('/api/store/issues', {
        method: 'POST',
        body: JSON.stringify({
          location_id: locationId,
          store_item_id: issueItemId,
          encounter_id: encounterId,
          qty: Number(issueQty || 1),
          notes: 'Issued from Hospital Store desk',
        }),
      });
      notify.success('Issue recorded', 'Store issue linked to encounter and billing.');
      setIssueQty('1');
      await load();
    } catch (e2) {
      notify.error('Issue failed', e2.message);
    } finally {
      setBusy(false);
    }
  };

  const submitGrn = async (e) => {
    e.preventDefault();
    if (!locationId) return;
    setBusy(true);
    try {
      await api('/api/store/grn', {
        method: 'POST',
        body: JSON.stringify({
          location_id: locationId,
          vendor_name: grnVendor,
          lines: grnLines
            .map((l) => ({ store_item_id: l.store_item_id, qty: Number(l.qty || 0) }))
            .filter((l) => l.store_item_id && l.qty > 0),
        }),
      });
      notify.success('GRN posted', 'Stock received into selected location.');
      setGrnLines([{ store_item_id: '', qty: '1' }]);
      setGrnVendor('');
      await load();
    } catch (e2) {
      notify.error('GRN failed', e2.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="panel-header">
        <h2>Hospital Store</h2>
        <p>Stock overview, quick GRN, and patient-linked issue.</p>
      </div>
      <div className="sub-card" style={{ marginBottom: 14 }}>
        <label className="field-label">Store location</label>
        <select className="form-select" value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">Select location</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>
      </div>

      <div className="grid-2col">
        <div className="sub-card">
          <h3>Issue to patient</h3>
          <form onSubmit={submitIssue} className="stack">
            <input className="form-input" placeholder="Search item name/code" value={itemQuery} onChange={(e) => setItemQuery(e.target.value)} />
            <select className="form-select" value={issueItemId} onChange={(e) => setIssueItemId(e.target.value)} required>
              <option value="">Select item</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>{it.name} ({it.code}) · On hand {Number(it.qty_on_hand || 0)}</option>
              ))}
            </select>
            <input className="form-input" placeholder="Encounter ID" value={encounterId} onChange={(e) => setEncounterId(e.target.value)} required />
            <input className="form-input" type="number" min="0.001" step="0.001" value={issueQty} onChange={(e) => setIssueQty(e.target.value)} required />
            <button type="submit" className="btn btn-primary" disabled={busy}>Issue</button>
          </form>
        </div>

        <div className="sub-card">
          <h3>Quick GRN</h3>
          <form onSubmit={submitGrn} className="stack">
            <input className="form-input" placeholder="Vendor name" value={grnVendor} onChange={(e) => setGrnVendor(e.target.value)} />
            {grnLines.map((ln, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8 }}>
                <select className="form-select" value={ln.store_item_id} onChange={(e) => {
                  const next = [...grnLines];
                  next[idx] = { ...next[idx], store_item_id: e.target.value };
                  setGrnLines(next);
                }}>
                  <option value="">Select item</option>
                  {stockRows.map((s) => (
                    <option key={s.store_item_id} value={s.store_item_id}>{s.name}</option>
                  ))}
                </select>
                <input className="form-input" type="number" min="0.001" step="0.001" value={ln.qty} onChange={(e) => {
                  const next = [...grnLines];
                  next[idx] = { ...next[idx], qty: e.target.value };
                  setGrnLines(next);
                }} />
              </div>
            ))}
            <button type="button" className="btn btn-secondary" onClick={() => setGrnLines((v) => [...v, { store_item_id: '', qty: '1' }])}>Add line</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>Receive stock</button>
          </form>
        </div>
      </div>

      <div className="sub-card" style={{ marginTop: 14 }}>
        <h3>Low stock alerts</h3>
        {lowStock.length === 0 ? <div style={{ color: 'var(--text-muted)' }}>No low-stock items.</div> : (
          <ul>
            {lowStock.map((r) => (
              <li key={`${r.location_id}-${r.store_item_id}`}>{r.location_name} · {r.name}: {Number(r.qty_on_hand)} (reorder {Number(r.reorder_level || 0)})</li>
            ))}
          </ul>
        )}
      </div>

      <div className="sub-card" style={{ marginTop: 14 }}>
        <h3>Pending requisitions</h3>
        {requisitions.length === 0 ? <div style={{ color: 'var(--text-muted)' }}>No pending requisitions.</div> : (
          <ul>{requisitions.map((r) => <li key={r.id}>{r.id} · {r.status}</li>)}</ul>
        )}
      </div>
    </div>
  );
}
