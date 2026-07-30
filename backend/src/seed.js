const { pool } = require('./db');

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Seed Tenant
    console.log('Seeding Tenant...');
    const tenantRes = await client.query(`
      INSERT INTO tenants (name, code, license_number) 
      VALUES ('Indian Software Services Hospital', 'ISS', 'LIC-2026-9910')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const tenantId = tenantRes.rows[0].id;

    // 2. Seed Wards
    console.log('Seeding Wards...');
    const wards = [
      { name: 'ICU Ward A', type: 'ICU' },
      { name: 'General Medical Ward', type: 'GENERAL' },
      { name: 'Emergency Triage', type: 'EMERGENCY' },
      { name: 'OT Recovery Room', type: 'OT_RECOVERY' }
    ];

    const wardIds = {};
    for (const w of wards) {
      const wardRes = await client.query(`
        INSERT INTO wards (tenant_id, name, type) 
        VALUES ($1, $2, $3)
        ON CONFLICT DO NOTHING
        RETURNING id, name;
      `, [tenantId, w.name, w.type]);
      if (wardRes.rows.length > 0) {
        wardIds[wardRes.rows[0].name] = wardRes.rows[0].id;
      } else {
        // Fallback fetch if already exists
        const selectRes = await client.query(`SELECT id FROM wards WHERE name = $1`, [w.name]);
        wardIds[w.name] = selectRes.rows[0].id;
      }
    }

    // 3. Seed Beds
    console.log('Seeding Beds...');
    const bedMatrix = [
      { wardName: 'ICU Ward A', prefix: 'ICU', count: 5 },
      { wardName: 'General Medical Ward', prefix: 'GW', count: 15 },
      { wardName: 'Emergency Triage', prefix: 'ER', count: 5 },
      { wardName: 'OT Recovery Room', prefix: 'OT', count: 5 }
    ];

    for (const matrix of bedMatrix) {
      const wId = wardIds[matrix.wardName];
      for (let i = 1; i <= matrix.count; i++) {
        const bedNum = `${matrix.prefix}-${String(i).padStart(2, '0')}`;
        await client.query(`
          INSERT INTO beds (ward_id, bed_number, status)
          VALUES ($1, $2, 'VACANT')
          ON CONFLICT (ward_id, bed_number) DO NOTHING;
        `, [wId, bedNum]);
      }
    }

    // 4. Seed Patients for initial testing (Optional)
    console.log('Seeding Sample Patient...');
    await client.query(`
      INSERT INTO patients (uhid, tenant_id, abha_id, abha_number, full_name, gender, date_of_birth, phone_number)
      VALUES (
        'ISS-2026-00001', 
        $1, 
        'rakeshkumar@abha', 
        '91-4432-8812-0091', 
        'Rakesh Kumar', 
        'Male', 
        '1981-05-15', 
        '+919876543210'
      )
      ON CONFLICT (uhid) DO NOTHING;
    `, [tenantId]);

    await client.query('COMMIT');
    console.log('Database successfully seeded!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error seeding database:', err);
  } finally {
    client.release();
  }
}

if (require.main === module) {
  seed().then(() => process.exit(0));
}

module.exports = seed;
