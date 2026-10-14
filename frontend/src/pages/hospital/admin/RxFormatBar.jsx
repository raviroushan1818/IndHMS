import React, { useEffect, useState } from 'react';
import { FREE_FIELDS, FREE_FIELD_MAP, SECTION_FREE_FIELDS } from '../../../components/rx/FreeZone';
import {
  AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Bold, Copy, EyeOff, LayoutDashboard, MousePointerClick, Move, Redo2, Square, Trash2, Undo2,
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

function AddFieldSelect({ onAdd, used }) {
  const groups = [...new Set(FREE_FIELDS.map((f) => f[2]))];
  return (
    <select className="rxfb-select" value="" onChange={(e) => e.target.value && onAdd(e.target.value)}>
      <option value="">+ Add element…</option>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {FREE_FIELDS.filter((f) => f[2] === g).map(([k, l]) => (
            <option key={k} value={k}>{l}{used.has(k) && k !== 'text' ? ' (placed)' : ''}</option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function FreeBar({ cfg, selected, onSelect, free, patchFree, patchZone, contentWidthMm, undoRedo }) {
  const zone = cfg.free_zone || {};
  const used = new Set((zone.items || []).map((i) => i.field));
  const it = selected.startsWith('free:') ? (zone.items || []).find((x) => x.id === selected.slice(5)) : null;
  const num = (v) => (v === '' || v == null ? undefined : Number(v));
  const convertible = cfg.sections.filter((x) => x.visible !== false && SECTION_FREE_FIELDS[x.key]);
  if (!it) {
    return (
      <div className="rxfb-row">
        {undoRedo}
        <span className="rxfb-name">Free-placement area</span>
        <label className="rxfb-num" title="Height of the area (mm)"><span>Height</span>
          <input type="number" min={10} max={250} step={0.5} value={zone.height_mm ?? 40} onChange={(e) => patchZone({ height_mm: num(e.target.value) || 10 }, { coalesce: true })} />
        </label>
        <AddFieldSelect onAdd={free.add} used={used} />
        <select className="rxfb-select" value="" onChange={(e) => e.target.value && free.fromSection(e.target.value)}>
          <option value="">Move a whole section in…</option>
          {convertible.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
        <span className="rxfb-spacer" />
        <button type="button" className="rxfb-btn danger" onClick={() => { free.disable(); onSelect(''); }} title="Turn the free area off (items are kept)"><EyeOff size={14} /> Turn off</button>
      </div>
    );
  }
  const f = FREE_FIELD_MAP[it.field];
  const p = (patch, co = false) => patchFree(it.id, patch, { coalesce: co });
  return (
    <>
      <div className="rxfb-row">
        {undoRedo}
        <span className="rxfb-name"><Move size={13} /> {it.field === 'text' ? 'Text' : f?.[1]}</span>
        {[['x_mm', 'X'], ['y_mm', 'Y'], ['w_mm', 'Width'], ['h_mm', 'Height']].map(([k, l]) => (
          <label key={k} className="rxfb-num" title={`${l} in mm`}><span>{l}</span>
            <input type="number" min={0} step={0.5} placeholder={k === 'h_mm' ? 'auto' : ''} value={it[k] ?? ''}
              onChange={(e) => p({ [k]: k === 'h_mm' ? num(e.target.value) : Math.max(0, num(e.target.value) || 0) }, true)} />
          </label>
        ))}
        <label className="rxfb-num" title="Font size (pt)"><span>Size</span>
          <input type="number" min={5} max={24} step={0.5} placeholder={String(cfg.typography.base_pt)} value={it.font_pt ?? ''} onChange={(e) => p({ font_pt: num(e.target.value) }, true)} />
        </label>
        <button type="button" className={`rxfb-btn${it.bold ? ' on' : ''}`} onClick={() => p({ bold: !it.bold })} title="Bold"><Bold size={14} /></button>
        <div className="rxfb-group">
          {[['left', AlignLeft], ['center', AlignCenter], ['right', AlignRight]].map(([a, Icon]) => (
            <button key={a} type="button" className={`rxfb-btn${(it.align || 'left') === a ? ' on' : ''}`} onClick={() => p({ align: a === 'left' ? undefined : a })}><Icon size={14} /></button>
          ))}
        </div>
        <label className="rxfb-color" title="Colour"><input type="color" value={it.color || '#111111'} onChange={(e) => p({ color: e.target.value })} /></label>
      </div>
      <div className="rxfb-row">
        {it.field === 'text' ? (
          <label className="rxfb-text"><span>Text</span><CommitInput value={it.text} onCommit={(v) => p({ text: v })} /></label>
        ) : it.field !== 'patient.photo' ? (
          <>
            <label className="rxfb-text"><span>Label</span><CommitInput value={it.label ?? f?.[1]} onCommit={(v) => p({ label: v })} /></label>
            <label className="rxfb-check"><input type="checkbox" checked={it.show_label !== false} onChange={(e) => p({ show_label: e.target.checked })} /> Show label</label>
            <label className="rxfb-check"><input type="checkbox" checked={Boolean(it.label_above)} onChange={(e) => p({ label_above: e.target.checked })} /> Label above value</label>
          </>
        ) : null}
        <span className="rxfb-hint">Drag to move · edges to resize · arrow keys nudge 0.5 mm (Shift 5 mm, Alt 0.1 mm)</span>
        <span className="rxfb-spacer" />
        <button type="button" className="rxfb-btn" onClick={() => free.duplicate(it.id)} title="Duplicate"><Copy size={14} /></button>
        <button type="button" className="rxfb-btn" onClick={() => onSelect('free_zone')} title="Select the free area"><LayoutDashboard size={14} /></button>
        <button type="button" className="rxfb-btn danger" onClick={() => free.remove(it.id)} title="Remove (Delete)"><Trash2 size={14} /></button>
      </div>
      {contentWidthMm && it.x_mm + it.w_mm > contentWidthMm + 0.5 ? <div className="rxfb-row rxfb-warn">This element extends past the right margin — reduce X or width.</div> : null}
    </>
  );
}

export function FormatBar({ cfg, catalog, selected, onSelect, patchSection, renameField, update, undo, redo, canUndo, canRedo, free, patchFree, patchZone, contentWidthMm }) {
  const undoRedo = (
    <>
      <button type="button" className="rxfb-btn" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)"><Undo2 size={15} /></button>
      <button type="button" className="rxfb-btn" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Y)"><Redo2 size={15} /></button>
      <span className="rxfb-sep" />
    </>
  );
  if (selected === 'free_zone' || selected.startsWith('free:')) {
    return (
      <div className="rxfb" onClick={(e) => e.stopPropagation()}>
        <FreeBar cfg={cfg} selected={selected} onSelect={onSelect} free={free} patchFree={patchFree} patchZone={patchZone} contentWidthMm={contentWidthMm} undoRedo={undoRedo} />
      </div>
    );
  }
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
          <>
          <span className="rxfb-hint">
            <MousePointerClick size={15} /> Click a section to format it · double-click a label to rename · drag to move · drag the right edge to resize
          </span>
          <span className="rxfb-spacer" />
          {cfg.free_zone?.enabled ? (
            <button type="button" className="rxfb-btn" onClick={() => onSelect('free_zone')}><LayoutDashboard size={14} /> Free area</button>
          ) : (
            <button type="button" className="rxfb-btn on" onClick={() => { free.enable(); onSelect('free_zone'); }} title="Place individual elements anywhere, like text boxes">
              <LayoutDashboard size={14} /> Place elements freely
            </button>
          )}
          </>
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
          {SECTION_FREE_FIELDS[selected] ? (
            <button type="button" className="rxfb-btn" title="Turn this section's fields into individual elements you can drag anywhere" onClick={() => free.fromSection(selected)}><Move size={14} /> Place fields freely</button>
          ) : null}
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
