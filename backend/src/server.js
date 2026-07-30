const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const { initDB, pool } = require('./db');
const seed = require('./seed');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

// Store active WebSocket connections
const clients = new Set();

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => {
    clients.delete(ws);
  });
});

// Upgrade HTTP server to support WebSocket on /ws/
server.on('upgrade', (request, socket, head) => {
  if (request.url.startsWith('/ws')) {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

// Broadcast Helper
function broadcast(event, data) {
  const message = JSON.stringify({ event, data });
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  }
}

// Global System Log / Audit helper
async function auditLog(userId, action, moduleName, details, req) {
  try {
    const ip = req ? req.ip : '127.0.0.1';
    await pool.query(
      `INSERT INTO audit_trails (user_id, action, module, details, ip_address) VALUES ($1, $2, $3, $4, $5)`,
      [userId || '00000000-0000-0000-0000-000000000000', action, moduleName, JSON.stringify(details), ip]
    );
  } catch (err) {
    console.error('Failed to write audit trail:', err);
  }
}

// Master Databases hardcoded for Autosuggest / CDSS
const MASTER_DRUGS = [
  { id: 'aspirin-150', name: 'Aspirin 150mg Tab', generic: 'Acetylsalicylic Acid', route: 'Oral', frequency: 'OD', defaultDays: 7 },
  { id: 'heparin-5000', name: 'Inj. Heparin 5000 IU', generic: 'Heparin Sodium', route: 'IV', frequency: 'BD', defaultDays: 3 },
  { id: 'pcm-650', name: 'Paracetamol 650mg Tab', generic: 'Paracetamol', route: 'Oral', frequency: 'TDS', defaultDays: 5 },
  { id: 'amox-500', name: 'Amoxicillin 500mg Cap', generic: 'Amoxicillin', route: 'Oral', frequency: 'TDS', defaultDays: 5 },
  { id: 'atorva-20', name: 'Atorvastatin 20mg Tab', generic: 'Atorvastatin', route: 'Oral', frequency: 'OD', defaultDays: 10 },
  { id: 'pantocid-40', name: 'Pantoprazole 40mg Tab', generic: 'Pantoprazole', route: 'Oral', frequency: 'OD', defaultDays: 7 },
];

const MASTER_DIAGNOSES = [
  { code: 'I21.9', name: 'Acute myocardial infarction, unspecified' },
  { code: 'I20.9', name: 'Angina pectoris, unspecified' },
  { code: 'I10', name: 'Essential (primary) hypertension' },
  { code: 'E11.9', name: 'Type 2 diabetes mellitus without complications' },
  { code: 'J45.909', name: 'Unspecified asthma, uncomplicated' },
  { code: 'U07.1', name: 'COVID-19' },
];

const MASTER_TESTS = [
  { code: 'TROP-T', name: 'Troponin-T' },
  { code: 'CBC', name: 'Complete Blood Count (CBC)' },
  { code: 'ECG', name: '12-Lead Electrocardiogram (ECG)' },
  { code: 'CREATININE', name: 'Serum Creatinine' },
  { code: 'LIPID', name: 'Lipid Profile' },
];

// ================= PATIENTS ENDPOINTS =================

// Register a new Patient
app.post('/api/patients', async (req, res) => {
  const { abha_id, abha_number, full_name, gender, date_of_birth, phone_number, tenant_code } = req.body;
  const tCode = tenant_code || 'ISS';
  
  try {
    // Get Tenant
    const tenantRes = await pool.query('SELECT id FROM tenants WHERE code = $1', [tCode]);
    if (tenantRes.rows.length === 0) {
      return res.status(404).json({ error: 'Tenant not found' });
    }
    const tenantId = tenantRes.rows[0].id;

    // Generate UHID: ISS-YYYY-Seq
    const currentYear = new Date().getFullYear();
    const countRes = await pool.query('SELECT COUNT(*) FROM patients WHERE uhid LIKE $1', [`${tCode}-${currentYear}-%`]);
    const sequenceNum = String(parseInt(countRes.rows[0].count) + 1).padStart(5, '0');
    const uhid = `${tCode}-${currentYear}-${sequenceNum}`;

    await pool.query(
      `INSERT INTO patients (uhid, tenant_id, abha_id, abha_number, full_name, gender, date_of_birth, phone_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [uhid, tenantId, abha_id || null, abha_number || null, full_name, gender, date_of_birth, phone_number]
    );

    await auditLog(null, 'REGISTER_PATIENT', 'PATIENT', { uhid, full_name }, req);
    broadcast('PATIENT_REGISTERED', { uhid, full_name });

    res.status(201).json({ uhid, full_name, abha_id, abha_number, gender, date_of_birth, phone_number });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to register patient' });
  }
});

// Get Patient profile by UHID
app.get('/api/patients/:uhid', async (req, res) => {
  try {
    const patientRes = await pool.query('SELECT * FROM patients WHERE uhid = $1', [req.params.uhid]);
    if (patientRes.rows.length === 0) {
      return res.status(404).json({ error: 'Patient not found' });
    }
    res.json(patientRes.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Search patients
app.get('/api/patients', async (req, res) => {
  try {
    const term = req.query.query ? `%${req.query.query}%` : '%';
    const patients = await pool.query(
      `SELECT * FROM patients WHERE full_name ILIKE $1 OR uhid ILIKE $1 OR abha_id ILIKE $1 ORDER BY created_at DESC LIMIT 50`,
      [term]
    );
    res.json(patients.rows);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ================= BED & WARD ENDPOINTS =================

// Get all beds and their current statuses
app.get('/api/beds', async (req, res) => {
  try {
    const beds = await pool.query(`
      SELECT b.id as bed_id, b.bed_number, b.status as bed_status,
             w.name as ward_name, w.type as ward_type,
             ba.encounter_id, e.uhid, p.full_name as patient_name
      FROM beds b
      JOIN wards w ON b.ward_id = w.id
      LEFT JOIN bed_allocations ba ON b.id = ba.bed_id AND ba.released_at IS NULL
      LEFT JOIN encounters e ON ba.encounter_id = e.id
      LEFT JOIN patients p ON e.uhid = p.uhid
      ORDER BY w.name, b.bed_number
    `);
    res.json(beds.rows);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Update bed status manually for housekeeping cleaning confirmation
app.post('/api/beds/:id/clean', async (req, res) => {
  try {
    const bedCheck = await pool.query('SELECT status FROM beds WHERE id = $1', [req.params.id]);
    if (bedCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Bed not found' });
    }
    if (bedCheck.rows[0].status !== 'PENDING_CLEANING') {
      return res.status(400).json({ error: 'Bed is not pending cleaning' });
    }

    await pool.query("UPDATE beds SET status = 'VACANT' WHERE id = $1", [req.params.id]);
    await auditLog(null, 'BED_CLEANED', 'FACILITY', { bed_id: req.params.id }, req);
    broadcast('BED_STATUS_CHANGED', { bed_id: req.params.id, status: 'VACANT' });
    res.json({ message: 'Bed is now vacant and clean' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ================= ENCOUNTERS & TRANSFERS =================

// Create active Encounter (Admit Patient)
app.post('/api/encounters', async (req, res) => {
  const { uhid, encounter_type, bed_id, doctor_id } = req.body;
  
  try {
    // Check if patient already has active encounter
    const active = await pool.query("SELECT id FROM encounters WHERE uhid = $1 AND status = 'ACTIVE'", [uhid]);
    if (active.rows.length > 0) {
      return res.status(400).json({ error: 'Patient already has an active medical encounter' });
    }

    // Begin Admission
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const encRes = await client.query(
        `INSERT INTO encounters (uhid, encounter_type, status, primary_doctor_id)
         VALUES ($1, $2, 'ACTIVE', $3) RETURNING id`,
        [uhid, encounter_type, doctor_id || '11111111-1111-1111-1111-111111111111']
      );
      const encounterId = encRes.rows[0].id;

      // Seed Initial Mock Bill
      await client.query(
        `INSERT INTO bills (encounter_id, uhid, total_amount, paid_amount) VALUES ($1, $2, 0.00, 0.00)`,
        [encounterId, uhid]
      );

      // Bed allocation if IPD or EMERGENCY
      if ((encounter_type === 'IPD' || encounter_type === 'EMERGENCY') && bed_id) {
        // Verify Bed is Vacant
        const bedRes = await client.query('SELECT status FROM beds WHERE id = $1 FOR UPDATE', [bed_id]);
        if (bedRes.rows.length === 0 || bedRes.rows[0].status !== 'VACANT') {
          throw new Error('Bed is not vacant or does not exist');
        }

        // Occupy Bed
        await client.query("UPDATE beds SET status = 'OCCUPIED' WHERE id = $1", [bed_id]);
        
        // Write Allocation
        await client.query(
          `INSERT INTO bed_allocations (encounter_id, bed_id) VALUES ($1, $2)`,
          [encounterId, bed_id]
        );
      }

      await client.query('COMMIT');

      await auditLog(null, 'ADMIT_PATIENT', 'EMR', { uhid, encounter_type, encounterId }, req);
      broadcast('BED_STATUS_CHANGED', {});
      broadcast('ENCOUNTER_CREATED', { encounterId, uhid });

      res.status(201).json({ encounterId, message: 'Admission created successfully' });
    } catch (e) {
      await client.query('ROLLBACK');
      res.status(400).json({ error: e.message });
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Initiate Transfer (OPD -> IPD, Ward -> Ward)
app.post('/api/transfers/initiate', async (req, res) => {
  const { encounter_id, from_dept, to_dept, from_bed_id, to_bed_id, user_id } = req.body;

  try {
    const resTransfer = await pool.query(
      `INSERT INTO transfers (encounter_id, from_dept, to_dept, from_bed_id, to_bed_id, initiated_by, initiated_at)
       VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP) RETURNING id`,
      [encounter_id, from_dept, to_dept, from_bed_id || null, to_bed_id || null, user_id || '22222222-2222-2222-2222-222222222222']
    );
    const transferId = resTransfer.rows[0].id;
    
    broadcast('TRANSFER_INITIATED', { transferId, encounter_id });
    res.status(201).json({ transferId, message: 'Transfer initiated successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Execute Transfer (Bed Allocation + Occupancy Update)
app.post('/api/transfers/execute', async (req, res) => {
  const { transfer_id, user_id } = req.body;
  const execUserId = user_id || '33333333-3333-3333-3333-333333333333';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Fetch transfer log
    const transRes = await client.query('SELECT * FROM transfers WHERE id = $1 FOR UPDATE', [transfer_id]);
    if (transRes.rows.length === 0) {
      return res.status(404).json({ error: 'Transfer order not found' });
    }
    const transfer = transRes.rows[0];
    if (transfer.executed_at) {
      return res.status(400).json({ error: 'Transfer already executed' });
    }

    const { encounter_id, from_bed_id, to_bed_id } = transfer;

    // Release former bed if it exists -> set to PENDING_CLEANING
    if (from_bed_id) {
      await client.query("UPDATE beds SET status = 'PENDING_CLEANING' WHERE id = $1", [from_bed_id]);
      await client.query(
        "UPDATE bed_allocations SET released_at = CURRENT_TIMESTAMP WHERE encounter_id = $1 AND bed_id = $2 AND released_at IS NULL",
        [encounter_id, from_bed_id]
      );
    }

    // Allocate and occupy new bed if specified
    if (to_bed_id) {
      // Check bed status
      const bedRes = await client.query('SELECT status FROM beds WHERE id = $1 FOR UPDATE', [to_bed_id]);
      if (bedRes.rows.length === 0 || bedRes.rows[0].status !== 'VACANT') {
        throw new Error('Target bed is not vacant');
      }

      await client.query("UPDATE beds SET status = 'OCCUPIED' WHERE id = $1", [to_bed_id]);
      await client.query(
        "INSERT INTO bed_allocations (encounter_id, bed_id, allocated_at) VALUES ($1, $2, CURRENT_TIMESTAMP)",
        [encounter_id, to_bed_id]
      );
    }

    // Mark transfer as executed
    await client.query(
      `UPDATE transfers SET executed_by = $1, executed_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [execUserId, transfer_id]
    );

    // Update encounter category if changing department (e.g. Emergency to IPD)
    if (transfer.to_dept === 'IPD') {
      await client.query("UPDATE encounters SET encounter_type = 'IPD' WHERE id = $1", [encounter_id]);
    }

    await client.query('COMMIT');
    
    await auditLog(execUserId, 'EXECUTE_TRANSFER', 'EMR', { transfer_id, encounter_id }, req);
    broadcast('BED_STATUS_CHANGED', {});
    broadcast('TRANSFER_EXECUTED', { transfer_id, encounter_id });

    res.json({ message: 'Transfer executed successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(400).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ================= PRESCRIPTION & DRUGS =================

// Suggest drugs
app.get('/api/drugs/suggest', (req, res) => {
  const query = req.query.q ? req.query.q.toLowerCase() : '';
  const matches = MASTER_DRUGS.filter(d => 
    d.name.toLowerCase().includes(query) || d.generic.toLowerCase().includes(query)
  );
  res.json(matches);
});

// Suggest diagnoses
app.get('/api/diagnoses/suggest', (req, res) => {
  const query = req.query.q ? req.query.q.toLowerCase() : '';
  const matches = MASTER_DIAGNOSES.filter(d => 
    d.code.toLowerCase().includes(query) || d.name.toLowerCase().includes(query)
  );
  res.json(matches);
});

// Suggest Lab Tests
app.get('/api/tests/suggest', (req, res) => {
  const query = req.query.q ? req.query.q.toLowerCase() : '';
  const matches = MASTER_TESTS.filter(t => 
    t.code.toLowerCase().includes(query) || t.name.toLowerCase().includes(query)
  );
  res.json(matches);
});

// Write prescription
app.post('/api/prescriptions', async (req, res) => {
  const { encounter_id, uhid, items, clinical_notes, doctor_id } = req.body;
  const docId = doctor_id || '11111111-1111-1111-1111-111111111111';

  try {
    const presRes = await pool.query(
      `INSERT INTO prescriptions (encounter_id, uhid, doctor_id, items, clinical_notes)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [encounter_id, uhid, docId, JSON.stringify(items), clinical_notes]
    );

    // Auto-charge bill for prescribing consultation (mock charge)
    await pool.query(
      `UPDATE bills SET total_amount = total_amount + 500.00 WHERE encounter_id = $1`,
      [encounter_id]
    );

    const prescriptionId = presRes.rows[0].id;
    await auditLog(docId, 'WRITE_PRESCRIPTION', 'CLINICAL', { prescriptionId, uhid }, req);
    broadcast('PRESCRIPTION_CREATED', { prescriptionId, uhid });

    res.status(201).json({ prescriptionId, message: 'Prescription written and saved' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ================= LAB MODULE & LOCK RULE =================

app.get('/api/lab-orders-list', async (req, res) => {
  try {
    const orders = await pool.query('SELECT * FROM lab_orders ORDER BY ordered_at DESC LIMIT 100');
    res.json(orders.rows);
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});


// Duplicate Test Detection warning
app.get('/api/lab-orders/check-duplicate', async (req, res) => {
  const { uhid, test_code } = req.query;

  try {
    // Check if test ordered today
    const dupRes = await pool.query(
      `SELECT id, test_name, status, ordered_at 
       FROM lab_orders 
       WHERE uhid = $1 AND test_code = $2 AND ordered_at >= CURRENT_DATE`,
      [uhid, test_code]
    );
    if (dupRes.rows.length > 0) {
      return res.json({ duplicate: true, order: dupRes.rows[0] });
    }
    res.json({ duplicate: false });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Write Lab Order
app.post('/api/lab-orders', async (req, res) => {
  const { encounter_id, uhid, test_code, test_name, ordered_by } = req.body;
  const nurseId = ordered_by || '44444444-4444-4444-4444-444444444444';

  try {
    const orderRes = await pool.query(
      `INSERT INTO lab_orders (encounter_id, uhid, test_code, test_name, status, ordered_by)
       VALUES ($1, $2, $3, $4, 'ORDERED', $5) RETURNING id`,
      [encounter_id, uhid, test_code, test_name, nurseId]
    );
    
    // Add charges (Mock: Lab test charge 800.00)
    await pool.query(
      `UPDATE bills SET total_amount = total_amount + 800.00 WHERE encounter_id = $1`,
      [encounter_id]
    );

    const orderId = orderRes.rows[0].id;
    await auditLog(nurseId, 'CREATE_LAB_ORDER', 'LAB', { orderId, test_code }, req);
    broadcast('LAB_ORDER_STATUS_CHANGED', { orderId, status: 'ORDERED' });

    res.status(201).json({ orderId, message: 'Lab test ordered' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Accept Lab Order (Locks cancellation)
app.post('/api/lab-orders/:id/accept', async (req, res) => {
  const techId = req.body.user_id || '55555555-5555-5555-5555-555555555555';
  try {
    const check = await pool.query('SELECT status FROM lab_orders WHERE id = $1', [req.params.id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }
    if (check.rows[0].status !== 'ORDERED') {
      return res.status(400).json({ error: `Cannot accept order in status ${check.rows[0].status}` });
    }

    await pool.query(
      "UPDATE lab_orders SET status = 'ACCEPTED', accepted_by = $1, accepted_at = CURRENT_TIMESTAMP WHERE id = $2",
      [techId, req.params.id]
    );

    await auditLog(techId, 'ACCEPT_LAB_ORDER', 'LAB', { order_id: req.params.id }, req);
    broadcast('LAB_ORDER_STATUS_CHANGED', { orderId: req.params.id, status: 'ACCEPTED' });

    res.json({ message: 'Lab order accepted and locked for cancellation' });
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Submit Lab Results
app.post('/api/lab-orders/:id/result', async (req, res) => {
  const { result_data, user_id } = req.body;
  const techId = user_id || '55555555-5555-5555-5555-555555555555';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    
    const check = await client.query('SELECT status FROM lab_orders WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }

    await client.query("UPDATE lab_orders SET status = 'RESULTED' WHERE id = $1", [req.params.id]);
    await client.query(
      `INSERT INTO lab_results (lab_order_id, result_data, resulted_by) VALUES ($1, $2, $3)`,
      [req.params.id, JSON.stringify(result_data), techId]
    );

    await client.query('COMMIT');
    
    await auditLog(techId, 'RESULT_LAB_ORDER', 'LAB', { order_id: req.params.id }, req);
    broadcast('LAB_ORDER_STATUS_CHANGED', { orderId: req.params.id, status: 'RESULTED' });

    res.json({ message: 'Lab order results submitted successfully' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// Cancel Lab Order (LOCK RULE: Allowed ONLY when status is 'ORDERED')
app.post('/api/lab-orders/:id/cancel', async (req, res) => {
  const userId = req.body.user_id || '44444444-4444-4444-4444-444444444444'; // Nurse
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Get order status
    const orderRes = await client.query('SELECT status, encounter_id FROM lab_orders WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (orderRes.rows.length === 0) {
      return res.status(404).json({ error: 'Lab order not found' });
    }

    const { status, encounter_id } = orderRes.rows[0];

    // Enforce lock rule
    if (status !== 'ORDERED') {
      return res.status(400).json({
        error: 'Cancellation Locked: This lab order has already been accepted/processed by the Lab Technician.'
      });
    }

    // Cancel order
    await client.query("UPDATE lab_orders SET status = 'CANCELLED' WHERE id = $1", [req.params.id]);
    
    // Deduct laboratory charges (Deduct the 800.00 since cancelled)
    await client.query(
      `UPDATE bills SET total_amount = GREATEST(0, total_amount - 800.00) WHERE encounter_id = $1`,
      [encounter_id]
    );

    await client.query('COMMIT');

    await auditLog(userId, 'CANCEL_LAB_ORDER', 'LAB', { order_id: req.params.id }, req);
    broadcast('LAB_ORDER_STATUS_CHANGED', { orderId: req.params.id, status: 'CANCELLED' });

    res.json({ message: 'Lab order successfully cancelled, bill adjusted' });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// ================= BILLING & DISCHARGE GATE =================

// Get bill summary for encounter
app.get('/api/billing/encounter/:encounterId', async (req, res) => {
  try {
    const bill = await pool.query('SELECT * FROM bills WHERE encounter_id = $1', [req.params.encounterId]);
    if (bill.rows.length === 0) {
      return res.status(404).json({ error: 'No billing record found for encounter' });
    }
    
    // Also fetch associated clinical charges detail
    const labOrdersCount = await pool.query("SELECT COUNT(*) FROM lab_orders WHERE encounter_id = $1 AND status != 'CANCELLED'", [req.params.encounterId]);
    const prescriptionsCount = await pool.query("SELECT COUNT(*) FROM prescriptions WHERE encounter_id = $1", [req.params.encounterId]);
    const bedAllocations = await pool.query("SELECT allocated_at, released_at FROM bed_allocations WHERE encounter_id = $1", [req.params.encounterId]);
    
    // Calculate bed charges dynamically: (e.g. General Ward = 1000/day, min 1 day)
    let bedDues = 0;
    bedAllocations.rows.forEach(alloc => {
      const start = new Date(alloc.allocated_at);
      const end = alloc.released_at ? new Date(alloc.released_at) : new Date();
      const days = Math.max(1, Math.ceil((end - start) / (1000 * 60 * 60 * 24)));
      bedDues += days * 1500; // ICU/General combined average rate
    });

    const calculatedTotal = (parseInt(labOrdersCount.rows[0].count) * 800) + (parseInt(prescriptionsCount.rows[0].count) * 500) + bedDues;
    
    // Sync DB bill record total to match calculated total
    await pool.query('UPDATE bills SET total_amount = $1 WHERE encounter_id = $2', [calculatedTotal, req.params.encounterId]);
    
    res.json({
      id: bill.rows[0].id,
      encounter_id: req.params.encounterId,
      uhid: bill.rows[0].uhid,
      total_amount: calculatedTotal,
      paid_amount: parseFloat(bill.rows[0].paid_amount),
      status: calculatedTotal <= parseFloat(bill.rows[0].paid_amount) ? 'CLEARED' : 'PENDING',
      details: {
        lab_tests_cost: parseInt(labOrdersCount.rows[0].count) * 800,
        prescriptions_cost: parseInt(prescriptionsCount.rows[0].count) * 500,
        bed_occupancy_cost: bedDues,
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Pay billing dues (simulated)
app.post('/api/billing/encounter/:encounterId/pay', async (req, res) => {
  const { amount } = req.body;
  try {
    const billRes = await pool.query('SELECT total_amount, paid_amount FROM bills WHERE encounter_id = $1', [req.params.encounterId]);
    if (billRes.rows.length === 0) {
      return res.status(404).json({ error: 'Bill record not found' });
    }

    const nextPaid = parseFloat(billRes.rows[0].paid_amount) + parseFloat(amount);
    const nextStatus = nextPaid >= parseFloat(billRes.rows[0].total_amount) ? 'CLEARED' : 'PARTIAL';

    const settledAt = nextStatus === 'CLEARED' ? new Date() : null;
    await pool.query(
      "UPDATE bills SET paid_amount = $1, status = $2, settled_at = COALESCE($3, settled_at) WHERE encounter_id = $4",
      [nextPaid, nextStatus, settledAt, req.params.encounterId]
    );

    await auditLog(null, 'PAY_BILL', 'BILLING', { encounter_id: req.params.encounterId, amount }, req);
    broadcast('BILL_CLEARED', { encounter_id: req.params.encounterId, paid: nextPaid, status: nextStatus });

    res.json({ message: 'Payment recorded successfully', status: nextStatus });
  } catch (err) {
    console.error('Error in /pay endpoint:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Discharge Patient (Enforces HARD BILLING GATE)
app.post('/api/encounters/:id/discharge', async (req, res) => {
  const { discharge_type, notes } = req.body;
  const dType = discharge_type || 'Normal Discharge'; // Normal, DAMA, LAMA, Death

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Get Encounter & Bed details
    const encRes = await client.query("SELECT * FROM encounters WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE", [req.params.id]);
    if (encRes.rows.length === 0) {
      return res.status(404).json({ error: 'Active encounter not found' });
    }
    const encounter = encRes.rows[0];

    // Exception check: Death does not require billing checks
    if (dType !== 'Death') {
      // 2. Query Bill status
      const billRes = await client.query('SELECT total_amount, paid_amount FROM bills WHERE encounter_id = $1 FOR UPDATE', [req.params.id]);
      if (billRes.rows.length > 0) {
        const total = parseFloat(billRes.rows[0].total_amount);
        const paid = parseFloat(billRes.rows[0].paid_amount);
        
        // Block discharge if bills not cleared
        if (total > paid) {
          return res.status(403).json({
            error: `HARD BILLING GATE: Discharge blocked. Patient has outstanding dues of Rs. ${(total - paid).toFixed(2)}. Please settle dues before finalizing discharge.`
          });
        }
      }
    }

    // 3. Finalize Discharge: set encounter status
    await client.query(
      "UPDATE encounters SET status = 'DISCHARGED', discharged_at = CURRENT_TIMESTAMP WHERE id = $1",
      [req.params.id]
    );

    // 4. Release bed -> mark as PENDING_CLEANING
    const allocRes = await client.query(
      "SELECT bed_id FROM bed_allocations WHERE encounter_id = $1 AND released_at IS NULL FOR UPDATE",
      [req.params.id]
    );
    if (allocRes.rows.length > 0) {
      const bedId = allocRes.rows[0].bed_id;
      await client.query("UPDATE beds SET status = 'PENDING_CLEANING' WHERE id = $1", [bedId]);
      await client.query(
        "UPDATE bed_allocations SET released_at = CURRENT_TIMESTAMP WHERE encounter_id = $1 AND bed_id = $2 AND released_at IS NULL",
        [req.params.id, bedId]
      );
    }

    await client.query('COMMIT');

    await auditLog(null, 'DISCHARGE_PATIENT', 'EMR', { encounter_id: req.params.id, discharge_type: dType }, req);
    broadcast('BED_STATUS_CHANGED', {});
    broadcast('PATIENT_DISCHARGED', { encounter_id: req.params.id, type: dType });

    res.json({ message: 'Patient successfully discharged, ward bed released to housekeeping for cleaning.' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// ================= ABDM / MOCK STACK =================

// ABHA Card share mock scan
app.post('/api/abdm/share', (req, res) => {
  // Simulates scanning patient ABHA QR Code at desk
  const mockABHAProfiles = [
    { abha_id: 'rakeshkumar@abha', abha_number: '91-4432-8812-0091', full_name: 'Rakesh Kumar', gender: 'Male', date_of_birth: '1981-05-15', phone_number: '+919876543210' },
    { abha_id: 'pritisharma@abha', abha_number: '91-1002-3329-8871', full_name: 'Priti Sharma', gender: 'Female', date_of_birth: '1992-09-20', phone_number: '+919988776655' },
    { abha_id: 'amitverma@abha', abha_number: '91-7651-4098-1123', full_name: 'Amit Verma', gender: 'Male', date_of_birth: '1975-12-01', phone_number: '+918877665544' }
  ];

  const index = Math.floor(Math.random() * mockABHAProfiles.length);
  res.json(mockABHAProfiles[index]);
});

// Simulates Consent Request status
app.post('/api/abdm/consent/request', (req, res) => {
  res.json({
    consent_request_id: 'req-' + Math.random().toString(36).substring(2, 9),
    status: 'REQUESTED',
    message: 'Consent request dispatched to Patient ABHA Consent App.'
  });
});

// ================= BOOTSTRAP SYSTEM =================
const PORT = process.env.PORT || 5000;

async function startServer() {
  try {
    await initDB();
    await seed();
    server.listen(PORT, () => {
      console.log(`HMS API Server running on port ${PORT}`);
    });
  } catch (err) {
    console.error('Critical failure initiating Server:', err);
    process.exit(1);
  }
}

startServer();
