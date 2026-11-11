import React from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/brand/BrandLogo';
import './manual.css';

const SECTIONS = [
  {
    id: 'overview',
    title: '1. Overview',
    body: (
      <p>
        IndHMS supports Indian hospital operations: UHID and ABHA registration, OPD/IPD admission, clinical documentation,
        pathology/LIS, INR billing, discharge (Normal, Referred, DAMA, LAMA, Death), and inter-hospital
        referral letters. Use Chrome or Edge on a desktop or tablet
        workstation.
      </p>
    ),
  },
  {
    id: 'access',
    title: '2. Access and sign-in',
    body: (
      <ol>
        <li>Open the hospital portal and sign in with issued staff credentials.</li>
        <li>Complete MFA when prompted.</li>
        <li>Select the correct facility if you have more than one assignment.</li>
        <li>
          Use <strong>Help</strong> for orientation and <strong>Manual</strong> for this guide.
        </li>
      </ol>
    ),
  },
  {
    id: 'nav',
    title: '3. Navigation',
    body: (
      <ul>
        <li>
          <strong>Clinical</strong> — operational modules grouped by hospital journey:
          Patient Access → Care Settings (Bed Board) → Clinical Work → Ancillary → Revenue &amp; Exit
        </li>
        <li><strong>Manual</strong> — user guide</li>
        <li><strong>Staff</strong> (administrator) — invite and manage access</li>
        <li><strong>Masters</strong> (administrator) — formulary, equipment, tests, diagnoses, prices</li>
        <li><strong>Hospital Store</strong> — inventory stock, issue, requisition, and GRN</li>
        <li><strong>Settings</strong> (administrator) — facility settings and billing tariffs</li>
        <li><strong>Help</strong> — guided orientation</li>
        <li><strong>Sign out</strong> — end session securely</li>
      </ul>
    ),
  },
  {
    id: 'flow',
    title: '4. Standard patient flow',
    body: (
      <>
        <p className="manual-flow">
          Front Desk → OPD / Emergency / IPD → Bed Board (transfer ER ↔ ICU ↔ Ward) → Doctor / Nursing →
          Lab → Billing → Discharge
        </p>
        <p>
          Walk-in registration works without an appointment. Use <strong>Transfer</strong> on Bed Board or Doctor
          Station to move admitted patients between care settings. Only modules permitted for your role appear.
        </p>
      </>
    ),
  },
  {
    id: 'frontdesk',
    title: '5. Front Desk',
    body: (
      <ol>
        <li>Open <strong>Front Desk</strong>.</li>
        <li>
          <strong>Find</strong> an existing patient, or <strong>Register new</strong> (manual demographics,{' '}
          <strong>Scan ABHA</strong>, <strong>Create ABHA</strong>, or <strong>Verify ABHA</strong>).
        </li>
        <li>
          Choose today&apos;s action: <strong>Walk-in OPD</strong>, <strong>Book appointment</strong>, or{' '}
          <strong>IPD / Emergency</strong>. Walk-ins are booked onto the same day list as appointments.
        </li>
        <li>
          For walk-ins and appointments: use <strong>Patient Arrival</strong> for billing, doctor, and vitals, then
          check-in to the doctor queue.
        </li>
      </ol>
    ),
  },
  {
    id: 'wards',
    title: '5b. Bed Board & transfers',
    body: (
      <ol>
        <li>
          Open <strong>Bed Board</strong>. Filter by <strong>Emergency</strong>, <strong>ICU</strong>,{' '}
          <strong>General Ward</strong>, or <strong>OT Recovery</strong> (or All).
        </li>
        <li>
          Click an <strong>occupied</strong> bed for the care chart (timeline, medications, vitals, diet, visitors).
        </li>
        <li>
          Use <strong>Transfer</strong> to move the patient to another vacant bed (e.g. Emergency → ICU → step-down
          ward). Reason is required; the old bed goes to cleaning.
        </li>
        <li>Click a bed pending cleaning to mark it vacant after housekeeping.</li>
      </ol>
    ),
  },
  {
    id: 'doctor',
    title: '6. Doctor New Visit',
    body: (
      <ol>
        <li>Open the waiting queue and select a patient (starts In Consult).</li>
        <li>Record optional vitals (can be disabled in Settings), complaints, ICD diagnosis, and notes.</li>
        <li>Add diet advice, services, and investigations.</li>
        <li>
          <strong>Refer to IPD / Emergency</strong> — first admission from OPD onto a ward bed (beds grouped by care
          setting).
        </li>
        <li>
          <strong>Transfer bed</strong> — for already-admitted patients, move ER ↔ ICU ↔ Ward (same as Bed Board
          Transfer).
        </li>
        <li>
          <strong>Refer to hospital</strong> — tracked external referral letter PDF. Complete facility exit later on
          Discharge as <strong>Referred</strong> (does not auto-discharge).
        </li>
        <li>
          <strong>Sign &amp; complete visit</strong> — saves the clinical record and updates billing.
        </li>
      </ol>
    ),
  },
  {
    id: 'store',
    title: '7. Hospital Store',
    body: (
      <ol>
        <li>Open <strong>Hospital Store</strong> under Ancillary modules and pick a location (or All locations). The tiles show stock value, low / out of stock, expiring and expired batches, and pending requisitions — click a tile to drill in.</li>
        <li><strong>Receive (GRN)</strong>: tap <em>Take photo</em> or <em>Upload</em> to scan the supplier bill — vendor, invoice, items, batch, expiry, rates and GST are filled in. Review every line (map unmatched lines or create new items), then <em>Receive stock</em>. You can also scan item barcodes to add lines. Duplicate invoices and expired batches are blocked.</li>
        <li><strong>Issue</strong>: find the patient by name, UHID, phone or bed, scan or search items, and issue. Stock leaves earliest-expiry first, expired batches are never issued, and chargeable items post to the bill.</li>
        <li><strong>Transfer</strong> moves stock between stores (batch and expiry travel with it). <strong>Requisitions</strong> from wards are approved and issued here.</li>
        <li><strong>Expiry</strong> lists expired and soon-to-expire batches; admins can write off expired stock. <strong>Items &amp; vendors</strong> holds barcodes, HSN/GST, MRP, patient price and reorder levels. <strong>Ledger</strong> is the full audit trail — every list exports to CSV.</li>
      </ol>
    ),
  },
  {
    id: 'lab',
    title: '8. Pathology / LIS',
    body: (
      <ol>
        <li>Accept the sample (cancellation is restricted after acceptance).</li>
        <li>Enter and verify results for clinical release.</li>
        <li>Cancel only while the order remains in ORDERED status.</li>
      </ol>
    ),
  },
  {
    id: 'billing',
    title: '9. Billing and discharge',
    body: (
      <>
        <ol>
          <li>
            Open the <strong>Billing</strong> tab, sync clinical charges to the GST billing SaaS, and collect
            Cash / UPI / Card there (tax invoice + receipt).
          </li>
          <li>
            Open the <strong>Discharge</strong> tab. <strong>Normal / Referred / DAMA / LAMA</strong> require cleared dues.{' '}
            <strong>Death</strong> discharge may proceed under hospital policy. Use <strong>Referred</strong> after a
            doctor issues an inter-hospital referral letter (does not auto-discharge).
          </li>
        </ol>
        <p>
          Administrators connect GST Billing under Settings, and configure tariffs, vitals toggle, and catalogue prices
          under Settings and Masters.
        </p>
      </>
    ),
  },
  {
    id: 'admin',
    title: '10. Administration',
    body: (
      <ul>
        <li>
          <strong>Masters</strong> — medicines, equipment, laboratory tests, diagnoses, OPD services, complaints, and item prices (INR).
          Store categories <strong>Store consumable</strong> and <strong>Store linen</strong> are also managed here with UOM, reorder level, and chargeable flag.
        </li>
        <li>
          <strong>Settings</strong> — enable/disable OPD vital signs; billing tariffs for consult fee and ward day rates.
        </li>
        <li>
          <strong>Medical Records</strong> (Clinical tab) — search any patient, open visit timeline, and review full encounter details for accountability (audit-logged).
        </li>
        <li>
          <strong>Staff</strong> — invite users by role and disable access when required.
        </li>
      </ul>
    ),
  },
  {
    id: 'roles',
    title: '11. Role summary',
    body: (
      <div className="manual-table-wrap">
        <table>
          <thead>
            <tr>
              <th>Role</th>
              <th>Primary responsibilities</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Reception</td><td>Front Desk (register, ABHA, appointments, walk-in/IPD), wards, billing enquiry</td></tr>
            <tr><td>Doctor</td><td>Doctor Station — vitals, diagnosis, diet, referrals; Discharge as Referred for IPD exit</td></tr>
            <tr><td>Nurse</td><td>Ward operations, vitals desk, laboratory and store support</td></tr>
            <tr><td>Lab</td><td>Sample acceptance, results, cancellation rules</td></tr>
            <tr><td>Pharmacy</td><td>Hospital Store (stock, GRN, issues)</td></tr>
            <tr><td>Billing</td><td>GST billing workspace (sync charges, collect payment); discharge clearance</td></tr>
            <tr><td>Hospital administrator</td><td>Clinical oversight, Medical Records, Staff, Masters, Settings</td></tr>
          </tbody>
        </table>
      </div>
    ),
  },
  {
    id: 'security',
    title: '12. Security',
    body: (
      <ul>
        <li>Use only credentials issued by your administrator.</li>
        <li>Complete MFA where enforced and sign out at end of shift.</li>
        <li>Do not share passwords, MFA codes, or session access.</li>
        <li>Report suspected unauthorised access immediately.</li>
      </ul>
    ),
  },
  {
    id: 'guidance',
    title: '13. Operational guidance',
    body: (
      <ul>
        <li>Workspace does not load — refresh and confirm an active session.</li>
        <li>Module not visible — request role review from the administrator.</li>
        <li>Discharge declined — clear outstanding dues at Billing.</li>
        <li>Empty formulary search — confirm catalogue entries in Masters.</li>
        <li>Incorrect facility data — confirm the selected hospital in the top bar.</li>
      </ul>
    ),
  },
];

export function ManualPage() {
  return (
    <div className="manual-page">
      <header className="manual-hero">
        <div className="manual-brand">
          <BrandLogo variant="mark" size="md" />
          <p className="manual-eyebrow">IndHMS · Hospital Management Suite</p>
        </div>
        <h1>User manual</h1>
        <p className="manual-lead">
          Authorised staff guide for registration, clinical care, pathology, and INR billing.
        </p>
        <div className="manual-actions">
          <Link to="/app" className="manual-btn primary">
            Open Clinical
          </Link>
        </div>
      </header>

      <nav className="manual-toc" aria-label="Manual sections">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`}>
            {s.title.replace(/^\d+\.\s*/, '')}
          </a>
        ))}
      </nav>

      <div className="manual-body">
        {SECTIONS.map((s) => (
          <section key={s.id} id={s.id} className="manual-section">
            <h2>{s.title}</h2>
            {s.body}
          </section>
        ))}
      </div>

      <footer className="manual-foot">
        Support: hospital IndHMS administrator / Indian Software Services
        {' · '}
        Confidential — for authorised hospital use
      </footer>
    </div>
  );
}
