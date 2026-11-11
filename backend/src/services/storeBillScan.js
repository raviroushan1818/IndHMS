/**
 * Purchase-bill scanning for the Hospital Store.
 * A photo / PDF of a supplier invoice is read by Gemini into structured lines,
 * then each line is matched against the hospital's item catalogue.
 * The result is always a DRAFT the storekeeper reviews before posting a GRN.
 */
const { generate } = require('./ai');

const BILL_PREAMBLE = `You are a data-entry assistant for an Indian hospital's inventory store (IndHMS).
You read supplier purchase invoices, GST tax invoices and delivery challans and transcribe them exactly.
Never invent values: use null when something is not printed or not legible. No markdown.`;

const BILL_PROMPT = `Read this purchase bill and return ONLY JSON in exactly this shape:
{
  "vendor": { "name": string|null, "gstin": string|null, "phone": string|null, "address": string|null },
  "invoice_no": string|null,
  "invoice_date": "YYYY-MM-DD"|null,
  "lines": [
    {
      "name": string,
      "manufacturer": string|null,
      "hsn_code": string|null,
      "barcode": string|null,
      "batch_no": string|null,
      "expiry": "YYYY-MM-DD"|null,
      "pack": string|null,
      "uom": string|null,
      "qty": number|null,
      "free_qty": number|null,
      "rate": number|null,
      "mrp": number|null,
      "discount_pct": number|null,
      "gst_rate": number|null,
      "amount": number|null
    }
  ],
  "subtotal": number|null,
  "discount_total": number|null,
  "tax_total": number|null,
  "round_off": number|null,
  "grand_total": number|null,
  "confidence": "high"|"medium"|"low",
  "warnings": [string]
}
Rules:
- One entry in "lines" per purchased product row. Skip tax-summary, total, and blank rows.
- "rate" is the per-unit purchase rate BEFORE GST (the "Rate"/"PTR" column), not MRP.
- "qty" is billed quantity; "free_qty" is free/scheme quantity (0 if none).
- Expiry printed as MM/YY or MM/YYYY means the LAST day of that month (e.g. 08/27 -> 2027-08-31).
- If GST is split into CGST+SGST, "gst_rate" is their sum (e.g. 6% + 6% -> 12).
- Numbers only: no currency symbols or thousands separators.
- Add a short warning for anything unclear (e.g. "Row 3 batch number unreadable").`;

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function str(v, max = 255) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function isoDate(v) {
  const s = str(v, 20);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // MM/YY or MM/YYYY → last day of month
  const m = s.match(/^(\d{1,2})[/\-.](\d{2}|\d{4})$/);
  if (m) {
    const month = Number(m[1]);
    let year = Number(m[2]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12) {
      const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
    }
  }
  // DD/MM/YYYY
  const d = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})$/);
  if (d) {
    let year = Number(d[3]);
    if (year < 100) year += 2000;
    return `${year}-${String(d[2]).padStart(2, '0')}-${String(d[1]).padStart(2, '0')}`;
  }
  return null;
}

function normalizeName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(s) {
  return normalizeName(s)
    .split(' ')
    .filter((t) => t.length > 1 || /\d/.test(t));
}

/** Dice similarity on word tokens, with a bonus when one name contains the other. */
function nameScore(a, b) {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common += 1;
  let score = (2 * common) / (ta.size + tb.size);
  if (na.includes(nb) || nb.includes(na)) score = Math.max(score, 0.8);
  return score;
}

const MATCH_THRESHOLD = 0.6;

function matchLine(line, items) {
  const barcode = str(line.barcode, 120)?.toLowerCase();
  if (barcode) {
    const hit = items.find((it) => it.barcode && it.barcode.toLowerCase() === barcode);
    if (hit) return { item: hit, score: 1, candidates: [] };
  }
  const scored = items
    .map((it) => ({ item: it, score: Math.max(nameScore(line.name, it.name), nameScore(line.name, it.code)) }))
    .filter((s) => s.score > 0.25)
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  return {
    item: best && best.score >= MATCH_THRESHOLD ? best.item : null,
    score: best ? Math.round(best.score * 100) / 100 : 0,
    candidates: scored.slice(0, 4).map((s) => ({
      store_item_id: s.item.id,
      name: s.item.name,
      code: s.item.code,
      score: Math.round(s.score * 100) / 100,
    })),
  };
}

function normalizeExtraction(raw) {
  const vendor = raw?.vendor || {};
  const lines = (Array.isArray(raw?.lines) ? raw.lines : [])
    .map((l) => ({
      name: str(l?.name),
      manufacturer: str(l?.manufacturer, 160),
      hsn_code: str(l?.hsn_code, 20),
      barcode: str(l?.barcode, 120),
      batch_no: str(l?.batch_no, 80),
      expiry_date: isoDate(l?.expiry),
      pack: str(l?.pack, 60),
      uom: str(l?.uom, 30),
      qty: num(l?.qty),
      free_qty: num(l?.free_qty) || 0,
      rate: num(l?.rate),
      mrp: num(l?.mrp),
      discount_pct: num(l?.discount_pct) || 0,
      gst_rate: num(l?.gst_rate) || 0,
      amount: num(l?.amount),
    }))
    .filter((l) => l.name);
  return {
    vendor: {
      name: str(vendor.name),
      gstin: str(vendor.gstin, 20)?.toUpperCase() || null,
      phone: str(vendor.phone, 30),
      address: str(vendor.address, 500),
    },
    invoice_no: str(raw?.invoice_no, 80),
    invoice_date: isoDate(raw?.invoice_date),
    lines,
    subtotal: num(raw?.subtotal),
    discount_total: num(raw?.discount_total),
    tax_total: num(raw?.tax_total),
    round_off: num(raw?.round_off),
    grand_total: num(raw?.grand_total),
    confidence: ['high', 'medium', 'low'].includes(raw?.confidence) ? raw.confidence : 'medium',
    warnings: (Array.isArray(raw?.warnings) ? raw.warnings : []).map((w) => str(w, 300)).filter(Boolean).slice(0, 20),
  };
}

/**
 * @param {{ buffer: Buffer, mime: string, items: object[], vendors: object[], ctx: object }} p
 */
async function scanBill({ buffer, mime, items, vendors, ctx }) {
  let raw;
  try {
    raw = await generate({
      prompt: BILL_PROMPT,
      file: { mime, data: buffer },
      preamble: BILL_PREAMBLE,
      temperature: 0,
      maxTokens: 8192,
      ctx: { ...ctx, feature: 'store_bill_scan' },
    });
  } catch (e) {
    if (/credit|billing|quota|exhausted|rate limit/i.test(e.message || '') || e.status === 429) {
      const err = new Error(
        'Bill reading is unavailable right now: the AI service (Gemini) quota or billing needs attention. Enter this bill manually for now.'
      );
      err.status = 503;
      throw err;
    }
    throw e;
  }
  const bill = normalizeExtraction(raw);

  const v = bill.vendor;
  const vendorMatch =
    vendors.find((x) => v.gstin && x.gstin && x.gstin.toUpperCase() === v.gstin) ||
    vendors.find((x) => v.name && nameScore(x.name, v.name) >= 0.85) ||
    null;

  const lines = bill.lines.map((l) => {
    const m = matchLine(l, items);
    return {
      ...l,
      store_item_id: m.item?.id || null,
      matched_name: m.item?.name || null,
      match_score: m.score,
      candidates: m.candidates,
    };
  });

  const warnings = [...bill.warnings];
  const computed = lines.reduce((sum, l) => sum + (l.amount || 0), 0);
  if (bill.grand_total && computed && Math.abs(computed - bill.grand_total) > Math.max(5, bill.grand_total * 0.02)) {
    warnings.push(
      `Line amounts add up to ₹${computed.toFixed(2)} but the bill total is ₹${bill.grand_total.toFixed(2)} — please check rows.`
    );
  }
  const unmatched = lines.filter((l) => !l.store_item_id).length;
  if (unmatched) warnings.push(`${unmatched} line(s) did not match an existing item — map them or create new items.`);

  return {
    ...bill,
    warnings,
    vendor_id: vendorMatch?.id || null,
    vendor_matched_name: vendorMatch?.name || null,
    lines,
  };
}

module.exports = { scanBill, matchLine, nameScore, isoDate };
