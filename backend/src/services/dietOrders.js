const { pool } = require('../db');
const { broadcast } = require('../utils/broadcast');

const DEFAULT_MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];

async function getActiveDietOrder(tenantId, encounterId) {
  const row = await pool.query(
    `SELECT pdo.*, dc.code AS diet_code, dc.name AS diet_name, dc.description AS diet_description,
            dc.source, dc.meals, u.full_name AS assigned_by_name
     FROM patient_diet_orders pdo
     JOIN diet_catalogues dc ON dc.id = pdo.diet_id
     LEFT JOIN users u ON u.id = pdo.assigned_by
     WHERE pdo.tenant_id = $1 AND pdo.encounter_id = $2 AND pdo.ended_at IS NULL
     ORDER BY pdo.effective_from DESC
     LIMIT 1`,
    [tenantId, encounterId]
  );
  return row.rows[0] || null;
}

async function resolveDietId(tenantId, { diet_id, custom_name, source = 'inhouse' }) {
  let id = diet_id || null;
  const customName = String(custom_name || '').trim();
  const src = String(source || 'inhouse').toLowerCase();

  if (!id && customName) {
    const slug = customName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 40);
    const code = `CUSTOM_${slug || Date.now()}`.toUpperCase().slice(0, 80);
    const created = await pool.query(
      `INSERT INTO diet_catalogues (tenant_id, code, name, description, meals, is_active, source)
       VALUES ($1,$2,$3,$4,$5::jsonb,TRUE,$6)
       ON CONFLICT (tenant_id, code) DO UPDATE SET
         name = EXCLUDED.name,
         source = EXCLUDED.source,
         is_active = TRUE,
         updated_at = CURRENT_TIMESTAMP
       RETURNING id`,
      [
        tenantId,
        code,
        customName,
        src === 'outside' ? 'Outside / home diet advice' : 'Custom clinical diet',
        JSON.stringify(DEFAULT_MEALS),
        src === 'outside' ? 'outside' : 'custom',
      ]
    );
    id = created.rows[0].id;
  }

  if (!id) {
    const err = new Error('Select a diet from the catalogue or enter a custom diet name.');
    err.status = 400;
    throw err;
  }

  const diet = await pool.query(
    `SELECT id, name, code, source, description FROM diet_catalogues
     WHERE id = $1 AND tenant_id = $2 AND is_active = TRUE`,
    [id, tenantId]
  );
  if (!diet.rows.length) {
    const err = new Error('Diet type not found.');
    err.status = 404;
    throw err;
  }
  return diet.rows[0];
}

async function notifyWardIfBedded(tenantId, encounterId) {
  const bed = await pool.query(
    `SELECT ba.bed_id FROM bed_allocations ba
     WHERE ba.encounter_id = $1 AND ba.released_at IS NULL
     LIMIT 1`,
    [encounterId]
  );
  if (bed.rows[0]?.bed_id) {
    broadcast(
      'BED_CHART_UPDATED',
      { bed_id: bed.rows[0].bed_id, encounter_id: encounterId },
      tenantId
    );
  }
  return bed.rows[0]?.bed_id || null;
}

/**
 * End previous active diet and insert a new order for the encounter.
 * Same store used by Ward Bed Care Chart — IPD assignments sync automatically.
 */
async function assignEncounterDiet(tenantId, encounterId, userId, payload = {}) {
  const enc = await pool.query(
    `SELECT id, encounter_type, status FROM encounters WHERE id = $1 AND tenant_id = $2`,
    [encounterId, tenantId]
  );
  if (!enc.rows.length) {
    const err = new Error('Visit not found');
    err.status = 404;
    throw err;
  }

  const diet = await resolveDietId(tenantId, payload);
  const notes = String(payload.notes || '').trim() || null;

  await pool.query(
    `UPDATE patient_diet_orders SET ended_at = CURRENT_TIMESTAMP
     WHERE encounter_id = $1 AND tenant_id = $2 AND ended_at IS NULL`,
    [encounterId, tenantId]
  );

  const row = await pool.query(
    `INSERT INTO patient_diet_orders (tenant_id, encounter_id, diet_id, notes, assigned_by)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [tenantId, encounterId, diet.id, notes, userId]
  );

  const bedId = await notifyWardIfBedded(tenantId, encounterId);
  const order = {
    ...row.rows[0],
    diet_code: diet.code,
    diet_name: diet.name,
    diet_description: diet.description,
    diet_source: diet.source,
    source: diet.source,
    synced_to_ward: Boolean(bedId),
    bed_id: bedId,
    encounter_type: enc.rows[0].encounter_type,
  };
  return order;
}

async function clearEncounterDiet(tenantId, encounterId) {
  const updated = await pool.query(
    `UPDATE patient_diet_orders SET ended_at = CURRENT_TIMESTAMP
     WHERE encounter_id = $1 AND tenant_id = $2 AND ended_at IS NULL
     RETURNING id`,
    [encounterId, tenantId]
  );
  const bedId = await notifyWardIfBedded(tenantId, encounterId);
  return { cleared: updated.rowCount, synced_to_ward: Boolean(bedId) };
}

module.exports = {
  getActiveDietOrder,
  assignEncounterDiet,
  clearEncounterDiet,
  resolveDietId,
  notifyWardIfBedded,
};
