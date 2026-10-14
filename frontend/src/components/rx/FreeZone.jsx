import React from 'react';

/**
 * Free-placement area: a fixed-height box at the top of page 1 where single fields are
 * positioned absolutely (x / y / width in mm), like text boxes in a Word document.
 * Variable-length content (medicines, advice) keeps flowing below the box.
 */

function fmtDate(d) {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Every field that can be placed freely. [key, default label, group, getter] */
export const FREE_FIELDS = [
  ['patient.name', 'Name', 'Patient', (d) => d.patient?.name],
  ['patient.age', 'Age', 'Patient', (d) => d.patient?.age],
  ['patient.gender', 'Gender', 'Patient', (d) => d.patient?.gender],
  ['patient.age_gender', 'Age / Sex', 'Patient', (d) => [d.patient?.age, d.patient?.gender].filter(Boolean).join(' / ')],
  ['patient.uhid', 'UHID', 'Patient', (d) => d.patient?.uhid],
  ['patient.phone', 'Phone', 'Patient', (d) => d.patient?.phone],
  ['patient.care_of', 'C/O', 'Patient', (d) => d.patient?.care_of],
  ['patient.address', 'Address', 'Patient', (d) => d.patient?.address],
  ['patient.abha', 'ABHA', 'Patient', (d) => d.patient?.abha],
  ['patient.photo', 'Patient photo', 'Patient', null],
  ['visit.no', 'OP Visit No.', 'Visit', (d) => d.encounter?.visit_no],
  ['visit.date', 'Date', 'Visit', (d) => fmtDate(d.encounter?.date || d.rx?.signed_at)],
  ['visit.department', 'Department', 'Visit', (d) => d.encounter?.department],
  ['visit.doctor', 'Consultant', 'Visit', (d) => d.doctor?.name],
  ['visit.rx_no', 'Rx No.', 'Visit', (d) => d.rx?.rx_no],
  ['visit.follow_up', 'Follow-up', 'Visit', (d) => fmtDate(d.follow_up_at)],
  ['vitals.weight', 'WT', 'Vitals', (d) => d.vitals?.weight],
  ['vitals.bp', 'BP', 'Vitals', (d) => d.vitals?.bp],
  ['vitals.pulse', 'PR', 'Vitals', (d) => d.vitals?.pulse],
  ['vitals.spo2', 'SpO2', 'Vitals', (d) => d.vitals?.spo2],
  ['vitals.temp', 'Temp', 'Vitals', (d) => d.vitals?.temp],
  ['vitals.lmp', 'LMP Date', 'Vitals', (d) => fmtDate(d.vitals?.lmp)],
  ['exam.pallor', 'Pallor', 'General exam', (d) => d.case_sheet?.pallor],
  ['exam.edema', 'Edema', 'General exam', (d) => d.case_sheet?.edema],
  ['exam.icterus', 'Icterus', 'General exam', (d) => d.case_sheet?.icterus],
  ['exam.cyanosis', 'Cyanosis', 'General exam', (d) => d.case_sheet?.cyanosis],
  ['exam.clubbing', 'Clubbing', 'General exam', (d) => d.case_sheet?.clubbing],
  ['exam.tongue', 'Tongue', 'General exam', (d) => d.case_sheet?.tongue],
  ['sys.pa', 'P/A', 'Systemic exam', (d) => d.case_sheet?.pa],
  ['sys.cns', 'CNS', 'Systemic exam', (d) => d.case_sheet?.cns],
  ['sys.cvs', 'CVS', 'Systemic exam', (d) => d.case_sheet?.cvs],
  ['sys.chest', 'Chest', 'Systemic exam', (d) => d.case_sheet?.chest],
  ['sys.local', 'Local examination', 'Systemic exam', (d) => d.case_sheet?.local],
  ['hx.complaints', 'Chief complaint', 'History', (d) => (d.complaints || []).join(', ')],
  ['hx.pmh', 'Past medical history', 'History', (d) => d.case_sheet?.pmh],
  ['hx.past_medication', 'Past medication', 'History', (d) => d.case_sheet?.past_medication],
  ['hx.family_history', 'Family history', 'History', (d) => d.case_sheet?.family_history],
  ['hx.allergies', 'Allergies', 'History', (d) => (d.allergies || []).map((a) => a.allergen).join(', ') || 'NKDA'],
  ['dx.diagnosis', 'Diagnosis', 'Diagnosis', (d) => (d.diagnoses || []).map((x) => x.label).join('; ')],
  ['text', 'Custom text', 'Other', null],
];
export const FREE_FIELD_MAP = Object.fromEntries(FREE_FIELDS.map((f) => [f[0], f]));

/** Section → free fields it contains (used by "Place this section's fields freely"). */
export const SECTION_FREE_FIELDS = {
  patient_details: {
    name: 'patient.name', age: 'patient.age', gender: 'patient.gender', op_visit_no: 'visit.no', photo: 'patient.photo', uhid: 'patient.uhid',
    date: 'visit.date', phone: 'patient.phone', care_of: 'patient.care_of', address: 'patient.address', abha: 'patient.abha',
    department: 'visit.department', doctor: 'visit.doctor', rx_no: 'visit.rx_no',
  },
  vitals: { weight: 'vitals.weight', bp: 'vitals.bp', pulse: 'vitals.pulse', spo2: 'vitals.spo2', temp: 'vitals.temp', lmp: 'vitals.lmp' },
  general_exam: { pallor: 'exam.pallor', edema: 'exam.edema', icterus: 'exam.icterus', cyanosis: 'exam.cyanosis', clubbing: 'exam.clubbing', tongue: 'exam.tongue' },
  systemic_exam: { pa: 'sys.pa', cns: 'sys.cns', cvs: 'sys.cvs', chest: 'sys.chest', local: 'sys.local' },
  chief_complaint: { _: 'hx.complaints' },
  pmh: { _: 'hx.pmh' },
  past_medication: { _: 'hx.past_medication' },
  family_history: { _: 'hx.family_history' },
  allergies: { _: 'hx.allergies' },
  diagnosis: { _: 'dx.diagnosis' },
  follow_up: { _: 'visit.follow_up' },
};

export const FREE_CSS = `
.rxd-free { position: relative; margin-bottom: var(--rxd-sec-gap); }
.rxd-fi { position: absolute; line-height: 1.25; overflow-wrap: anywhere; }
.rxd-fi.lbl-above .rxd-fi-l { display: block; }
.rxd-fi-l { font-weight: 700; margin-right: var(--rxd-label-gap); color: #222; }
.rxd.upper .rxd-fi-l { text-transform: uppercase; font-size: 0.86em; letter-spacing: 0.02em; }
.rxd-fi-photo { border: 0.25mm solid #999; display: flex; align-items: center; justify-content: center; font-size: 0.75em; color: #777; overflow: hidden; }
.rxd-fi-photo img { width: 100%; height: 100%; object-fit: cover; }
.rxd-fi .rxd-blank-line { display: inline-block; min-width: 20mm; vertical-align: bottom; }
.rxd-editing .rxd-free { outline: 0.3mm dashed #94a3b8; background-image: linear-gradient(rgba(148,163,184,.18) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,.18) 1px, transparent 1px); background-size: 5mm 5mm; cursor: default; }
.rxd-editing .rxd-free.sel { outline: 0.4mm solid #0d9488; }
.rxd-editing .rxd-fi { cursor: move; outline: 0.25mm dashed rgba(13,148,136,.45); user-select: none; }
.rxd-editing .rxd-fi:hover { background: rgba(13,148,136,.08); }
.rxd-editing .rxd-fi.sel { outline: 0.45mm solid #0d9488; background: rgba(13,148,136,.1); z-index: 5; }
.rxd-fi-rs { position: absolute; top: 0; bottom: 0; right: -1mm; width: 2mm; cursor: ew-resize; display: none; }
.rxd-fi-rs.v { top: auto; left: 0; right: 0; bottom: -1mm; height: 2mm; width: auto; cursor: ns-resize; }
.rxd-editing .rxd-fi.sel .rxd-fi-rs { display: block; background: rgba(13,148,136,.5); }
.rxd-free-rs { position: absolute; left: 0; right: 0; bottom: -1.2mm; height: 2.4mm; cursor: ns-resize; display: none; }
.rxd-editing .rxd-free .rxd-free-rs { display: block; }
.rxd-editing .rxd-free-rs::after { content: ''; position: absolute; left: 45%; right: 45%; top: 0.8mm; height: 0.8mm; border-radius: 0.4mm; background: #0d9488; }
.rxd-free-tag { position: absolute; top: -3.6mm; right: 0; font: 600 2.6mm/3mm sans-serif; color: #fff; background: #64748b; padding: 0 1mm; border-radius: 0.6mm; pointer-events: none; display: none; }
.rxd-editing .rxd-free .rxd-free-tag { display: block; }
`;

const snap = (v, step) => Math.round(v / step) * step;

/** Track a mouse drag in mm (works inside the scaled preview). */
function dragMm(e, el, mmWidth, onMove, onEnd) {
  const r = el.getBoundingClientRect();
  const mmPerPx = mmWidth / r.width;
  const sx = e.clientX;
  const sy = e.clientY;
  const move = (ev) => onMove((ev.clientX - sx) * mmPerPx, (ev.clientY - sy) * mmPerPx, ev);
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    const swallow = (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 300);
    onEnd?.();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

export function FreeZone({ zone, d, blank, widthMm, edit }) {
  const items = zone.items || [];
  const sel = edit?.selected || '';
  return (
    <div
      className={`rxd-free${sel === 'free_zone' ? ' sel' : ''}`}
      style={{ height: `${zone.height_mm}mm` }}
      onClick={edit ? (e) => { e.stopPropagation(); edit.select('free_zone'); } : undefined}
    >
      {edit ? <span className="rxd-free-tag">Free-placement area · {zone.height_mm} mm</span> : null}
      {items.map((it) => {
        const f = FREE_FIELD_MAP[it.field];
        if (!f) return null;
        const label = it.label ?? f[1];
        const isSel = sel === `free:${it.id}`;
        const style = {
          left: `${it.x_mm}mm`,
          top: `${it.y_mm}mm`,
          width: `${it.w_mm}mm`,
          fontSize: it.font_pt ? `${it.font_pt}pt` : undefined,
          fontWeight: it.bold ? 700 : undefined,
          textAlign: it.align || undefined,
          color: it.color || undefined,
          minHeight: it.h_mm && it.field !== 'patient.photo' ? `${it.h_mm}mm` : undefined,
        };
        let content;
        if (it.field === 'patient.photo') {
          content = (
            <div className="rxd-fi-photo" style={{ height: `${it.h_mm || 26}mm` }}>
              {!blank && d.patient?.photo ? <img src={d.patient.photo} alt="" /> : label}
            </div>
          );
        } else if (it.field === 'text') {
          content = <span>{it.text || 'Text'}</span>;
        } else {
          const v = f[3] ? f[3](d) : '';
          content = (
            <>
              {it.show_label !== false && label ? <span className="rxd-fi-l">{label}:</span> : null}
              {blank ? <span className="rxd-blank-line" /> : <span className="rxd-val">{v || ''}</span>}
            </>
          );
        }
        return (
          <div
            key={it.id}
            className={`rxd-fi${isSel ? ' sel' : ''}${it.label_above ? ' lbl-above' : ''}`}
            style={style}
            onClick={edit ? (e) => { e.stopPropagation(); edit.select(`free:${it.id}`); } : undefined}
            onMouseDown={
              edit
                ? (e) => {
                    if (e.button !== 0 || e.target.classList.contains('rxd-fi-rs')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    edit.select(`free:${it.id}`);
                    const zoneEl = e.currentTarget.parentElement;
                    const x0 = it.x_mm;
                    const y0 = it.y_mm;
                    dragMm(e, zoneEl, widthMm, (dx, dy, ev) => {
                      const step = ev.altKey ? 0.1 : 0.5;
                      edit.patchFree(it.id, {
                        x_mm: Math.max(0, Math.min(widthMm - 5, snap(x0 + dx, step))),
                        y_mm: Math.max(0, Math.min(zone.height_mm - 2, snap(y0 + dy, step))),
                      }, { coalesce: true });
                    });
                  }
                : undefined
            }
          >
            {content}
            {edit ? (
              <>
                <span
                  className="rxd-fi-rs"
                  title="Drag to change width"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const zoneEl = e.currentTarget.closest('.rxd-free');
                    const w0 = it.w_mm;
                    dragMm(e, zoneEl, widthMm, (dx) => {
                      edit.patchFree(it.id, { w_mm: Math.max(8, Math.min(widthMm - it.x_mm, snap(w0 + dx, 0.5))) }, { coalesce: true });
                    });
                  }}
                />
                {true ? (
                  <span
                    className="rxd-fi-rs v"
                    title="Drag to change height"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const zoneEl = e.currentTarget.closest('.rxd-free');
                      const h0 = it.h_mm || (it.field === 'patient.photo' ? 26 : e.currentTarget.parentElement.getBoundingClientRect().height * (widthMm / zoneEl.getBoundingClientRect().width));
                      dragMm(e, zoneEl, widthMm, (dx, dy) => {
                        edit.patchFree(it.id, { h_mm: Math.max(3, snap(h0 + dy, 0.5)) }, { coalesce: true });
                      });
                    }}
                  />
                ) : null}
              </>
            ) : null}
          </div>
        );
      })}
      {edit ? (
        <span
          className="rxd-free-rs"
          title="Drag to change the height of the free area"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const zoneEl = e.currentTarget.parentElement;
            const h0 = zone.height_mm;
            dragMm(e, zoneEl, widthMm, (dx, dy) => edit.patchZone({ height_mm: Math.max(10, Math.min(250, snap(h0 + dy, 0.5))) }, { coalesce: true }));
          }}
        />
      ) : null}
    </div>
  );
}

let seq = 0;
export const freeId = () => `f${Date.now().toString(36)}${(seq += 1).toString(36)}`;

/**
 * Lay out a section's fields as free items, starting below existing items, in a grid that
 * approximates how the section looked (so converting doesn't scramble the page).
 */
export function itemsFromSection(sec, zone, widthMm) {
  const map = SECTION_FREE_FIELDS[sec.key];
  if (!map) return { items: [], height: 0 };
  const keys = Object.keys(map).filter((k) => k === '_' || sec.fields?.[k] !== false);
  const startY = (zone.items || []).reduce((m, it) => Math.max(m, it.y_mm + (it.h_mm || 5) + 1), 0);
  const single = keys.length === 1;
  const cols = single ? 1 : Math.max(1, sec.cols || (sec.key === 'patient_details' ? 4 : sec.key === 'systemic_exam' ? 1 : 6));
  const photoW = 22;
  const hasPhoto = keys.includes('photo');
  const gridW = widthMm - (hasPhoto ? photoW + 4 : 0);
  const cellW = gridW / cols;
  const rowH = 6;
  const items = [];
  let i = 0;
  for (const k of keys) {
    const field = map[k];
    if (k === 'photo') {
      items.push({ id: freeId(), field, x_mm: +(widthMm - photoW).toFixed(1), y_mm: startY, w_mm: photoW, h_mm: 26 });
      continue;
    }
    const r = Math.floor(i / cols);
    const c = i % cols;
    const wide = k === 'address' || single;
    items.push({
      id: freeId(),
      field,
      label: single ? sec.label : sec.field_labels?.[k],
      x_mm: +(c * cellW).toFixed(1),
      y_mm: +(startY + r * rowH).toFixed(1),
      w_mm: +(wide ? Math.min(gridW, cellW * 2) : cellW - 2).toFixed(1),
    });
    i += wide && !single ? 2 : 1;
  }
  const rows = Math.ceil(i / cols);
  const height = Math.max(rows * rowH, hasPhoto ? 28 : 0) + startY;
  return { items, height };
}
