import React, { useState } from 'react';
import { CheckCheck } from 'lucide-react';
import { VoiceTextarea, VoiceInput } from '../voice/MicButton';

const GENERAL_QUICK = ['Absent', 'Present', '+', '++', '+++'];

/**
 * Case-sheet findings (Canva "Clinical Case Sheet"): history, general exam row, systemic exam.
 * Fields used by the active print layout are shown; the rest stay under "More findings".
 */
export function CaseSheetEditor({ caseSheet, setCaseSheet, meta, readonly, gender, layoutConfig }) {
  const [showAll, setShowAll] = useState(false);
  const visible = new Set((layoutConfig?.sections || []).filter((s) => s.visible !== false).map((s) => s.key));
  const want = (key) => showAll || visible.has(key);
  const set = (k, v) => setCaseSheet({ ...caseSheet, [k]: v });
  const female = /^f/i.test(gender || '');
  const general = meta?.general_exam_fields || [];
  const systemic = meta?.systemic_exam_fields || [];
  const history = meta?.history_fields || [];
  const historyKeyToSection = { pmh: 'pmh', past_medication: 'past_medication', family_history: 'family_history', investigations_note: 'investigations' };
  const anyHidden =
    !visible.has('general_exam') || !visible.has('systemic_exam') || history.some((h) => !visible.has(historyKeyToSection[h.key]));

  const fillNormal = (fields) => {
    const next = { ...caseSheet };
    for (const f of fields) if (!next[f.key] && f.normal) next[f.key] = f.normal;
    setCaseSheet(next);
  };

  return (
    <div className="rx-casesheet">
      <div className="rx-field-block">
        <label className="rx-field-label">History of present illness</label>
        <VoiceTextarea
          rows={2}
          value={caseSheet.history_present_illness}
          onChange={(v) => set('history_present_illness', v)}
          disabled={readonly}
          placeholder="Onset, duration, progression, associated symptoms…"
        />
      </div>

      <div className="rx-grid-2">
        {history.filter((h) => want(historyKeyToSection[h.key])).map((h) => (
          <div key={h.key} className="rx-field-block">
            <label className="rx-field-label">{h.label}</label>
            <VoiceTextarea rows={2} value={caseSheet[h.key]} onChange={(v) => set(h.key, v)} disabled={readonly} />
          </div>
        ))}
      </div>

      {want('general_exam') && (
        <div className="rx-field-block">
          <div className="rx-field-head">
            <label className="rx-field-label">General examination</label>
            {!readonly && (
              <button type="button" className="rx-link-btn" onClick={() => fillNormal(general)}>
                <CheckCheck size={14} /> All normal
              </button>
            )}
          </div>
          <div className="rx-exam-row">
            {general.map((f) => (
              <div key={f.key} className="rx-exam-cell">
                <span>{f.label}</span>
                <input
                  className="form-input"
                  list={`rx-gen-${f.key}`}
                  disabled={readonly}
                  value={caseSheet[f.key] || ''}
                  onChange={(e) => set(f.key, e.target.value)}
                />
                <datalist id={`rx-gen-${f.key}`}>
                  {(f.key === 'tongue' ? ['Moist, normal', 'Dry', 'Coated', 'Pale'] : GENERAL_QUICK).map((o) => (
                    <option key={o} value={o} />
                  ))}
                </datalist>
              </div>
            ))}
          </div>
        </div>
      )}

      {want('systemic_exam') && (
        <div className="rx-field-block">
          <div className="rx-field-head">
            <label className="rx-field-label">Systemic examination</label>
            {!readonly && (
              <button type="button" className="rx-link-btn" onClick={() => fillNormal(systemic)}>
                <CheckCheck size={14} /> Normal findings
              </button>
            )}
          </div>
          <div className="rx-grid-2">
            {systemic.map((f) => (
              <div key={f.key} className="rx-inline-field">
                <span>{f.label}</span>
                <VoiceInput value={caseSheet[f.key]} onChange={(v) => set(f.key, v)} disabled={readonly} placeholder={f.normal || ''} />
              </div>
            ))}
          </div>
        </div>
      )}

      {female && (
        <div className="rx-grid-2">
          <div className="rx-inline-field">
            <span>LMP date</span>
            <input type="date" className="form-input" disabled={readonly} value={caseSheet.lmp_date || ''} onChange={(e) => set('lmp_date', e.target.value)} />
          </div>
          <label className="rx-check">
            <input type="checkbox" disabled={readonly} checked={caseSheet.pregnant === true} onChange={(e) => set('pregnant', e.target.checked)} />
            Pregnant (enables pregnancy drug-safety checks)
          </label>
        </div>
      )}

      {anyHidden && !readonly && (
        <button type="button" className="rx-link-btn" onClick={() => setShowAll((s) => !s)}>
          {showAll ? 'Show only fields on this print layout' : 'More findings (not on current print layout)'}
        </button>
      )}
    </div>
  );
}
