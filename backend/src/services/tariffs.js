const { pool } = require('../db');
const {
  MASTER_DRUGS,
  MASTER_TESTS,
  MASTER_EQUIPMENT,
  MASTER_SERVICES,
} = require('../data/masters');

const DEFAULT_TARIFFS = {
  lab_default: 800,
  prescription_base: 100,
  medicine_default: 40,
  equipment_default: 80,
  linen_default: 120,
  opd_consult: 500,
  service_default: 200,
  bed_day_GENERAL: 1500,
  bed_day_ICU: 3500,
  bed_day_EMERGENCY: 2000,
  bed_day_OT_RECOVERY: 2500,
  bed_day_DEFAULT: 1500,
};

async function ensureTariffs(tenantId, client = pool) {
  for (const [key, amount] of Object.entries(DEFAULT_TARIFFS)) {
    await client.query(
      `INSERT INTO billing_tariffs (tenant_id, tariff_key, amount)
       VALUES ($1, $2, $3)
       ON CONFLICT (tenant_id, tariff_key) DO NOTHING`,
      [tenantId, key, amount]
    );
  }
}

async function getTariffMap(tenantId) {
  await ensureTariffs(tenantId);
  const res = await pool.query(
    `SELECT tariff_key, amount FROM billing_tariffs WHERE tenant_id = $1`,
    [tenantId]
  );
  const map = { ...DEFAULT_TARIFFS };
  res.rows.forEach((r) => {
    map[r.tariff_key] = parseFloat(r.amount);
  });
  return map;
}

function builtinPriceLookup() {
  const map = new Map();
  MASTER_DRUGS.forEach((d) => map.set(`medicine:${d.id}`, d.price ?? null));
  MASTER_EQUIPMENT.forEach((d) => map.set(`equipment:${d.id}`, d.price ?? null));
  MASTER_TESTS.forEach((t) => map.set(`lab_test:${t.code}`, t.price ?? null));
  MASTER_SERVICES.forEach((s) => map.set(`service:${s.code}`, s.price ?? null));
  return map;
}

const BUILTIN_PRICES = builtinPriceLookup();

async function getMasterPrice(tenantId, itemType, code, tariffs) {
  if (!code) return null;
  const row = await pool.query(
    `SELECT meta FROM hospital_masters
     WHERE tenant_id = $1 AND item_type = $2 AND lower(code) = lower($3) AND is_active = TRUE
     LIMIT 1`,
    [tenantId, itemType, code]
  );
  if (row.rows.length) {
    const price = row.rows[0].meta?.price;
    if (price != null && !Number.isNaN(Number(price))) return Number(price);
  }
  const builtin = BUILTIN_PRICES.get(`${itemType}:${code}`);
  if (builtin != null) return Number(builtin);

  if (itemType === 'lab_test') return tariffs.lab_default;
  if (itemType === 'equipment') return tariffs.equipment_default;
  if (itemType === 'medicine') return tariffs.medicine_default;
  if (itemType === 'service') return tariffs.service_default;
  return 0;
}

function bedDayRate(tariffs, wardType) {
  const key = `bed_day_${String(wardType || 'DEFAULT').toUpperCase()}`;
  return tariffs[key] ?? tariffs.bed_day_DEFAULT ?? 1500;
}

async function calculateEncounterBill(tenantId, encounterId) {
  const tariffs = await getTariffMap(tenantId);

  const labOrders = await pool.query(
    `SELECT test_code FROM lab_orders
     WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'CANCELLED'`,
    [encounterId, tenantId]
  );
  let labCost = 0;
  for (const lo of labOrders.rows) {
    labCost += await getMasterPrice(tenantId, 'lab_test', lo.test_code, tariffs);
  }

  const prescriptions = await pool.query(
    `SELECT items FROM prescriptions
     WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'DRAFT'`,
    [encounterId, tenantId]
  );
  let rxCost = 0;
  for (const pr of prescriptions.rows) {
    rxCost += tariffs.prescription_base || 0;
    const items = Array.isArray(pr.items) ? pr.items : [];
    for (const it of items) {
      const code = it.id || it.drug_id || it.code;
      const category = it.category === 'equipment' ? 'equipment' : 'medicine';
      const unitPrice = await getMasterPrice(tenantId, category, code, tariffs);
      const qty = Math.max(1, Number(it.quantity || it.defaultDays || 1));
      rxCost += unitPrice * qty;
    }
  }

  const bedAllocations = await pool.query(
    `SELECT ba.allocated_at, ba.released_at, w.type as ward_type
     FROM bed_allocations ba
     JOIN beds b ON b.id = ba.bed_id
     JOIN wards w ON w.id = b.ward_id
     WHERE ba.encounter_id = $1`,
    [encounterId]
  );
  let bedCost = 0;
  bedAllocations.rows.forEach((alloc) => {
    const start = new Date(alloc.allocated_at);
    const end = alloc.released_at ? new Date(alloc.released_at) : new Date();
    const days = Math.max(1, Math.ceil((end - start) / (1000 * 60 * 60 * 24)));
    bedCost += days * bedDayRate(tariffs, alloc.ward_type);
  });

  const services = await pool.query(
    `SELECT code, sessions, amount FROM service_orders
     WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'CANCELLED'`,
    [encounterId, tenantId]
  );
  let serviceCost = 0;
  for (const s of services.rows) {
    const sessions = Math.max(1, Number(s.sessions || 1));
    const explicit = Number(s.amount);
    if (!Number.isNaN(explicit) && explicit > 0) {
      serviceCost += explicit * sessions;
    } else {
      const unit = await getMasterPrice(tenantId, 'service', s.code, tariffs);
      serviceCost += unit * sessions;
    }
  }

  const storeIssues = await pool.query(
    `SELECT st.qty_change, si.item_type, si.name, si.metadata, hm.meta AS master_meta
     FROM store_transactions st
     JOIN store_items si ON si.id = st.store_item_id
     LEFT JOIN hospital_masters hm ON hm.id = si.master_id
     WHERE st.tenant_id = $1 AND st.encounter_id = $2 AND st.transaction_type = 'ISSUE'`,
    [tenantId, encounterId]
  );
  let storeCost = 0;
  for (const s of storeIssues.rows) {
    const qty = Math.abs(Number(s.qty_change || 0));
    if (qty <= 0) continue;
    const metaPrice = s.master_meta?.price ?? s.metadata?.price;
    const unitPrice =
      metaPrice != null && !Number.isNaN(Number(metaPrice))
        ? Number(metaPrice)
        : s.item_type === 'store_linen'
          ? tariffs.linen_default
          : tariffs.equipment_default;
    storeCost += unitPrice * qty;
  }

  const enc = await pool.query(
    `SELECT encounter_type, visit_status FROM encounters WHERE id = $1 AND tenant_id = $2`,
    [encounterId, tenantId]
  );
  let consultCost = 0;
  if (enc.rows[0]?.encounter_type === 'OPD') {
    const hasConsult = services.rows.some((s) =>
      ['OPD-CONSULT', 'FOLLOW-UP'].includes(String(s.code || '').toUpperCase())
    );
    if (!hasConsult) consultCost = tariffs.opd_consult || 0;
  }

  const total = Math.round((labCost + rxCost + bedCost + serviceCost + storeCost + consultCost) * 100) / 100;
  return {
    total,
    details: {
      lab_tests_cost: Math.round(labCost * 100) / 100,
      prescriptions_cost: Math.round(rxCost * 100) / 100,
      bed_occupancy_cost: Math.round(bedCost * 100) / 100,
      services_cost: Math.round(serviceCost * 100) / 100,
      store_issues_cost: Math.round(storeCost * 100) / 100,
      consult_fee: Math.round(consultCost * 100) / 100,
    },
    tariffs_used: {
      lab_default: tariffs.lab_default,
      prescription_base: tariffs.prescription_base,
      opd_consult: tariffs.opd_consult,
      linen_default: tariffs.linen_default,
    },
  };
}

/** Itemized charge lines for GST billing SaaS sync (qty/rate, gstRate 0 to match tariff totals). */
async function buildEncounterChargeLines(tenantId, encounterId) {
  const tariffs = await getTariffMap(tenantId);
  const lines = [];

  const labOrders = await pool.query(
    `SELECT test_code, test_name FROM lab_orders
     WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'CANCELLED'`,
    [encounterId, tenantId]
  );
  for (const lo of labOrders.rows) {
    const rate = await getMasterPrice(tenantId, 'lab_test', lo.test_code, tariffs);
    lines.push({
      code: `LAB:${lo.test_code}`,
      description: lo.test_name || lo.test_code,
      qty: 1,
      rate,
      gstRate: 0,
      unit: 'NOS',
    });
  }

  const prescriptions = await pool.query(
    `SELECT items FROM prescriptions
     WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'DRAFT'`,
    [encounterId, tenantId]
  );
  for (const pr of prescriptions.rows) {
    const base = tariffs.prescription_base || 0;
    if (base > 0) {
      lines.push({
        code: 'RX:BASE',
        description: 'Prescription processing fee',
        qty: 1,
        rate: base,
        gstRate: 0,
        unit: 'NOS',
      });
    }
    const items = Array.isArray(pr.items) ? pr.items : [];
    for (const it of items) {
      const code = it.id || it.drug_id || it.code;
      const category = it.category === 'equipment' ? 'equipment' : 'medicine';
      const unitPrice = await getMasterPrice(tenantId, category, code, tariffs);
      const qty = Math.max(1, Number(it.quantity || it.defaultDays || 1));
      lines.push({
        code: `RX:${code}`,
        description: it.name || String(code),
        qty,
        rate: unitPrice,
        gstRate: 0,
        unit: it.unit || 'NOS',
      });
    }
  }

  const bedAllocations = await pool.query(
    `SELECT ba.allocated_at, ba.released_at, w.type as ward_type, w.name as ward_name, b.bed_number
     FROM bed_allocations ba
     JOIN beds b ON b.id = ba.bed_id
     JOIN wards w ON w.id = b.ward_id
     WHERE ba.encounter_id = $1`,
    [encounterId]
  );
  for (const alloc of bedAllocations.rows) {
    const start = new Date(alloc.allocated_at);
    const end = alloc.released_at ? new Date(alloc.released_at) : new Date();
    const days = Math.max(1, Math.ceil((end - start) / (1000 * 60 * 60 * 24)));
    const rate = bedDayRate(tariffs, alloc.ward_type);
    lines.push({
      code: `BED:${alloc.ward_type || 'GENERAL'}`,
      description: `Bed ${alloc.bed_number || ''} · ${alloc.ward_name || alloc.ward_type} (${days} day(s))`,
      qty: days,
      rate,
      gstRate: 0,
      unit: 'DAY',
    });
  }

  const services = await pool.query(
    `SELECT code, name, sessions, amount FROM service_orders
     WHERE encounter_id = $1 AND tenant_id = $2 AND status != 'CANCELLED'`,
    [encounterId, tenantId]
  );
  for (const s of services.rows) {
    const sessions = Math.max(1, Number(s.sessions || 1));
    const explicit = Number(s.amount);
    const unit =
      !Number.isNaN(explicit) && explicit > 0
        ? explicit
        : await getMasterPrice(tenantId, 'service', s.code, tariffs);
    lines.push({
      code: `SVC:${s.code}`,
      description: s.name || s.code,
      qty: sessions,
      rate: unit,
      gstRate: 0,
      unit: 'NOS',
    });
  }

  const storeIssues = await pool.query(
    `SELECT st.qty_change, si.code, si.name, si.item_type, si.uom, si.metadata, hm.meta AS master_meta
     FROM store_transactions st
     JOIN store_items si ON si.id = st.store_item_id
     LEFT JOIN hospital_masters hm ON hm.id = si.master_id
     WHERE st.tenant_id = $1 AND st.encounter_id = $2 AND st.transaction_type = 'ISSUE'`,
    [tenantId, encounterId]
  );
  for (const s of storeIssues.rows) {
    const qty = Math.abs(Number(s.qty_change || 0));
    if (qty <= 0) continue;
    const metaPrice = s.master_meta?.price ?? s.metadata?.price;
    const unitPrice =
      metaPrice != null && !Number.isNaN(Number(metaPrice))
        ? Number(metaPrice)
        : s.item_type === 'store_linen'
          ? tariffs.linen_default
          : tariffs.equipment_default;
    lines.push({
      code: `STORE:${s.code}`,
      description: s.name || s.code,
      qty,
      rate: unitPrice,
      gstRate: 0,
      unit: s.uom || 'NOS',
    });
  }

  const enc = await pool.query(
    `SELECT encounter_type FROM encounters WHERE id = $1 AND tenant_id = $2`,
    [encounterId, tenantId]
  );
  if (enc.rows[0]?.encounter_type === 'OPD') {
    const hasConsult = services.rows.some((s) =>
      ['OPD-CONSULT', 'FOLLOW-UP'].includes(String(s.code || '').toUpperCase())
    );
    if (!hasConsult && (tariffs.opd_consult || 0) > 0) {
      lines.push({
        code: 'OPD:CONSULT',
        description: 'OPD consultation fee',
        qty: 1,
        rate: tariffs.opd_consult,
        gstRate: 0,
        unit: 'NOS',
      });
    }
  }

  return lines.filter((l) => Number(l.rate) > 0 || Number(l.qty) > 0);
}

module.exports = {
  DEFAULT_TARIFFS,
  ensureTariffs,
  getTariffMap,
  getMasterPrice,
  bedDayRate,
  calculateEncounterBill,
  buildEncounterChargeLines,
};
