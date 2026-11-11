import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileScan, Camera, Upload, Trash2, Plus, AlertTriangle, CheckCircle2, Eye, FileText, X, Sparkles } from 'lucide-react';
import { api } from '../../api/client';
import { ItemPicker } from './ItemPicker';
import { ScanField } from './ScanField';
import { parseGs1 } from './CameraScanner';
import { GST_RATES, ITEM_TYPES, errMsg, fmtDate, fmtExpiry, fmtMoney, fmtQty, n, openAuthedFile, todayIso } from './storeUtils';

const DRAFT_KEY = 'indhms.store.grnDraft';
let keySeq = 0;
const newKey = () => `l${Date.now().toString(36)}${(keySeq += 1)}`;

const blankLine = (extra = {}) => ({
  key: newKey(),
  store_item_id: '',
  new_item: null,
  bill_name: '',
  candidates: [],
  batch_no: '',
  expiry_date: '',
  qty: '',
  free_qty: '',
  rate: '',
  mrp: '',
  discount_pct: '',
  gst_rate: '',
  barcode: '',
  hsn_code: '',
  ...extra,
});

const blankHeader = () => ({ vendor_name: '', vendor_gstin: '', invoice_no: '', invoice_date: todayIso(), notes: '', round_off: '' });

function calcLine(l) {
  const qty = n(l.qty);
  const gross = qty * n(l.rate);
  const disc = (gross * n(l.discount_pct)) / 100;
  const taxable = gross - disc;
  const tax = (taxable * n(l.gst_rate)) / 100;
  return { gross, disc, taxable, tax, total: taxable + tax };
}

function readDraft() {
  try {
    const d = JSON.parse(window.localStorage.getItem(DRAFT_KEY) || 'null');
    return d && Array.isArray(d.lines) ? d : null;
  } catch {
    return null;
  }
}

export function ReceiveTab({ notify, locationId, location, items, refresh, version }) {
  const saved = useMemo(readDraft, []);
  const [header, setHeader] = useState(saved?.header || blankHeader());
  const [lines, setLines] = useState(saved?.lines?.length ? saved.lines : [blankLine()]);
  const [scanMeta, setScanMeta] = useState(saved?.scanMeta || null); // { bill, warnings, confidence, grand_total, duplicate_of }
  const [updatePrice, setUpdatePrice] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [vendors, setVendors] = useState([]);
  const [grns, setGrns] = useState([]);
  const [viewGrn, setViewGrn] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const photoRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    api('/api/store/vendors')
      .then((v) => setVendors(Array.isArray(v) ? v : []))
      .catch(() => {});
  }, [version]);

  useEffect(() => {
    api(`/api/store/grns?limit=15&location_id=${encodeURIComponent(locationId)}`)
      .then((g) => setGrns(Array.isArray(g) ? g : []))
      .catch(() => {});
  }, [locationId, version]);

  // Autosave the draft so a long bill is never lost on navigation.
  useEffect(() => {
    try {
      const empty = !header.vendor_name && !header.invoice_no && lines.every((l) => !l.store_item_id && !l.new_item);
      if (empty) window.localStorage.removeItem(DRAFT_KEY);
      else window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ header, lines, scanMeta }));
    } catch {
      /* storage unavailable */
    }
  }, [header, lines, scanMeta]);

  const itemById = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  const realLines = lines.filter((l) => l.store_item_id || l.new_item);

  const totals = useMemo(() => {
    const t = realLines.reduce(
      (acc, l) => {
        const c = calcLine(l);
        acc.gross += c.gross;
        acc.disc += c.disc;
        acc.tax += c.tax;
        acc.qty += n(l.qty) + n(l.free_qty);
        return acc;
      },
      { gross: 0, disc: 0, tax: 0, qty: 0 }
    );
    const net = t.gross - t.disc + t.tax;
    const roundOff = header.round_off === '' ? Math.round(net) - net : n(header.round_off);
    return { ...t, net, roundOff, grand: net + roundOff };
  }, [realLines, header.round_off]);

  const setLine = (key, patch) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeLine = (key) => setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.key !== key) : [blankLine()]));

  const pickItem = (key, item) =>
    setLine(key, {
      store_item_id: item.id,
      new_item: null,
      gst_rate: (lines.find((l) => l.key === key)?.gst_rate || '') === '' ? String(n(item.gst_rate)) : lines.find((l) => l.key === key).gst_rate,
      rate: lines.find((l) => l.key === key)?.rate || (item.last_purchase_rate ? String(item.last_purchase_rate) : ''),
      mrp: lines.find((l) => l.key === key)?.mrp || (item.mrp ? String(item.mrp) : ''),
    });

  const createItem = (key, name) =>
    setLine(key, { store_item_id: '', new_item: { name, item_type: 'store_consumable', uom: 'Nos' } });

  const addOrBump = (patch) => {
    setLines((ls) => {
      const empties = ls.filter((l) => !l.store_item_id && !l.new_item);
      const existing =
        patch.store_item_id && !patch.batch_no
          ? ls.find((l) => l.store_item_id === patch.store_item_id && !l.batch_no)
          : null;
      if (existing) return ls.map((l) => (l.key === existing.key ? { ...l, qty: String(n(l.qty) + 1) } : l));
      const line = blankLine({ qty: '1', ...patch });
      if (empties.length) {
        const target = empties[empties.length - 1];
        return [...ls.filter((l) => l.key !== target.key), { ...line, key: target.key }];
      }
      return [...ls, line];
    });
  };

  const onBarcode = async (code, raw) => {
    const gs1 = parseGs1(raw);
    try {
      const it = await api(`/api/store/items/lookup?code=${encodeURIComponent(code)}`);
      addOrBump({
        store_item_id: it.id,
        gst_rate: String(n(it.gst_rate)),
        rate: it.last_purchase_rate ? String(it.last_purchase_rate) : '',
        mrp: it.mrp ? String(it.mrp) : '',
        ...gs1,
      });
      notify.success('Added', it.name);
    } catch (e) {
      if (e.status === 404) {
        addOrBump({ new_item: { name: '', item_type: 'store_consumable', uom: 'Nos' }, barcode: code, ...gs1 });
        notify.info('New barcode', `${code} isn’t in the catalogue yet — name the new item in the list.`);
      } else notify.error('Lookup failed', errMsg(e));
    }
  };

  const scanBillFile = async (file) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      notify.error('File too large', 'Bills must be under 15 MB.');
      return;
    }
    setScanning(true);
    try {
      const fd = new FormData();
      fd.append('bill', file);
      const d = await api('/api/store/grn/scan', { method: 'POST', body: fd });
      setHeader((h) => ({
        ...h,
        vendor_name: d.vendor_matched_name || d.vendor?.name || h.vendor_name,
        vendor_gstin: d.vendor?.gstin || h.vendor_gstin,
        invoice_no: d.invoice_no || h.invoice_no,
        invoice_date: d.invoice_date || h.invoice_date,
        round_off: d.round_off != null ? String(d.round_off) : h.round_off,
      }));
      const scanned = (d.lines || []).map((l) =>
        blankLine({
          store_item_id: l.store_item_id || '',
          new_item: l.store_item_id ? null : { name: l.name, item_type: 'store_consumable', uom: l.uom || 'Nos' },
          bill_name: l.name,
          candidates: l.candidates || [],
          batch_no: l.batch_no || '',
          expiry_date: l.expiry_date || '',
          qty: l.qty != null ? String(l.qty) : '',
          free_qty: l.free_qty ? String(l.free_qty) : '',
          rate: l.rate != null ? String(l.rate) : '',
          mrp: l.mrp != null ? String(l.mrp) : '',
          discount_pct: l.discount_pct ? String(l.discount_pct) : '',
          gst_rate: l.gst_rate != null ? String(l.gst_rate) : '',
          barcode: l.barcode || '',
          hsn_code: l.hsn_code || '',
        })
      );
      setLines((ls) => [...ls.filter((l) => l.store_item_id || l.new_item), ...scanned].concat(scanned.length ? [] : [blankLine()]));
      setScanMeta({
        bill: d.bill,
        warnings: d.warnings || [],
        confidence: d.confidence,
        grand_total: d.grand_total,
        duplicate_of: d.duplicate_of || null,
        file_name: file.name,
      });
      notify.success('Bill read', `${scanned.length} line(s) extracted — please review before posting.`);
    } catch (e) {
      notify.error('Could not read bill', errMsg(e));
    } finally {
      setScanning(false);
    }
  };

  const reset = () => {
    setHeader(blankHeader());
    setLines([blankLine()]);
    setScanMeta(null);
    setUpdatePrice(false);
  };

  const validate = () => {
    if (!realLines.length) return 'Add at least one item.';
    for (const [i, l] of realLines.entries()) {
      const label = l.new_item?.name || itemById[l.store_item_id]?.name || `Line ${i + 1}`;
      if (l.new_item && !l.new_item.name.trim()) return `Line ${i + 1}: enter a name for the new item.`;
      if (n(l.qty) + n(l.free_qty) <= 0) return `${label}: enter a quantity.`;
      if (l.expiry_date && l.expiry_date < todayIso()) return `${label}: batch is already expired.`;
      if (l.expiry_date && !l.batch_no) return `${label}: add the batch number for this expiry.`;
    }
    return null;
  };

  const post = async (allowDuplicate = false) => {
    const problem = validate();
    if (problem) {
      notify.warning('Check the GRN', problem);
      return;
    }
    setBusy(true);
    let retryAsDuplicate = false;
    try {
      const res = await api('/api/store/grn', {
        method: 'POST',
        body: JSON.stringify({
          location_id: locationId,
          vendor: { name: header.vendor_name.trim() || 'Unknown vendor', gstin: header.vendor_gstin.trim() || null },
          invoice_no: header.invoice_no.trim() || null,
          invoice_date: header.invoice_date || null,
          notes: header.notes.trim() || null,
          round_off: Math.round(totals.roundOff * 100) / 100,
          source: scanMeta?.bill ? 'SCAN' : 'MANUAL',
          bill: scanMeta?.bill || null,
          allow_duplicate: allowDuplicate,
          lines: realLines.map((l) => ({
            store_item_id: l.store_item_id || undefined,
            new_item: l.new_item ? { ...l.new_item, name: l.new_item.name.trim(), barcode: l.barcode || null } : undefined,
            qty: n(l.qty),
            free_qty: n(l.free_qty),
            rate: n(l.rate),
            mrp: l.mrp === '' ? null : n(l.mrp),
            discount_pct: n(l.discount_pct),
            gst_rate: n(l.gst_rate),
            batch_no: l.batch_no.trim() || null,
            expiry_date: l.expiry_date || null,
            barcode: l.barcode || null,
            hsn_code: l.hsn_code || null,
            update_price: updatePrice,
          })),
        }),
      });
      notify.success(`${res.grn.grn_no} posted`, `${res.lines} line(s) · ${fmtMoney(res.grn.grand_total)} received into ${location?.name || 'store'}.`);
      reset();
      refresh();
    } catch (e) {
      if (e.status === 409 && /already received/i.test(errMsg(e))) {
        retryAsDuplicate = window.confirm(`${errMsg(e)}\n\nPost it again anyway?`);
      } else notify.error('GRN failed', errMsg(e));
    } finally {
      setBusy(false);
    }
    if (retryAsDuplicate) post(true);
  };

  const billTotalMismatch =
    scanMeta?.grand_total && Math.abs(scanMeta.grand_total - totals.grand) > Math.max(1, scanMeta.grand_total * 0.005);

  return (
    <div className="st-receive">
      {/* Bill scan */}
      <div
        className={`st-dropzone ${dragOver ? 'over' : ''} ${scanning ? 'busy' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          scanBillFile(e.dataTransfer.files?.[0]);
        }}
      >
        <div className="st-dropzone-icon">{scanning ? <Sparkles size={22} className="st-pulse" /> : <FileScan size={22} />}</div>
        <div className="st-dropzone-text">
          <strong>{scanning ? 'Reading the bill…' : 'Scan a supplier bill'}</strong>
          <span>
            {scanning
              ? 'Extracting vendor, invoice, items, batches, expiry and GST. This takes a few seconds.'
              : 'Photo or PDF of the invoice — items, batches, expiry, rates and GST are filled in for you to review.'}
          </span>
        </div>
        <div className="st-dropzone-actions">
          <button type="button" className="st-btn st-btn-primary" onClick={() => photoRef.current?.click()} disabled={scanning}>
            <Camera size={15} /> Take photo
          </button>
          <button type="button" className="st-btn st-btn-ghost" onClick={() => fileRef.current?.click()} disabled={scanning}>
            <Upload size={15} /> Upload
          </button>
        </div>
        <input
          ref={photoRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            scanBillFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={fileRef}
          type="file"
          accept="image/*,application/pdf"
          hidden
          onChange={(e) => {
            scanBillFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      {scanMeta && (
        <div className={`st-alert ${scanMeta.duplicate_of || scanMeta.warnings.length ? 'warning' : 'success'}`}>
          <div className="st-alert-head">
            {scanMeta.warnings.length ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            <strong>Bill scanned{scanMeta.file_name ? ` · ${scanMeta.file_name}` : ''}</strong>
            <span className={`st-badge ${scanMeta.confidence === 'high' ? 'success' : scanMeta.confidence === 'low' ? 'danger' : 'warning'}`}>
              {scanMeta.confidence} confidence
            </span>
            <button type="button" className="st-icon-btn" onClick={() => setScanMeta(null)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
          {scanMeta.warnings.length > 0 && (
            <ul>
              {scanMeta.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <p className="st-small">Always check quantities, batches and expiry against the paper bill before posting.</p>
        </div>
      )}

      {/* Header */}
      <div className="st-card">
        <div className="st-grid-4">
          <label className="st-field st-span-2">
            <span>Vendor</span>
            <input
              className="st-input"
              list="st-vendor-list"
              value={header.vendor_name}
              onChange={(e) => {
                const name = e.target.value;
                const v = vendors.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
                setHeader((h) => ({ ...h, vendor_name: name, vendor_gstin: v?.gstin || h.vendor_gstin }));
              }}
              placeholder="Supplier name"
            />
            <datalist id="st-vendor-list">
              {vendors.map((v) => (
                <option key={v.id} value={v.name}>
                  {v.gstin || ''}
                </option>
              ))}
            </datalist>
          </label>
          <label className="st-field">
            <span>GSTIN</span>
            <input
              className="st-input st-mono"
              value={header.vendor_gstin}
              onChange={(e) => setHeader((h) => ({ ...h, vendor_gstin: e.target.value.toUpperCase() }))}
              placeholder="Optional"
              maxLength={15}
            />
          </label>
          <label className="st-field">
            <span>Receiving into</span>
            <input className="st-input" value={location?.name || ''} disabled />
          </label>
          <label className="st-field">
            <span>Invoice no.</span>
            <input className="st-input" value={header.invoice_no} onChange={(e) => setHeader((h) => ({ ...h, invoice_no: e.target.value }))} />
          </label>
          <label className="st-field">
            <span>Invoice date</span>
            <input
              className="st-input"
              type="date"
              value={header.invoice_date}
              max={todayIso()}
              onChange={(e) => setHeader((h) => ({ ...h, invoice_date: e.target.value }))}
            />
          </label>
          <label className="st-field st-span-2">
            <span>Notes</span>
            <input className="st-input" value={header.notes} onChange={(e) => setHeader((h) => ({ ...h, notes: e.target.value }))} placeholder="Optional" />
          </label>
        </div>
      </div>

      {/* Lines */}
      <div className="st-card">
        <div className="st-card-head">
          <h3>Items received</h3>
          <div className="st-card-head-tools">
            <ScanField onCode={onBarcode} placeholder="Scan item barcode to add a line" />
          </div>
        </div>
        <div className="st-table-wrap">
          <table className="st-table st-grn-table">
            <thead>
              <tr>
                <th className="st-col-item">Item</th>
                <th>Batch</th>
                <th>Expiry</th>
                <th className="num">Qty</th>
                <th className="num">Free</th>
                <th className="num">Rate</th>
                <th className="num">MRP</th>
                <th className="num">Disc %</th>
                <th className="num">GST %</th>
                <th className="num">Amount</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const c = calcLine(l);
                const expDays = l.expiry_date ? (new Date(l.expiry_date) - new Date()) / 86400000 : null;
                return (
                  <tr key={l.key}>
                    <td className="st-col-item">
                      {l.new_item ? (
                        <div className="st-newitem">
                          <div className="st-newitem-row">
                            <span className="st-badge info">New</span>
                            <input
                              className="st-input"
                              value={l.new_item.name}
                              placeholder="New item name"
                              onChange={(e) => setLine(l.key, { new_item: { ...l.new_item, name: e.target.value } })}
                            />
                            <button
                              type="button"
                              className="st-icon-btn"
                              title="Choose an existing item instead"
                              onClick={() => setLine(l.key, { new_item: null })}
                            >
                              <X size={14} />
                            </button>
                          </div>
                          <div className="st-newitem-row">
                            <select
                              className="st-input"
                              value={l.new_item.item_type}
                              onChange={(e) => setLine(l.key, { new_item: { ...l.new_item, item_type: e.target.value } })}
                              aria-label="Category"
                            >
                              {ITEM_TYPES.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.label}
                                </option>
                              ))}
                            </select>
                            <input
                              className="st-input st-w-uom"
                              value={l.new_item.uom}
                              onChange={(e) => setLine(l.key, { new_item: { ...l.new_item, uom: e.target.value } })}
                              aria-label="Unit"
                              placeholder="Unit"
                            />
                          </div>
                          {l.candidates?.length > 0 && (
                            <div className="st-suggest">
                              Did you mean:
                              {l.candidates.slice(0, 3).map((cand) => (
                                <button
                                  type="button"
                                  key={cand.store_item_id}
                                  onClick={() => {
                                    const it = itemById[cand.store_item_id];
                                    if (it) pickItem(l.key, it);
                                  }}
                                >
                                  {cand.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <ItemPicker
                            items={items}
                            value={l.store_item_id}
                            onChange={(it) => pickItem(l.key, it)}
                            onCreate={(name) => createItem(l.key, name)}
                            placeholder="Search or create item"
                          />
                          {l.bill_name && itemById[l.store_item_id] && l.bill_name.toLowerCase() !== itemById[l.store_item_id].name.toLowerCase() && (
                            <div className="st-billname">Bill: {l.bill_name}</div>
                          )}
                        </>
                      )}
                      {l.barcode && <div className="st-billname st-mono">⌁ {l.barcode}</div>}
                    </td>
                    <td>
                      <input className="st-input st-w-batch st-mono" value={l.batch_no} onChange={(e) => setLine(l.key, { batch_no: e.target.value })} />
                    </td>
                    <td>
                      <input
                        className={`st-input st-w-date ${expDays !== null && expDays < 0 ? 'invalid' : expDays !== null && expDays < 90 ? 'warn' : ''}`}
                        type="date"
                        value={l.expiry_date}
                        onChange={(e) => setLine(l.key, { expiry_date: e.target.value })}
                        title={l.expiry_date ? `Expires ${fmtExpiry(l.expiry_date)}` : ''}
                      />
                    </td>
                    <td>
                      <input className="st-input st-w-num" type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} />
                    </td>
                    <td>
                      <input className="st-input st-w-num" type="number" min="0" step="any" value={l.free_qty} onChange={(e) => setLine(l.key, { free_qty: e.target.value })} />
                    </td>
                    <td>
                      <input className="st-input st-w-num" type="number" min="0" step="0.01" value={l.rate} onChange={(e) => setLine(l.key, { rate: e.target.value })} />
                    </td>
                    <td>
                      <input className="st-input st-w-num" type="number" min="0" step="0.01" value={l.mrp} onChange={(e) => setLine(l.key, { mrp: e.target.value })} />
                    </td>
                    <td>
                      <input
                        className="st-input st-w-pct"
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={l.discount_pct}
                        onChange={(e) => setLine(l.key, { discount_pct: e.target.value })}
                      />
                    </td>
                    <td>
                      <select className="st-input st-w-pct" value={l.gst_rate === '' ? '' : String(n(l.gst_rate))} onChange={(e) => setLine(l.key, { gst_rate: e.target.value })}>
                        <option value="">—</option>
                        {[...new Set([...GST_RATES, n(l.gst_rate)])].sort((a, b) => a - b).map((g) => (
                          <option key={g} value={String(g)}>
                            {g}%
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num st-strong">{c.total ? fmtMoney(c.total) : '—'}</td>
                    <td>
                      <button type="button" className="st-icon-btn danger" onClick={() => removeLine(l.key)} aria-label="Remove line">
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <button type="button" className="st-btn st-btn-ghost st-mt" onClick={() => setLines((ls) => [...ls, blankLine()])}>
          <Plus size={15} /> Add line
        </button>

        <div className="st-grn-foot">
          <label className="st-check">
            <input type="checkbox" checked={updatePrice} onChange={(e) => setUpdatePrice(e.target.checked)} />
            <span>Update patient billing price to the MRP on this bill</span>
          </label>
          <dl className="st-totals">
            <div>
              <dt>Items / units</dt>
              <dd>
                {realLines.length} / {fmtQty(totals.qty)}
              </dd>
            </div>
            <div>
              <dt>Gross</dt>
              <dd>{fmtMoney(totals.gross)}</dd>
            </div>
            {totals.disc > 0 && (
              <div>
                <dt>Discount</dt>
                <dd>− {fmtMoney(totals.disc)}</dd>
              </div>
            )}
            <div>
              <dt>GST (CGST {fmtMoney(totals.tax / 2)} + SGST {fmtMoney(totals.tax / 2)})</dt>
              <dd>{fmtMoney(totals.tax)}</dd>
            </div>
            <div>
              <dt>Round off</dt>
              <dd>
                <input
                  className="st-input st-w-num"
                  type="number"
                  step="0.01"
                  value={header.round_off === '' ? (Math.round(totals.roundOff * 100) / 100).toFixed(2) : header.round_off}
                  onChange={(e) => setHeader((h) => ({ ...h, round_off: e.target.value }))}
                  aria-label="Round off"
                />
              </dd>
            </div>
            <div className="grand">
              <dt>Grand total</dt>
              <dd>{fmtMoney(totals.grand)}</dd>
            </div>
            {billTotalMismatch && (
              <div className="st-text-warning st-small">
                <dt>Bill total</dt>
                <dd>{fmtMoney(scanMeta.grand_total)} — differs, check lines</dd>
              </div>
            )}
          </dl>
        </div>

        <div className="st-actions-bar">
          <button type="button" className="st-btn st-btn-ghost" onClick={reset} disabled={busy}>
            Clear
          </button>
          <button type="button" className="st-btn st-btn-primary st-btn-lg" onClick={() => post(false)} disabled={busy || !realLines.length}>
            {busy ? 'Posting…' : `Receive stock · ${fmtMoney(totals.grand)}`}
          </button>
        </div>
      </div>

      {/* Recent GRNs */}
      <div className="st-card">
        <div className="st-card-head">
          <h3>Recent receipts</h3>
        </div>
        {grns.length ? (
          <div className="st-table-wrap">
            <table className="st-table">
              <thead>
                <tr>
                  <th>GRN</th>
                  <th>Date</th>
                  <th>Vendor</th>
                  <th className="st-hide-sm">Invoice</th>
                  <th className="num st-hide-sm">Lines</th>
                  <th className="num">Total</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {grns.map((g) => (
                  <tr key={g.id} className="st-row-click" onClick={() => setViewGrn(g.id)}>
                    <td className="st-mono st-strong">
                      {g.grn_no}
                      {g.source === 'SCAN' && <span className="st-badge info st-ml">Scanned</span>}
                    </td>
                    <td>{fmtDate(g.created_at)}</td>
                    <td>{g.vendor_name}</td>
                    <td className="st-hide-sm">{g.invoice_no || '—'}</td>
                    <td className="num st-hide-sm">{g.line_count}</td>
                    <td className="num st-strong">{fmtMoney(g.grand_total)}</td>
                    <td className="num">
                      <Eye size={15} className="st-muted" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="st-muted">No goods received at this location yet.</p>
        )}
      </div>

      {viewGrn && <GrnModal id={viewGrn} notify={notify} onClose={() => setViewGrn(null)} />}
    </div>
  );
}

export function GrnModal({ id, notify, onClose }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    api(`/api/store/grns/${id}`)
      .then(setG)
      .catch((e) => notify.error('GRN unavailable', errMsg(e)));
  }, [id, notify]);

  return (
    <div className="st-modal-backdrop" onMouseDown={onClose}>
      <div className="st-modal wide" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="st-modal-head">
          <div>
            <h3>{g?.grn_no || 'GRN'}</h3>
            {g && (
              <div className="st-muted st-small">
                {fmtDate(g.created_at)} · {g.location_name} · by {g.created_by_name || '—'}
              </div>
            )}
          </div>
          <button type="button" className="st-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        {!g ? (
          <p className="st-muted">Loading…</p>
        ) : (
          <>
            <div className="st-stat-row">
              <div>
                <span>Vendor</span>
                <strong>{g.vendor_name}</strong>
                {g.vendor_gstin && <small className="st-mono">{g.vendor_gstin}</small>}
              </div>
              <div>
                <span>Invoice</span>
                <strong>{g.invoice_no || '—'}</strong>
                <small>{g.invoice_date ? fmtDate(g.invoice_date) : ''}</small>
              </div>
              <div>
                <span>GST</span>
                <strong>{fmtMoney(g.tax_total)}</strong>
              </div>
              <div>
                <span>Grand total</span>
                <strong>{fmtMoney(g.grand_total)}</strong>
              </div>
            </div>
            <div className="st-table-wrap">
              <table className="st-table compact">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Batch</th>
                    <th>Expiry</th>
                    <th className="num">Qty</th>
                    <th className="num">Free</th>
                    <th className="num">Rate</th>
                    <th className="num">GST</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {g.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.name}
                        <div className="st-item-sub">{l.code}</div>
                      </td>
                      <td className="st-mono">{l.batch_no || '—'}</td>
                      <td>{fmtExpiry(l.expiry_date)}</td>
                      <td className="num">{fmtQty(l.qty)}</td>
                      <td className="num">{n(l.free_qty) ? fmtQty(l.free_qty) : '—'}</td>
                      <td className="num">{fmtMoney(l.rate)}</td>
                      <td className="num">{n(l.gst_rate)}%</td>
                      <td className="num st-strong">{fmtMoney(l.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {g.notes && <p className="st-small st-muted">Note: {g.notes}</p>}
            <div className="st-actions-bar">
              {g.bill_file_path && (
                <button
                  type="button"
                  className="st-btn st-btn-ghost"
                  onClick={() => openAuthedFile(`/api/store/grns/${g.id}/bill`).catch((e) => notify.error('Bill unavailable', errMsg(e)))}
                >
                  <FileText size={15} /> View original bill
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
