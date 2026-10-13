import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Loader2, Plus, Receipt, Sparkles, Trash2, Upload } from 'lucide-react';
import { api, viewAuthenticated } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { Modal } from '../rx/Modal';
import { VoiceTextarea } from '../voice/MicButton';
import { StatusPill, fmtDateTime, fmtTime } from './OtModule';

const STEPS = [
  ['overview', 'Overview'],
  ['pac', 'PAC & consent'],
  ['checklist', 'WHO checklist'],
  ['intraop', 'Intra-op'],
  ['anaesthesia', 'Anaesthesia chart'],
  ['items', 'Implants & consumables'],
  ['opnote', 'Operative note'],
  ['recovery', 'Recovery'],
  ['log', 'Audit log'],
];

const NEXT = {
  SCHEDULED: [['PRE_OP_READY', 'Mark pre-op ready']],
  PRE_OP_READY: [['IN_OT', 'Shift into OT'], ['SCHEDULED', 'Back to scheduled']],
  IN_OT: [['RECOVERY', 'Shift to recovery']],
  RECOVERY: [['COMPLETED', 'Close case']],
};

function nowLocal() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function RowsEditor({ rows, setRows, cols, disabled, addLabel }) {
  return (
    <div className="rx-table-wrap">
      <table className="rx-table">
        <thead><tr>{cols.map(([k, l]) => <th key={k}>{l}</th>)}<th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map(([k, , w]) => (
                <td key={k}>
                  <input className="form-input" style={w ? { width: w } : undefined} disabled={disabled} value={r[k] || ''} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
                </td>
              ))}
              <td>{!disabled && <button type="button" className="rx-icon-btn danger" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 size={13} /></button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!disabled && (
        <button type="button" className="btn btn-secondary rx-sm" onClick={() => setRows([...rows, cols[0][0] === 'time' ? { time: nowLocal() } : {}])}>
          <Plus size={13} /> {addLabel}
        </button>
      )}
    </div>
  );
}

export function OtCaseModal({ caseId, meta, notify, onClose }) {
  const [c, setC] = useState(null);
  const [step, setStep] = useState('overview');
  const [busy, setBusy] = useState('');
  const [pac, setPac] = useState({});
  const [consent, setConsent] = useState({});
  const [answers, setAnswers] = useState({});
  const [intraop, setIntraop] = useState({});
  const [anaes, setAnaes] = useState({});
  const [opNote, setOpNote] = useState('');
  const [dictation, setDictation] = useState('');
  const [recovery, setRecovery] = useState({ aldrete: [] });
  const [item, setItem] = useState({ item_type: 'CONSUMABLE', qty: 1 });
  const [store, setStore] = useState({ locations: [], items: [] });
  const [transitionModal, setTransitionModal] = useState(null);

  const hydrate = useCallback((d) => {
    setC(d);
    setPac(d.pac || {});
    setConsent(d.consent || {});
    setIntraop({ specimens: [], blood_transfusions: [], counts: {}, ...(d.intraop || {}) });
    setAnaes({ drugs: [], vitals: [], fluids: [], ...(d.anaesthesia_record || {}) });
    setOpNote(d.op_note || '');
    setRecovery({ aldrete: [], ...(d.recovery || {}) });
  }, []);

  const load = useCallback(() => api(`/api/ot/cases/${caseId}`).then(hydrate).catch((e) => notify.error('OT case', humanizeHospitalError(e))), [caseId, hydrate, notify]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (step !== 'items' || store.locations.length) return;
    Promise.all([api('/api/store/locations').catch(() => []), api('/api/store/items').catch(() => [])]).then(([locations, items]) =>
      setStore({ locations: locations.filter((l) => l.is_active !== false), items })
    );
  }, [step, store.locations.length]);

  const call = async (key, path, method, body, okMsg) => {
    try {
      setBusy(key);
      const r = await api(`/api/ot/cases/${caseId}${path}`, { method, body: body ? JSON.stringify(body) : undefined });
      hydrate(r.case || r);
      if (okMsg) notify.success(okMsg);
      return r;
    } catch (e) {
      notify.error('OT', humanizeHospitalError(e));
      return null;
    } finally {
      setBusy('');
    }
  };

  if (!c) return <Modal title="Loading case…" onClose={onClose}><Loader2 className="rx-spin" /></Modal>;
  const closed = ['COMPLETED', 'CANCELLED'].includes(c.status);
  const signedPhases = meta.checklist_order.filter((p) => c.checklist?.[p]?.signed_at);
  const lastAldrete = recovery.aldrete?.[recovery.aldrete.length - 1];
  const lastTotal = lastAldrete ? meta.aldrete_fields.reduce((s, f) => s + (Number(lastAldrete[f.key]) || 0), 0) : null;

  const transition = async (to, extra = {}) => {
    const r = await call('transition', '/transition', 'POST', { to, ...extra }, 'Status updated');
    if (r) setTransitionModal(null);
  };

  const addItem = async () => {
    const r = await call('item', '/items', 'POST', item, 'Item recorded');
    if (r) setItem({ item_type: item.item_type, qty: 1 });
  };

  const draftOpNote = async () => {
    try {
      setBusy('ai');
      const r = await api('/api/ai/op-note', { method: 'POST', body: JSON.stringify({ case_id: caseId, dictation }) });
      setOpNote(r.op_note);
      notify.success('AI draft ready', 'Review and edit before saving and signing.');
    } catch (e) {
      notify.error('AI operative note', humanizeHospitalError(e));
    } finally {
      setBusy('');
    }
  };

  return (
    <Modal
      title={`${c.case_no} · ${c.procedure_name}${c.side && c.side !== 'NA' ? ` (${c.side.toLowerCase()})` : ''}`}
      subtitle={`${c.patient_name} · ${c.age_years ?? '?'}y ${c.gender} · ${c.uhid} · ${c.room_name || ''} · ${fmtDateTime(c.scheduled_start)}–${fmtTime(c.scheduled_end)}`}
      onClose={onClose}
      width={1080}
      footer={
        <div className="ot-foot">
          <StatusPill status={c.status} />
          {c.priority !== 'ELECTIVE' ? <span className="ot-prio">{c.priority}</span> : null}
          <span className="rx-spacer" />
          {(NEXT[c.status] || []).map(([to, label]) => (
            <button key={to} type="button" className={`btn ${to === 'SCHEDULED' ? 'btn-secondary' : 'btn-primary'}`} disabled={busy === 'transition'}
              onClick={() => (to === 'COMPLETED' && (lastTotal == null || lastTotal < 9) ? setTransitionModal('override') : transition(to))}>
              {label}
            </button>
          ))}
          {['SCHEDULED', 'PRE_OP_READY'].includes(c.status) && (
            <button type="button" className="btn btn-danger" onClick={() => setTransitionModal('cancel')}>Cancel surgery</button>
          )}
          {['RECOVERY', 'COMPLETED'].includes(c.status) && !c.billed_at && (
            <button type="button" className="btn btn-secondary" disabled={busy === 'bill'} onClick={() => call('bill', '/bill', 'POST', null, 'OT charges posted to the bill')}>
              <Receipt size={15} /> Post OT charges
            </button>
          )}
          {c.billed_at ? <span className="rx-muted">Billed {fmtDateTime(c.billed_at)}</span> : null}
        </div>
      }
    >
      {c.allergies?.length ? (
        <div className="rx-alert rx-alert-major">Allergies: {c.allergies.map((a) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(', ')}</div>
      ) : null}

      <div className="ot-steps">
        {STEPS.map(([k, l]) => {
          const done = {
            pac: ['FIT', 'FIT_WITH_RISK'].includes(c.pac?.fitness) && c.consent?.taken,
            checklist: signedPhases.length === 3,
            opnote: Boolean(c.op_note_signed_at),
            recovery: c.status === 'COMPLETED',
          }[k];
          return (
            <button key={k} type="button" className={step === k ? 'on' : ''} onClick={() => setStep(k)}>
              {done ? <CheckCircle2 size={13} /> : ['pac', 'checklist', 'opnote', 'recovery'].includes(k) ? <Circle size={13} /> : null} {l}
              {k === 'checklist' ? ` ${signedPhases.length}/3` : ''}
            </button>
          );
        })}
      </div>

      {step === 'overview' && (
        <div className="rx-grid-2">
          <div>
            <h4>Booking</h4>
            <table className="rx-mini-table"><tbody>
              {[
                ['Diagnosis', c.diagnosis], ['Surgeon', c.surgeon_name], ['Anaesthetist', c.anaesthetist_name], ['Anaesthesia', c.anaesthesia_type],
                ['Team', (c.team || []).map((m) => `${m.name} (${m.role})`).join(', ')], ['Linked visit', c.encounter_type ? `${c.encounter_type} · ${c.encounter_status}` : 'None — admit before billing'],
                ['Notes', c.notes],
              ].map(([k, v]) => <tr key={k}><td className="rx-muted">{k}</td><td>{v || '—'}</td></tr>)}
            </tbody></table>
          </div>
          <div>
            <h4>Time stamps</h4>
            <table className="rx-mini-table"><tbody>
              {meta.time_markers.map((m) => (
                <tr key={m.key}>
                  <td className="rx-muted">{m.label}</td>
                  <td>{c.times?.[m.key] ? fmtDateTime(c.times[m.key]) : '—'}</td>
                  <td>{!closed && ['IN_OT', 'RECOVERY'].includes(c.status) && (
                    <button type="button" className="btn btn-secondary rx-sm" onClick={() => call('time', '/times', 'PUT', { [m.key]: 'now' })}>{c.times?.[m.key] ? 'Reset to now' : 'Now'}</button>
                  )}</td>
                </tr>
              ))}
            </tbody></table>
          </div>
        </div>
      )}

      {step === 'pac' && (
        <div className="rx-grid-2">
          <div>
            <h4>Pre-anaesthetic check-up</h4>
            <div className="ot-grid-3">
              <label className="ot-field"><span>ASA grade</span>
                <select className="form-select" disabled={closed} value={pac.asa || ''} onChange={(e) => setPac({ ...pac, asa: e.target.value })}>
                  <option value="">—</option>{['I', 'II', 'III', 'IV', 'V', 'VI'].map((a) => <option key={a}>{a}</option>)}
                </select>
              </label>
              <label className="ot-field"><span>Mallampati</span>
                <select className="form-select" disabled={closed} value={pac.mallampati || ''} onChange={(e) => setPac({ ...pac, mallampati: e.target.value })}>
                  <option value="">—</option>{['1', '2', '3', '4'].map((a) => <option key={a}>{a}</option>)}
                </select>
              </label>
              <label className="ot-field"><span>NPO since</span><input type="time" className="form-input" disabled={closed} value={pac.npo_since || ''} onChange={(e) => setPac({ ...pac, npo_since: e.target.value })} /></label>
            </div>
            <label className="rx-check"><input type="checkbox" disabled={closed} checked={Boolean(pac.asa_emergency)} onChange={(e) => setPac({ ...pac, asa_emergency: e.target.checked })} /> Emergency (ASA “E”)</label>
            {[['comorbidities', 'Comorbidities'], ['current_medications', 'Current medications'], ['investigations', 'Investigations reviewed'], ['airway_notes', 'Airway assessment'], ['remarks', 'Remarks / instructions']].map(([k, l]) => (
              <label key={k} className="ot-field"><span>{l}</span><VoiceTextarea rows={2} disabled={closed} value={pac[k]} onChange={(v) => setPac({ ...pac, [k]: v })} /></label>
            ))}
            <div className="ot-grid-3">
              <label className="ot-field"><span>Blood arranged</span>
                <select className="form-select" disabled={closed} value={pac.blood_arranged || ''} onChange={(e) => setPac({ ...pac, blood_arranged: e.target.value })}>
                  <option value="">—</option><option value="YES">Yes</option><option value="NO">No</option><option value="NA">Not required</option>
                </select>
              </label>
              <label className="ot-field"><span>Anaesthesia plan</span>
                <select className="form-select" disabled={closed} value={pac.anaesthesia_plan || ''} onChange={(e) => setPac({ ...pac, anaesthesia_plan: e.target.value })}>
                  <option value="">—</option>{meta.anaesthesia_types.map((a) => <option key={a} value={a}>{a.replace('_', ' ')}</option>)}
                </select>
              </label>
              <label className="ot-field"><span>Fitness</span>
                <select className="form-select" disabled={closed} value={pac.fitness || 'PENDING'} onChange={(e) => setPac({ ...pac, fitness: e.target.value })}>
                  <option value="PENDING">Pending</option><option value="FIT">Fit</option><option value="FIT_WITH_RISK">Fit with high risk</option><option value="UNFIT">Unfit</option>
                </select>
              </label>
            </div>
            {c.pac?.assessed_at ? <p className="rx-muted">Last recorded by {c.pac.assessed_by_name} · {fmtDateTime(c.pac.assessed_at)}</p> : null}
            {!closed && <button type="button" className="btn btn-primary" disabled={busy === 'pac'} onClick={() => call('pac', '/pac', 'PUT', pac, 'PAC saved')}>Save PAC</button>}
          </div>
          <div>
            <h4>Informed consent</h4>
            <label className="rx-check"><input type="checkbox" disabled={closed} checked={Boolean(consent.taken)} onChange={(e) => setConsent({ ...consent, taken: e.target.checked })} /> Written informed consent taken</label>
            <label className="rx-check"><input type="checkbox" disabled={closed} checked={Boolean(consent.risks_explained)} onChange={(e) => setConsent({ ...consent, risks_explained: e.target.checked })} /> Risks, benefits & alternatives explained in patient’s language</label>
            {[['consent_type', 'Consent type', 'Surgical + anaesthesia'], ['signed_by', 'Signed by', 'Self / relative name'], ['relation', 'Relation (if not self)', ''], ['witness', 'Witness', '']].map(([k, l, ph]) => (
              <label key={k} className="ot-field"><span>{l}</span><input className="form-input" disabled={closed} placeholder={ph} value={consent[k] || ''} onChange={(e) => setConsent({ ...consent, [k]: e.target.value })} /></label>
            ))}
            {!closed && <button type="button" className="btn btn-primary" disabled={busy === 'consent'} onClick={() => call('consent', '/consent', 'PUT', consent, 'Consent saved')}>Save consent</button>}
            <h4>Signed consent form</h4>
            {c.consent?.file_path ? (
              <button type="button" className="btn btn-secondary rx-sm" onClick={() => viewAuthenticated(`/api/ot/cases/${caseId}/consent/file`)}>View {c.consent.file_name || 'file'}</button>
            ) : <p className="rx-muted">No scan uploaded.</p>}
            {!closed && (
              <label className="btn btn-secondary rx-sm" style={{ marginLeft: 8 }}>
                <Upload size={14} /> Upload scan / photo
                <input type="file" hidden accept="application/pdf,image/*" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const fd = new FormData();
                  fd.append('file', f);
                  try {
                    hydrate(await api(`/api/ot/cases/${caseId}/consent/file`, { method: 'POST', body: fd }));
                    notify.success('Consent uploaded');
                  } catch (err) {
                    notify.error('Upload failed', humanizeHospitalError(err));
                  }
                }} />
              </label>
            )}
          </div>
        </div>
      )}

      {step === 'checklist' && (
        <div className="ot-checklist">
          {meta.checklist_order.map((phase, idx) => {
            const def = meta.checklist[phase];
            const signed = c.checklist?.[phase];
            const prevSigned = idx === 0 || c.checklist?.[meta.checklist_order[idx - 1]]?.signed_at;
            const a = answers[phase] || {};
            return (
              <div key={phase} className={`ot-phase${signed ? ' signed' : ''}`}>
                <h4>{signed ? <CheckCircle2 size={16} /> : <Circle size={16} />} {def.label}</h4>
                {def.items.map((it) => {
                  const v = signed ? signed.items?.[it.key] : a[it.key];
                  return (
                    <div key={it.key} className="ot-check-item">
                      <span>{it.label}</span>
                      <div className="ot-yn">
                        {['YES', ...(it.na ? ['NA'] : [])].map((opt) => (
                          <button key={opt} type="button" disabled={Boolean(signed) || !prevSigned || closed} className={v === opt ? 'on' : ''}
                            onClick={() => setAnswers({ ...answers, [phase]: { ...a, [it.key]: opt } })}>
                            {opt === 'YES' ? 'Confirmed' : 'N/A'}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
                {signed ? (
                  <p className="rx-muted">Signed by {signed.signed_by_name} · {fmtDateTime(signed.signed_at)}{signed.notes ? ` · ${signed.notes}` : ''}</p>
                ) : !closed && prevSigned ? (
                  <div className="ot-phase-actions">
                    <button type="button" className="btn btn-secondary rx-sm" onClick={() => setAnswers({ ...answers, [phase]: Object.fromEntries(def.items.map((it) => [it.key, 'YES'])) })}>Confirm all</button>
                    <button type="button" className="btn btn-primary rx-sm" disabled={busy === phase} onClick={() => call(phase, `/checklist/${phase}`, 'POST', { items: a }, `${def.label.split(' (')[0]} signed`)}>
                      Sign {def.label.split(' (')[0]}
                    </button>
                  </div>
                ) : !prevSigned ? <p className="rx-muted">Complete the previous phase first.</p> : null}
              </div>
            );
          })}
        </div>
      )}

      {step === 'intraop' && (
        <div>
          <div className="ot-grid-3">
            <label className="ot-field"><span>Position</span><input className="form-input" disabled={closed} value={intraop.position || ''} onChange={(e) => setIntraop({ ...intraop, position: e.target.value })} placeholder="Supine / lithotomy / prone…" /></label>
            <label className="ot-field"><span>Blood loss (ml)</span><input type="number" className="form-input" disabled={closed} value={intraop.blood_loss_ml ?? ''} onChange={(e) => setIntraop({ ...intraop, blood_loss_ml: e.target.value })} /></label>
            <label className="ot-field"><span>Urine output (ml)</span><input type="number" className="form-input" disabled={closed} value={intraop.urine_output_ml ?? ''} onChange={(e) => setIntraop({ ...intraop, urine_output_ml: e.target.value })} /></label>
          </div>
          {[['findings', 'Operative findings'], ['procedure_done', 'Procedure performed'], ['drains', 'Drains'], ['complications', 'Complications']].map(([k, l]) => (
            <label key={k} className="ot-field"><span>{l}</span><VoiceTextarea rows={2} disabled={closed} value={intraop[k]} onChange={(v) => setIntraop({ ...intraop, [k]: v })} /></label>
          ))}
          <h4>Counts</h4>
          <div className="ot-grid-3">
            {['swabs', 'instruments', 'needles'].map((k) => (
              <label key={k} className="ot-field"><span>{k[0].toUpperCase() + k.slice(1)}</span>
                <select className="form-select" disabled={closed} value={intraop.counts?.[k] || ''} onChange={(e) => setIntraop({ ...intraop, counts: { ...(intraop.counts || {}), [k]: e.target.value } })}>
                  <option value="">—</option><option value="CORRECT">Correct</option><option value="INCORRECT">Incorrect — see note</option>
                </select>
              </label>
            ))}
          </div>
          <h4>Specimens</h4>
          <RowsEditor rows={intraop.specimens || []} setRows={(r) => setIntraop({ ...intraop, specimens: r })} disabled={closed} addLabel="Add specimen" cols={[['name', 'Specimen'], ['destination', 'Sent to']]} />
          <h4>Blood transfusion</h4>
          <RowsEditor rows={intraop.blood_transfusions || []} setRows={(r) => setIntraop({ ...intraop, blood_transfusions: r })} disabled={closed} addLabel="Add unit"
            cols={[['time', 'Time', 80], ['component', 'Component'], ['bag_no', 'Bag no.'], ['volume_ml', 'ml', 70], ['reaction', 'Reaction']]} />
          {!closed && <button type="button" className="btn btn-primary" style={{ marginTop: 10 }} disabled={busy === 'intraop'} onClick={() => call('intraop', '/intraop', 'PUT', intraop, 'Intra-op record saved')}>Save intra-op record</button>}
        </div>
      )}

      {step === 'anaesthesia' && (
        <div>
          <div className="rx-grid-2">
            <label className="ot-field"><span>Technique</span><input className="form-input" disabled={closed} value={anaes.technique || ''} onChange={(e) => setAnaes({ ...anaes, technique: e.target.value })} placeholder="GA with ETT 7.5 / SAB L3-4 25G…" /></label>
            <label className="ot-field"><span>Airway</span><input className="form-input" disabled={closed} value={anaes.airway || ''} onChange={(e) => setAnaes({ ...anaes, airway: e.target.value })} /></label>
          </div>
          <h4>Vitals chart</h4>
          <RowsEditor rows={anaes.vitals || []} setRows={(r) => setAnaes({ ...anaes, vitals: r })} disabled={closed} addLabel="Add reading"
            cols={[['time', 'Time', 80], ['hr', 'HR', 60], ['sbp', 'SBP', 60], ['dbp', 'DBP', 60], ['spo2', 'SpO2', 60], ['etco2', 'EtCO2', 60], ['temp', 'Temp', 60]]} />
          <h4>Drugs</h4>
          <RowsEditor rows={anaes.drugs || []} setRows={(r) => setAnaes({ ...anaes, drugs: r })} disabled={closed} addLabel="Add drug" cols={[['time', 'Time', 80], ['drug', 'Drug'], ['dose', 'Dose'], ['route', 'Route', 80]]} />
          <h4>Fluids</h4>
          <RowsEditor rows={anaes.fluids || []} setRows={(r) => setAnaes({ ...anaes, fluids: r })} disabled={closed} addLabel="Add fluid" cols={[['time', 'Time', 80], ['fluid', 'Fluid'], ['volume_ml', 'ml', 80]]} />
          <label className="ot-field"><span>Events</span><VoiceTextarea rows={2} disabled={closed} value={anaes.events} onChange={(v) => setAnaes({ ...anaes, events: v })} /></label>
          {!closed && <button type="button" className="btn btn-primary" disabled={busy === 'anaes'} onClick={() => call('anaes', '/anaesthesia', 'PUT', anaes, 'Anaesthesia record saved')}>Save anaesthesia record</button>}
        </div>
      )}

      {step === 'items' && (
        <div>
          <table className="rx-mini-table">
            <thead><tr><th>Type</th><th>Item</th><th>Batch / Serial</th><th>Qty</th><th>Billing</th><th>Added</th><th /></tr></thead>
            <tbody>
              {c.items.length === 0 ? <tr><td colSpan={7} className="rx-muted">Nothing recorded yet.</td></tr> : c.items.map((it) => (
                <tr key={it.id}>
                  <td>{it.item_type === 'IMPLANT' ? 'Implant' : 'Consumable'}</td>
                  <td>{it.name}{it.manufacturer ? <div className="rx-muted">{it.manufacturer}</div> : null}</td>
                  <td>{[it.batch_no && `B: ${it.batch_no}`, it.serial_no && `S/N: ${it.serial_no}`].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{Number(it.qty)}</td>
                  <td>{it.store_item_id ? 'Store issue (auto-billed)' : Number(it.unit_price) > 0 ? `₹${Number(it.unit_price)} each` : 'Not billed'}</td>
                  <td className="rx-muted">{it.added_by_name}</td>
                  <td>{!closed && !c.billed_at && <button type="button" className="rx-icon-btn danger" onClick={() => call('delitem', `/items/${it.id}`, 'DELETE', null, 'Item removed')}><Trash2 size={13} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!closed && (
            <div className="ot-additem">
              <h4>Add implant / consumable</h4>
              <div className="ot-grid-3">
                <label className="ot-field"><span>Type</span>
                  <select className="form-select" value={item.item_type} onChange={(e) => setItem({ ...item, item_type: e.target.value })}>
                    <option value="CONSUMABLE">Consumable</option><option value="IMPLANT">Implant</option>
                  </select>
                </label>
                <label className="ot-field"><span>From store (issues stock)</span>
                  <select className="form-select" value={item.store_item_id || ''} onChange={(e) => setItem({ ...item, store_item_id: e.target.value || undefined, name: e.target.value ? '' : item.name })}>
                    <option value="">Not from store (enter below)</option>
                    {store.items.map((s) => <option key={s.id} value={s.id}>{s.name} ({Number(s.qty_on_hand)} {s.uom})</option>)}
                  </select>
                </label>
                {item.store_item_id ? (
                  <label className="ot-field"><span>Issue from</span>
                    <select className="form-select" value={item.store_location_id || ''} onChange={(e) => setItem({ ...item, store_location_id: e.target.value })}>
                      <option value="">Choose…</option>{store.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                    </select>
                  </label>
                ) : (
                  <label className="ot-field"><span>Item name</span><input className="form-input" value={item.name || ''} onChange={(e) => setItem({ ...item, name: e.target.value })} /></label>
                )}
              </div>
              <div className="ot-grid-3">
                <label className="ot-field"><span>Batch no.</span><input className="form-input" value={item.batch_no || ''} onChange={(e) => setItem({ ...item, batch_no: e.target.value })} /></label>
                <label className="ot-field"><span>Serial no.{item.item_type === 'IMPLANT' ? ' *' : ''}</span><input className="form-input" value={item.serial_no || ''} onChange={(e) => setItem({ ...item, serial_no: e.target.value })} /></label>
                <label className="ot-field"><span>Manufacturer</span><input className="form-input" value={item.manufacturer || ''} onChange={(e) => setItem({ ...item, manufacturer: e.target.value })} /></label>
              </div>
              <div className="ot-grid-3">
                <label className="ot-field"><span>Quantity</span><input type="number" min={1} className="form-input" value={item.qty} onChange={(e) => setItem({ ...item, qty: e.target.value })} /></label>
                {!item.store_item_id && <label className="ot-field"><span>Unit price ₹ (billed)</span><input type="number" min={0} className="form-input" value={item.unit_price || ''} onChange={(e) => setItem({ ...item, unit_price: e.target.value })} /></label>}
                <div className="ot-field"><span>&nbsp;</span><button type="button" className="btn btn-primary" disabled={busy === 'item'} onClick={addItem}>Record item</button></div>
              </div>
              <p className="rx-muted">Implants need a batch or serial number for traceability (recalls / registries).</p>
            </div>
          )}
        </div>
      )}

      {step === 'opnote' && (
        <div>
          {c.op_note_signed_at ? (
            <>
              <div className="rx-alert rx-alert-info">Signed by {c.op_note_signed_by_name} · {fmtDateTime(c.op_note_signed_at)} — locked.</div>
              <pre className="ot-opnote">{c.op_note}</pre>
            </>
          ) : (
            <>
              <label className="ot-field"><span>Surgeon dictation (optional — for the AI draft)</span>
                <VoiceTextarea rows={3} value={dictation} onChange={setDictation} placeholder="Speak the steps: ports, findings, structures clipped, specimen, closure…" />
              </label>
              <button type="button" className="btn btn-secondary rx-sm" disabled={busy === 'ai'} onClick={draftOpNote}>
                {busy === 'ai' ? <Loader2 size={14} className="rx-spin" /> : <Sparkles size={14} />} Draft operative note with AI
              </button>
              <label className="ot-field" style={{ marginTop: 10 }}><span>Operative note</span>
                <VoiceTextarea rows={16} value={opNote} onChange={setOpNote} />
              </label>
              <div className="rx-actions">
                <button type="button" className="btn btn-secondary" disabled={busy === 'note'} onClick={() => call('note', '/op-note', 'PUT', { op_note: opNote }, 'Operative note saved')}>Save note</button>
                <button type="button" className="btn btn-success" disabled={busy === 'sign' || !['IN_OT', 'RECOVERY', 'COMPLETED'].includes(c.status)}
                  onClick={async () => {
                    if (opNote !== (c.op_note || '')) {
                      const saved = await call('note', '/op-note', 'PUT', { op_note: opNote });
                      if (!saved) return;
                    }
                    call('sign', '/op-note/sign', 'POST', null, 'Operative note signed');
                  }}>
                  Save & sign
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {step === 'recovery' && (
        <div>
          <h4>Aldrete score (≥ 9 to shift out)</h4>
          <div className="rx-table-wrap">
            <table className="rx-table">
              <thead><tr><th>Time</th>{meta.aldrete_fields.map((f) => <th key={f.key}>{f.label}</th>)}<th>Total</th></tr></thead>
              <tbody>
                {(recovery.aldrete || []).map((row, i) => {
                  const total = meta.aldrete_fields.reduce((s, f) => s + (Number(row[f.key]) || 0), 0);
                  return (
                    <tr key={i}>
                      <td>{/^\d\d:\d\d$/.test(row.time) ? row.time : fmtTime(row.time)}</td>
                      {meta.aldrete_fields.map((f) => (
                        <td key={f.key}>
                          <select className="form-select" disabled={closed} value={row[f.key] ?? 0} onChange={(e) => setRecovery({ ...recovery, aldrete: recovery.aldrete.map((x, j) => (j === i ? { ...x, [f.key]: Number(e.target.value) } : x)) })}>
                            {f.options.map((o, n) => <option key={n} value={n}>{o}</option>)}
                          </select>
                        </td>
                      ))}
                      <td><b className={total >= 9 ? 'ot-ok' : 'ot-bad'}>{total}/10</b></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!closed && (
            <button type="button" className="btn btn-secondary rx-sm" onClick={() => setRecovery({ ...recovery, aldrete: [...(recovery.aldrete || []), { time: nowLocal(), activity: 0, respiration: 0, circulation: 0, consciousness: 0, spo2: 0 }] })}>
              <Plus size={13} /> Add assessment
            </button>
          )}
          <div className="rx-grid-2" style={{ marginTop: 10 }}>
            <label className="ot-field"><span>Pain score (0–10)</span><input className="form-input" disabled={closed} value={recovery.pain_score || ''} onChange={(e) => setRecovery({ ...recovery, pain_score: e.target.value })} /></label>
            <label className="ot-field"><span>Shifted to</span><input className="form-input" disabled={closed} value={recovery.shifted_to || ''} onChange={(e) => setRecovery({ ...recovery, shifted_to: e.target.value })} placeholder="Ward / ICU / bed" /></label>
          </div>
          <label className="ot-field"><span>Post-operative orders</span><VoiceTextarea rows={4} disabled={closed} value={recovery.post_op_orders} onChange={(v) => setRecovery({ ...recovery, post_op_orders: v })} placeholder="NPO, IV fluids, analgesia, antibiotics, drain care, monitoring…" /></label>
          <label className="ot-field"><span>Recovery notes</span><VoiceTextarea rows={2} disabled={closed} value={recovery.notes} onChange={(v) => setRecovery({ ...recovery, notes: v })} /></label>
          {!closed && <button type="button" className="btn btn-primary" disabled={busy === 'rec' || !['IN_OT', 'RECOVERY'].includes(c.status)} onClick={() => call('rec', '/recovery', 'PUT', recovery, 'Recovery record saved')}>Save recovery record</button>}
        </div>
      )}

      {step === 'log' && (
        <table className="rx-mini-table">
          <thead><tr><th>When</th><th>Event</th><th>By</th><th>Details</th></tr></thead>
          <tbody>
            {c.events.map((ev) => (
              <tr key={ev.id}>
                <td>{fmtDateTime(ev.created_at)}</td>
                <td>{ev.event.replace(/_/g, ' ').toLowerCase()}{ev.to_status ? ` → ${ev.to_status}` : ''}</td>
                <td>{ev.user_name || '—'}</td>
                <td className="rx-muted">{Object.keys(ev.details || {}).length ? JSON.stringify(ev.details).slice(0, 160) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {transitionModal === 'cancel' && <CancelModal reasons={meta.cancel_reasons} onClose={() => setTransitionModal(null)} onSubmit={(reason) => transition('CANCELLED', { reason })} />}
      {transitionModal === 'override' && (
        <CancelModal
          title="Close case with Aldrete below 9?"
          help={lastTotal == null ? 'No Aldrete score recorded. Record one in Recovery, or give a reason to override.' : `Latest Aldrete is ${lastTotal}/10. Give a reason to shift anyway (e.g. shifted to ICU).`}
          reasons={['Shifted to ICU for monitoring', 'Shifted to HDU', 'Other']}
          confirm="Close case"
          onClose={() => setTransitionModal(null)}
          onSubmit={(reason) => transition('COMPLETED', { override_reason: reason })}
        />
      )}
    </Modal>
  );
}

function CancelModal({ title = 'Cancel surgery', help = 'The reason is kept for OT analytics.', reasons, confirm = 'Cancel surgery', onClose, onSubmit }) {
  const [reason, setReason] = useState(reasons[0]);
  const [other, setOther] = useState('');
  const final = reason === 'Other' ? other.trim() : reason;
  return (
    <Modal title={title} subtitle={help} onClose={onClose} width={480}
      footer={<><button type="button" className="btn btn-secondary" onClick={onClose}>Back</button><button type="button" className="btn btn-danger" disabled={!final} onClick={() => onSubmit(final)}>{confirm}</button></>}>
      <select className="form-select" value={reason} onChange={(e) => setReason(e.target.value)}>{reasons.map((r) => <option key={r}>{r}</option>)}</select>
      {reason === 'Other' && <input className="form-input" style={{ marginTop: 8 }} placeholder="Reason" value={other} onChange={(e) => setOther(e.target.value)} />}
    </Modal>
  );
}
