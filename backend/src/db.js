const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL || 'postgres://indhms_user:indhms_secure_pass_2026@localhost:5432/indhms';

const pool = new Pool({
  connectionString,
});

// Create tables DDL
const createTablesQuery = `
  -- Enable UUID extension if not already done
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

  -- Tenants Table
  CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) UNIQUE NOT NULL,
    license_number VARCHAR(100),
    config JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Patients Table (UHID-centric)
  CREATE TABLE IF NOT EXISTS patients (
    uhid VARCHAR(100) PRIMARY KEY,
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    abha_id VARCHAR(100) UNIQUE,
    abha_number VARCHAR(100) UNIQUE,
    full_name VARCHAR(255) NOT NULL,
    gender VARCHAR(50) NOT NULL,
    date_of_birth DATE NOT NULL,
    phone_number VARCHAR(50),
    pii_encrypted JSONB, -- Stores encrypted name/DOB/phone for DPDP compliance
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Encounters Table (OPD, IPD, Emergency, OT)
  CREATE TABLE IF NOT EXISTS encounters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    encounter_type VARCHAR(50) NOT NULL, -- OPD, IPD, EMERGENCY, OT
    status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE, DISCHARGED, TRANSFERRED
    primary_doctor_id UUID,
    admitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    discharged_at TIMESTAMP
  );

  -- Wards Table
  CREATE TABLE IF NOT EXISTS wards (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(100) NOT NULL -- GENERAL, ICU, OT_RECOVERY, PRIVATE
  );

  -- Beds Table
  CREATE TABLE IF NOT EXISTS beds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ward_id UUID REFERENCES wards(id) ON DELETE CASCADE,
    bed_number VARCHAR(50) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'VACANT', -- VACANT, OCCUPIED, PENDING_CLEANING
    UNIQUE(ward_id, bed_number)
  );

  -- Bed Allocations Table
  CREATE TABLE IF NOT EXISTS bed_allocations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    bed_id UUID REFERENCES beds(id) ON DELETE CASCADE,
    allocated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    released_at TIMESTAMP
  );

  -- Department Transfers Tracker Table
  CREATE TABLE IF NOT EXISTS transfers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    from_dept VARCHAR(50) NOT NULL,
    to_dept VARCHAR(50) NOT NULL,
    from_bed_id UUID REFERENCES beds(id) ON DELETE SET NULL,
    to_bed_id UUID REFERENCES beds(id) ON DELETE SET NULL,
    initiated_by UUID NOT NULL,
    initiated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    executed_by UUID,
    executed_at TIMESTAMP
  );

  -- Prescriptions Table
  CREATE TABLE IF NOT EXISTS prescriptions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    doctor_id UUID NOT NULL,
    items JSONB NOT NULL, -- Array of objects: { drug_id, name, dose, route, frequency, days }
    clinical_notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Medication Administrations (MAR - Medication Administration Record)
  CREATE TABLE IF NOT EXISTS medication_administrations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    prescription_id UUID REFERENCES prescriptions(id) ON DELETE CASCADE,
    drug_id VARCHAR(100) NOT NULL,
    dose_given VARCHAR(100) NOT NULL,
    administered_by UUID NOT NULL, -- Nurse ID
    administered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Pharmacy Dispenses Table
  CREATE TABLE IF NOT EXISTS pharmacy_dispenses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    prescription_id UUID REFERENCES prescriptions(id) ON DELETE CASCADE,
    drug_id VARCHAR(100) NOT NULL,
    quantity_dispensed INT NOT NULL,
    proxy_relation VARCHAR(100), -- Attendant, Family member
    proxy_name VARCHAR(255),
    dispensed_by UUID NOT NULL, -- Pharmacist ID
    dispensed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    bill_cleared BOOLEAN DEFAULT FALSE
  );

  -- Lab Orders Table
  CREATE TABLE IF NOT EXISTS lab_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    test_code VARCHAR(100) NOT NULL,
    test_name VARCHAR(255) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'ORDERED', -- ORDERED, ACCEPTED, IN_PROCESS, RESULTED, CANCELLED
    ordered_by UUID NOT NULL,
    ordered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    accepted_by UUID,
    accepted_at TIMESTAMP
  );

  -- Lab Results Table
  CREATE TABLE IF NOT EXISTS lab_results (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lab_order_id UUID REFERENCES lab_orders(id) ON DELETE CASCADE,
    result_data JSONB NOT NULL,
    resulted_by UUID NOT NULL, -- Lab Tech ID
    resulted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Bills Ledger Table
  CREATE TABLE IF NOT EXISTS bills (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    paid_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    status VARCHAR(50) NOT NULL DEFAULT 'PENDING', -- PENDING, PARTIAL, CLEARED
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    settled_at TIMESTAMP
  );

  -- Audit Trails Table
  CREATE TABLE IF NOT EXISTS audit_trails (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID,
    action VARCHAR(255) NOT NULL,
    module VARCHAR(100) NOT NULL,
    details JSONB NOT NULL,
    ip_address VARCHAR(100),
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`;

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(createTablesQuery);
    await client.query('COMMIT');
    console.log('Database tables successfully initialized.');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error initializing database tables:', error);
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
  initDB,
};
