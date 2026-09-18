const bcrypt = require('bcryptjs');
const { pool } = require('./db');
const config = require('./config');
const { ensureTariffs } = require('./services/tariffs');
const { MASTER_STORE_ITEMS } = require('./data/masters');

const DEMO_EMAILS = [
  'admin@iss.hospital',
  'reception@iss.hospital',
  'doctor@iss.hospital',
  'nurse@iss.hospital',
  'lab@iss.hospital',
  'billing@iss.hospital',
  'pharmacy@iss.hospital',
];

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    console.log('Seeding Tenant...');
    const tenantRes = await client.query(`
      INSERT INTO tenants (name, code, license_number, status, config)
      VALUES (
        'Indian Software Services Hospital',
        'ISS',
        'LIC-2026-9910',
        'active',
        '{"modules":{"reception":true,"wards":true,"doctor":true,"lab":true,"billing":true,"pharmacy":true},"mfa_policy":{"enforce_admins":true,"enforce_clinical":false},"allowed_sso_domains":[]}'::jsonb
      )
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const tenantId = tenantRes.rows[0].id;
    await ensureTariffs(tenantId, client);

    if (config.seedSuperadminEmail && config.seedSuperadminPassword) {
      console.log('Ensuring platform superadmin exists...');
      const existing = await client.query('SELECT id FROM users WHERE lower(email) = lower($1)', [
        config.seedSuperadminEmail,
      ]);
      if (!existing.rows.length) {
        const hash = await bcrypt.hash(config.seedSuperadminPassword, 12);
        await client.query(
          `INSERT INTO users (email, password_hash, full_name, is_superadmin, status, mfa_enabled)
           VALUES ($1, $2, 'Platform Superadmin', TRUE, 'active', FALSE)`,
          [config.seedSuperadminEmail.toLowerCase(), hash]
        );
      } else {
        await client.query(
          `UPDATE users SET is_superadmin = TRUE, status = 'active' WHERE id = $1`,
          [existing.rows[0].id]
        );
      }
    }

    // Demo staff: only when SEED_DEMO_USERS=true (for staging/testing). Otherwise lock them.
    let superadminId = null;
    if (!config.seedDemoUsers) {
      console.log('Disabling demo staff accounts...');
      await client.query(
        `UPDATE users SET status = 'disabled', password_hash = NULL
         WHERE lower(email) = ANY($1::text[])`,
        [DEMO_EMAILS]
      );
      await client.query(
        `UPDATE user_tenant_roles SET status = 'disabled'
         WHERE user_id IN (SELECT id FROM users WHERE lower(email) = ANY($1::text[]))`,
        [DEMO_EMAILS]
      );
    } else {
      console.log('Seeding demo staff accounts (SEED_DEMO_USERS=true)...');
      const sa = await client.query(
        `SELECT id FROM users WHERE is_superadmin = TRUE AND status = 'active' ORDER BY created_at ASC LIMIT 1`
      );
      superadminId = sa.rows[0]?.id || null;
      const demoUsers = [
        { email: 'admin@iss.hospital', name: 'ISS Hospital Admin', role: 'hospital_admin', password: 'Hospital-Admin-2026!' },
        { email: 'reception@iss.hospital', name: 'ISS Reception', role: 'reception', password: 'Reception-2026!' },
        { email: 'doctor@iss.hospital', name: 'Dr. ISS', role: 'doctor', password: 'Doctor-2026!' },
        { email: 'nurse@iss.hospital', name: 'ISS Nurse', role: 'nurse', password: 'Nurse-2026!' },
        { email: 'lab@iss.hospital', name: 'ISS Lab Tech', role: 'lab', password: 'LabTech-2026!' },
        { email: 'billing@iss.hospital', name: 'ISS Billing', role: 'billing', password: 'Billing-2026!' },
        { email: 'pharmacy@iss.hospital', name: 'ISS Pharmacist', role: 'pharmacy', password: 'Pharmacy-2026!' },
      ];
      for (const u of demoUsers) {
        const pwd = await bcrypt.hash(u.password, 12);
        const ur = await client.query(
          `INSERT INTO users (email, password_hash, full_name, status, mfa_enabled)
           VALUES ($1, $2, $3, 'active', FALSE)
           ON CONFLICT (email) DO UPDATE SET
             full_name = EXCLUDED.full_name,
             status = 'active',
             password_hash = EXCLUDED.password_hash
           RETURNING id`,
          [u.email, pwd, u.name]
        );
        await client.query(
          `INSERT INTO user_tenant_roles (user_id, tenant_id, role, status, invited_by, accepted_at)
           VALUES ($1, $2, $3, 'active', $4, CURRENT_TIMESTAMP)
           ON CONFLICT (user_id, tenant_id, role) DO UPDATE SET status = 'active'`,
          [ur.rows[0].id, tenantId, u.role, superadminId]
        );
      }
    }

    console.log('Seeding Wards...');
    const wards = [
      { name: 'ICU Ward A', type: 'ICU' },
      { name: 'General Medical Ward', type: 'GENERAL' },
      { name: 'Emergency Triage', type: 'EMERGENCY' },
      { name: 'OT Recovery Room', type: 'OT_RECOVERY' },
    ];
    const wardIds = {};
    for (const w of wards) {
      let wardRes = await client.query(`SELECT id FROM wards WHERE tenant_id = $1 AND name = $2`, [
        tenantId,
        w.name,
      ]);
      if (!wardRes.rows.length) {
        wardRes = await client.query(
          `INSERT INTO wards (tenant_id, name, type) VALUES ($1, $2, $3) RETURNING id`,
          [tenantId, w.name, w.type]
        );
      }
      wardIds[w.name] = wardRes.rows[0].id;
    }

    console.log('Seeding Beds...');
    const bedMatrix = [
      { wardName: 'ICU Ward A', prefix: 'ICU', count: 5 },
      { wardName: 'General Medical Ward', prefix: 'GW', count: 15 },
      { wardName: 'Emergency Triage', prefix: 'ER', count: 5 },
      { wardName: 'OT Recovery Room', prefix: 'OT', count: 5 },
    ];
    for (const matrix of bedMatrix) {
      const wId = wardIds[matrix.wardName];
      for (let i = 1; i <= matrix.count; i++) {
        const bedNum = `${matrix.prefix}-${String(i).padStart(2, '0')}`;
        await client.query(
          `INSERT INTO beds (ward_id, bed_number, status)
           VALUES ($1, $2, 'VACANT')
           ON CONFLICT (ward_id, bed_number) DO NOTHING`,
          [wId, bedNum]
        );
      }
    }

    console.log('Seeding hospital store locations...');
    const storeLocations = [
      { code: 'CENTRAL', name: 'Central Store', location_type: 'STORE', ward_name: null },
      { code: 'PHARM', name: 'Pharmacy Store', location_type: 'PHARMACY', ward_name: null },
      { code: 'LINEN', name: 'Linen Room', location_type: 'LINEN', ward_name: null },
      { code: 'WARD_ICU', name: 'ICU Ward Pantry', location_type: 'WARD', ward_name: 'ICU Ward A' },
      { code: 'WARD_GEN', name: 'General Ward Pantry', location_type: 'WARD', ward_name: 'General Medical Ward' },
      { code: 'WARD_ER', name: 'Emergency Triage Pantry', location_type: 'WARD', ward_name: 'Emergency Triage' },
    ];
    const locationIds = {};
    for (const loc of storeLocations) {
      const wardId = loc.ward_name ? wardIds[loc.ward_name] : null;
      const inserted = await client.query(
        `INSERT INTO store_locations (tenant_id, code, name, location_type, ward_id, is_active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (tenant_id, code)
         DO UPDATE SET
           name = EXCLUDED.name,
           location_type = EXCLUDED.location_type,
           ward_id = EXCLUDED.ward_id,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [tenantId, loc.code, loc.name, loc.location_type, wardId]
      );
      locationIds[loc.code] = inserted.rows[0].id;
    }

    console.log('Seeding hospital store items and opening stock...');
    for (const item of MASTER_STORE_ITEMS) {
      const master = await client.query(
        `INSERT INTO hospital_masters (tenant_id, item_type, code, name, meta, is_active)
         VALUES ($1, $2, $3, $4, $5::jsonb, TRUE)
         ON CONFLICT (tenant_id, item_type, code)
         DO UPDATE SET
           name = EXCLUDED.name,
           meta = hospital_masters.meta || EXCLUDED.meta,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [
          tenantId,
          item.item_type,
          item.code,
          item.name,
          JSON.stringify({
            unit: item.unit || 'Nos',
            price: item.price || 0,
            category: item.item_type,
            reorderLevel: item.reorder_level || 0,
            is_chargeable: item.chargeable !== false,
          }),
        ]
      );
      const storeItem = await client.query(
        `INSERT INTO store_items
           (tenant_id, master_id, item_type, code, name, uom, reorder_level, is_chargeable, track_batch, metadata, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE,$9::jsonb,TRUE)
         ON CONFLICT (tenant_id, code)
         DO UPDATE SET
           master_id = EXCLUDED.master_id,
           item_type = EXCLUDED.item_type,
           name = EXCLUDED.name,
           uom = EXCLUDED.uom,
           reorder_level = EXCLUDED.reorder_level,
           is_chargeable = EXCLUDED.is_chargeable,
           metadata = store_items.metadata || EXCLUDED.metadata,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP
         RETURNING id`,
        [
          tenantId,
          master.rows[0].id,
          item.item_type,
          item.code,
          item.name,
          item.unit || 'Nos',
          Number(item.reorder_level || 0),
          item.chargeable !== false,
          JSON.stringify({ seeded: true }),
        ]
      );
      const targetLocation =
        item.item_type === 'store_linen' ? locationIds.LINEN : locationIds.CENTRAL;
      const openingQty = item.item_type === 'store_linen' ? 120 : 500;
      const bal = await client.query(
        `INSERT INTO store_stock_balances (tenant_id, location_id, store_item_id, qty_on_hand)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (tenant_id, location_id, store_item_id)
         DO UPDATE SET qty_on_hand = GREATEST(store_stock_balances.qty_on_hand, EXCLUDED.qty_on_hand),
                       updated_at = CURRENT_TIMESTAMP
         RETURNING qty_on_hand`,
        [tenantId, targetLocation, storeItem.rows[0].id, openingQty]
      );
      await client.query(
        `INSERT INTO store_transactions
           (tenant_id, location_id, store_item_id, transaction_type, qty_change, qty_after, reference_type, notes, created_by)
         VALUES ($1,$2,$3,'GRN',$4,$5,'SEED','Opening seeded stock',$6)`,
        [tenantId, targetLocation, storeItem.rows[0].id, openingQty, bal.rows[0].qty_on_hand, superadminId]
      );
    }

    console.log('Seeding diet catalogue...');
    const diets = [
      { code: 'NORMAL', name: 'Normal diet', description: 'Regular hospital diet' },
      { code: 'SOFT', name: 'Soft diet', description: 'Soft / easy-to-chew foods' },
      { code: 'DIABETIC', name: 'Diabetic diet', description: 'Carbohydrate-controlled' },
      { code: 'LIQUID', name: 'Liquid diet', description: 'Clear / full liquids' },
      { code: 'CLEAR_LIQUID', name: 'Clear liquid', description: 'Water, broth, clear juices only' },
      { code: 'FULL_LIQUID', name: 'Full liquid', description: 'Milk, soups, blended foods' },
      { code: 'HIGH_PROTEIN', name: 'High protein', description: 'Protein-rich meals' },
      { code: 'LOW_SALT', name: 'Low salt / cardiac', description: 'Sodium-restricted' },
      { code: 'RENAL', name: 'Renal diet', description: 'Protein / potassium / phosphate controlled' },
      { code: 'PEDIATRIC', name: 'Pediatric diet', description: 'Age-appropriate paediatric meals' },
      { code: 'PREGNANCY', name: 'Pregnancy diet', description: 'Antenatal nutrition plan' },
      { code: 'NPO', name: 'NPO', description: 'Nil per oral' },
    ];
    for (const d of diets) {
      await client.query(
        `INSERT INTO diet_catalogues (tenant_id, code, name, description, meals, is_active, source)
         VALUES ($1, $2, $3, $4, $5::jsonb, TRUE, 'inhouse')
         ON CONFLICT (tenant_id, code) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           is_active = TRUE,
           updated_at = CURRENT_TIMESTAMP`,
        [tenantId, d.code, d.name, d.description, JSON.stringify(['breakfast', 'lunch', 'dinner', 'snack'])]
      );
    }

    console.log('Seeding diet menu items (in-house kitchen)...');
    const menuItems = [
      { code: 'KHICHDI', name: 'Khichdi', category: 'main' },
      { code: 'DAL_RICE', name: 'Dal & rice', category: 'main' },
      { code: 'VEG_CURRY', name: 'Vegetable curry', category: 'main' },
      { code: 'CHAPATI', name: 'Chapati / roti', category: 'main' },
      { code: 'IDLI', name: 'Idli', category: 'breakfast' },
      { code: 'POHA', name: 'Poha', category: 'breakfast' },
      { code: 'UPMA', name: 'Upma', category: 'breakfast' },
      { code: 'TOAST', name: 'Toast with butter', category: 'breakfast' },
      { code: 'OATS', name: 'Oats / porridge', category: 'breakfast' },
      { code: 'CURD', name: 'Curd / yogurt', category: 'side' },
      { code: 'SALAD', name: 'Fresh salad', category: 'side' },
      { code: 'SOUP', name: 'Clear soup', category: 'liquid' },
      { code: 'MILK', name: 'Milk', category: 'liquid' },
      { code: 'TEA', name: 'Tea', category: 'beverage' },
      { code: 'JUICE', name: 'Fresh juice', category: 'beverage' },
      { code: 'BUTTERMILK', name: 'Buttermilk', category: 'beverage' },
      { code: 'BANANA', name: 'Banana', category: 'fruit' },
      { code: 'APPLE', name: 'Stewed apple', category: 'fruit' },
      { code: 'EGG', name: 'Boiled egg', category: 'protein' },
      { code: 'PANEER', name: 'Paneer dish', category: 'protein' },
    ];
    for (const m of menuItems) {
      await client.query(
        `INSERT INTO diet_menu_items (tenant_id, code, name, category, source, is_active)
         VALUES ($1, $2, $3, $4, 'inhouse', TRUE)
         ON CONFLICT (tenant_id, code) DO UPDATE SET
           name = EXCLUDED.name,
           category = EXCLUDED.category,
           is_active = TRUE`,
        [tenantId, m.code, m.name, m.category]
      );
    }

    await client.query(
      `INSERT INTO patients (uhid, tenant_id, abha_id, abha_number, full_name, gender, date_of_birth, phone_number)
       VALUES ('ISS-2026-00001', $1, 'rakeshkumar@abha', '91-4432-8812-0091', 'Rakesh Kumar', 'Male', '1981-05-15', '+919876543210')
       ON CONFLICT (uhid) DO NOTHING`,
      [tenantId]
    );

    await client.query('COMMIT');
    console.log('Database seed complete (production-safe).');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error seeding database:', err);
    throw err;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  seed()
    .then(() => process.exit(0))
    .catch(() => process.exit(1));
}

module.exports = seed;
