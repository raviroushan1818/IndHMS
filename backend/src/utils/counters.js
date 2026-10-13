/** Per-tenant running numbers (Rx no., OP visit no., OT case no.). Use inside a transaction. */
async function nextCounter(client, tenantId, key) {
  const r = await client.query(
    `INSERT INTO tenant_counters (tenant_id, counter_key, value)
     VALUES ($1, $2, 1)
     ON CONFLICT (tenant_id, counter_key) DO UPDATE SET value = tenant_counters.value + 1
     RETURNING value`,
    [tenantId, key]
  );
  return Number(r.rows[0].value);
}

function yearKey(prefix, date = new Date()) {
  return `${prefix}-${date.getFullYear()}`;
}

/** e.g. formatNo('RX', 2026, 42) → RX-2026-000042 */
function formatNo(prefix, year, n, pad = 6) {
  return `${prefix}-${year}-${String(n).padStart(pad, '0')}`;
}

async function nextFormatted(client, tenantId, prefix, pad = 6) {
  const year = new Date().getFullYear();
  const n = await nextCounter(client, tenantId, yearKey(prefix));
  return formatNo(prefix, year, n, pad);
}

module.exports = { nextCounter, nextFormatted };
