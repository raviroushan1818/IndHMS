import React, { useEffect, useState } from 'react';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, EyeOff, MousePointerClick, Redo2, Square, Undo2,
} from 'lucide-react';

const WIDTHS = [['quarter', '¼'], ['third', '⅓'], ['half', '½'], ['two_thirds', '⅔'], ['three_quarters', '¾'], ['full', 'Full']];
const RX_COLUMNS = [['medicine', 'Medicine'], ['dose', 'Dose'], ['frequency', 'Frequency'], ['timing', 'When'], ['duration', 'Duration'], ['quantity', 'Qty'], ['instructions', 'Instructions']];

/** Text input that commits on blur / Enter, so typing doesn't create an undo step per keystroke. */
function CommitInput({ value, onCommit, ...rest }) {
  const [v, setV] = useState(value || '');
  useEffect(() => setV(value || ''), [value]);
  return (
    <input
      {...rest}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== (value || '') && onCommit(v)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

export function FormatBar({ cfg, catalog, selected, onSelect, patchSection, renameField, update, undo, redo, canUndo, canRedo }) {
  const idx = cfg.sections.findIndex((s) => s.key === selected);
  const sec = idx >= 0 ? cfg.sections[idx] : null;
  const st = sec?.style || {};
  const cat = catalog.find((c) => c.key === selected);
  const hidden = cfg.sections.filter((s) => s.visible === false && s.key !== 'signature');
  const style = (patch, coalesce = false) => patchSection(selected, { style: patch }, { coalesce });
  const num = (v) => (v === '' || v == null ? undefined : Number(v));
  const move = (dir) => {
    const j = idx + dir;
    if (j < 0 || j >= cfg.sections.length) return;
    update((n) => {
      const a = n.config.sections;
      [a[idx], a[j]] = [a[j], a[idx]];
      return n;
    });
  };
  const fields = selected === 'rx' ? RX_COLUMNS : cat?.fields || [];
  const fieldVisible = (k) => (selected === 'rx' ? (k === 'medicine' ? true : cfg.rx_table.columns[k] !== false) : sec?.fields?.[k] !== false);
  const toggleField = (k, on) => {
    if (selected === 'rx') {
      if (k === 'medicine') return;
      update((n) => {
        n.config.rx_table.columns[k] = on;
        return n;
      });
    } else {
      patchSection(selected, { fields: { ...(sec.fields || {}), [k]: on } });
    }
  };

  return (
    <div className="rxfb" onClick={(e) => e.stopPropagation()}>
      <div className="rxfb-row">
        <button type="button" className="rxfb-btn" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)"><Undo2 size={15} /></button>
        <button type="button" className="rxfb-btn" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Y)"><Redo2 size={15} /></button>
        <span className="rxfb-sep" />
        {!sec ? (
          <span className="rxfb-hint">
            <MousePointerClick size={15} /> Click a section on the page to format it · double-click any label to rename · drag to move (drop on a side edge to place side by side) · drag the right edge to resize
          </span>
        ) : (
          <>
            <span className="rxfb-name">{sec.label}</span>
            <div className="rxfb-group" title="Width">
              {WIDTHS.map(([k, l]) => (
                <button key={k} type="button" className={`rxfb-btn${(sec.width || 'full') === k ? ' on' : ''}`} onClick={() => patchSection(selected, { width: k, column: 'full' })}>{l}</button>
              ))}
            </div>
            <span className="rxfb-sep" />
            <label className="rxfb-num" title="Font size (pt) — empty = layout default">
              <span>Size</span>
              <input type="number" min={6} max={20} step={0.5} placeholder={String(cfg.typography.base_pt)} value={st.font_pt ?? ''} onChange={(e) => style({ font_pt: num(e.target.value) }, true)} />
            </label>
            <button type="button" className={`rxfb-btn${st.label_bold !== false ? ' on' : ''}`} title="Bold labels" onClick={() => style({ label_bold: st.label_bold === false })}><Bold size={14} />L</button>
            <button type="button" className={`rxfb-btn${st.value_bold ? ' on' : ''}`} title="Bold text" onClick={() => style({ value_bold: !st.value_bold })}><Bold size={14} />T</button>
            <div className="rxfb-group">
              {[['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]].map(([a, Icon]) => (
                <button key={a} type="button" className={`rxfb-btn${(st.align || 'left') === a ? ' on' : ''}`} onClick={() => style({ align: a === 'left' ? undefined : a })} title={`Align ${a}`}><Icon size={14} /></button>
              ))}
            </div>
            <label className="rxfb-color" title="Text colour"><span>Text</span><input type="color" value={st.color || '#111111'} onChange={(e) => style({ color: e.target.value })} /></label>
            <label className="rxfb-color" title="Label colour"><span>Label</span><input type="color" value={st.label_color || '#222222'} onChange={(e) => style({ label_color: e.target.value })} /></label>
            <button type="button" className={`rxfb-btn${st.box ? ' on' : ''}`} title="Border box" onClick={() => style({ box: !st.box })}><Square size={14} /></button>
          </>
        )}
      </div>

      {sec && (
        <div className="rxfb-row">
          <label className="rxfb-text"><span>Label</span><CommitInput value={sec.label} onCommit={(v) => v.trim() && patchSection(selected, { label: v.trim() })} /></label>
          {selected !== 'signature' ? (
            <label className="rxfb-text"><span>Heading above</span><CommitInput value={sec.group_title} placeholder="none" onCommit={(v) => patchSection(selected, { group_title: v.trim() })} /></label>
          ) : null}
          <label className="rxfb-num" title="Extra space above (mm)"><span>Space above</span>
            <input type="number" min={0} max={40} step={0.5} value={st.space_before_mm ?? ''} placeholder="0" onChange={(e) => style({ space_before_mm: num(e.target.value) }, true)} />
          </label>
          <label className="rxfb-num" title="Extra space below (mm)"><span>below</span>
            <input type="number" min={0} max={40} step={0.5} value={st.space_after_mm ?? ''} placeholder="0" onChange={(e) => style({ space_after_mm: num(e.target.value) }, true)} />
          </label>
          {['patient_details', 'vitals', 'general_exam', 'systemic_exam'].includes(selected) ? (
            <label className="rxfb-num" title="Fields per row"><span>Per row</span>
              <input type="number" min={1} max={8} value={sec.cols || ''} onChange={(e) => patchSection(selected, { cols: num(e.target.value) }, { coalesce: true })} />
            </label>
          ) : null}
          <span className="rxfb-spacer" />
          <button type="button" className="rxfb-btn" title="Move up (Alt+↑)" onClick={() => move(-1)}><ArrowUp size={14} /></button>
          <button type="button" className="rxfb-btn" title="Move down (Alt+↓)" onClick={() => move(1)}><ArrowDown size={14} /></button>
          <button type="button" className="rxfb-btn danger" title="Hide section (Delete)" onClick={() => { patchSection(selected, { visible: false }); onSelect(''); }}><EyeOff size={14} /> Hide</button>
        </div>
      )}

      {sec && fields.length > 0 && (
        <div className="rxfb-row rxfb-fields">
          <span className="rxfb-label">Fields</span>
          {fields.map(([k, dflt]) => (
            <span key={k} className={`rxfb-field${fieldVisible(k) ? '' : ' off'}`}>
              <input type="checkbox" checked={fieldVisible(k)} disabled={selected === 'rx' && k === 'medicine'} onChange={(e) => toggleField(k, e.target.checked)} />
              <CommitInput value={sec.field_labels?.[k] || dflt} onCommit={(v) => v.trim() && renameField(selected, k, v.trim())} />
            </span>
          ))}
        </div>
      )}

      {hidden.length > 0 && (
        <div className="rxfb-row rxfb-hidden">
          <span className="rxfb-label">Hidden</span>
          {hidden.map((h) => (
            <button key={h.key} type="button" className="rxfb-chip" onClick={() => { patchSection(h.key, { visible: true }); onSelect(h.key); }}>+ {h.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
