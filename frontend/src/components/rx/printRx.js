import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import QRCode from 'qrcode';
import { RxDocument, RXD_CSS, fontLinks, FREQ_HI, TIMING_LABEL } from './RxDocument';

export function pageSize(cfg) {
  const w = cfg.page.orientation === 'landscape' ? cfg.page.height_mm : cfg.page.width_mm;
  const h = cfg.page.orientation === 'landscape' ? cfg.page.width_mm : cfg.page.height_mm;
  return { w, h };
}

export function verifyUrl(data) {
  if (!data?.rx?.verify_token || data.sample) return null;
  return `${window.location.origin}/rx/verify/${data.rx.id}/${data.rx.verify_token}`;
}

export async function qrFor(data) {
  const url = verifyUrl(data);
  if (!url) return data?.sample ? QRCode.toDataURL('https://indhms.indiansoftwareservices.com', { margin: 0, width: 160 }) : null;
  return QRCode.toDataURL(url, { margin: 0, width: 160 });
}

function printHtml({ body, w, h, font, title }) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title || 'Prescription'}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${fontLinks(font)}">
<style>
@page { size: ${w}mm ${h}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
${RXD_CSS}
</style></head><body>${body}</body></html>`;
}

/** Render HTML into a hidden iframe and open the browser print dialog. */
export function printInIframe(html) {
  return new Promise((resolve) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    doc.open();
    doc.write(html);
    doc.close();
    const go = async () => {
      try {
        await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 2500))]);
        await Promise.all(
          [...doc.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; })))
        );
      } catch {
        /* print anyway */
      }
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      setTimeout(() => {
        iframe.remove();
        resolve();
      }, 1500);
    };
    if (doc.readyState === 'complete') go();
    else iframe.onload = go;
  });
}

/**
 * @param {object} data print-data
 * @param {object} [opts]
 * @param {'print'|'digital'} [opts.channel]  print = on letterhead stock, digital = PDF / screen copy
 * @param {object} [opts.config] override layout config (designer)
 * @param {'FILLED'|'BLANK'} [opts.style]
 */
export async function printPrescription(data, opts = {}) {
  const cfg = opts.config || data.layout?.config;
  const { w, h } = pageSize(cfg);
  const qr = await qrFor(data);
  const body = renderToStaticMarkup(
    React.createElement(RxDocument, {
      data,
      config: cfg,
      channel: opts.channel || 'print',
      forPrint: true,
      qr,
      styleOverride: opts.style,
      letterhead: opts.letterhead,
    })
  );
  const title = data.rx?.rx_no ? `${data.rx.rx_no} - ${data.patient?.name || ''}` : 'Prescription';
  await printInIframe(printHtml({ body, w, h, font: cfg.typography.font, title }));
}

/** Printer calibration: mm grid + margin lines so staff can match pre-printed stationery. */
export async function printCalibration(cfg) {
  const { w, h } = pageSize(cfg);
  const m = cfg.margins_mm;
  const o = cfg.offset_mm;
  const lines = [];
  for (let x = 10; x < w; x += 10) lines.push(`<div style="position:absolute;left:${x}mm;top:0;height:${h}mm;border-left:0.1mm solid #ddd"></div><div style="position:absolute;left:${x + 0.5}mm;top:1mm;font-size:6pt;color:#999">${x}</div>`);
  for (let y = 10; y < h; y += 10) lines.push(`<div style="position:absolute;top:${y}mm;left:0;width:${w}mm;border-top:0.1mm solid #ddd"></div><div style="position:absolute;top:${y + 0.5}mm;left:1mm;font-size:6pt;color:#999">${y}</div>`);
  const body = `<div style="position:relative;width:${w}mm;height:${h}mm;overflow:hidden;font-family:sans-serif;transform:translate(${o.x}mm,${o.y}mm)">
${lines.join('')}
<div style="position:absolute;left:0;top:0;width:${w}mm;height:${m.top}mm;background:rgba(220,38,38,0.08);border-bottom:0.4mm dashed #dc2626"></div>
<div style="position:absolute;left:0;bottom:0;width:${w}mm;height:${m.bottom}mm;background:rgba(220,38,38,0.08);border-top:0.4mm dashed #dc2626"></div>
<div style="position:absolute;left:${m.left}mm;top:0;height:${h}mm;border-left:0.4mm dashed #2563eb"></div>
<div style="position:absolute;right:${m.right}mm;top:0;height:${h}mm;border-left:0.4mm dashed #2563eb"></div>
<div style="position:absolute;left:${m.left + 4}mm;top:${m.top + 4}mm;font-size:10pt;color:#111;line-height:1.5">
<b>IndHMS printer calibration — ${cfg.page.size} ${cfg.page.orientation}</b><br>
Top gap ${m.top} mm (red, top) · Bottom gap ${m.bottom} mm (red, bottom)<br>
Left ${m.left} mm · Right ${m.right} mm (blue) · Offset X ${o.x} mm, Y ${o.y} mm<br>
Print this on your letterhead. The prescription is printed only inside the white area.<br>
If the red bands overlap the printed header/footer, increase the gap. If everything is shifted, adjust the offset.<br>
<i>In the print dialog set Scale = 100% (Actual size), Margins = None.</i></div></div>`;
  await printInIframe(printHtml({ body, w, h, font: 'Inter', title: 'Calibration' }));
}

/** Plain-text summary for WhatsApp / SMS sharing. */
export function shareText(data) {
  const lines = [];
  lines.push(`*${data.hospital?.name || 'Prescription'}*`);
  if (data.doctor?.name) lines.push(`${data.doctor.name}${data.doctor.qualifications ? `, ${data.doctor.qualifications}` : ''}`);
  lines.push(`Rx ${data.rx?.rx_no || ''} · ${new Date(data.rx?.signed_at || Date.now()).toLocaleDateString('en-IN')}`);
  lines.push(`Patient: ${data.patient?.name || ''} (${data.patient?.uhid || ''})`);
  if (data.diagnoses?.length) lines.push(`Diagnosis: ${data.diagnoses.map((x) => x.label).join(', ')}`);
  lines.push('');
  lines.push('*Medicines*');
  (data.items || []).forEach((it, i) => {
    const parts = [it.dose, it.frequency, TIMING_LABEL[it.timing], it.duration_text || (it.duration_days ? `${it.duration_days} days` : '')].filter(Boolean);
    lines.push(`${i + 1}. ${it.drug_name} — ${parts.join(', ')}`);
    if (it.instructions) lines.push(`   ${it.instructions}`);
    if (it.instructions_local) lines.push(`   ${it.instructions_local}`);
    else if (data.rx?.language === 'hi' && FREQ_HI[it.frequency]) lines.push(`   ${FREQ_HI[it.frequency]}`);
  });
  if (data.care_advice) lines.push('', '*Advice*', data.care_advice);
  if (data.diet_instructions) lines.push('', '*Diet*', data.diet_instructions);
  if (data.follow_up_at) lines.push('', `Follow-up: ${new Date(data.follow_up_at).toLocaleDateString('en-IN')}`);
  const v = verifyUrl(data);
  if (v) lines.push('', `Verify: ${v}`);
  return lines.join('\n');
}

export function openWhatsApp(data) {
  const phone = String(data.patient?.phone || '').replace(/\D/g, '');
  const num = phone.length === 10 ? `91${phone}` : phone;
  const url = `https://wa.me/${num}?text=${encodeURIComponent(shareText(data))}`;
  window.open(url, '_blank', 'noopener');
}
