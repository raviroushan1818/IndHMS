const PDFDocument = require('pdfkit');
const { pool } = require('../db');

const PAGE = {
  left: 48,
  right: 547,
  width: 499,
  mid: 300,
};

function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
  return age;
}

function resetX(doc) {
  doc.x = PAGE.left;
}

function hr(doc, color = '#cbd5e1', width = 1) {
  const y = doc.y;
  doc
    .strokeColor(color)
    .lineWidth(width)
    .moveTo(PAGE.left, y)
    .lineTo(PAGE.right, y)
    .stroke();
  doc.moveDown(0.55);
  resetX(doc);
}

function sectionTitle(doc, title) {
  resetX(doc);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text(title, PAGE.left, doc.y, {
    width: PAGE.width,
    align: 'left',
  });
  doc.moveDown(0.2);
  resetX(doc);
}

function bodyText(doc, text, opts = {}) {
  resetX(doc);
  doc
    .font(opts.bold ? 'Helvetica-Bold' : 'Helvetica')
    .fontSize(opts.size || 10)
    .fillColor(opts.color || '#334155')
    .text(String(text || '—'), PAGE.left, doc.y, {
      width: PAGE.width,
      align: 'left',
      ...opts,
    });
  resetX(doc);
}

function drawHeader(doc, { hospitalName, address, phone, license, code, title, accent }) {
  resetX(doc);
  doc
    .font('Helvetica-Bold')
    .fontSize(16)
    .fillColor('#0f172a')
    .text(hospitalName || 'Hospital', PAGE.left, doc.y, { width: PAGE.width, align: 'center' });
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#475569')
    .text(address || 'India', PAGE.left, doc.y, { width: PAGE.width, align: 'center' });
  if (phone) {
    doc.text(`Phone: ${phone}`, PAGE.left, doc.y, { width: PAGE.width, align: 'center' });
  }
  doc.text(`License: ${license || '—'}  ·  Code: ${code || '—'}`, PAGE.left, doc.y, {
    width: PAGE.width,
    align: 'center',
  });
  doc.moveDown(0.55);
  hr(doc, accent || '#b45309', 1.6);
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor('#0f172a')
    .text(title, PAGE.left, doc.y, { width: PAGE.width, align: 'center' });
  doc.moveDown(0.55);
  resetX(doc);
}

function drawTwoColumnInfo(doc, leftLines, rightLines) {
  const y0 = doc.y;
  const colW = 230;
  let leftY = y0;
  let rightY = y0;

  leftLines.forEach((line, i) => {
    doc
      .font(i === 0 || line.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(line.size || 10)
      .fillColor(line.color || (i === 0 ? '#0f172a' : '#334155'))
      .text(line.text, PAGE.left, leftY, { width: colW, align: 'left' });
    leftY = doc.y + 2;
  });

  rightLines.forEach((line, i) => {
    doc
      .font(i === 0 || line.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(line.size || 10)
      .fillColor(line.color || (i === 0 ? '#0f172a' : '#334155'))
      .text(line.text, PAGE.mid, rightY, { width: colW, align: 'left' });
    rightY = Math.max(rightY + 14, doc.y + 2);
  });

  doc.y = Math.max(leftY, rightY) + 6;
  resetX(doc);
  hr(doc, '#e2e8f0', 1);
}

async function buildReferralPdf(tenantId, referralId) {
  const row = await pool.query(
    `SELECT r.*,
            pt.full_name AS patient_name, pt.gender, pt.date_of_birth, pt.phone_number, pt.abha_id,
            e.encounter_type, e.chief_complaint, e.admitted_at,
            u.full_name AS doctor_name,
            t.name AS hospital_name, t.code AS hospital_code, t.license_number,
            t.config AS hospital_config,
            b.bed_number, w.name AS ward_name
     FROM referrals r
     JOIN patients pt ON pt.uhid = r.uhid
     JOIN encounters e ON e.id = r.encounter_id
     JOIN tenants t ON t.id = r.tenant_id
     LEFT JOIN users u ON u.id = r.referred_by
     LEFT JOIN bed_allocations ba ON ba.encounter_id = e.id AND ba.released_at IS NULL
     LEFT JOIN beds b ON b.id = ba.bed_id
     LEFT JOIN wards w ON w.id = b.ward_id
     WHERE r.id = $1 AND r.tenant_id = $2`,
    [referralId, tenantId]
  );
  if (!row.rows.length) return null;
  const ref = row.rows[0];
  // bed_number_snapshot may not exist — ignore via try/catch by selecting without it if needed
  const snap = ref.clinical_snapshot && typeof ref.clinical_snapshot === 'object' ? ref.clinical_snapshot : {};
  const address = ref.hospital_config?.address || 'India';
  const phone = ref.hospital_config?.phone || '';
  const age = ageFromDob(ref.date_of_birth);

  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });

  drawHeader(doc, {
    hospitalName: ref.hospital_name,
    address,
    phone,
    license: ref.license_number,
    code: ref.hospital_code,
    title: 'REFERRAL LETTER',
    accent: '#b45309',
  });

  const urgency = String(ref.urgency || 'ROUTINE').toUpperCase();
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor(urgency === 'EMERGENCY' ? '#b91c1c' : urgency === 'URGENT' ? '#c2410c' : '#0f172a')
    .text(`Urgency: ${urgency}`, PAGE.left, doc.y, { width: PAGE.width, align: 'center' });
  doc.moveDown(0.4);
  resetX(doc);

  const demographics = `${ref.gender || '—'}${age != null ? ` · ${age} yrs` : ''}${
    ref.phone_number ? ` · ${ref.phone_number}` : ''
  }`;
  drawTwoColumnInfo(
    doc,
    [
      { text: 'Patient', bold: true },
      { text: ref.patient_name },
      { text: `UHID: ${ref.uhid}` },
      { text: demographics },
      ...(ref.abha_id ? [{ text: `ABHA: ${ref.abha_id}` }] : []),
      ...(ref.bed_number || snap.bed_number
        ? [{ text: `Bed: ${ref.bed_number || snap.bed_number}${ref.ward_name ? ` · ${ref.ward_name}` : ''}` }]
        : []),
    ],
    [
      { text: 'Referring clinician', bold: true },
      { text: `Dr. ${ref.doctor_name || '—'}` },
      { text: `Visit: ${ref.encounter_type || '—'}` },
      { text: `Referral No: ${ref.referral_no}` },
      {
        text: `Issued: ${
          ref.issued_at
            ? new Date(ref.issued_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
            : '—'
        }`,
      },
      { text: `Status: ${ref.status || '—'}` },
    ]
  );

  sectionTitle(doc, 'Referred to');
  bodyText(doc, ref.destination_hospital, { bold: true });
  const destBits = [
    ref.destination_department,
    ref.specialty,
    ref.destination_doctor ? `Dr. ${ref.destination_doctor}` : null,
  ].filter(Boolean);
  if (destBits.length) bodyText(doc, destBits.join(' · '));
  if (ref.contact_phone) bodyText(doc, `Contact: ${ref.contact_phone}`, { size: 9, color: '#64748b' });
  doc.moveDown(0.4);

  sectionTitle(doc, 'Reason for referral');
  bodyText(doc, ref.reason);
  doc.moveDown(0.35);

  sectionTitle(doc, 'Clinical summary');
  bodyText(doc, ref.clinical_summary);
  doc.moveDown(0.35);

  const diagnoses = Array.isArray(snap.diagnoses) ? snap.diagnoses : [];
  if (diagnoses.length) {
    sectionTitle(doc, 'Diagnosis');
    diagnoses.forEach((d) => {
      bodyText(doc, `${d.code || ''} — ${d.label || d.name || ''}${d.is_primary ? ' (primary)' : ''}`.replace(/^ — /, ''));
    });
    doc.moveDown(0.35);
  }

  const complaints = Array.isArray(snap.complaints) ? snap.complaints : [];
  if (complaints.length) {
    sectionTitle(doc, 'Complaints / symptoms');
    bodyText(doc, complaints.map((c) => c.text || c.name).filter(Boolean).join('; '));
    doc.moveDown(0.35);
  }

  if (snap.vitals && typeof snap.vitals === 'object') {
    const v = snap.vitals;
    const vitalsLine = [
      v.temp_c != null ? `Temp ${v.temp_c}°C` : null,
      v.pulse_bpm != null ? `Pulse ${v.pulse_bpm}` : null,
      v.bp_systolic != null ? `BP ${v.bp_systolic}/${v.bp_diastolic || '—'}` : null,
      v.spo2 != null ? `SpO₂ ${v.spo2}%` : null,
      v.weight_kg != null ? `Wt ${v.weight_kg} kg` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    if (vitalsLine) {
      sectionTitle(doc, 'Vitals at referral');
      bodyText(doc, vitalsLine);
      doc.moveDown(0.35);
    }
  }

  if (snap.diet_name) {
    sectionTitle(doc, 'Diet plan');
    bodyText(doc, snap.diet_name + (snap.diet_notes ? ` — ${snap.diet_notes}` : ''));
    doc.moveDown(0.35);
  }

  if (ref.investigations_summary) {
    sectionTitle(doc, 'Investigations');
    bodyText(doc, ref.investigations_summary);
    doc.moveDown(0.35);
  }

  if (ref.advice_given) {
    sectionTitle(doc, 'Advice / treatment already given');
    bodyText(doc, ref.advice_given);
    doc.moveDown(0.35);
  }

  doc.moveDown(1.4);
  resetX(doc);
  const sigX = 340;
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#0f172a')
    .text('______________________________', sigX, doc.y, { width: 200, align: 'center' });
  doc.text(`Dr. ${ref.doctor_name || 'Treating Physician'}`, sigX, doc.y, {
    width: 200,
    align: 'center',
  });
  doc.fontSize(8).fillColor('#64748b').text('Referring doctor · signature & stamp', sigX, doc.y, {
    width: 200,
    align: 'center',
  });

  doc.moveDown(1.4);
  resetX(doc);
  hr(doc, '#e2e8f0', 1);
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#94a3b8')
    .text(
      'Generated by IndHMS · Inter-hospital referral letter · Present with patient records at receiving facility.',
      PAGE.left,
      doc.y,
      { width: PAGE.width, align: 'center' }
    );

  doc.end();
  const buffer = await done;
  return { buffer, uhid: ref.uhid, referral_no: ref.referral_no };
}

module.exports = { buildReferralPdf };
