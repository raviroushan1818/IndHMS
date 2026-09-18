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
  } = args;
  const bal = await getLockedBalance(client, tenantId, locationId, storeItemId);
  const nextQty = Number(bal.qty_on_hand) + Number(qtyChange);
  if (nextQty < 0 && !allowNegative) {
    const err = new Error(`Insufficient stock: available ${bal.qty_on_hand}, required ${Math.abs(qtyChange)}`);
    err.status = 400;
    throw err;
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
        encounter_id, requisition_id, reference_type, reference_id, notes, created_by)
     VALUES
       ($1::uuid, $2::uuid, $3::uuid, $4::varchar, $5::numeric, $6::numeric,
        $7::uuid, $8::uuid, $9::varchar, $10::varchar, $11::text, $12::uuid)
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
    ]
  );
  return inserted.rows[0];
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
};
