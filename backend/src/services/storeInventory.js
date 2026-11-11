const { pool } = require('../db');

function qtyNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return n;
}

async function ensureBalanceRow(client, tenantId, locationId, storeItemId) {
  await client.query(
    `INSERT INTO store_stock_balances (tenant_id, location_id, store_item_id, qty_on_hand)
     VALUES ($1::uuid, $2::uuid, $3::uuid, 0)
     ON CONFLICT (tenant_id, location_id, store_item_id) DO NOTHING`,
    [tenantId, locationId, storeItemId]
  );
}

async function getLockedBalance(client, tenantId, locationId, storeItemId) {
  await ensureBalanceRow(client, tenantId, locationId, storeItemId);
  const row = await client.query(
    `SELECT id, qty_on_hand
     FROM store_stock_balances
     WHERE tenant_id = $1::uuid AND location_id = $2::uuid AND store_item_id = $3::uuid
     FOR UPDATE`,
    [tenantId, locationId, storeItemId]
  );
  return row.rows[0];
}

async function assertStockAvailable(client, tenantId, locationId, storeItemId, qty) {
  const bal = await getLockedBalance(client, tenantId, locationId, storeItemId);
  if (Number(bal.qty_on_hand) < Number(qty)) {
    const err = new Error(`Insufficient stock: available ${bal.qty_on_hand}, requested ${qty}`);
    err.status = 400;
    throw err;
  }
  return bal;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function round3(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

/** Add received quantity to a batch (created on first receipt). */
async function receiveIntoBatch(client, { tenantId, locationId, storeItemId, qty, batch }) {
  const batchNo = String(batch?.batchNo || '').trim();
  if (!batchNo || !(qty > 0)) return null;
  const row = await client.query(
    `INSERT INTO store_batches
       (tenant_id, location_id, store_item_id, batch_no, expiry_date, qty_on_hand, purchase_rate, mrp, grn_id)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::date, $6::numeric, $7::numeric, $8::numeric, $9::uuid)
     ON CONFLICT (tenant_id, location_id, store_item_id, batch_no) DO UPDATE SET
       qty_on_hand = store_batches.qty_on_hand + EXCLUDED.qty_on_hand,
       expiry_date = COALESCE(EXCLUDED.expiry_date, store_batches.expiry_date),
       purchase_rate = COALESCE(EXCLUDED.purchase_rate, store_batches.purchase_rate),
       mrp = COALESCE(EXCLUDED.mrp, store_batches.mrp),
       updated_at = CURRENT_TIMESTAMP
     RETURNING *`,
    [
      tenantId,
      locationId,
      storeItemId,
      batchNo.slice(0, 80),
      batch.expiryDate || null,
      qty,
      batch.purchaseRate ?? null,
      batch.mrp ?? null,
      batch.grnId || null,
    ]
  );
  return row.rows[0];
}

/**
 * Take `qty` out of batch stock, first-expiry-first-out.
 * Stock received before batch tracking ("untracked" = balance − Σ batches) is used after batches.
 * Expired batches are never consumed unless allowExpired (write-offs).
 * Returns allocations [{ batch_no, expiry_date, qty, purchase_rate, mrp }].
 */
async function consumeBatches(client, { tenantId, locationId, storeItemId, qty, balanceBefore, batchNo = null, allowExpired = false }) {
  const params = [tenantId, locationId, storeItemId];
  if (batchNo) params.push(String(batchNo).trim());
  const rows = (
    await client.query(
      `SELECT id, batch_no, expiry_date, qty_on_hand, purchase_rate, mrp,
              (expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE) AS expired
       FROM store_batches
       WHERE tenant_id = $1::uuid AND location_id = $2::uuid AND store_item_id = $3::uuid
         AND qty_on_hand > 0 ${batchNo ? 'AND batch_no = $4' : ''}
       ORDER BY expiry_date NULLS LAST, created_at
       FOR UPDATE`,
      params
    )
  ).rows;

  let remaining = round3(qty);
  const allocations = [];
  const take = async (row, n) => {
    await client.query(
      `UPDATE store_batches SET qty_on_hand = qty_on_hand - $2::numeric, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [row.id, n]
    );
    allocations.push({
      batch_no: row.batch_no,
      expiry_date: row.expiry_date,
      qty: n,
      purchase_rate: row.purchase_rate,
      mrp: row.mrp,
    });
    remaining = round3(remaining - n);
  };

  if (batchNo) {
    const row = rows[0];
    if (!row) throw httpError(400, `Batch ${batchNo} has no stock at this location.`);
    if (row.expired && !allowExpired) throw httpError(400, `Batch ${batchNo} is expired and cannot be issued.`);
    if (Number(row.qty_on_hand) < remaining) {
      throw httpError(400, `Batch ${batchNo} has only ${Number(row.qty_on_hand)} available.`);
    }
    await take(row, remaining);
    return allocations;
  }

  const batchTotal = rows.reduce((sum, r) => sum + Number(r.qty_on_hand), 0);
  let untracked = Math.max(0, round3(Number(balanceBefore) - batchTotal));

  for (const row of rows) {
    if (remaining <= 0) break;
    if (row.expired && !allowExpired) continue;
    await take(row, Math.min(remaining, Number(row.qty_on_hand)));
  }
  if (remaining > 0 && untracked > 0) {
    const n = Math.min(remaining, untracked);
    allocations.push({ batch_no: null, expiry_date: null, qty: n, purchase_rate: null, mrp: null });
    remaining = round3(remaining - n);
    untracked -= n;
  }
  if (remaining > 0 && !allowExpired) {
    const expiredQty = rows.filter((r) => r.expired).reduce((sum, r) => sum + Number(r.qty_on_hand), 0);
    if (expiredQty > 0) {
      throw httpError(
        400,
        `Only expired stock remains for this item (${expiredQty} units). Write it off via a stock adjustment.`
      );
    }
  }
  return allocations;
}

function allocationLabel(allocations) {
  const tracked = allocations.filter((a) => a.batch_no);
  if (!tracked.length) return null;
  return tracked
    .map((a) => (allocations.length > 1 ? `${a.batch_no} ×${Number(a.qty)}` : a.batch_no))
    .join(', ')
    .slice(0, 255);
}

/**
 * Move stock and write the ledger row.
 * Positive qtyChange: optional `batch` { batchNo, expiryDate, purchaseRate, mrp, grnId }.
 * Negative qtyChange: FEFO across batches, or the specific `batchNo`.
 */
async function recordTransaction(client, args) {
  const {
    tenantId,
    locationId,
    storeItemId,
    transactionType,
    qtyChange,
    encounterId = null,
    requisitionId = null,
    referenceType = null,
    referenceId = null,
    notes = null,
    createdBy = null,
    allowNegative = false,
    batch = null,
    batchNo = null,
    allowExpired = false,
    unitCost = null,
  } = args;
  const bal = await getLockedBalance(client, tenantId, locationId, storeItemId);
  const nextQty = Number(bal.qty_on_hand) + Number(qtyChange);
  if (nextQty < 0 && !allowNegative) {
    const err = new Error(`Insufficient stock: available ${Number(bal.qty_on_hand)}, required ${Math.abs(qtyChange)}`);
    err.status = 400;
    throw err;
  }

  let allocations = [];
  let batchLabel = null;
  if (Number(qtyChange) > 0 && batch?.batchNo) {
    await receiveIntoBatch(client, { tenantId, locationId, storeItemId, qty: Number(qtyChange), batch });
    batchLabel = String(batch.batchNo).trim().slice(0, 255);
  } else if (Number(qtyChange) < 0) {
    allocations = await consumeBatches(client, {
      tenantId,
      locationId,
      storeItemId,
      qty: Math.abs(Number(qtyChange)),
      balanceBefore: Number(bal.qty_on_hand),
      batchNo,
      allowExpired,
    });
    batchLabel = allocationLabel(allocations);
  }

  await client.query(
    `UPDATE store_stock_balances
     SET qty_on_hand = $4, updated_at = CURRENT_TIMESTAMP
     WHERE tenant_id = $1::uuid AND location_id = $2::uuid AND store_item_id = $3::uuid`,
    [tenantId, locationId, storeItemId, nextQty]
  );
  const inserted = await client.query(
    `INSERT INTO store_transactions
       (tenant_id, location_id, store_item_id, transaction_type, qty_change, qty_after,
        encounter_id, requisition_id, reference_type, reference_id, notes, created_by, batch_no, unit_cost)
     VALUES
       ($1::uuid, $2::uuid, $3::uuid, $4::varchar, $5::numeric, $6::numeric,
        $7::uuid, $8::uuid, $9::varchar, $10::varchar, $11::text, $12::uuid, $13::varchar, $14::numeric)
     RETURNING *`,
    [
      tenantId,
      locationId,
      storeItemId,
      transactionType,
      qtyChange,
      nextQty,
      encounterId,
      requisitionId,
      referenceType,
      referenceId,
      notes,
      createdBy,
      batchLabel,
      unitCost,
    ]
  );
  return { ...inserted.rows[0], allocations };
}

/** Move stock between two locations, carrying batch numbers and expiry with it. */
async function transferStock(client, { tenantId, fromLocationId, toLocationId, storeItemId, qty, notes, createdBy, referenceId }) {
  const q = round3(Math.max(0, qtyNum(qty)));
  if (q <= 0) throw httpError(400, 'Transfer quantity must be greater than zero.');
  const out = await recordTransaction(client, {
    tenantId,
    locationId: fromLocationId,
    storeItemId,
    transactionType: 'TRANSFER_OUT',
    qtyChange: -q,
    referenceType: 'TRANSFER',
    referenceId,
    notes,
    createdBy,
  });
  const ins = [];
  for (const a of out.allocations.length ? out.allocations : [{ batch_no: null, qty: q }]) {
    ins.push(
      await recordTransaction(client, {
        tenantId,
        locationId: toLocationId,
        storeItemId,
        transactionType: 'TRANSFER_IN',
        qtyChange: Number(a.qty),
        referenceType: 'TRANSFER',
        referenceId,
        notes,
        createdBy,
        batch: a.batch_no
          ? { batchNo: a.batch_no, expiryDate: a.expiry_date, purchaseRate: a.purchase_rate, mrp: a.mrp }
          : null,
      })
    );
  }
  return { out, in: ins };
}

async function issueToEncounter(client, args) {
  const { qty, ...rest } = args;
  const q = Math.max(0, qtyNum(qty));
  if (q <= 0) {
    const err = new Error('Issue quantity must be greater than zero.');
    err.status = 400;
    throw err;
  }
  return recordTransaction(client, {
    ...rest,
    transactionType: 'ISSUE',
    qtyChange: -q,
  });
}

module.exports = {
  qtyNum,
  ensureBalanceRow,
  assertStockAvailable,
  recordTransaction,
  issueToEncounter,
  transferStock,
  httpError,
};
