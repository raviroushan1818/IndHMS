const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
});

const createTablesQuery = `
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
  CREATE EXTENSION IF NOT EXISTS "pgcrypto";

  CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    code VARCHAR(50) UNIQUE NOT NULL,
    license_number VARCHAR(100),
    status VARCHAR(50) NOT NULL DEFAULT 'active',
    config JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255),
    full_name VARCHAR(255) NOT NULL,
    phone VARCHAR(50),
    status VARCHAR(50) NOT NULL DEFAULT 'active',
    is_superadmin BOOLEAN NOT NULL DEFAULT FALSE,
    mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    mfa_secret_enc TEXT,
    mfa_backup_codes JSONB DEFAULT '[]'::jsonb,
    last_login_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS user_tenant_roles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'active',
    invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
    invited_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    accepted_at TIMESTAMP,
    UNIQUE(user_id, tenant_id, role)
  );

  CREATE TABLE IF NOT EXISTS hospital_departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS hospital_specialties (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS doctor_departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES hospital_departments(id) ON DELETE CASCADE,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, doctor_id, department_id)
  );

  CREATE TABLE IF NOT EXISTS doctor_specialties (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    specialty_id UUID NOT NULL REFERENCES hospital_specialties(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, doctor_id, specialty_id)
  );

  CREATE TABLE IF NOT EXISTS invites (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) NOT NULL,
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL,
    token_hash VARCHAR(255) NOT NULL UNIQUE,
    is_superadmin BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at TIMESTAMP NOT NULL,
    used_at TIMESTAMP,
    invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(255) NOT NULL UNIQUE,
    expires_at TIMESTAMP NOT NULL,
    used_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS patients (
    uhid VARCHAR(100) PRIMARY KEY,
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    abha_id VARCHAR(100),
    abha_number VARCHAR(100),
    full_name VARCHAR(255) NOT NULL,
    gender VARCHAR(50) NOT NULL,
    date_of_birth DATE NOT NULL,
    phone_number VARCHAR(50),
    care_of VARCHAR(255),
    govt_id_type VARCHAR(40),
    govt_id_number VARCHAR(80),
    address_line1 VARCHAR(255),
    address_line2 VARCHAR(255),
    city VARCHAR(120),
    state VARCHAR(120),
    pincode VARCHAR(12),
    pii_encrypted JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS encounters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    encounter_type VARCHAR(50) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    primary_doctor_id UUID,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    specialty_id UUID REFERENCES hospital_specialties(id) ON DELETE SET NULL,
    visit_status VARCHAR(40) DEFAULT 'WAITING',
    appointment_id UUID,
    chief_complaint TEXT,
    clinical_notes TEXT,
    follow_up_at TIMESTAMP,
    admitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    discharged_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    uhid VARCHAR(100) NOT NULL REFERENCES patients(uhid) ON DELETE CASCADE,
    doctor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    specialty_id UUID REFERENCES hospital_specialties(id) ON DELETE SET NULL,
    scheduled_at TIMESTAMP NOT NULL,
    duration_min INT NOT NULL DEFAULT 15,
    reason TEXT,
    status VARCHAR(40) NOT NULL DEFAULT 'SCHEDULED',
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS visit_vitals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE UNIQUE,
    weight_kg DECIMAL(6, 2),
    temp_c DECIMAL(5, 2),
    pulse_bpm INT,
    bp_systolic INT,
    bp_diastolic INT,
    spo2 INT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS encounter_diagnoses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    code VARCHAR(40) NOT NULL,
    label VARCHAR(255) NOT NULL,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS encounter_complaints (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    code VARCHAR(80),
    text VARCHAR(255) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS service_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    sessions INT NOT NULL DEFAULT 1,
    amount DECIMAL(12, 2) NOT NULL DEFAULT 0,
    status VARCHAR(40) NOT NULL DEFAULT 'ORDERED',
    ordered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ordered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ward_nursing_notes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    note_text TEXT NOT NULL,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ward_treatments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    details TEXT,
    given_by UUID REFERENCES users(id) ON DELETE SET NULL,
    given_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ward_prn_medications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    dose VARCHAR(100),
    dose_unit VARCHAR(40),
    form VARCHAR(40),
    route VARCHAR(80),
    reason TEXT,
    ordered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ordered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
  );

  CREATE TABLE IF NOT EXISTS diet_catalogues (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    meals JSONB NOT NULL DEFAULT '["breakfast","lunch","dinner"]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS patient_diet_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    diet_id UUID NOT NULL REFERENCES diet_catalogues(id) ON DELETE RESTRICT,
    notes TEXT,
    assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    effective_from TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS diet_meal_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    diet_order_id UUID REFERENCES patient_diet_orders(id) ON DELETE SET NULL,
    meal VARCHAR(40) NOT NULL,
    status VARCHAR(40) NOT NULL DEFAULT 'GIVEN',
    notes TEXT,
    logged_by UUID REFERENCES users(id) ON DELETE SET NULL,
    logged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS diet_menu_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    category VARCHAR(80),
    source VARCHAR(40) NOT NULL DEFAULT 'inhouse',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS ward_visitor_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    visitor_name VARCHAR(255) NOT NULL,
    relation VARCHAR(100),
    purpose TEXT,
    checked_in_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    checked_out_at TIMESTAMP,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS ward_clinician_visits (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    role_label VARCHAR(80),
    summary TEXT,
    visited_by UUID REFERENCES users(id) ON DELETE SET NULL,
    visited_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ward_vitals_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    weight_kg DECIMAL(6, 2),
    temp_c DECIMAL(5, 2),
    pulse_bpm INT,
    bp_systolic INT,
    bp_diastolic INT,
    spo2 INT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS wards (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(100) NOT NULL
  );

  CREATE TABLE IF NOT EXISTS beds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ward_id UUID REFERENCES wards(id) ON DELETE CASCADE,
    bed_number VARCHAR(50) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'VACANT',
    UNIQUE(ward_id, bed_number)
  );

  CREATE TABLE IF NOT EXISTS bed_allocations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    bed_id UUID REFERENCES beds(id) ON DELETE CASCADE,
    allocated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    released_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS transfers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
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

  CREATE TABLE IF NOT EXISTS medication_administrations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    drug_id VARCHAR(100) NOT NULL,
    dose_given VARCHAR(100) NOT NULL,
    administered_by UUID NOT NULL,
    administered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS hospital_masters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    item_type VARCHAR(40) NOT NULL,
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, item_type, code)
  );

  CREATE TABLE IF NOT EXISTS hospital_departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS hospital_specialties (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    display_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS doctor_departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES hospital_departments(id) ON DELETE CASCADE,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, doctor_id, department_id)
  );

  CREATE TABLE IF NOT EXISTS doctor_specialties (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    specialty_id UUID NOT NULL REFERENCES hospital_specialties(id) ON DELETE CASCADE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, doctor_id, specialty_id)
  );

  CREATE TABLE IF NOT EXISTS billing_tariffs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    tariff_key VARCHAR(80) NOT NULL,
    amount DECIMAL(12, 2) NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, tariff_key)
  );

  CREATE TABLE IF NOT EXISTS store_locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    location_type VARCHAR(40) NOT NULL DEFAULT 'STORE',
    ward_id UUID REFERENCES wards(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS store_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    master_id UUID REFERENCES hospital_masters(id) ON DELETE SET NULL,
    item_type VARCHAR(40) NOT NULL DEFAULT 'store_consumable',
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    uom VARCHAR(30) NOT NULL DEFAULT 'NOS',
    reorder_level DECIMAL(12, 2) NOT NULL DEFAULT 0,
    is_chargeable BOOLEAN NOT NULL DEFAULT TRUE,
    track_batch BOOLEAN NOT NULL DEFAULT FALSE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS store_stock_balances (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES store_locations(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
    qty_on_hand DECIMAL(14, 3) NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, location_id, store_item_id)
  );

  CREATE TABLE IF NOT EXISTS store_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES store_locations(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
    transaction_type VARCHAR(30) NOT NULL,
    qty_change DECIMAL(14, 3) NOT NULL,
    qty_after DECIMAL(14, 3),
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    requisition_id UUID,
    reference_type VARCHAR(40),
    reference_id VARCHAR(100),
    notes TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS store_requisitions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    ward_id UUID REFERENCES wards(id) ON DELETE SET NULL,
    requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'REQUESTED',
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    approved_at TIMESTAMP,
    issued_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS store_requisition_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    requisition_id UUID NOT NULL REFERENCES store_requisitions(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE RESTRICT,
    qty_requested DECIMAL(14, 3) NOT NULL,
    qty_issued DECIMAL(14, 3) NOT NULL DEFAULT 0,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS lab_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    test_code VARCHAR(100) NOT NULL,
    test_name VARCHAR(255) NOT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'ORDERED',
    ordered_by UUID NOT NULL,
    ordered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    accepted_by UUID,
    accepted_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS lab_results (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lab_order_id UUID REFERENCES lab_orders(id) ON DELETE CASCADE,
    result_data JSONB NOT NULL,
    resulted_by UUID NOT NULL,
    resulted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    attachment_path TEXT,
    attachment_mime VARCHAR(100),
    attachment_name VARCHAR(255)
  );

  CREATE TABLE IF NOT EXISTS bills (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    total_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    paid_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    status VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    settled_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS audit_trails (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID,
    tenant_id UUID,
    action VARCHAR(255) NOT NULL,
    module VARCHAR(100) NOT NULL,
    details JSONB NOT NULL,
    ip_address VARCHAR(100),
    timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
`;

const migrateQuery = `
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS status VARCHAR(50) NOT NULL DEFAULT 'active';
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  ALTER TABLE transfers ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  ALTER TABLE lab_orders ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  ALTER TABLE bills ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  ALTER TABLE audit_trails ADD COLUMN IF NOT EXISTS tenant_id UUID;

  CREATE TABLE IF NOT EXISTS hospital_masters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    item_type VARCHAR(40) NOT NULL,
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, item_type, code)
  );

  CREATE TABLE IF NOT EXISTS billing_tariffs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    tariff_key VARCHAR(80) NOT NULL,
    amount DECIMAL(12, 2) NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, tariff_key)
  );

  CREATE TABLE IF NOT EXISTS store_locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    location_type VARCHAR(40) NOT NULL DEFAULT 'STORE',
    ward_id UUID REFERENCES wards(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS store_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    master_id UUID REFERENCES hospital_masters(id) ON DELETE SET NULL,
    item_type VARCHAR(40) NOT NULL DEFAULT 'store_consumable',
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    uom VARCHAR(30) NOT NULL DEFAULT 'NOS',
    reorder_level DECIMAL(12, 2) NOT NULL DEFAULT 0,
    is_chargeable BOOLEAN NOT NULL DEFAULT TRUE,
    track_batch BOOLEAN NOT NULL DEFAULT FALSE,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS store_stock_balances (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES store_locations(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
    qty_on_hand DECIMAL(14, 3) NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, location_id, store_item_id)
  );

  CREATE TABLE IF NOT EXISTS store_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES store_locations(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
    transaction_type VARCHAR(30) NOT NULL,
    qty_change DECIMAL(14, 3) NOT NULL,
    qty_after DECIMAL(14, 3),
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    requisition_id UUID,
    reference_type VARCHAR(40),
    reference_id VARCHAR(100),
    notes TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS store_requisitions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    ward_id UUID REFERENCES wards(id) ON DELETE SET NULL,
    requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'REQUESTED',
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    approved_at TIMESTAMP,
    issued_at TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS store_requisition_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    requisition_id UUID NOT NULL REFERENCES store_requisitions(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE RESTRICT,
    qty_requested DECIMAL(14, 3) NOT NULL,
    qty_issued DECIMAL(14, 3) NOT NULL DEFAULT 0,
    notes TEXT
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    uhid VARCHAR(100) NOT NULL REFERENCES patients(uhid) ON DELETE CASCADE,
    doctor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    scheduled_at TIMESTAMP NOT NULL,
    duration_min INT NOT NULL DEFAULT 15,
    reason TEXT,
    status VARCHAR(40) NOT NULL DEFAULT 'SCHEDULED',
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS visit_vitals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE UNIQUE,
    weight_kg DECIMAL(6, 2),
    temp_c DECIMAL(5, 2),
    pulse_bpm INT,
    bp_systolic INT,
    bp_diastolic INT,
    spo2 INT,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS encounter_diagnoses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    code VARCHAR(40) NOT NULL,
    label VARCHAR(255) NOT NULL,
    is_primary BOOLEAN NOT NULL DEFAULT FALSE,
    sort_order INT NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS encounter_complaints (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    code VARCHAR(80),
    text VARCHAR(255) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS service_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) REFERENCES patients(uhid) ON DELETE CASCADE,
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    sessions INT NOT NULL DEFAULT 1,
    amount DECIMAL(12, 2) NOT NULL DEFAULT 0,
    status VARCHAR(40) NOT NULL DEFAULT 'ORDERED',
    ordered_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ordered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS visit_status VARCHAR(40) DEFAULT 'WAITING';
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS appointment_id UUID;
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS chief_complaint TEXT;
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS clinical_notes TEXT;
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS follow_up_at TIMESTAMP;
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL;
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS specialty_id UUID REFERENCES hospital_specialties(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS specialty_id UUID REFERENCES hospital_specialties(id) ON DELETE SET NULL;

  ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS attachment_path TEXT;
  ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS attachment_mime VARCHAR(100);
  ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS attachment_name VARCHAR(255);

  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE;
  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE;
  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS prn_medication_id UUID REFERENCES ward_prn_medications(id) ON DELETE SET NULL;
  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS drug_name VARCHAR(255);
  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS status VARCHAR(40) NOT NULL DEFAULT 'GIVEN';
  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS notes TEXT;
  ALTER TABLE medication_administrations ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMP;

  CREATE TABLE IF NOT EXISTS diet_menu_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    name VARCHAR(255) NOT NULL,
    category VARCHAR(80),
    source VARCHAR(40) NOT NULL DEFAULT 'inhouse',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  ALTER TABLE diet_catalogues ADD COLUMN IF NOT EXISTS source VARCHAR(40) NOT NULL DEFAULT 'inhouse';
  ALTER TABLE diet_meal_logs ADD COLUMN IF NOT EXISTS menu_item_id UUID REFERENCES diet_menu_items(id) ON DELETE SET NULL;
  ALTER TABLE diet_meal_logs ADD COLUMN IF NOT EXISTS item_name VARCHAR(255);
  ALTER TABLE diet_meal_logs ADD COLUMN IF NOT EXISTS item_source VARCHAR(40);

  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS discharge_type VARCHAR(40);

  CREATE TABLE IF NOT EXISTS referrals (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) NOT NULL REFERENCES patients(uhid) ON DELETE CASCADE,
    referral_no VARCHAR(40) NOT NULL,
    status VARCHAR(40) NOT NULL DEFAULT 'ISSUED',
    urgency VARCHAR(40) NOT NULL DEFAULT 'ROUTINE',
    destination_hospital VARCHAR(255) NOT NULL,
    destination_department VARCHAR(255),
    destination_doctor VARCHAR(255),
    specialty VARCHAR(255),
    clinical_summary TEXT NOT NULL,
    reason TEXT NOT NULL,
    advice_given TEXT,
    investigations_summary TEXT,
    contact_phone VARCHAR(40),
    clinical_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    referred_by UUID REFERENCES users(id) ON DELETE SET NULL,
    issued_at TIMESTAMP,
    cancelled_at TIMESTAMP,
    cancel_reason TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, referral_no)
  );

  CREATE TABLE IF NOT EXISTS tenant_billing_links (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    client_id VARCHAR(40) NOT NULL,
    api_key_enc TEXT,
    embed_url TEXT,
    webhook_secret TEXT,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_sync_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS tenant_abdm_links (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
    environment VARCHAR(20) NOT NULL DEFAULT 'sandbox',
    client_id VARCHAR(80) NOT NULL,
    client_secret_enc TEXT,
    hip_id VARCHAR(80),
    cm_id VARCHAR(40),
    bridge_url TEXT,
    bridge_registered_at TIMESTAMP,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    last_session_at TIMESTAMP,
    last_error TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS abdm_bridge_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
    path TEXT NOT NULL,
    method VARCHAR(10) NOT NULL,
    request_id VARCHAR(80),
    hip_id VARCHAR(80),
    hiu_id VARCHAR(80),
    body JSONB,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS encounter_billing_docs (
    encounter_id UUID PRIMARY KEY REFERENCES encounters(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    invoice_id VARCHAR(80) NOT NULL,
    bill_no VARCHAR(80),
    status VARCHAR(40),
    payment_status VARCHAR(40),
    grand_total DECIMAL(14, 2) NOT NULL DEFAULT 0,
    amount_paid DECIMAL(14, 2) NOT NULL DEFAULT 0,
    synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  INSERT INTO hospital_departments (tenant_id, code, name, display_order, is_active)
  SELECT t.id, 'GENERAL_OPD', 'General OPD', 0, TRUE
  FROM tenants t
  WHERE NOT EXISTS (
    SELECT 1 FROM hospital_departments d
    WHERE d.tenant_id = t.id AND lower(d.code) = 'general_opd'
  );

  UPDATE appointments a
  SET department_id = d.id
  FROM hospital_departments d
  WHERE a.department_id IS NULL
    AND d.tenant_id = a.tenant_id
    AND lower(d.code) = 'general_opd';

  UPDATE encounters e
  SET department_id = COALESCE(
    (
      SELECT a.department_id
      FROM appointments a
      WHERE a.id = e.appointment_id
        AND a.department_id IS NOT NULL
      LIMIT 1
    ),
    (
      SELECT d.id
      FROM hospital_departments d
      WHERE d.tenant_id = e.tenant_id
        AND lower(d.code) = 'general_opd'
      LIMIT 1
    )
  )
  WHERE e.department_id IS NULL;

  ALTER TABLE appointments ALTER COLUMN department_id SET NOT NULL;

  UPDATE encounters SET visit_status = 'WAITING' WHERE visit_status IS NULL AND status = 'ACTIVE';
  UPDATE encounters SET visit_status = 'COMPLETED' WHERE visit_status IS NULL AND status = 'DISCHARGED';

  UPDATE encounters e SET tenant_id = p.tenant_id
    FROM patients p WHERE e.uhid = p.uhid AND e.tenant_id IS NULL;
  UPDATE lab_orders lo SET tenant_id = p.tenant_id
    FROM patients p WHERE lo.uhid = p.uhid AND lo.tenant_id IS NULL;
  UPDATE bills b SET tenant_id = p.tenant_id
    FROM patients p WHERE b.uhid = p.uhid AND b.tenant_id IS NULL;
  UPDATE transfers t SET tenant_id = e.tenant_id
    FROM encounters e WHERE t.encounter_id = e.id AND t.tenant_id IS NULL;

  ALTER TABLE tenant_abdm_links ADD COLUMN IF NOT EXISTS bridge_url TEXT;
  ALTER TABLE tenant_abdm_links ADD COLUMN IF NOT EXISTS bridge_registered_at TIMESTAMP;

  ALTER TABLE patients ADD COLUMN IF NOT EXISTS care_of VARCHAR(255);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS govt_id_type VARCHAR(40);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS govt_id_number VARCHAR(80);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS address_line1 VARCHAR(255);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS address_line2 VARCHAR(255);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS city VARCHAR(120);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS state VARCHAR(120);
  ALTER TABLE patients ADD COLUMN IF NOT EXISTS pincode VARCHAR(12);

  ALTER TABLE doctor_specialties ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_doctor_specialties_one_primary
    ON doctor_specialties (tenant_id, doctor_id)
    WHERE is_primary = TRUE;


  -- ===== Legacy prescription / pharmacy module (replaced by rx_* tables) =====
  ALTER TABLE medication_administrations DROP COLUMN IF EXISTS prescription_id;
  DROP TABLE IF EXISTS pharmacy_dispenses CASCADE;
  DROP TABLE IF EXISTS prescription_letterheads CASCADE;
  DROP TABLE IF EXISTS prescription_templates CASCADE;
  DROP TABLE IF EXISTS prescriptions CASCADE;
  ALTER TABLE encounters DROP COLUMN IF EXISTS rx_form;

  ALTER TABLE patients ADD COLUMN IF NOT EXISTS photo_path TEXT;
  ALTER TABLE encounters ADD COLUMN IF NOT EXISTS visit_no VARCHAR(40);

  CREATE TABLE IF NOT EXISTS tenant_counters (
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    counter_key VARCHAR(60) NOT NULL,
    value BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, counter_key)
  );

  -- ===== Prescription (Rx) =====
  CREATE TABLE IF NOT EXISTS rx_layouts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(160) NOT NULL,
    scope VARCHAR(20) NOT NULL DEFAULT 'HOSPITAL',
    department_id UUID REFERENCES hospital_departments(id) ON DELETE CASCADE,
    doctor_id UUID REFERENCES users(id) ON DELETE CASCADE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    template_key VARCHAR(60),
    config JSONB NOT NULL DEFAULT '{}'::jsonb,
    letterhead_path TEXT,
    letterhead_mime VARCHAR(80),
    version INT NOT NULL DEFAULT 1,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS rx_layout_versions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    layout_id UUID NOT NULL REFERENCES rx_layouts(id) ON DELETE CASCADE,
    version INT NOT NULL,
    name VARCHAR(160),
    config JSONB NOT NULL,
    saved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS doctor_rx_profiles (
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    display_name VARCHAR(200),
    qualifications VARCHAR(255),
    designation VARCHAR(200),
    registration_no VARCHAR(100),
    timings VARCHAR(255),
    signature_path TEXT,
    signature_mime VARCHAR(80),
    preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (tenant_id, doctor_id)
  );

  CREATE TABLE IF NOT EXISTS rx_prescriptions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    uhid VARCHAR(100) NOT NULL REFERENCES patients(uhid) ON DELETE CASCADE,
    rx_no VARCHAR(40),
    version INT NOT NULL DEFAULT 1,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
    doctor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    layout_id UUID REFERENCES rx_layouts(id) ON DELETE SET NULL,
    case_sheet JSONB NOT NULL DEFAULT '{}'::jsonb,
    care_advice TEXT,
    diet_instructions TEXT,
    extra_notes TEXT,
    language VARCHAR(10) NOT NULL DEFAULT 'en',
    follow_up_at DATE,
    amended_from UUID REFERENCES rx_prescriptions(id) ON DELETE SET NULL,
    amend_reason TEXT,
    signed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    signed_at TIMESTAMP,
    cancelled_at TIMESTAMP,
    ai_assisted BOOLEAN NOT NULL DEFAULT FALSE,
    print_count INT NOT NULL DEFAULT 0,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_rx_one_draft_per_encounter
    ON rx_prescriptions (encounter_id) WHERE status = 'DRAFT';

  CREATE TABLE IF NOT EXISTS rx_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    prescription_id UUID NOT NULL REFERENCES rx_prescriptions(id) ON DELETE CASCADE,
    sort_order INT NOT NULL DEFAULT 0,
    drug_code VARCHAR(100),
    drug_name VARCHAR(255) NOT NULL,
    generic VARCHAR(255),
    form VARCHAR(40),
    strength VARCHAR(60),
    dose VARCHAR(60),
    frequency VARCHAR(40),
    timing VARCHAR(40),
    route VARCHAR(40),
    duration_days INT,
    duration_text VARCHAR(60),
    quantity VARCHAR(40),
    instructions TEXT,
    instructions_local TEXT,
    is_sos BOOLEAN NOT NULL DEFAULT FALSE
  );

  CREATE TABLE IF NOT EXISTS rx_order_sets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    owner_doctor_id UUID REFERENCES users(id) ON DELETE CASCADE,
    department_id UUID REFERENCES hospital_departments(id) ON DELETE SET NULL,
    name VARCHAR(160) NOT NULL,
    diagnosis_codes JSONB NOT NULL DEFAULT '[]'::jsonb,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    use_count INT NOT NULL DEFAULT 0,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS patient_allergies (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    uhid VARCHAR(100) NOT NULL REFERENCES patients(uhid) ON DELETE CASCADE,
    allergen VARCHAR(200) NOT NULL,
    allergen_type VARCHAR(20) NOT NULL DEFAULT 'DRUG',
    severity VARCHAR(20) NOT NULL DEFAULT 'MODERATE',
    reaction VARCHAR(255),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    recorded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ai_usage_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    feature VARCHAR(60) NOT NULL,
    encounter_id UUID,
    input_hash VARCHAR(80),
    status VARCHAR(20) NOT NULL DEFAULT 'OK',
    error TEXT,
    latency_ms INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- Case-sheet layouts: medicines table full width (a half-width ℞ column made rows tall
  -- and spread prescriptions over extra pages). Only touches layouts still using the old arrangement.
  UPDATE rx_layouts l SET config = jsonb_set(l.config, '{sections}', (
      SELECT jsonb_agg(
               CASE WHEN s->>'key' = 'rx' THEN s || '{"column":"full"}'::jsonb
                    WHEN s->>'key' = 'diet_instructions' THEN s || '{"column":"full"}'::jsonb
                    ELSE s END
               ORDER BY CASE WHEN s->>'key' IN ('rx', 'diet_instructions') THEN
                          (SELECT MAX(o2) FROM jsonb_array_elements(l.config->'sections') WITH ORDINALITY t2(s2, o2)
                            WHERE s2->>'key' = 'care_advice') + (CASE WHEN s->>'key' = 'rx' THEN 0.1 ELSE 0.2 END)
                        ELSE ord END)
      FROM jsonb_array_elements(l.config->'sections') WITH ORDINALITY t(s, ord)),
    true), version = version + 1, updated_at = CURRENT_TIMESTAMP
  WHERE l.template_key = 'clinical_case_sheet'
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(l.config->'sections') x WHERE x->>'key' = 'rx' AND x->>'column' = 'left')
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(l.config->'sections') x WHERE x->>'key' = 'care_advice');

  -- Case-sheet layouts (one-time): typed prints no longer reserve handwriting space, and
  -- PMH / Past medication / Family history share one line. layout_rev makes it run exactly once
  -- per existing layout; layouts created afterwards default to the new revision.
  ALTER TABLE rx_layouts ADD COLUMN IF NOT EXISTS layout_rev INT NOT NULL DEFAULT 1;
  UPDATE rx_layouts l SET config = jsonb_set(
      jsonb_set(l.config || '{"section_heights":"auto"}'::jsonb, '{sections}', (
        SELECT jsonb_agg(
                 CASE WHEN s->>'key' IN ('pmh', 'past_medication', 'family_history') THEN s || '{"width":"third"}'::jsonb
                      WHEN s->>'key' = 'systemic_exam' THEN s || '{"cols":2}'::jsonb
                      ELSE s END ORDER BY ord)
        FROM jsonb_array_elements(l.config->'sections') WITH ORDINALITY t(s, ord))),
      '{spacing}', '{"section_gap_mm":1.5,"column_gap_mm":5,"field_gap_x_mm":4,"field_gap_y_mm":1,"label_gap_mm":1.5}'::jsonb),
    version = version + 1, updated_at = CURRENT_TIMESTAMP
  WHERE l.template_key = 'clinical_case_sheet' AND l.layout_rev < 2;
  UPDATE rx_layouts SET layout_rev = 2 WHERE layout_rev < 2;
  ALTER TABLE rx_layouts ALTER COLUMN layout_rev SET DEFAULT 2;

  -- ===== Operation theatre =====
  CREATE TABLE IF NOT EXISTS ot_rooms (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(120) NOT NULL,
    room_type VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
    equipment TEXT,
    hourly_rate DECIMAL(12, 2) NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS ot_procedures (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(60) NOT NULL,
    name VARCHAR(255) NOT NULL,
    specialty VARCHAR(120),
    default_duration_min INT NOT NULL DEFAULT 60,
    anaesthesia_type VARCHAR(40),
    package_price DECIMAL(12, 2) NOT NULL DEFAULT 0,
    surgeon_fee DECIMAL(12, 2) NOT NULL DEFAULT 0,
    anaesthetist_fee DECIMAL(12, 2) NOT NULL DEFAULT 0,
    op_note_template TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, code)
  );

  CREATE TABLE IF NOT EXISTS ot_cases (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    case_no VARCHAR(40) NOT NULL,
    encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
    uhid VARCHAR(100) NOT NULL REFERENCES patients(uhid) ON DELETE CASCADE,
    procedure_id UUID REFERENCES ot_procedures(id) ON DELETE SET NULL,
    procedure_name VARCHAR(255) NOT NULL,
    diagnosis TEXT,
    side VARCHAR(20),
    room_id UUID REFERENCES ot_rooms(id) ON DELETE SET NULL,
    surgeon_id UUID REFERENCES users(id) ON DELETE SET NULL,
    anaesthetist_id UUID REFERENCES users(id) ON DELETE SET NULL,
    anaesthesia_type VARCHAR(40),
    priority VARCHAR(20) NOT NULL DEFAULT 'ELECTIVE',
    status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED',
    scheduled_start TIMESTAMP NOT NULL,
    scheduled_end TIMESTAMP NOT NULL,
    team JSONB NOT NULL DEFAULT '[]'::jsonb,
    times JSONB NOT NULL DEFAULT '{}'::jsonb,
    pac JSONB NOT NULL DEFAULT '{}'::jsonb,
    consent JSONB NOT NULL DEFAULT '{}'::jsonb,
    checklist JSONB NOT NULL DEFAULT '{}'::jsonb,
    intraop JSONB NOT NULL DEFAULT '{}'::jsonb,
    anaesthesia_record JSONB NOT NULL DEFAULT '{}'::jsonb,
    recovery JSONB NOT NULL DEFAULT '{}'::jsonb,
    op_note TEXT,
    op_note_signed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    op_note_signed_at TIMESTAMP,
    cancel_reason TEXT,
    billed_at TIMESTAMP,
    notes TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, case_no)
  );

  CREATE TABLE IF NOT EXISTS ot_case_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES ot_cases(id) ON DELETE CASCADE,
    item_type VARCHAR(20) NOT NULL DEFAULT 'CONSUMABLE',
    store_item_id UUID REFERENCES store_items(id) ON DELETE SET NULL,
    store_location_id UUID REFERENCES store_locations(id) ON DELETE SET NULL,
    store_txn_id UUID,
    name VARCHAR(255) NOT NULL,
    batch_no VARCHAR(80),
    serial_no VARCHAR(120),
    manufacturer VARCHAR(160),
    qty DECIMAL(12, 2) NOT NULL DEFAULT 1,
    unit_price DECIMAL(12, 2) NOT NULL DEFAULT 0,
    added_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS ot_case_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    case_id UUID NOT NULL REFERENCES ot_cases(id) ON DELETE CASCADE,
    event VARCHAR(60) NOT NULL,
    from_status VARCHAR(30),
    to_status VARCHAR(30),
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  -- ===== Appointments: doctor availability, slots, online booking, reminders =====
  -- scheduled_at was a naive TIMESTAMP holding UTC wall-clock (clients send ISO strings);
  -- make it a real instant so day filters can be done in the hospital's timezone.
  DO $$ BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'appointments' AND column_name = 'scheduled_at')
       = 'timestamp without time zone' THEN
      ALTER TABLE appointments ALTER COLUMN scheduled_at TYPE TIMESTAMPTZ USING scheduled_at AT TIME ZONE 'UTC';
    END IF;
  END $$;

  CREATE TABLE IF NOT EXISTS doctor_schedules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES hospital_departments(id) ON DELETE CASCADE,
    specialty_id UUID REFERENCES hospital_specialties(id) ON DELETE SET NULL,
    label VARCHAR(60),
    weekdays SMALLINT[] NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    booking_mode VARCHAR(10) NOT NULL DEFAULT 'SLOT',
    slot_minutes INT NOT NULL DEFAULT 15,
    capacity_per_slot INT NOT NULL DEFAULT 1,
    session_capacity INT,
    walkin_reserve INT NOT NULL DEFAULT 0,
    online_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    online_quota INT,
    booking_window_days INT NOT NULL DEFAULT 30,
    room VARCHAR(60),
    consult_fee DECIMAL(10, 2),
    valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_to DATE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now(),
    CHECK (end_time > start_time),
    CHECK (booking_mode IN ('SLOT', 'TOKEN')),
    CHECK (slot_minutes BETWEEN 3 AND 240)
  );

  CREATE TABLE IF NOT EXISTS schedule_exceptions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    doctor_id UUID REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    date_from DATE NOT NULL,
    date_to DATE NOT NULL,
    start_time TIME,
    end_time TIME,
    reason TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    CHECK (date_to >= date_from),
    CHECK (kind IN ('LEAVE', 'HOLIDAY', 'BLOCK')),
    CHECK ((start_time IS NULL) = (end_time IS NULL))
  );

  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS schedule_id UUID REFERENCES doctor_schedules(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS token_no INT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS booking_source VARCHAR(20) NOT NULL DEFAULT 'FRONT_DESK';
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS visit_type VARCHAR(20) NOT NULL DEFAULT 'NEW';
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS is_overbook BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS notes TEXT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancelled_by UUID REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS rescheduled_from UUID REFERENCES appointments(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS source_encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN IF NOT EXISTS booked_at TIMESTAMPTZ DEFAULT now();
  UPDATE appointments SET booking_source = 'WALK_IN'
    WHERE booking_source = 'FRONT_DESK' AND reason = 'Walk-in OPD' AND schedule_id IS NULL;

  CREATE TABLE IF NOT EXISTS appointment_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
    event VARCHAR(30) NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  );

  CREATE TABLE IF NOT EXISTS online_booking_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    reference VARCHAR(30) NOT NULL,
    doctor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES hospital_departments(id) ON DELETE CASCADE,
    schedule_id UUID REFERENCES doctor_schedules(id) ON DELETE SET NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    patient_name VARCHAR(160) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    gender VARCHAR(20),
    age_years INT,
    email VARCHAR(160),
    reason TEXT,
    phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL,
    uhid VARCHAR(100),
    decision_note TEXT,
    decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ,
    ip_address VARCHAR(64),
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (tenant_id, reference)
  );

  CREATE TABLE IF NOT EXISTS message_outbox (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    appointment_id UUID REFERENCES appointments(id) ON DELETE CASCADE,
    request_id UUID REFERENCES online_booking_requests(id) ON DELETE CASCADE,
    event VARCHAR(40) NOT NULL,
    channel VARCHAR(12) NOT NULL,
    recipient VARCHAR(40) NOT NULL,
    body TEXT NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(16) NOT NULL DEFAULT 'QUEUED',
    attempts INT NOT NULL DEFAULT 0,
    last_error TEXT,
    provider_ref TEXT,
    dedupe_key VARCHAR(160),
    send_after TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now()
  );

  -- ── Hospital Store v2: barcodes, pricing, batches/expiry, vendors, GRN documents ──
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS barcode VARCHAR(120);
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(20);
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0;
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS manufacturer VARCHAR(160);
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS mrp NUMERIC(12, 2);
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS last_purchase_rate NUMERIC(12, 2);
  ALTER TABLE store_items ADD COLUMN IF NOT EXISTS max_level NUMERIC(12, 2);

  ALTER TABLE store_transactions ADD COLUMN IF NOT EXISTS batch_no VARCHAR(255);
  ALTER TABLE store_transactions ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(12, 2);

  CREATE TABLE IF NOT EXISTS store_vendors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    gstin VARCHAR(20),
    phone VARCHAR(30),
    email VARCHAR(160),
    address TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS store_grns (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    grn_no VARCHAR(40) NOT NULL,
    location_id UUID NOT NULL REFERENCES store_locations(id) ON DELETE RESTRICT,
    vendor_id UUID REFERENCES store_vendors(id) ON DELETE SET NULL,
    vendor_name VARCHAR(255),
    invoice_no VARCHAR(80),
    invoice_date DATE,
    subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0,
    discount_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tax_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    round_off NUMERIC(10, 2) NOT NULL DEFAULT 0,
    grand_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    source VARCHAR(20) NOT NULL DEFAULT 'MANUAL',
    bill_file_path TEXT,
    bill_file_mime VARCHAR(80),
    notes TEXT,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, grn_no)
  );

  CREATE TABLE IF NOT EXISTS store_grn_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    grn_id UUID NOT NULL REFERENCES store_grns(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE RESTRICT,
    batch_no VARCHAR(80),
    expiry_date DATE,
    qty NUMERIC(14, 3) NOT NULL,
    free_qty NUMERIC(14, 3) NOT NULL DEFAULT 0,
    rate NUMERIC(12, 2) NOT NULL DEFAULT 0,
    mrp NUMERIC(12, 2),
    discount_pct NUMERIC(5, 2) NOT NULL DEFAULT 0,
    gst_rate NUMERIC(5, 2) NOT NULL DEFAULT 0,
    taxable_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
    line_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
    txn_id UUID
  );

  CREATE TABLE IF NOT EXISTS store_batches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    location_id UUID NOT NULL REFERENCES store_locations(id) ON DELETE CASCADE,
    store_item_id UUID NOT NULL REFERENCES store_items(id) ON DELETE CASCADE,
    batch_no VARCHAR(80) NOT NULL,
    expiry_date DATE,
    qty_on_hand NUMERIC(14, 3) NOT NULL DEFAULT 0,
    purchase_rate NUMERIC(12, 2),
    mrp NUMERIC(12, 2),
    grn_id UUID REFERENCES store_grns(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (tenant_id, location_id, store_item_id, batch_no)
  );

`;

const indexQuery = `
  CREATE INDEX IF NOT EXISTS idx_encounters_tenant ON encounters(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_encounters_visit_status ON encounters(tenant_id, visit_status);
  CREATE INDEX IF NOT EXISTS idx_lab_orders_tenant ON lab_orders(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_bills_tenant ON bills(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_user_tenant_roles_user ON user_tenant_roles(user_id);
  CREATE INDEX IF NOT EXISTS idx_user_tenant_roles_tenant ON user_tenant_roles(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_appointments_tenant_sched ON appointments(tenant_id, scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_appointments_status ON appointments(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_service_orders_encounter ON service_orders(encounter_id);
  CREATE INDEX IF NOT EXISTS idx_encounter_diagnoses_enc ON encounter_diagnoses(encounter_id);
  CREATE INDEX IF NOT EXISTS idx_encounter_complaints_enc ON encounter_complaints(encounter_id);
  CREATE INDEX IF NOT EXISTS idx_ward_notes_enc ON ward_nursing_notes(encounter_id, recorded_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ward_treatments_enc ON ward_treatments(encounter_id, given_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ward_prn_enc ON ward_prn_medications(encounter_id);
  CREATE INDEX IF NOT EXISTS idx_med_admin_enc ON medication_administrations(encounter_id, administered_at DESC);
  CREATE INDEX IF NOT EXISTS idx_diet_orders_enc ON patient_diet_orders(encounter_id);
  CREATE INDEX IF NOT EXISTS idx_visitor_logs_enc ON ward_visitor_logs(encounter_id, checked_in_at DESC);
  CREATE INDEX IF NOT EXISTS idx_clinician_visits_enc ON ward_clinician_visits(encounter_id, visited_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ward_vitals_enc ON ward_vitals_logs(encounter_id, recorded_at DESC);
  CREATE INDEX IF NOT EXISTS idx_referrals_encounter ON referrals(encounter_id);
  CREATE INDEX IF NOT EXISTS idx_referrals_tenant_status ON referrals(tenant_id, status, issued_at DESC);
  CREATE INDEX IF NOT EXISTS idx_encounter_billing_docs_tenant ON encounter_billing_docs(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_abdm_bridge_events_created ON abdm_bridge_events(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_abdm_bridge_events_path ON abdm_bridge_events(path, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_store_locations_tenant ON store_locations(tenant_id, is_active);
  CREATE INDEX IF NOT EXISTS idx_store_items_tenant ON store_items(tenant_id, item_type, is_active);
  CREATE INDEX IF NOT EXISTS idx_store_stock_loc_item ON store_stock_balances(location_id, store_item_id);
  CREATE INDEX IF NOT EXISTS idx_store_txn_tenant_time ON store_transactions(tenant_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_store_txn_encounter ON store_transactions(encounter_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_store_req_tenant_status ON store_requisitions(tenant_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_hosp_dept_tenant_active ON hospital_departments(tenant_id, is_active, display_order);
  CREATE INDEX IF NOT EXISTS idx_hosp_spec_tenant_active ON hospital_specialties(tenant_id, is_active, display_order);
  CREATE INDEX IF NOT EXISTS idx_doc_dept_tenant_doc ON doctor_departments(tenant_id, doctor_id);
  CREATE INDEX IF NOT EXISTS idx_doc_spec_tenant_doc ON doctor_specialties(tenant_id, doctor_id);
  CREATE INDEX IF NOT EXISTS idx_appt_tenant_dept_status ON appointments(tenant_id, department_id, status, scheduled_at DESC);
  CREATE INDEX IF NOT EXISTS idx_enc_tenant_dept_status ON encounters(tenant_id, department_id, status, admitted_at DESC);
  CREATE INDEX IF NOT EXISTS idx_rx_layouts_tenant ON rx_layouts(tenant_id, scope, is_active);
  CREATE INDEX IF NOT EXISTS idx_rx_presc_encounter ON rx_prescriptions(encounter_id, version DESC);
  CREATE INDEX IF NOT EXISTS idx_rx_presc_patient ON rx_prescriptions(tenant_id, uhid, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_rx_presc_doctor ON rx_prescriptions(tenant_id, doctor_id, signed_at DESC);
  CREATE INDEX IF NOT EXISTS idx_rx_items_presc ON rx_items(prescription_id, sort_order);
  CREATE INDEX IF NOT EXISTS idx_rx_order_sets_tenant ON rx_order_sets(tenant_id, owner_doctor_id);
  CREATE INDEX IF NOT EXISTS idx_allergies_patient ON patient_allergies(tenant_id, uhid) WHERE is_active;
  CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant ON ai_usage_logs(tenant_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_ot_cases_sched ON ot_cases(tenant_id, scheduled_start);
  CREATE INDEX IF NOT EXISTS idx_ot_cases_status ON ot_cases(tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_ot_cases_room ON ot_cases(room_id, scheduled_start);
  CREATE INDEX IF NOT EXISTS idx_ot_case_items_case ON ot_case_items(case_id);
  CREATE INDEX IF NOT EXISTS idx_ot_case_events_case ON ot_case_events(case_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_appt_tenant_doctor_sched ON appointments(tenant_id, doctor_id, scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_appt_tenant_uhid_sched ON appointments(tenant_id, uhid, scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_doc_sched_tenant_doctor ON doctor_schedules(tenant_id, doctor_id) WHERE is_active;
  CREATE INDEX IF NOT EXISTS idx_sched_exc_tenant_dates ON schedule_exceptions(tenant_id, date_from, date_to);
  CREATE INDEX IF NOT EXISTS idx_appt_events_appt ON appointment_events(appointment_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_online_req_tenant_status ON online_booking_requests(tenant_id, status, scheduled_at);
  CREATE INDEX IF NOT EXISTS idx_outbox_due ON message_outbox(status, send_after) WHERE status = 'QUEUED';
  CREATE INDEX IF NOT EXISTS idx_outbox_tenant_created ON message_outbox(tenant_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_store_items_barcode ON store_items(tenant_id, lower(barcode)) WHERE barcode IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_store_vendors_name ON store_vendors(tenant_id, lower(name));
  CREATE INDEX IF NOT EXISTS idx_store_grns_tenant_time ON store_grns(tenant_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_store_grn_lines_grn ON store_grn_lines(grn_id);
  CREATE INDEX IF NOT EXISTS idx_store_batches_fefo ON store_batches(tenant_id, location_id, store_item_id, expiry_date);
  CREATE INDEX IF NOT EXISTS idx_store_batches_expiry ON store_batches(tenant_id, expiry_date) WHERE qty_on_hand > 0;
  CREATE INDEX IF NOT EXISTS idx_store_txn_item_time ON store_transactions(tenant_id, store_item_id, created_at DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS uq_outbox_dedupe ON message_outbox(tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
`;

async function initDB() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(createTablesQuery);
    await client.query(migrateQuery);
    await client.query(indexQuery);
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
