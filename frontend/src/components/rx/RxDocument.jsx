import React, { createContext, useContext } from 'react';
import { FreeZone, FREE_CSS } from './FreeZone';

/** Designer edit mode (click to select, double-click labels to rename, drag to move/resize). */
const EditCtx = createContext(null);

/**
 * Prescription renderer — the ONLY renderer. Designer preview and real print both use it,
 * so what the admin sees is exactly what prints.
 *
 * Page geometry: @page margin is 0; top/bottom gaps are <thead>/<tfoot> spacers that the
 * browser repeats on every printed page, so pre-printed letterhead space is kept on page 2+ too.
 */

export const FREQ_LABEL = {
  OD: '1-0-0', BD: '1-0-1', TDS: '1-1-1', QID: '1-1-1-1', HS: '0-0-1',
  SOS: 'SOS', STAT: 'Stat', Weekly: 'Weekly', 'Alternate day': 'Alt. day', '5 times': '5×/day',
};
export const FREQ_HI = {
  OD: 'दिन में एक बार', BD: 'दिन में दो बार', TDS: 'दिन में तीन बार', QID: 'दिन में चार बार', HS: 'रात को सोते समय',
  SOS: 'ज़रूरत पड़ने पर', STAT: 'तुरंत', Weekly: 'सप्ताह में एक बार',
};
export const TIMING_LABEL = { AF: 'After food', BF: 'Before food', EMPTY: 'Empty stomach', WITH: 'With food', BED: 'At bedtime', ANY: 'Any time' };

const FONT_STACK = {
  Inter: "'Inter', 'Noto Sans Devanagari', sans-serif",
  'Noto Sans': "'Noto Sans', 'Noto Sans Devanagari', sans-serif",
  Roboto: "'Roboto', 'Noto Sans Devanagari', sans-serif",
  Lato: "'Lato', 'Noto Sans Devanagari', sans-serif",
  'Source Sans 3': "'Source Sans 3', 'Noto Sans Devanagari', sans-serif",
  Merriweather: "'Merriweather', 'Noto Serif Devanagari', serif",
  'Noto Serif': "'Noto Serif', 'Noto Serif Devanagari', serif",
  'Times New Roman': "'Times New Roman', 'Noto Serif Devanagari', serif",
};

export function fontLinks(font) {
  const fam = {
    Inter: 'Inter:wght@400;600;700',
    'Noto Sans': 'Noto+Sans:wght@400;600;700',
    Roboto: 'Roboto:wght@400;500;700',
    Lato: 'Lato:wght@400;700',
    'Source Sans 3': 'Source+Sans+3:wght@400;600;700',
    Merriweather: 'Merriweather:wght@400;700',
    'Noto Serif': 'Noto+Serif:wght@400;700',
  }[font];
  const families = [fam, 'Noto+Sans+Devanagari:wght@400;600', 'Noto+Serif+Devanagari:wght@400;600'].filter(Boolean);
  return `https://fonts.googleapis.com/css2?${families.map((f) => `family=${f}`).join('&')}&display=swap`;
}

export const RXD_CSS = `
.rxd { position: relative; color: #111; font-size: var(--rxd-base); line-height: var(--rxd-lh); font-family: var(--rxd-font); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.rxd * { box-sizing: border-box; }
.rxd-letterhead { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: fill; z-index: 0; pointer-events: none; }
.rxd-print .rxd-letterhead { position: fixed; width: var(--rxd-page-w); height: var(--rxd-page-h); }
.rxd-watermark { position: absolute; top: 45%; left: 50%; transform: translate(-50%, -50%) rotate(-30deg); font-size: 48pt; font-weight: 700; color: rgba(200, 0, 0, 0.08); white-space: nowrap; z-index: 0; pointer-events: none; }
.rxd-print .rxd-watermark { position: fixed; }
.rxd-frame { position: relative; z-index: 1; width: 100%; border-collapse: collapse; }
.rxd-frame > thead > tr > td, .rxd-frame > tfoot > tr > td { padding: 0; }
.rxd-body { vertical-align: top; }
.rxd-hdr { display: flex; justify-content: space-between; gap: 6mm; align-items: flex-start; }
.rxd-hdr.center { flex-direction: column; align-items: center; text-align: center; }
.rxd-hdr-hosp { display: flex; gap: 3mm; align-items: center; }
.rxd-hdr-hosp img { max-height: 16mm; max-width: 30mm; object-fit: contain; }
.rxd-hosp-name { font-size: 1.55em; font-weight: 700; color: var(--rxd-accent); line-height: 1.15; }
.rxd-hosp-sub { font-size: 0.85em; color: #444; }
.rxd-doc { text-align: right; }
.rxd-hdr.center .rxd-doc { text-align: center; }
.rxd-doc-name { font-weight: 700; font-size: 1.2em; }
.rxd-doc-sub { font-size: 0.85em; color: #444; }
.rxd-title { text-align: center; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--rxd-accent); margin: 1.5mm 0 0; font-size: 1.05em; }
.rxd-rule { border: 0; border-top: 0.5mm solid var(--rxd-accent); margin: 2mm 0 2.5mm; }
.rxd-rule-thin { border: 0; border-top: 0.25mm solid #999; margin: 2mm 0; }
.rxd-group { font-weight: 700; color: var(--rxd-head); text-transform: uppercase; letter-spacing: 0.04em; font-size: 0.95em; margin: 3mm 0 1.2mm; }
.rxd-sec { margin: 0 0 var(--rxd-sec-gap); break-inside: avoid; page-break-inside: avoid; }
.rxd-sec.rx-sec { break-inside: auto; page-break-inside: auto; }
.rxd-label { font-weight: 700; color: #222; }
.rxd.upper .rxd-label { text-transform: uppercase; font-size: 0.86em; letter-spacing: 0.02em; }
.rxd-val { white-space: pre-wrap; }
.rxd-inline { display: flex; gap: var(--rxd-label-gap); }
.rxd-inline .rxd-label { white-space: nowrap; }
.rxd-blank-line { border-bottom: 0.2mm dotted #999; min-height: 5mm; flex: 1; }
.rxd-grid { display: grid; gap: var(--rxd-fy) var(--rxd-fx); }
.rxd-pd { display: flex; gap: var(--rxd-fx); }
.rxd-pd .rxd-grid { flex: 1; }
.rxd-photo { width: 22mm; height: 26mm; border: 0.25mm solid #999; display: flex; align-items: center; justify-content: center; font-size: 0.75em; color: #777; overflow: hidden; flex-shrink: 0; }
.rxd-photo img { width: 100%; height: 100%; object-fit: cover; }
.rxd-sec.rxd-fgrid { display: grid; gap: var(--rxd-fy) var(--rxd-fx); }
.rxd-kv { display: flex; gap: var(--rxd-label-gap); min-width: 0; }
.rxd-kv > .rxd-label, .rxd-inline > .rxd-label { white-space: nowrap; flex-shrink: 0; }
.rxd-kv .rxd-val { overflow-wrap: anywhere; }
.rxd-row { display: flex; gap: var(--rxd-col-gap); align-items: flex-start; }
.rxd-row > .rxd-cell { min-width: 0; }
.rxd-allergy { color: #b00020; font-weight: 600; }
.rxd-sym { font-size: 1.9em; font-weight: 700; font-family: 'Times New Roman', serif; color: var(--rxd-accent); line-height: 1; margin: 1mm 0; }
.rxd-tbl { width: 100%; border-collapse: collapse; font-size: 0.95em; }
.rxd-tbl th { text-align: left; font-weight: 700; border-bottom: 0.3mm solid #333; padding: 1mm 1.2mm; font-size: 0.88em; }
.rxd-tbl td { border-bottom: 0.2mm solid #ddd; padding: 1.2mm; vertical-align: top; }
.rxd-tbl tr { break-inside: avoid; page-break-inside: avoid; }
.rxd-gen { font-weight: 700; text-transform: uppercase; }
.rxd-brand { font-size: 0.85em; color: #444; }
.rxd-local { font-size: 0.92em; color: #333; margin-top: 0.5mm; font-family: 'Noto Sans Devanagari', var(--rxd-font); }
.rxd-list li { margin-bottom: 1.6mm; break-inside: avoid; }
.rxd-list { padding-left: 5mm; margin: 0; }
.rxd-sig { display: flex; justify-content: space-between; align-items: flex-end; margin-top: calc(var(--rxd-sec-gap) + 1.5mm); gap: 6mm; break-inside: avoid; page-break-inside: avoid; }
.rxd-sig-box { text-align: center; min-width: 50mm; }
.rxd-sig-box img { max-height: 16mm; max-width: 50mm; object-fit: contain; }
.rxd-sig-line { border-top: 0.25mm solid #333; margin-top: 1mm; padding-top: 1mm; font-size: 0.85em; }
.rxd-qr { display: flex; align-items: center; gap: 2mm; font-size: 0.75em; color: #555; }
.rxd-qr img { width: 18mm; height: 18mm; }
.rxd-footer { margin-top: 3mm; text-align: center; font-size: 0.8em; color: #555; white-space: pre-wrap; }
.rxd-gen-by { margin-top: 1mm; text-align: center; font-size: 0.7em; color: #888; }
.rxd-blk { position: relative; }
.rxd-blk .rxd-label { color: var(--blk-label, #222); }
.rxd-blk.lbl-normal .rxd-label { font-weight: 400; }
.rxd-blk.val-bold .rxd-val { font-weight: 700; }
.rxd-blk.boxed { border: 0.25mm solid #999; border-radius: 1mm; padding: 1.2mm 1.6mm; margin-bottom: var(--rxd-sec-gap); }
.rxd-blk.boxed > .rxd-sec:last-child { margin-bottom: 0; }
/* ---- designer-only edit affordances (never in print) ---- */
.rxd-editing .rxd-blk { cursor: pointer; outline: 1px dashed transparent; outline-offset: 0.6mm; }
.rxd-editing .rxd-blk:hover { outline-color: rgba(13, 148, 136, 0.55); }
.rxd-editing .rxd-blk.sel { outline: 0.5mm solid #0d9488; background: rgba(13, 148, 136, 0.05); }
.rxd-editing .rxd-blk.drag-src { opacity: 0.35; }
.rxd-editing [data-editable] { cursor: text; border-radius: 0.5mm; }
.rxd-editing [data-editable]:hover { background: rgba(250, 204, 21, 0.35); }
.rxd-editing [contenteditable='true'] { outline: 0.4mm solid #f59e0b; background: #fffbeb; cursor: text; }
.rxd-drop { position: absolute; background: #0d9488; z-index: 20; pointer-events: none; border-radius: 0.5mm; }
.rxd-drop.before { left: 0; right: 0; top: -0.9mm; height: 0.7mm; }
.rxd-drop.after { left: 0; right: 0; bottom: -0.9mm; height: 0.7mm; }
.rxd-drop.left { top: 0; bottom: 0; left: -1mm; width: 0.7mm; }
.rxd-drop.right { top: 0; bottom: 0; right: -1mm; width: 0.7mm; }
.rxd-resize { position: absolute; top: 0; bottom: 0; right: -1.2mm; width: 2.2mm; cursor: ew-resize; z-index: 15; display: none; }
.rxd-resize::after { content: ''; position: absolute; top: 30%; bottom: 30%; left: 0.8mm; width: 0.6mm; border-radius: 0.3mm; background: #0d9488; }
.rxd-editing .rxd-blk.sel > .rxd-resize { display: block; }
${FREE_CSS}
.rxd-tag { position: absolute; top: -3.6mm; left: 0; font: 600 2.6mm/3mm sans-serif; color: #fff; background: #0d9488; padding: 0 1mm; border-radius: 0.6mm; z-index: 16; pointer-events: none; white-space: nowrap; }
`;

/** Label text; in edit mode double-click to rename in place (Enter / click away saves, Esc cancels). */
function Lbl({ text, onCommit, className = 'rxd-label', suffix = '', as: Tag = 'span' }) {
  const edit = useContext(EditCtx);
  if (!edit || !onCommit) {
    return <Tag className={className}>{text}{suffix}</Tag>;
  }
  return (
    <Tag
      className={className}
      data-editable="1"
      title="Double-click to rename"
      onDoubleClick={(e) => {
        e.stopPropagation();
        const el = e.currentTarget.querySelector('[data-t]') || e.currentTarget;
        el.contentEditable = 'true';
        el.focus();
        const r = document.createRange();
        r.selectNodeContents(el);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        el.dataset.orig = el.textContent;
      }}
      onKeyDown={(e) => {
        const el = e.target;
        if (e.key === 'Enter') {
          e.preventDefault();
          el.blur();
        } else if (e.key === 'Escape') {
          el.textContent = el.dataset.orig || el.textContent;
          el.blur();
        }
        e.stopPropagation();
      }}
      onBlur={(e) => {
        const el = e.target;
        if (el.contentEditable !== 'true') return;
        el.contentEditable = 'false';
        const t = el.textContent.trim();
        if (t && t !== el.dataset.orig) onCommit(t);
      }}
    >
      <span data-t="1">{text}</span>{suffix}
    </Tag>
  );
}

function useFieldLabel(sec) {
  const edit = useContext(EditCtx);
  return (fk, dflt) => ({
    text: sec.field_labels?.[fk] || dflt,
    onCommit: edit ? (t) => edit.renameField(sec.key, fk, t) : null,
  });
}

function useSecLabel(sec) {
  const edit = useContext(EditCtx);
  return { text: sec.label, onCommit: edit ? (t) => edit.patchSection(sec.key, { label: t }) : null };
}

function fmtDate(d) {
  if (!d) return '';
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return String(d);
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function Val({ blank, children, lines = 1 }) {
  if (blank) return <span className="rxd-blank-line" style={{ minHeight: `${lines * 5}mm` }} />;
  return <span className="rxd-val">{children || '—'}</span>;
}

function KV({ label, value, blank, onCommit }) {
  return (
    <div className="rxd-kv">
      <Lbl text={label} onCommit={onCommit} suffix=":" />
      {blank ? <span className="rxd-blank-line" /> : <span className="rxd-val">{value || ''}</span>}
    </div>
  );
}

function TextSection({ sec, value, blank, fixed }) {
  const lab = useSecLabel(sec);
  const minH = fixed && sec.min_height_mm ? `${sec.min_height_mm}mm` : undefined;
  const short = !String(value || '').includes('\n') && String(value || '').length < 90;
  // In narrow (< ½ width) cells a same-line label would squeeze the text, so "auto" puts it above.
  const inline = sec.label_position === 'inline' || (sec.label_position !== 'above' && !sec._narrow && short && !blank);
  if (inline) {
    return (
      <div className="rxd-sec rxd-inline" style={{ minHeight: minH }}>
        <Lbl {...lab} suffix=":" />
        {blank ? <span className="rxd-blank-line" /> : <span className="rxd-val">{value || ''}</span>}
      </div>
    );
  }
  return (
    <div className="rxd-sec" style={{ minHeight: minH }}>
      <Lbl {...lab} as="div" />
      {blank ? (
        <div style={{ minHeight: minH || '10mm' }}>
          <div className="rxd-blank-line" />
          <div className="rxd-blank-line" />
        </div>
      ) : (
        <div className="rxd-val">{value || ''}</div>
      )}
    </div>
  );
}

const SECTION_WIDTH = { full: 1, three_quarters: 0.75, two_thirds: 2 / 3, half: 0.5, third: 1 / 3, quarter: 0.25 };

const PD_FIELDS = [
  ['name', 'Name', (d) => d.patient?.name],
  ['age', 'Age', (d) => d.patient?.age],
  ['gender', 'Gender', (d) => d.patient?.gender],
  ['op_visit_no', 'OP Visit No.', (d) => d.encounter?.visit_no],
  ['uhid', 'UHID', (d) => d.patient?.uhid],
  ['date', 'Date', (d) => fmtDate(d.encounter?.date || d.rx?.signed_at)],
  ['phone', 'Phone Number', (d) => d.patient?.phone],
  ['care_of', 'C/O', (d) => d.patient?.care_of],
  ['address', 'Address', (d) => d.patient?.address],
  ['abha', 'ABHA', (d) => d.patient?.abha],
  ['department', 'Department', (d) => d.encounter?.department],
  ['doctor', 'Consultant', (d) => d.doctor?.name],
  ['rx_no', 'Rx No.', (d) => d.rx?.rx_no],
];

function freqText(f) {
  if (!f) return '';
  if (/^[\d½.]+(-[\d½.]+){2,3}$/.test(f)) return f;
  return FREQ_LABEL[f] && FREQ_LABEL[f] !== f ? `${f} (${FREQ_LABEL[f]})` : f;
}

function RxItems({ items, cfg, blank, sec }) {
  const fl = useFieldLabel(sec || { key: 'rx' });
  const TH = ({ k, d }) => <th><Lbl {...fl(k, d)} className="" /></th>;
  const t = cfg.rx_table;
  const cols = t.columns;
  if (blank) {
    return (
      <div>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="rxd-blank-line" style={{ minHeight: '7mm' }} />
        ))}
      </div>
    );
  }
  if (!items?.length) return <div className="rxd-val" style={{ color: '#777' }}>—</div>;
  const nameCell = (it) => (
    <>
      {t.generic_first && it.generic ? (
        <>
          <div className="rxd-gen">{[it.generic, it.strength].filter(Boolean).join(' ')}</div>
          <div className="rxd-brand">{it.drug_name}</div>
        </>
      ) : (
        <div className="rxd-gen">{it.drug_name}</div>
      )}
      {t.show_local_language && it.instructions_local ? <div className="rxd-local">{it.instructions_local}</div> : null}
    </>
  );
  if (t.style === 'list') {
    return (
      <ol className="rxd-list">
        {items.map((it, i) => (
          <li key={it.id || i}>
            {nameCell(it)}
            <div>
              {[
                cols.dose && it.dose,
                cols.frequency && freqText(it.frequency),
                cols.timing && TIMING_LABEL[it.timing],
                cols.duration && (it.duration_text || (it.duration_days ? `${it.duration_days} days` : '')),
                cols.quantity && it.quantity && `Qty ${it.quantity}`,
              ]
                .filter(Boolean)
                .join('  ·  ')}
            </div>
            {cols.instructions && it.instructions ? <div className="rxd-brand">{it.instructions}</div> : null}
          </li>
        ))}
      </ol>
    );
  }
  return (
    <table className="rxd-tbl">
      <thead>
        <tr>
          <th style={{ width: '5mm' }}>#</th>
          <TH k="medicine" d="Medicine" />
          {cols.dose && <TH k="dose" d="Dose" />}
          {cols.frequency && <TH k="frequency" d="Frequency" />}
          {cols.timing && <TH k="timing" d="When" />}
          {cols.duration && <TH k="duration" d="Duration" />}
          {cols.quantity && <TH k="quantity" d="Qty" />}
          {cols.instructions && <TH k="instructions" d="Instructions" />}
        </tr>
      </thead>
      <tbody>
        {items.map((it, i) => (
          <tr key={it.id || i}>
            <td>{i + 1}</td>
            <td>{nameCell(it)}</td>
            {cols.dose && <td>{it.dose}</td>}
            {cols.frequency && <td>{freqText(it.frequency)}</td>}
            {cols.timing && <td>{TIMING_LABEL[it.timing] || ''}</td>}
            {cols.duration && <td>{it.duration_text || (it.duration_days ? `${it.duration_days} days` : '')}</td>}
            {cols.quantity && <td>{it.quantity}</td>}
            {cols.instructions && <td>{it.instructions}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function renderSection(sec, d, cfg, blank) {
  return <SectionBody sec={sec} d={d} cfg={cfg} blank={blank} />;
}

function SectionBody({ sec, d, cfg, blank }) {
  const fl = useFieldLabel(sec);
  const lab = useSecLabel(sec);
  // Reserved heights are handwriting space: always on the blank pad, on typed prints only in "fixed" mode.
  const fixed = cfg.section_heights === 'fixed' || blank;
  const cs = d.case_sheet || {};
  const gridCols = (n) => ({ gridTemplateColumns: `repeat(${Math.max(1, n)}, minmax(0, 1fr))` });
  const f = sec.fields || {};
  switch (sec.key) {
    case 'patient_details': {
      const list = PD_FIELDS.filter(([k]) => f[k] !== false);
      return (
        <div className="rxd-sec rxd-pd">
          <div className="rxd-grid" style={gridCols(sec.cols || 4)}>
            {list.map(([k, label, get]) => (
              <div key={k} style={k === 'address' && (sec.cols || 4) > 1 ? { gridColumn: 'span 2' } : undefined}>
                <KV label={fl(k, label).text} onCommit={fl(k, label).onCommit} value={get(d)} blank={blank} />
              </div>
            ))}
          </div>
          {f.photo !== false ? (
            <div className="rxd-photo">{!blank && d.patient?.photo ? <img src={d.patient.photo} alt="" /> : <Lbl {...fl('photo', 'Patient Photo')} className="" />}</div>
          ) : null}
        </div>
      );
    }
    case 'vitals': {
      const all = [['weight', 'WT'], ['bp', 'BP'], ['pulse', 'PR'], ['spo2', 'SpO2'], ['temp', 'Temp'], ['lmp', 'LMP Date']];
      return (
        <div className="rxd-sec rxd-fgrid" style={gridCols(sec.cols || 6)}>
          {all.filter(([k]) => f[k] !== false).map(([k, label]) => (
            <KV key={k} label={fl(k, label).text} onCommit={fl(k, label).onCommit} value={k === 'lmp' ? fmtDate(d.vitals?.lmp) : d.vitals?.[k]} blank={blank} />
          ))}
        </div>
      );
    }
    case 'general_exam': {
      const all = [['pallor', 'Pallor'], ['edema', 'Edema'], ['icterus', 'Icterus'], ['cyanosis', 'Cyanosis'], ['clubbing', 'Clubbing'], ['tongue', 'Tongue']];
      return (
        <div className="rxd-sec rxd-fgrid" style={gridCols(sec.cols || 6)}>
          {all.filter(([k]) => f[k] !== false).map(([k, label]) => (
            <KV key={k} label={fl(k, label).text} onCommit={fl(k, label).onCommit} value={cs[k]} blank={blank} />
          ))}
        </div>
      );
    }
    case 'systemic_exam': {
      const all = [['pa', 'P/A'], ['cns', 'CNS'], ['cvs', 'CVS'], ['chest', 'Chest'], ['local', 'Local Examination Findings']];
      return (
        <div className="rxd-sec rxd-fgrid" style={{ ...gridCols(sec.cols || 1), minHeight: fixed && sec.min_height_mm ? `${sec.min_height_mm}mm` : undefined }}>
          {all.filter(([k]) => f[k] !== false).map(([k, label]) => (
            <div key={k} className="rxd-inline">
              <Lbl {...fl(k, label)} suffix=":" />
              <Val blank={blank}>{cs[k]}</Val>
            </div>
          ))}
        </div>
      );
    }
    case 'allergies':
      if (blank) return <TextSection sec={sec} blank fixed={fixed} />;
      return (
        <div className="rxd-sec rxd-inline">
          <Lbl {...lab} suffix=":" />
          {d.allergies?.length ? (
            <span className="rxd-allergy">{d.allergies.map((a) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ')}</span>
          ) : (
            <span className="rxd-val">No known drug allergies</span>
          )}
        </div>
      );
    case 'chief_complaint':
      return <TextSection sec={sec} value={(d.complaints || []).join(', ')} blank={blank} fixed={fixed} />;
    case 'pmh':
      return <TextSection sec={sec} value={cs.pmh} blank={blank} fixed={fixed} />;
    case 'past_medication':
      return <TextSection sec={sec} value={cs.past_medication} blank={blank} fixed={fixed} />;
    case 'family_history':
      return <TextSection sec={sec} value={cs.family_history} blank={blank} fixed={fixed} />;
    case 'investigations': {
      const v = [cs.investigations_note, (d.investigations || []).length ? `Advised: ${d.investigations.join(', ')}` : '']
        .filter(Boolean)
        .join('\n');
      return <TextSection sec={sec} value={v} blank={blank} fixed={fixed} />;
    }
    case 'diagnosis':
      return (
        <TextSection
          sec={sec}
          value={(d.diagnoses || []).map((x) => (String(x.code || '').startsWith('CUSTOM-') ? x.label : `${x.label} (${x.code})`)).join('; ')}
          blank={blank}
          fixed={fixed}
        />
      );
    case 'rx':
      return (
        <div className="rxd-sec rx-sec" style={{ minHeight: fixed && sec.min_height_mm ? `${sec.min_height_mm}mm` : undefined }}>
          <div className="rxd-sym">{cfg.rx_table.symbol || '℞'}</div>
          <RxItems items={d.items} cfg={cfg} blank={blank} sec={sec} />
        </div>
      );
    case 'care_advice':
      return <TextSection sec={sec} value={d.care_advice} blank={blank} fixed={fixed} />;
    case 'diet_instructions':
      return <TextSection sec={sec} value={d.diet_instructions} blank={blank} fixed={fixed} />;
    case 'extra_notes':
      return <TextSection sec={sec} value={d.extra_notes} blank={blank} fixed={fixed} />;
    case 'follow_up':
      if (!blank && !d.follow_up_at) return null;
      return (
        <div className="rxd-sec rxd-inline">
          <Lbl {...lab} suffix=":" />
          <Val blank={blank}>{fmtDate(d.follow_up_at)}</Val>
        </div>
      );
    case 'signature':
      return null; // rendered in the footer block
    default:
      return null;
  }
}

function Header({ d, cfg }) {
  const h = cfg.header;
  return (
    <>
      <div className={`rxd-hdr${h.align === 'center' ? ' center' : ''}`}>
        <div className="rxd-hdr-hosp">
          {h.show_logo && d.hospital?.logo ? <img src={d.hospital.logo} alt="" /> : null}
          <div>
            <div className="rxd-hosp-name">{d.hospital?.name}</div>
            {h.tagline ? <div className="rxd-hosp-sub">{h.tagline}</div> : null}
            {d.hospital?.address ? <div className="rxd-hosp-sub">{d.hospital.address}</div> : null}
            {[d.hospital?.phone && `Ph: ${d.hospital.phone}`, d.hospital?.email, d.hospital?.website].filter(Boolean).length ? (
              <div className="rxd-hosp-sub">{[d.hospital?.phone && `Ph: ${d.hospital.phone}`, d.hospital?.email, d.hospital?.website].filter(Boolean).join('  ·  ')}</div>
            ) : null}
          </div>
        </div>
        {h.show_doctor_block && d.doctor ? (
          <div className="rxd-doc">
            <div className="rxd-doc-name">{d.doctor.name}</div>
            {d.doctor.qualifications ? <div className="rxd-doc-sub">{d.doctor.qualifications}</div> : null}
            {d.doctor.designation ? <div className="rxd-doc-sub">{d.doctor.designation}</div> : null}
            {d.doctor.registration_no ? <div className="rxd-doc-sub">Reg. No. {d.doctor.registration_no}</div> : null}
            {d.doctor.timings ? <div className="rxd-doc-sub">{d.doctor.timings}</div> : null}
          </div>
        ) : null}
      </div>
      {h.title ? <div className="rxd-title">{h.title}</div> : null}
    </>
  );
}

const WIDTH_STEPS = [['quarter', 0.25], ['third', 1 / 3], ['half', 0.5], ['two_thirds', 2 / 3], ['three_quarters', 0.75], ['full', 1]];

function blkStyle(sec) {
  const st = sec.style || {};
  return {
    fontSize: st.font_pt ? `${st.font_pt}pt` : undefined,
    textAlign: st.align || undefined,
    color: st.color || undefined,
    marginTop: st.space_before_mm ? `${st.space_before_mm}mm` : undefined,
    paddingBottom: st.space_after_mm ? `${st.space_after_mm}mm` : undefined,
    '--blk-label': st.label_color || undefined,
  };
}

/** One section on the page. In designer edit mode it is selectable, draggable and resizable. */
function Blk({ sec, children, className = '', style }) {
  const edit = useContext(EditCtx);
  const st = sec.style || {};
  const cls = `rxd-blk${st.box ? ' boxed' : ''}${st.label_bold === false ? ' lbl-normal' : ''}${st.value_bold ? ' val-bold' : ''} ${className}`;
  if (!edit) return <div className={cls} style={{ ...blkStyle(sec), ...style }}>{children}</div>;
  const selected = edit.selected === sec.key;
  const drop = edit.drop?.key === sec.key ? edit.drop.zone : null;
  return (
    <div
      className={`${cls}${selected ? ' sel' : ''}${edit.dragKey === sec.key ? ' drag-src' : ''}`}
      style={{ ...blkStyle(sec), ...style }}
      data-key={sec.key}
      draggable
      onClick={(e) => {
        e.stopPropagation();
        edit.select(sec.key);
      }}
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', sec.key);
        edit.startDrag(sec.key);
      }}
      onDragEnd={() => edit.endDrag()}
      onDragOver={(e) => {
        if (!edit.dragKey || edit.dragKey === sec.key) return;
        e.preventDefault();
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        const zone = x < 0.18 ? 'left' : x > 0.82 ? 'right' : y < 0.5 ? 'before' : 'after';
        if (!edit.drop || edit.drop.key !== sec.key || edit.drop.zone !== zone) edit.setDrop({ key: sec.key, zone });
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (edit.dragKey && drop) edit.move(edit.dragKey, sec.key, drop);
        edit.endDrag();
      }}
    >
      {selected ? <span className="rxd-tag">{sec.label}</span> : null}
      {children}
      {drop ? <span className={`rxd-drop ${drop}`} /> : null}
      {sec.key !== 'signature' ? (
        <span
          className="rxd-resize"
          title="Drag to change width"
          draggable={false}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const body = e.currentTarget.closest('.rxd-body');
            const br = body.getBoundingClientRect();
            const left = e.currentTarget.parentElement.getBoundingClientRect().left;
            const onMove = (ev) => {
              const frac = Math.max(0.15, Math.min(1, (ev.clientX - left) / br.width));
              const best = WIDTH_STEPS.reduce((a, b) => (Math.abs(b[1] - frac) < Math.abs(a[1] - frac) ? b : a));
              if (best[0] !== (sec.width || 'full')) edit.patchSection(sec.key, { width: best[0], column: 'full' }, { coalesce: true });
            };
            const onUp = () => {
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
              // the browser fires a click after mouseup; don't let it deselect the section
              const swallow = (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
              };
              window.addEventListener('click', swallow, { capture: true, once: true });
              setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 300);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
          }}
        />
      ) : null}
    </div>
  );
}

function GroupTitle({ sec }) {
  const edit = useContext(EditCtx);
  if (!sec.group_title) return null;
  return <Lbl text={sec.group_title} as="div" className="rxd-group" onCommit={edit ? (t) => edit.patchSection(sec.key, { group_title: t }) : null} />;
}

/**
 * @param {object} props
 * @param {object} props.data   print-data from /api/rx/:id/print-data (or sample)
 * @param {object} props.config layout config
 * @param {'print'|'digital'} props.channel
 * @param {boolean} props.forPrint   true inside the print iframe
 * @param {string} [props.qr]  data URL of the verification QR
 * @param {'FILLED'|'BLANK'} [props.styleOverride]
 */
export function RxDocument({ data, config, channel = 'print', forPrint = false, qr = null, styleOverride, letterhead, edit = null }) {
  return (
    <EditCtx.Provider value={edit}>
      <RxDocumentInner data={data} config={config} channel={channel} forPrint={forPrint} qr={qr} styleOverride={styleOverride} letterhead={letterhead} editing={Boolean(edit)} />
    </EditCtx.Provider>
  );
}

function RxDocumentInner({ data, config, channel, forPrint, qr, styleOverride, letterhead, editing }) {
  const editCtx = useContext(EditCtx);
  const cfg = config;
  const d = data || {};
  const blank = (styleOverride || cfg.print_style) === 'BLANK';
  const mode = channel === 'digital' ? cfg.header.digital_mode : cfg.header.print_mode;
  const lh = letterhead !== undefined ? letterhead : d.layout?.letterhead;
  const w = cfg.page.orientation === 'landscape' ? cfg.page.height_mm : cfg.page.width_mm;
  const h = cfg.page.orientation === 'landscape' ? cfg.page.width_mm : cfg.page.height_mm;
  const m = cfg.margins_mm;
  const visible = cfg.sections.filter((s) => s.visible !== false);
  const sigSec = visible.find((s) => s.key === 'signature');

  // Pack consecutive part-width sections into rows (e.g. three ⅓ sections share one line).
  const blocks = [];
  for (const s of visible) {
    if (s.key === 'signature') continue;
    const w = SECTION_WIDTH[s.width] || (s.column === 'left' || s.column === 'right' ? 0.5 : 1);
    const last = blocks[blocks.length - 1];
    if (w >= 1) blocks.push({ type: 'full', sec: s });
    else if (last && last.type === 'row' && last.used + w <= 1.001) {
      last.items.push({ s, w });
      last.used += w;
    } else blocks.push({ type: 'row', items: [{ s, w }], used: w });
  }

  const sectionWithGroup = (s) => (
    <Blk key={s.key} sec={s}>
      <GroupTitle sec={s} />
      {renderSection(s, d, cfg, blank)}
    </Blk>
  );

  const style = {
    '--rxd-base': `${cfg.typography.base_pt}pt`,
    '--rxd-lh': cfg.typography.line_height,
    '--rxd-head': cfg.typography.heading_color,
    '--rxd-accent': cfg.typography.accent_color,
    '--rxd-sec-gap': `${cfg.spacing?.section_gap_mm ?? 1.8}mm`,
    '--rxd-col-gap': `${cfg.spacing?.column_gap_mm ?? 6}mm`,
    '--rxd-fx': `${cfg.spacing?.field_gap_x_mm ?? 4}mm`,
    '--rxd-fy': `${cfg.spacing?.field_gap_y_mm ?? 1}mm`,
    '--rxd-label-gap': `${cfg.spacing?.label_gap_mm ?? 1.5}mm`,
    '--rxd-font': FONT_STACK[cfg.typography.font] || FONT_STACK.Inter,
    '--rxd-page-w': `${w}mm`,
    '--rxd-page-h': `${h}mm`,
    transform: cfg.offset_mm.x || cfg.offset_mm.y ? `translate(${cfg.offset_mm.x}mm, ${cfg.offset_mm.y}mm)` : undefined,
    width: forPrint ? undefined : `${w}mm`,
    minHeight: forPrint ? undefined : `${h}mm`,
  };

  const reprint = cfg.watermark?.reprint_enabled && Number(d.rx?.print_count) > 0 && !d.sample;
  const draft = d.rx && d.rx.status && d.rx.status !== 'SIGNED' && !d.sample;

  return (
    <div className={`rxd${forPrint ? ' rxd-print' : ''}${editing ? ' rxd-editing' : ''}${cfg.typography.label_case === 'upper' ? ' upper' : ''}`} style={style}>
      {mode === 'LETTERHEAD' && lh ? <img className="rxd-letterhead" src={lh} alt="" /> : null}
      {reprint ? <div className="rxd-watermark">{cfg.watermark.reprint_text || 'DUPLICATE COPY'}</div> : null}
      {draft ? <div className="rxd-watermark">DRAFT — NOT SIGNED</div> : null}
      <table className="rxd-frame">
        <thead>
          <tr>
            <td>
              <div style={{ height: `${m.top}mm` }} />
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td>
              <div style={{ height: `${m.bottom}mm` }} />
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td className="rxd-body" style={{ paddingLeft: `${m.left}mm`, paddingRight: `${m.right}mm` }}>
              {mode === 'BUILT_IN' ? <Header d={d} cfg={cfg} /> : null}
              {mode === 'BUILT_IN' && cfg.header.rule_below ? <hr className="rxd-rule" /> : null}
              {mode !== 'BUILT_IN' && cfg.header.rule_below ? <hr className="rxd-rule-thin" /> : null}
              {cfg.free_zone?.enabled ? <FreeZone zone={cfg.free_zone} d={d} blank={blank} widthMm={w - m.left - m.right} edit={editCtx} /> : null}
              {blocks.map((b, i) =>
                b.type === 'full' ? (
                  sectionWithGroup(b.sec)
                ) : (
                  <React.Fragment key={`row-${i}`}>
                    {b.items.find((x) => x.s.group_title) ? <GroupTitle sec={b.items.find((x) => x.s.group_title).s} /> : null}
                    <div className="rxd-row">
                      {b.items.map(({ s: sec, w }) => (
                        <Blk key={sec.key} sec={sec} className="rxd-cell" style={{ flex: `0 0 calc(${(w * 100).toFixed(3)}% - ${(1 - w).toFixed(3)} * var(--rxd-col-gap))` }}>
                          {renderSection({ ...sec, _narrow: w < 0.5 }, d, cfg, blank)}
                        </Blk>
                      ))}
                    </div>
                  </React.Fragment>
                )
              )}
              {(sigSec || cfg.footer.show_qr) ? (
                <Blk sec={sigSec || { key: 'signature', label: 'Doctor signature' }}>
                <div className="rxd-sig">
                  <div>
                    {cfg.footer.show_qr && qr && !blank ? (
                      <div className="rxd-qr">
                        <img src={qr} alt="" />
                        <div>
                          Scan to verify
                          <br />
                          {d.rx?.rx_no}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  {sigSec && cfg.footer.show_signature ? (
                    <div className="rxd-sig-box">
                      {!blank && d.doctor?.signature ? <img src={d.doctor.signature} alt="" /> : <div style={{ height: blank ? '12mm' : '8mm' }} />}
                      <div className="rxd-sig-line">
                        {!blank && d.doctor ? (
                          <>
                            <strong>{d.doctor.name}</strong>
                            {d.doctor.registration_no ? <div>Reg. No. {d.doctor.registration_no}</div> : null}
                          </>
                        ) : (
                          cfg.footer.signature_label || 'Signature'
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
                </Blk>
              ) : null}
              {cfg.footer.text ? <div className="rxd-footer">{cfg.footer.text}</div> : null}
              {cfg.footer.show_generated_by && !blank ? (
                <div className="rxd-gen-by">
                  {[d.rx?.rx_no, d.rx?.version > 1 ? `Version ${d.rx.version}` : '', d.rx?.signed_at ? `Signed ${new Date(d.rx.signed_at).toLocaleString('en-IN')}` : '']
                    .filter(Boolean)
                    .join('  ·  ')}
                  {'  ·  '}Generated by IndHMS
                </div>
              ) : null}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
