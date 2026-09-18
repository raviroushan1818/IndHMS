async function listDepartments(client, tenantId, { includeInactive = false } = {}) {
  const rows = await client.query(
    `SELECT id, code, name, display_order, is_active
     FROM hospital_departments
     WHERE tenant_id = $1::uuid
       AND ($2::boolean OR is_active = TRUE)
     ORDER BY is_active DESC, display_order ASC, name ASC`,
    [tenantId, includeInactive]
  );
  return rows.rows;
}

async function listSpecialties(client, tenantId, { includeInactive = false, departmentId = null } = {}) {
  const rows = await client.query(
    `SELECT s.id, s.code, s.name, s.department_id, s.display_order, s.is_active,
            d.name AS department_name
     FROM hospital_specialties s
     LEFT JOIN hospital_departments d ON d.id = s.department_id
     WHERE s.tenant_id = $1::uuid
       AND ($2::boolean OR s.is_active = TRUE)
       AND ($3::uuid IS NULL OR s.department_id = $3::uuid)
     ORDER BY s.is_active DESC, s.display_order ASC, s.name ASC`,
    [tenantId, includeInactive, departmentId]
  );
  return rows.rows;
}

async function assertDepartment(client, tenantId, departmentId, { activeOnly = true } = {}) {
  if (!departmentId) {
    const err = new Error('Department is required.');
    err.status = 400;
    throw err;
  }
  const row = await client.query(
    `SELECT id, code, name, is_active
     FROM hospital_departments
     WHERE id = $1::uuid
       AND tenant_id = $2::uuid
       AND ($3::boolean = FALSE OR is_active = TRUE)`,
    [departmentId, tenantId, activeOnly]
  );
  if (!row.rows.length) {
    const err = new Error('Department not found for this hospital.');
    err.status = 400;
    throw err;
  }
  return row.rows[0];
}

async function assertSpecialty(client, tenantId, specialtyId, departmentId = null, { activeOnly = true } = {}) {
  if (!specialtyId) return null;
  const row = await client.query(
    `SELECT id, code, name, department_id, is_active
     FROM hospital_specialties
     WHERE id = $1::uuid
       AND tenant_id = $2::uuid
       AND ($3::boolean = FALSE OR is_active = TRUE)`,
    [specialtyId, tenantId, activeOnly]
  );
  if (!row.rows.length) {
    const err = new Error('Specialty not found for this hospital.');
    err.status = 400;
    throw err;
  }
  const specialty = row.rows[0];
  if (departmentId && specialty.department_id && String(specialty.department_id) !== String(departmentId)) {
    const err = new Error('Selected specialty does not belong to the chosen department.');
    err.status = 400;
    throw err;
  }
  return specialty;
}

/** The tenant-scoped specialty `code` for a doctor's primary specialty, or null. */
async function getDoctorPrimarySpecialtyCode(client, tenantId, doctorId) {
  if (!doctorId) return null;
  const row = await client.query(
    `SELECT s.code
     FROM doctor_specialties ds
     JOIN hospital_specialties s ON s.id = ds.specialty_id
     WHERE ds.tenant_id = $1::uuid
       AND ds.doctor_id = $2::uuid
       AND s.is_active = TRUE
     ORDER BY ds.is_primary DESC, ds.created_at ASC
     LIMIT 1`,
    [tenantId, doctorId]
  );
  return row.rows[0]?.code || null;
}

async function assertDoctorInDepartment(client, tenantId, doctorId, departmentId) {
  if (!doctorId || !departmentId) return;
  const row = await client.query(
    `SELECT 1
     FROM doctor_departments dd
     JOIN hospital_departments d ON d.id = dd.department_id
     WHERE dd.tenant_id = $1::uuid
       AND dd.doctor_id = $2::uuid
       AND dd.department_id = $3::uuid
       AND d.is_active = TRUE
     LIMIT 1`,
    [tenantId, doctorId, departmentId]
  );
  if (!row.rows.length) {
    const err = new Error('Selected doctor is not mapped to the selected department.');
    err.status = 400;
    throw err;
  }
}

module.exports = {
  listDepartments,
  listSpecialties,
  assertDepartment,
  assertSpecialty,
  assertDoctorInDepartment,
  getDoctorPrimarySpecialtyCode,
};
