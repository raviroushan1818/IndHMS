const assert = require('assert');

const BASE_URL = 'http://localhost:5050/api';

async function runTests() {
  console.log('🏁 Starting HMS Rules Integration Test...');

  try {
    // 1. Register Patient
    console.log('➡️ Registering test patient...');
    const regRes = await fetch(`${BASE_URL}/patients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        full_name: 'Verification Test Patient',
        gender: 'Female',
        date_of_birth: '1990-08-20',
        phone_number: '+91' + Math.floor(1000000000 + Math.random() * 9000000000),
        abha_id: 'testpatient-' + Math.random().toString(36).substring(2, 7) + '@abha',
        abha_number: '91-' + Math.floor(1000 + Math.random() * 9000) + '-' + Math.floor(1000 + Math.random() * 9000) + '-' + Math.floor(1000 + Math.random() * 9000)
      })
    });
    
    assert.strictEqual(regRes.status, 210 - 9, 'Expected 201 Created'); // 201 Created
    const patient = await regRes.json();
    console.log(`✅ Patient registered. UHID: ${patient.uhid}`);

    // 2. Fetch Beds to get a vacant one
    console.log('➡️ Fetching vacant beds...');
    const bedsRes = await fetch(`${BASE_URL}/beds`);
    const beds = await bedsRes.json();
    const vacantBed = beds.find(b => b.bed_status === 'VACANT');
    assert.ok(vacantBed, 'Should have at least one vacant bed');
    console.log(`✅ Found vacant bed: ${vacantBed.bed_number} in ${vacantBed.ward_name}`);

    // 3. Admit Patient (Start IPD Encounter)
    console.log('➡️ Admitting patient to bed...');
    const admitRes = await fetch(`${BASE_URL}/encounters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        uhid: patient.uhid,
        encounter_type: 'IPD',
        bed_id: vacantBed.bed_id
      })
    });
    assert.strictEqual(admitRes.status, 201, 'Expected 201 Created');
    const encounter = await admitRes.json();
    console.log(`✅ Admission success. Encounter ID: ${encounter.encounterId}`);

    // 4. Test Lab Order Duplicate Warning
    console.log('➡️ Checking for same-day duplicate lab test warning...');
    // Order a test first
    const labOrder1Res = await fetch(`${BASE_URL}/lab-orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        encounter_id: encounter.encounterId,
        uhid: patient.uhid,
        test_code: 'TROP-T',
        test_name: 'Troponin-T'
      })
    });
    assert.strictEqual(labOrder1Res.status, 201, 'Expected 201 Created');
    const order1 = await labOrder1Res.json();
    console.log(`✅ First lab order created. Order ID: ${order1.orderId}`);

    // Call duplicate warning check
    const checkRes = await fetch(`${BASE_URL}/lab-orders/check-duplicate?uhid=${patient.uhid}&test_code=TROP-T`);
    const checkData = await checkRes.json();
    assert.strictEqual(checkData.duplicate, true, 'Should warn about duplicate test order');
    console.log('✅ Duplicate check returned warning as expected.');

    // 5. Test LIS Cancel Lock Rule
    console.log('➡️ Accepting lab order to lock cancellation...');
    const acceptRes = await fetch(`${BASE_URL}/lab-orders/${order1.orderId}/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: '55555555-5555-5555-5555-555555555555' })
    });
    assert.strictEqual(acceptRes.status, 200, 'Expected 200 OK');
    console.log('✅ Lab order accepted by LIS.');

    console.log('➡️ Attempting to cancel accepted lab order (should be locked)...');
    const cancelRes = await fetch(`${BASE_URL}/lab-orders/${order1.orderId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: '44444444-4444-4444-4444-444444444444' })
    });
    // Should fail with 400 Bad Request
    assert.strictEqual(cancelRes.status, 400, 'Expected 400 Bad Request due to cancellation lock');
    const cancelErr = await cancelRes.json();
    console.log(`✅ Cancel failed with error: "${cancelErr.error}". Lock rule successfully enforced.`);

    // 6. Test Billing & Discharge Gate
    console.log('➡️ Checking billing ledger dues...');
    const billRes = await fetch(`${BASE_URL}/billing/encounter/${encounter.encounterId}`);
    const bill = await billRes.json();
    console.log(`Outstanding balance: Rs. ${bill.total_amount - bill.paid_amount}`);
    assert.ok(bill.total_amount > 0, 'Dues should be greater than 0');

    console.log('➡️ Attempting discharge with outstanding balance (should be blocked)...');
    const discharge1Res = await fetch(`${BASE_URL}/encounters/${encounter.encounterId}/discharge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ discharge_type: 'Normal Discharge' })
    });
    // Should fail with 403 Forbidden
    assert.strictEqual(discharge1Res.status, 403, 'Expected 403 Forbidden due to billing dues');
    const discharge1Err = await discharge1Res.json();
    console.log(`✅ Discharge blocked with message: "${discharge1Err.error}". Billing gate successfully enforced.`);

    // 7. Clear billing dues & retry discharge
    console.log(`➡️ Paying outstanding dues of Rs. ${bill.total_amount - bill.paid_amount}...`);
    const payRes = await fetch(`${BASE_URL}/billing/encounter/${encounter.encounterId}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: bill.total_amount - bill.paid_amount })
    });
    assert.strictEqual(payRes.status, 200, 'Expected 200 OK');
    console.log('✅ Bill cleared.');

    console.log('➡️ Finalizing discharge with dues cleared...');
    const discharge2Res = await fetch(`${BASE_URL}/encounters/${encounter.encounterId}/discharge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ discharge_type: 'Normal Discharge' })
    });
    assert.strictEqual(discharge2Res.status, 200, 'Expected 200 OK');
    const discharge2Success = await discharge2Res.json();
    console.log(`✅ Discharge finalized successfully: "${discharge2Success.message}"`);

    // Verify bed is released to PENDING_CLEANING
    const bedsCheckRes = await fetch(`${BASE_URL}/beds`);
    const bedsCheck = await bedsCheckRes.json();
    const bedCheck = bedsCheck.find(b => b.bed_id === vacantBed.bed_id);
    assert.strictEqual(bedCheck.bed_status, 'PENDING_CLEANING', 'Expected bed to be pending cleaning');
    console.log('✅ Bed released to PENDING_CLEANING for disinfection.');

    console.log('🎉 ALL RULES AND GATES VERIFIED SUCCESSFULLY!');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exit(1);
  }
}

runTests();
