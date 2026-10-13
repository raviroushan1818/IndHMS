import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2, Star, Pill } from 'lucide-react';
import { api } from '../../api/client';
import { MicButton } from '../voice/MicButton';
import { FREQUENCY_OPTIONS, TIMING_OPTIONS, recalcItem } from './rxCalc';

let keySeq = 0;
export const newKey = () => `rx-${Date.now().toString(36)}-${(keySeq += 1)}`;

export function itemFromDrug(drug, parsed = {}, patient = {}) {
  const peds = drug?.pediatric;
  const it = {
    _key: newKey(),
    drug_code: drug?.id || null,
    drug_name: drug?.name || parsed.query || '',
    generic: drug?.generic || null,
    form: drug?.form || null,
    strength: drug?.strength || null,
    route: drug?.route || 'Oral',
    dose: parsed.dose || (peds?.ml ? `${peds.ml} ml` : drug?.default_dose || ''),
    frequency: parsed.frequency || drug?.frequency || 'OD',
    timing: parsed.timing || (['TAB', 'CAP', 'SYP', 'SUSP'].includes(drug?.form) ? 'AF' : ''),
    duration_days: parsed.duration_days || (String(drug?.frequency).toUpperCase() === 'STAT' ? null : drug?.defaultDays || null),
    instructions: '',
    instructions_local: '',
    schedule: drug?.schedule,
  };
  return recalcItem(it);
}

export function RxItemsEditor({ items, setItems, readonly, patient, weightKg, language, notify }) {
  const [line, setLine] = useState('');
  const [parsed, setParsed] = useState(null);
  const [cands, setCands] = useState([]);
  const [active, setActive] = useState(0);
  const [favs, setFavs] = useState([]);
  const timer = useRef(null);
  const inputRef = useRef(null);
  const isChild = patient?.age_years != null && patient.age_years < 12;

  useEffect(() => {
    api('/api/rx/favourites').then((r) => setFavs(Array.isArray(r) ? r : [])).catch(() => setFavs([]));
  }, []);

  useEffect(() => {
    clearTimeout(timer.current);
    if (!line.trim()) {
      setCands([]);
      setParsed(null);
      return undefined;
    }
    timer.current = setTimeout(async () => {
      try {
        const r = await api('/api/rx/parse', {
          method: 'POST',
          body: JSON.stringify({ line, weight_kg: weightKg || null, age_years: patient?.age_years ?? null }),
        });
        setParsed(r.parsed);
        let list = r.candidates || [];
        if (isChild && list.length) {
          // enrich with pediatric dose
          const q = new URLSearchParams({ q: r.parsed.query || line, age_years: String(patient.age_years), weight_kg: String(weightKg || '') });
          list = await api(`/api/rx/drugs?${q}`).catch(() => list);
        }
        setCands(list.slice(0, 8));
        setActive(0);
      } catch {
        setCands([]);
      }
    }, 220);
    return () => clearTimeout(timer.current);
  }, [line, weightKg, patient?.age_years, isChild]);

  const add = (drug) => {
    const it = itemFromDrug(drug, parsed || { query: line }, patient);
    if (!it.drug_name) return;
    if (it.drug_code && items.some((x) => x.drug_code === it.drug_code)) {
      notify?.warning?.('Already prescribed', `${it.drug_name} is already in this prescription.`);
      return;
    }
    setItems([...items, it]);
    setLine('');
    setCands([]);
    setParsed(null);
    inputRef.current?.focus();
  };

  const addFree = () => {
    if (!line.trim()) return;
    add(cands[active] || null);
  };

  const update = (idx, patch) => {
    setItems(items.map((it, i) => (i === idx ? recalcItem({ ...it, ...patch }) : it)));
  };
  const move = (idx, dir) => {
    const j = idx + dir;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[idx], next[j]] = [next[j], next[idx]];
    setItems(next);
  };

  return (
    <div className="rx-items">
      {!readonly && (
        <>
          <div className="rx-smart" style={{ position: 'relative' }}>
            <Pill size={16} className="rx-smart-icon" />
            <input
              ref={inputRef}
              className="form-input rx-smart-input"
              placeholder='Type medicine + dose shorthand, e.g. "para 650 1-0-1 af 5d" or "azithro 500 od 3d" — Enter to add'
              value={line}
              onChange={(e) => setLine(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, cands.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  addFree();
                } else if (e.key === 'Escape') {
                  setCands([]);
                }
              }}
            />
            <MicButton value={line} onChange={setLine} title="Dictate medicine" className="rx-smart-mic" />
            {line.trim() && (
              <ul className="rx-suggest">
                {cands.map((d, i) => (
                  <li key={d.id} className={i === active ? 'active' : ''} onMouseDown={(e) => { e.preventDefault(); add(d); }}>
                    <div>
                      <strong>{d.name}</strong>
                      <span className="rx-muted"> · {d.generic}</span>
                      {d.schedule && d.schedule !== 'OTC' ? <span className={`rx-sched s-${d.schedule}`}>Sch {d.schedule}</span> : null}
                    </div>
                    <div className="rx-muted">
                      {[parsed?.dose || d.default_dose, parsed?.frequency || d.frequency, parsed?.timing, parsed?.duration_text || (d.defaultDays ? `${d.defaultDays} days` : '')].filter(Boolean).join(' · ')}
                      {d.pediatric ? <span className="rx-peds"> · Child dose: {d.pediatric.text}</span> : null}
                    </div>
                  </li>
                ))}
                <li className="rx-suggest-free" onMouseDown={(e) => { e.preventDefault(); add(null); }}>
                  Add “{parsed?.query || line}” as free-text medicine
                </li>
              </ul>
            )}
          </div>
          {favs.length > 0 && (
            <div className="rx-favs">
              <span className="rx-muted"><Star size={13} /> Your frequent:</span>
              {favs.slice(0, 10).map((f) => (
                <button
                  key={`${f.drug_code}-${f.drug_name}`}
                  type="button"
                  className="rx-chip"
                  onClick={() =>
                    add({
                      id: f.drug_code, name: f.drug_name, generic: f.generic, form: f.form, strength: f.strength, route: f.route,
                      default_dose: f.dose, frequency: f.frequency, defaultDays: f.duration_days,
                    })
                  }
                  title={[f.dose, f.frequency, f.duration_text].filter(Boolean).join(' · ')}
                >
                  {f.drug_name}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {items.length === 0 ? (
        <div className="rx-empty">No medicines yet{readonly ? '.' : ' — type above, pick a favourite, apply an order set, or use AI ✨.'}</div>
      ) : (
        <div className="rx-table-wrap">
          <table className="rx-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Medicine</th>
                <th>Dose</th>
                <th>Frequency</th>
                <th>When</th>
                <th>Days</th>
                <th>Qty</th>
                <th>Instructions</th>
                {!readonly && <th />}
              </tr>
            </thead>
            <tbody>
              {items.map((it, idx) => (
                <tr key={it._key || it.id || idx}>
                  <td className="rx-num">{idx + 1}</td>
                  <td className="rx-med">
                    {readonly || it.drug_code ? (
                      <>
                        <div className="rx-med-name">{it.drug_name}</div>
                        {it.generic ? <div className="rx-muted">{it.generic}</div> : null}
                      </>
                    ) : (
                      <input className="form-input" value={it.drug_name} onChange={(e) => update(idx, { drug_name: e.target.value })} />
                    )}
                    {language && language !== 'en' ? (
                      readonly ? (
                        it.instructions_local ? <div className="rx-local">{it.instructions_local}</div> : null
                      ) : (
                        <input
                          className="form-input rx-local-input"
                          placeholder={language === 'hi' ? 'Hindi line (auto on sign if empty)' : 'Regional line (use Translate)'}
                          value={it.instructions_local || ''}
                          onChange={(e) => update(idx, { instructions_local: e.target.value })}
                        />
                      )
                    ) : null}
                  </td>
                  <td>
                    <input className="form-input rx-w-sm" disabled={readonly} value={it.dose || ''} onChange={(e) => update(idx, { dose: e.target.value })} />
                  </td>
                  <td>
                    <input
                      className="form-input rx-w-sm"
                      list="rx-freq-options"
                      disabled={readonly}
                      value={it.frequency || ''}
                      onChange={(e) => update(idx, { frequency: e.target.value })}
                    />
                  </td>
                  <td>
                    <select className="form-select rx-w-sm" disabled={readonly} value={it.timing || ''} onChange={(e) => update(idx, { timing: e.target.value })}>
                      <option value="">—</option>
                      {TIMING_OPTIONS.map(([v, l]) => (
                        <option key={v} value={v}>{l}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      className="form-input rx-w-xs"
                      type="number"
                      min={0}
                      disabled={readonly}
                      value={it.duration_days ?? ''}
                      onChange={(e) => update(idx, { duration_days: e.target.value ? Number(e.target.value) : null })}
                    />
                  </td>
                  <td>
                    <input
                      className="form-input rx-w-xs"
                      disabled={readonly}
                      value={it.quantity || ''}
                      onChange={(e) => update(idx, { quantity: e.target.value, qty_manual: true })}
                    />
                  </td>
                  <td>
                    <input className="form-input" disabled={readonly} placeholder="e.g. if fever > 100°F" value={it.instructions || ''} onChange={(e) => update(idx, { instructions: e.target.value })} />
                  </td>
                  {!readonly && (
                    <td className="rx-row-actions">
                      <button type="button" className="rx-icon-btn" onClick={() => move(idx, -1)} title="Move up"><ArrowUp size={14} /></button>
                      <button type="button" className="rx-icon-btn" onClick={() => move(idx, 1)} title="Move down"><ArrowDown size={14} /></button>
                      <button type="button" className="rx-icon-btn danger" onClick={() => setItems(items.filter((_, i) => i !== idx))} title="Remove"><Trash2 size={14} /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <datalist id="rx-freq-options">
        {FREQUENCY_OPTIONS.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
    </div>
  );
}
