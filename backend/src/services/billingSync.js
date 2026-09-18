const { pool } = require('../db');
const { buildEncounterChargeLines, calculateEncounterBill } = require('./tariffs');
const bridge = require('./billingBridge');
const { auditLog } = require('../utils/audit');

async function syncPatientParty(tenantId, uhid) {
  const p = await pool.query(
    `SELECT uhid, full_name, phone_number, gender, date_of_birth, abha_id
     FROM patients WHERE uhid = $1 AND tenant_id = $2`,
    [uhid, tenantId]
  );
  if (!p.rows.length) return null;
  const link = await bridge.getLink(tenantId);
  if (!link?.enabled || !link.api_key_enc) return null;
  return bridge.upsertParty(tenantId, p.rows[0]);
}

async function syncMasterItems(tenantId) {
  const link = await bridge.getLink(tenantId);
  if (!link?.enabled || !link.api_key_enc) return { synced: 0 };
  const masters = await pool.query(
    `SELECT item_type, code, name, meta FROM hospital_masters
     WHERE tenant_id = $1 AND is_active = TRUE`,
    [tenantId]
  );
  let synced = 0;
  for (const m of masters.rows) {
    const price = m.meta?.price != null ? Number(m.meta.price) : 0;
    await bridge.upsertItem(tenantId, {
      code: `${m.item_type}:${m.code}`,
      name: m.name,
      rate: price,
      gstRate: 0,
      description: m.item_type,
    });
    synced += 1;
  }
  await pool.query(
    `UPDATE tenant_billing_links SET last_sync_at = CURRENT_TIMESTAMP WHERE tenant_id = $1`,
    [tenantId]
  );
  return { synced };
}

async function syncEncounterInvoice(tenantId, encounterId, userId = null, roles = []) {
  const link = await bridge.getLink(tenantId);
  if (!link?.enabled || !link.api_key_enc) {
    return { skipped: true, reason: 'Billing not linked' };
  }

  const enc = await pool.query(
    `SELECT e.*, p.full_name, p.phone_number, p.gender, p.date_of_birth, p.abha_id
     FROM encounters e
     JOIN patients p ON p.uhid = e.uhid
     WHERE e.id = $1 AND e.tenant_id = $2`,
    [encounterId, tenantId]
  );
  if (!enc.rows.length) {
    const err = new Error('Encounter not found');
    err.status = 404;
    throw err;
  }
  const encounter = enc.rows[0];
  await bridge.upsertParty(tenantId, encounter);

  const chargeLines = await buildEncounterChargeLines(tenantId, encounterId);
  if (!chargeLines.length) {
    // Still mirror local calc
    const calc = await calculateEncounterBill(tenantId, encounterId);
    await pool.query(`UPDATE bills SET total_amount = $1 WHERE encounter_id = $2 AND tenant_id = $3`, [
      calc.total,
      encounterId,
      tenantId,
    ]);
    return { skipped: true, reason: 'No chargeable lines yet', local_total: calc.total };
  }

  // Ensure items exist
  for (const line of chargeLines) {
    try {
      await bridge.upsertItem(tenantId, {
        code: line.code,
        name: line.description,
        rate: line.rate,
        gstRate: line.gstRate || 0,
        unit: line.unit,
      });
    } catch {
      // continue — invoice lines can be free-text without itemId
    }
  }

  let raisedBy = null;
  if (userId) {
    const u = await pool.query(`SELECT full_name, email FROM users WHERE id = $1`, [userId]);
    if (u.rows[0]) {
      const rolePriority = [
        'hospital_admin',
        'billing',
        'reception',
        'doctor',
        'nurse',
        'lab',
        'pharmacy',
      ];
      const roleList = Array.isArray(roles) ? roles : [];
      const primaryRole =
        rolePriority.find((r) => roleList.includes(r)) || roleList[0] || 'billing';
      raisedBy = {
        userId,
        name: u.rows[0].full_name || u.rows[0].email,
        email: u.rows[0].email,
        role: primaryRole,
      };
    }
  }

  const invoice = await bridge.upsertEncounterInvoice(tenantId, {
    externalRef: encounterId,
    partyName: encounter.full_name,
    partyPhone: encounter.phone_number || undefined,
    partyExternalId: encounter.uhid,
    finalize: false,
    notes: `IndHMS ${encounter.encounter_type} · UHID ${encounter.uhid}`,
    raisedBy,
    lines: chargeLines.map((l) => ({
      description: l.description,
      qty: l.qty,
      rate: l.rate,
      gstRate: l.gstRate || 0,
      unit: l.unit || 'NOS',
    })),
  });

  await bridge.mirrorPaymentToBill(tenantId, encounterId, invoice);
  if (userId) {
    await auditLog(userId, 'BILLING_SYNC_INVOICE', 'BILLING', {
      encounter_id: encounterId,
      invoice_id: invoice.id,
      bill_no: invoice.billNo,
      raised_by: raisedBy,
    }, null, tenantId);
  }
  return { invoice, local_total: Number(invoice.grandTotal) };
}

async function refreshEncounterFromBilling(tenantId, encounterId) {
  const link = await bridge.getLink(tenantId);
  if (!link?.enabled) return null;
  try {
    const invoice = await bridge.getInvoiceByEncounter(tenantId, encounterId);
    await bridge.mirrorPaymentToBill(tenantId, encounterId, invoice);
    return invoice;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

/** Fire-and-forget draft invoice sync after clinical charge events. */
function queueEncounterBillingSync(tenantId, encounterId, userId = null, roles = []) {
  if (!tenantId || !encounterId) return;
  setImmediate(() => {
    syncEncounterInvoice(tenantId, encounterId, userId, roles).catch((e) => {
      console.warn('Billing encounter sync skipped:', e.message);
    });
  });
}

module.exports = {
  syncPatientParty,
  syncMasterItems,
  syncEncounterInvoice,
  refreshEncounterFromBilling,
  queueEncounterBillingSync,
};
