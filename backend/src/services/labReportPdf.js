const PDFDocument = require('pdfkit');
const { pool } = require('../db');
const { getLabPanelForTenant, normalizeResultData, flagForValue } = require('../data/labPanels');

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

function rangeLabel(c) {
  if (c.ref_note) return c.ref_note;
  if (c.ref_low != null && c.ref_high != null) return `${c.ref_low} - ${c.ref_high}`;
  if (c.ref_low != null) return `≥ ${c.ref_low}`;
  if (c.ref_high != null) return `≤ ${c.ref_high}`;
  return '—';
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
  hr(doc, accent || '#0891b2', 1.6);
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

async function buildLabReportPdf(tenantId, orderId) {
  const row = await pool.query(
    `SELECT lo.id, lo.uhid, lo.test_code, lo.test_name, lo.status, lo.ordered_at, lo.accepted_at,
            pt.full_name as patient_name, pt.gender, pt.date_of_birth, pt.phone_number, pt.abha_id,
            e.encounter_type,
            t.name as hospital_name, t.code as hospital_code, t.license_number, t.config as hospital_config,
            u.full_name as ordered_by_name,
            tech.full_name as resulted_by_name,
            lr.result_data, lr.resulted_at
     FROM lab_orders lo
     JOIN patients pt ON pt.uhid = lo.uhid
     JOIN encounters e ON e.id = lo.encounter_id
     JOIN tenants t ON t.id = lo.tenant_id
     LEFT JOIN users u ON u.id = lo.ordered_by
     LEFT JOIN LATERAL (
       SELECT result_data, resulted_at, resulted_by
       FROM lab_results
       WHERE lab_order_id = lo.id
       ORDER BY resulted_at DESC
       LIMIT 1
     ) lr ON TRUE
     LEFT JOIN users tech ON tech.id = lr.resulted_by
     WHERE lo.id = $1 AND lo.tenant_id = $2`,
    [orderId, tenantId]
  );
  if (!row.rows.length) return null;
  const r = row.rows[0];
  if (r.status !== 'RESULTED' || !r.result_data) {
    return { error: 'Lab report is available only after results are submitted.' };
  }

  const panel = await getLabPanelForTenant(tenantId, r.test_code);
  const normalized = normalizeResultData(r.result_data, r.test_code);
  const address = r.hospital_config?.address || 'India';
  const phone = r.hospital_config?.phone || '';
  const age = ageFromDob(r.date_of_birth);

  const doc = new PDFDocument({ size: 'A4', margin: 48 });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
  });

  drawHeader(doc, {
    hospitalName: r.hospital_name,
    address,
    phone,
    license: r.license_number,
    code: r.hospital_code,
    title: 'LABORATORY REPORT',
    accent: '#0891b2',
  });

  const demographics = `${r.gender || '—'}${age != null ? ` · ${age} yrs` : ''}${
    r.phone_number ? ` · ${r.phone_number}` : ''
  }`;
  drawTwoColumnInfo(
    doc,
    [
      { text: 'Patient', bold: true },
      { text: r.patient_name },
      { text: `UHID: ${r.uhid}` },
      { text: demographics },
      ...(r.abha_id ? [{ text: `ABHA: ${r.abha_id}` }] : []),
    ],
    [
      { text: 'Order', bold: true },
      { text: r.test_name },
      { text: `Code: ${r.test_code}` },
      {
        text: `Reported: ${new Date(r.resulted_at).toLocaleString('en-IN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        })}`,
      },
      { text: `Visit: ${r.encounter_type || '—'}` },
    ]
  );

  const section = normalized.section || panel?.section || 'Laboratory';
  resetX(doc);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0e7490').text(section, PAGE.left, doc.y, {
    width: PAGE.width,
    align: 'left',
  });
  resetX(doc);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#64748b')
    .text(
      `Requested: ${new Date(r.ordered_at).toLocaleString('en-IN')} · By: ${r.ordered_by_name || '—'}`,
      PAGE.left,
      doc.y,
      { width: PAGE.width, align: 'left' }
    );
  resetX(doc);
  if (r.resulted_by_name) {
    doc.text(`Reported by: ${r.resulted_by_name}`, PAGE.left, doc.y, {
      width: PAGE.width,
      align: 'left',
    });
    resetX(doc);
  }
  doc.moveDown(0.55);
  resetX(doc);

  if (normalized.format === 'panel' && normalized.components.length) {
    const cols = [
      { label: 'Component', x: PAGE.left, w: 170 },
      { label: 'Value', x: 228, w: 70 },
      { label: 'Unit', x: 302, w: 70 },
      { label: 'Reference', x: 376, w: 120 },
      { label: 'Flag', x: 500, w: 45 },
    ];

    const headerY = doc.y;
    doc.rect(PAGE.left, headerY - 2, PAGE.width, 16).fill('#0e7490');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
    cols.forEach((c) => {
      doc.text(c.label, c.x + 2, headerY + 2, { width: c.w - 2, align: 'left' });
    });
    let y = headerY + 18;

    normalized.components.forEach((c, idx) => {
      if (y > 720) {
        doc.addPage();
        resetX(doc);
        y = 48;
        doc.rect(PAGE.left, y - 2, PAGE.width, 16).fill('#0e7490');
        doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
        cols.forEach((col) => {
          doc.text(col.label, col.x + 2, y + 2, { width: col.w - 2, align: 'left' });
        });
        y += 18;
      }
      if (idx % 2 === 1) {
        doc.rect(PAGE.left, y - 1, PAGE.width, 18).fill('#f8fafc');
      }
      const flag = c.flag || flagForValue(c.value, c);
      const flagColor = flag === 'H' || flag === 'L' ? '#dc2626' : '#059669';
      const values = [
        c.name || c.code,
        c.value != null && c.value !== '' ? String(c.value) : '—',
        c.unit || '',
        rangeLabel(c),
        flag === 'N' ? 'N' : flag || '',
      ];
      cols.forEach((col, i) => {
        doc
          .font(i === 1 || i === 4 ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(9)
          .fillColor(i === 4 ? flagColor : '#0f172a')
          .text(values[i], col.x + 2, y + 2, { width: col.w - 2, align: 'left' });
      });
      y += 18;
    });
    doc.y = y + 4;
    resetX(doc);
  } else {
    resetX(doc);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Result', PAGE.left, doc.y, {
      width: PAGE.width,
    });
    resetX(doc);
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#334155')
      .text(normalized.value || '—', PAGE.left, doc.y, { width: PAGE.width, align: 'left' });
    resetX(doc);
  }

  if (normalized.remarks) {
    doc.moveDown(0.6);
    resetX(doc);
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Remarks', PAGE.left, doc.y, {
      width: PAGE.width,
    });
    resetX(doc);
    doc
      .font('Helvetica')
      .fontSize(10)
      .fillColor('#334155')
      .text(normalized.remarks, PAGE.left, doc.y, { width: PAGE.width, align: 'left' });
    resetX(doc);
  }

  doc.moveDown(1.4);
  hr(doc, '#e2e8f0', 1);
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#94a3b8')
    .text(
      'Computer-generated laboratory report. Flags: N = Normal, H = High, L = Low. Correlate clinically.',
      PAGE.left,
      doc.y,
      { width: PAGE.width, align: 'center' }
    );

  doc.moveDown(1.2);
  resetX(doc);
  const sigX = 340;
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#0f172a')
    .text('______________________________', sigX, doc.y, { width: 200, align: 'center' });
  doc.text('Lab Technologist / Pathologist', sigX, doc.y, { width: 200, align: 'center' });
  if (r.resulted_by_name) {
    doc.fontSize(9).fillColor('#475569').text(r.resulted_by_name, sigX, doc.y, {
      width: 200,
      align: 'center',
    });
  }

  doc.end();
  const buffer = await done;
  return { buffer, uhid: r.uhid, test_code: r.test_code };
}

module.exports = { buildLabReportPdf };
