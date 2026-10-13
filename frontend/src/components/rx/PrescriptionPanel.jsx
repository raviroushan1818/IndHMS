import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BookMarked, Camera, Check, ChevronDown, Copy, FileSignature, FileText, History, Languages,
  Loader2, MessageCircle, Mic, PenLine, Printer, Save, Sparkles, Stethoscope, Trash2, UserCog, X,
} from 'lucide-react';
import { api, fetchPdfBlob } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { VoiceTextarea } from '../voice/MicButton';
import { Modal } from './Modal';
import { RxItemsEditor, itemFromDrug, newKey } from './RxItemsEditor';
import { CaseSheetEditor } from './CaseSheetEditor';
import { ScribeRecorder } from './ScribeRecorder';
import { printPrescription, openWhatsApp } from './printRx';
import { addDays, recalcItem } from './rxCalc';
import './rx.css';

const EMPTY = { items: [], caseSheet: {}, careAdvice: '', diet: '', extraNotes: '', language: 'hi', followUp: '', layoutId: null };

function fromServer(p) {
  if (!p) return { ...EMPTY };
  return {
    items: (p.items || []).map((i) => ({ ...i, _key: i.id || newKey() })),
    caseSheet: p.case_sheet || {},
    careAdvice: p.care_advice || '',
    diet: p.diet_instructions || '',
    extraNotes: p.extra_notes || '',
    language: p.language || 'en',
    followUp: p.follow_up_at ? String(p.follow_up_at).slice(0, 10) : '',
    layoutId: p.layout_id || null,
  };
}

function AlertList({ alerts }) {
  if (!alerts?.length) return null;
  return (
    <div className="rx-alerts">
      {alerts.map((a, i) => (
        <div key={i} className={`rx-alert rx-alert-${a.severity.toLowerCase()}`}>
          <AlertTriangle size={14} />
          <span><b>{a.type === 'INTERACTION' ? 'Interaction' : a.type.charAt(0) + a.type.slice(1).toLowerCase()}:</b> {a.message}</span>
        </div>
      ))}
    </div>
  );
}

export const PrescriptionPanel = forwardRef(function PrescriptionPanel(
  { encounterId, encounter, vitals, complaints, diagnoses, clinicalNotes, notify, onBeforeSign, onApplyStructured, onAddDiagnosis },
  ref
) {
  const [meta, setMeta] = useState(null);
  const [server, setServer] = useState(null); // GET /api/rx/encounters/:id
  const [form, setForm] = useState(EMPTY);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [layouts, setLayouts] = useState([]);
  const [orderSets, setOrderSets] = useState([]);
  const [modal, setModal] = useState(null); // ack | history | profile | photo | orderset | plan | dx | summary | scribe | amend | cancel
  const [modalData, setModalData] = useState(null);
  const [openCase, setOpenCase] = useState(true);
  const [photoUrl, setPhotoUrl] = useState('');
  const loadedFor = useRef(null);
  const saveTimer = useRef(null);
  const checkTimer = useRef(null);

  const rx = server?.prescription || null;
  const status = rx?.status || 'NEW';
  const readonly = status === 'SIGNED';
  const patient = server?.patient;
  const layoutCfg = useMemo(() => {
    const chosen = layouts.find((l) => l.id === form.layoutId);
    return chosen?.config || server?.layout?.config;
  }, [layouts, form.layoutId, server]);

  const load = useCallback(async () => {
    if (!encounterId) return;
    try {
      const r = await api(`/api/rx/encounters/${encounterId}`);
      setServer(r);
      setForm(fromServer(r.prescription));
      setAlerts(r.alerts || []);
      setDirty(false);
      loadedFor.current = encounterId;
    } catch (e) {
      notify.error('Prescription unavailable', humanizeHospitalError(e));
    }
  }, [encounterId, notify]);

  useEffect(() => {
    api('/api/rx/meta').then(setMeta).catch(() => {});
    api('/api/rx-layouts').then((r) => setLayouts(Array.isArray(r) ? r : [])).catch(() => {});
  }, []);

  useEffect(() => {
    setServer(null);
    setForm(EMPTY);
    load();
  }, [load]);

  useEffect(() => {
    let url = '';
    setPhotoUrl('');
    if (server?.patient?.has_photo) {
      fetchPdfBlob(`/api/rx/patients/${encodeURIComponent(server.patient.uhid)}/photo`)
        .then((u) => {
          url = u;
          setPhotoUrl(u);
        })
        .catch(() => {});
    }
    return () => url && URL.revokeObjectURL(url);
  }, [server?.patient?.uhid, server?.patient?.has_photo, server?.patient?.photo_rev]);

  const diagnosisCodes = useMemo(() => (diagnoses || []).map((d) => d.code).filter(Boolean).join(','), [diagnoses]);
  useEffect(() => {
    api(`/api/rx/order-sets${diagnosisCodes ? `?diagnosis_codes=${encodeURIComponent(diagnosisCodes)}` : ''}`)
      .then((r) => setOrderSets(Array.isArray(r) ? r : []))
      .catch(() => setOrderSets([]));
  }, [diagnosisCodes]);

  const patch = (p) => {
    setForm((f) => ({ ...f, ...p }));
    setDirty(true);
  };

  const payload = (f = form, extra = {}) => ({
    items: f.items,
    case_sheet: f.caseSheet,
    care_advice: f.careAdvice,
    diet_instructions: f.diet,
    extra_notes: f.extraNotes,
    language: f.language,
    follow_up_at: f.followUp || null,
    layout_id: f.layoutId,
    ...extra,
  });

  const saveDraft = useCallback(
    async ({ silent = false, aiAssisted = false } = {}) => {
      if (!encounterId || readonly) return server?.prescription || null;
      const hasContent = form.items.length || form.careAdvice || form.diet || form.extraNotes || Object.values(form.caseSheet).some(Boolean);
      if (!hasContent && !rx) return null;
      setSaving(true);
      try {
        const r = await api(`/api/rx/encounters/${encounterId}/draft`, { method: 'PUT', body: JSON.stringify(payload(form, { ai_assisted: aiAssisted })) });
        setServer((s) => ({ ...(s || {}), prescription: r.prescription }));
        setAlerts(r.alerts || []);
        setDirty(false);
        if (!silent) notify.success('Prescription draft saved');
        return r.prescription;
      } catch (e) {
        if (!silent) notify.error('Could not save prescription', humanizeHospitalError(e));
        throw e;
      } finally {
        setSaving(false);
      }
    },
    [encounterId, readonly, form, rx, server, notify]
  );

  useImperativeHandle(ref, () => ({ saveDraft: () => (dirty ? saveDraft({ silent: true }) : null), isDirty: () => dirty }), [saveDraft, dirty]);

  // Autosave 3 s after the last change
  useEffect(() => {
    if (!dirty || readonly) return undefined;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveDraft({ silent: true }).catch(() => {}), 3000);
    return () => clearTimeout(saveTimer.current);
  }, [dirty, form, readonly, saveDraft]);

  // Live safety check while editing
  useEffect(() => {
    if (readonly || !encounterId || loadedFor.current !== encounterId) return undefined;
    clearTimeout(checkTimer.current);
    checkTimer.current = setTimeout(() => {
      api(`/api/rx/encounters/${encounterId}/check`, { method: 'POST', body: JSON.stringify({ items: form.items, case_sheet: form.caseSheet }) })
        .then((r) => setAlerts(r.alerts || []))
        .catch(() => {});
    }, 600);
    return () => clearTimeout(checkTimer.current);
  }, [form.items, form.caseSheet, encounterId, readonly]);

  const doPrint = async (prescriptionId, channel = 'print', style) => {
    const data = await api(`/api/rx/${prescriptionId}/print-data`);
    await printPrescription(data, { channel, style });
    api(`/api/rx/${prescriptionId}/printed`, { method: 'POST', body: JSON.stringify({ channel }) }).catch(() => {});
    return data;
  };

  const sign = async (acknowledge = false) => {
    try {
      setBusy('sign');
      await onBeforeSign?.();
      const draft = dirty || !rx ? await saveDraft({ silent: true }) : rx;
      if (!draft) {
        notify.warning('Nothing to sign', 'Add medicines, advice or findings first.');
        return;
      }
      const r = await api(`/api/rx/${draft.id}/sign`, { method: 'POST', body: JSON.stringify({ acknowledge_alerts: acknowledge }) });
      notify.success('Prescription signed', r.prescription.rx_no);
      setModal(null);
      await load();
      await doPrint(r.prescription.id, 'print');
    } catch (e) {
      if (e.status === 409 && e.data?.needs_acknowledgement) {
        setModalData(e.data.alerts);
        setModal('ack');
      } else {
        notify.error('Could not sign', humanizeHospitalError(e));
      }
    } finally {
      setBusy('');
    }
  };

  const amend = async (reason) => {
    try {
      await api(`/api/rx/${rx.id}/amend`, { method: 'POST', body: JSON.stringify({ reason }) });
      setModal(null);
      await load();
      notify.info('Amendment started', 'Edit and sign the new version. The old one stays on record.');
    } catch (e) {
      notify.error('Could not amend', humanizeHospitalError(e));
    }
  };

  const cancelRx = async (reason) => {
    try {
      await api(`/api/rx/${rx.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
      setModal(null);
      await load();
      notify.success('Prescription cancelled');
    } catch (e) {
      notify.error('Could not cancel', humanizeHospitalError(e));
    }
  };

  const discard = async () => {
    if (!rx || rx.status !== 'DRAFT') {
      setForm(EMPTY);
      setDirty(false);
      return;
    }
    try {
      await api(`/api/rx/${rx.id}/discard`, { method: 'POST' });
      await load();
    } catch (e) {
      notify.error('Could not discard', humanizeHospitalError(e));
    }
  };

  const addAllergy = async ({ allergen, reaction, severity, allergen_type }) => {
    try {
      await api(`/api/rx/patients/${encodeURIComponent(patient.uhid)}/allergies`, {
        method: 'POST',
        body: JSON.stringify({ allergen, reaction, severity, allergen_type }),
      });
      setModal(null);
      await load();
    } catch (e) {
      notify.error('Could not add allergy', humanizeHospitalError(e));
    }
  };

  const removeAllergy = async (id) => {
    try {
      await api(`/api/rx/allergies/${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      notify.error('Could not remove allergy', humanizeHospitalError(e));
    }
  };

  const mergeItems = (incoming) => {
    const existing = new Set(form.items.map((i) => i.drug_code || i.drug_name));
    const add = incoming.filter((i) => !existing.has(i.drug_code || i.drug_name)).map((i) => recalcItem({ ...i, _key: newKey(), id: undefined }));
    patch({ items: [...form.items, ...add] });
    return add.length;
  };

  const applyOrderSet = async (os) => {
    try {
      const p = await api(`/api/rx/order-sets/${os.id}/use`, { method: 'POST' });
      const added = mergeItems(p.items || []);
      setForm((f) => ({
        ...f,
        careAdvice: [f.careAdvice, p.care_advice].filter(Boolean).join('\n'),
        diet: [f.diet, p.diet_instructions].filter(Boolean).join('\n'),
        followUp: f.followUp || (p.follow_up_days ? addDays(p.follow_up_days) : ''),
      }));
      setDirty(true);
      notify.success(`Order set applied`, `${added} medicine(s) added from “${os.name}”.`);
    } catch (e) {
      notify.error('Could not apply order set', humanizeHospitalError(e));
    }
  };

  const saveOrderSet = async (name, shared) => {
    try {
      await api('/api/rx/order-sets', {
        method: 'POST',
        body: JSON.stringify({
          name,
          shared,
          diagnosis_codes: (diagnoses || []).map((d) => d.code).filter((c) => c && !String(c).startsWith('CUSTOM-')),
          payload: { items: form.items, care_advice: form.careAdvice, diet_instructions: form.diet },
        }),
      });
      setModal(null);
      setOrderSets(await api(`/api/rx/order-sets${diagnosisCodes ? `?diagnosis_codes=${encodeURIComponent(diagnosisCodes)}` : ''}`));
      notify.success('Order set saved', name);
    } catch (e) {
      notify.error('Could not save order set', humanizeHospitalError(e));
    }
  };

  const copyFrom = async (prevId) => {
    try {
      const items = await api(`/api/rx/${prevId}/items`);
      const n = mergeItems(items);
      setModal(null);
      notify.success('Copied from previous prescription', `${n} medicine(s) added.`);
    } catch (e) {
      notify.error('Copy failed', humanizeHospitalError(e));
    }
  };

  /* ---------- AI ---------- */
  const aiOn = meta?.ai_enabled;
  const liveContext = () => ({
    encounter_id: encounterId,
    complaints: (complaints || []).map((c) => c.text || c.name),
    diagnoses: (diagnoses || []).map((d) => ({ code: d.code, label: d.label || d.name })),
    vitals,
    case_sheet: form.caseSheet,
  });

  const aiDiagnosis = async () => {
    try {
      setBusy('dx');
      const r = await api('/api/ai/suggest-diagnosis', { method: 'POST', body: JSON.stringify({ ...liveContext(), notes: clinicalNotes || '' }) });
      setModalData(r);
      setModal('dx');
    } catch (e) {
      notify.error('AI diagnosis', humanizeHospitalError(e));
    } finally {
      setBusy('');
    }
  };

  const aiPlan = async () => {
    try {
      setBusy('plan');
      const r = await api('/api/ai/suggest-treatment', { method: 'POST', body: JSON.stringify({ ...liveContext(), current_items: form.items }) });
      setModalData({ ...r, picked: r.items.map(() => true), useAdvice: Boolean(r.care_advice), useDiet: Boolean(r.diet_instructions) });
      setModal('plan');
    } catch (e) {
      notify.error('AI treatment plan', humanizeHospitalError(e));
    } finally {
      setBusy('');
    }
  };

  const applyPlan = () => {
    const d = modalData;
    const chosen = d.items.filter((_, i) => d.picked[i]).map((i) => ({ ...i, instructions: i.reason ? '' : i.instructions }));
    mergeItems(chosen);
    setForm((f) => ({
      ...f,
      careAdvice: d.useAdvice ? [f.careAdvice, d.care_advice].filter(Boolean).join('\n') : f.careAdvice,
      diet: d.useDiet ? [f.diet, d.diet_instructions].filter(Boolean).join('\n') : f.diet,
      followUp: f.followUp || (d.follow_up_days ? addDays(d.follow_up_days) : ''),
    }));
    setDirty(true);
    setModal(null);
    saveDraft({ silent: true, aiAssisted: true }).catch(() => {});
  };

  const applyStructured = async (s) => {
    if (!s) return;
    onApplyStructured?.(s);
    const cs = { ...form.caseSheet };
    for (const k of ['history_present_illness', 'pmh', 'past_medication', 'family_history']) if (s[k]) cs[k] = s[k];
    for (const [k, v] of Object.entries(s.general_exam || {})) if (v) cs[k] = v;
    for (const [k, v] of Object.entries(s.systemic_exam || {})) if (v) cs[k] = v;
    if (s.investigations?.length) cs.investigations_note = [cs.investigations_note, s.investigations.join(', ')].filter(Boolean).join('\n');
    const meds = [];
    for (const m of s.medicines || []) {
      const line = [m.name, m.dose, m.frequency, m.timing, m.duration_days ? `${m.duration_days}d` : ''].filter(Boolean).join(' ');
      try {
        const r = await api('/api/rx/parse', { method: 'POST', body: JSON.stringify({ line, age_years: patient?.age_years, weight_kg: vitals?.weight_kg || null }) });
        meds.push(recalcItem({ ...r.item, _key: newKey() }));
      } catch {
        meds.push(itemFromDrug(null, { query: m.name }));
      }
    }
    setForm((f) => {
      const existing = new Set(f.items.map((i) => i.drug_code || i.drug_name));
      return {
        ...f,
        caseSheet: cs,
        items: [...f.items, ...meds.filter((i) => !existing.has(i.drug_code || i.drug_name))],
        careAdvice: s.care_advice ? [f.careAdvice, s.care_advice].filter(Boolean).join('\n') : f.careAdvice,
        diet: s.diet_instructions ? [f.diet, s.diet_instructions].filter(Boolean).join('\n') : f.diet,
        followUp: f.followUp || (s.follow_up_days ? addDays(Number(s.follow_up_days)) : ''),
      };
    });
    setDirty(true);
  };

  const aiStructure = async () => {
    const text = [clinicalNotes, form.caseSheet.history_present_illness].filter(Boolean).join('\n');
    if (!text.trim()) {
      notify.warning('Nothing to structure', 'Dictate or type your consultation into Clinical notes first.');
      return;
    }
    try {
      setBusy('structure');
      const s = await api('/api/ai/structure-notes', { method: 'POST', body: JSON.stringify({ encounter_id: encounterId, text }) });
      await applyStructured(s);
      notify.success('Notes structured by AI', 'Fields filled as a draft — review before signing.');
    } catch (e) {
      notify.error('AI structuring', humanizeHospitalError(e));
    } finally {
      setBusy('');
    }
  };

  const aiSummary = async () => {
    try {
      setBusy('summary');
      const r = await api('/api/ai/patient-summary', { method: 'POST', body: JSON.stringify({ uhid: patient.uhid }) });
      setModalData(r);
      setModal('summary');
    } catch (e) {
      notify.error('AI summary', humanizeHospitalError(e));
    } finally {
      setBusy('');
    }
  };

  const translate = async () => {
    try {
      setBusy('translate');
      const draft = await saveDraft({ silent: true });
      if (!draft) return;
      const r = await api(`/api/rx/${draft.id}/translate`, { method: 'POST', body: JSON.stringify({ language: form.language }) });
      setForm((f) => ({
        ...f,
        items: f.items.map((it, i) => ({ ...it, instructions_local: r.items[i]?.instructions_local || it.instructions_local })),
      }));
      notify.success('Translated', 'Regional instructions added — review them before signing.');
    } catch (e) {
      notify.error('Translation failed', humanizeHospitalError(e));
    } finally {
      setBusy('');
    }
  };

  if (!encounterId) return null;
  const versions = server?.versions || [];
  const female = /^f/i.test(encounter?.gender || '');

  return (
    <section className="visit-section rx-panel" data-tour="rx-panel">
      <div className="rx-head">
        <h3>
          <FileSignature size={18} /> Prescription
          <span className={`rx-status rx-status-${status.toLowerCase()}`}>
            {status === 'NEW' ? 'New' : status === 'DRAFT' ? `Draft${rx?.version > 1 ? ` v${rx.version}` : ''}` : `${status} · ${rx.rx_no}`}
          </span>
          {saving ? <span className="rx-muted rx-saving"><Loader2 size={12} className="rx-spin" /> saving…</span> : dirty ? <span className="rx-muted">unsaved</span> : rx ? <span className="rx-muted"><Check size={12} /> saved</span> : null}
        </h3>
        <div className="rx-head-actions">
          <select
            className="form-select rx-compact"
            title="Print layout"
            value={form.layoutId || server?.layout?.id || ''}
            disabled={readonly}
            onChange={(e) => patch({ layoutId: e.target.value || null })}
          >
            {layouts.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}{l.scope !== 'HOSPITAL' ? ` (${l.scope.toLowerCase()})` : ''}
              </option>
            ))}
          </select>
          <select className="form-select rx-compact" title="Patient language" value={form.language} disabled={readonly} onChange={(e) => patch({ language: e.target.value })}>
            {(meta?.languages || [{ code: 'en', label: 'English only' }, { code: 'hi', label: 'English + Hindi' }]).map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          {versions.length > 0 && (
            <button type="button" className="rx-icon-btn" title="Versions & history" onClick={() => setModal('versions')}>
              <History size={16} />
            </button>
          )}
          <button type="button" className="rx-icon-btn" title="My prescription header & signature" onClick={() => setModal('profile')}>
            <UserCog size={16} />
          </button>
        </div>
      </div>

      {/* Patient strip: photo + allergies */}
      <div className="rx-patient-strip">
        <button type="button" className="rx-photo-btn" onClick={() => setModal('photo')} title="Patient photo (prints on case sheet)">
          {photoUrl ? <img src={photoUrl} alt="" /> : <Camera size={18} />}
        </button>
        <div className="rx-allergy-row">
          <span className="rx-field-label">Allergies:</span>
          {(server?.allergies || []).length === 0 ? <span className="rx-muted">None recorded</span> : null}
          {(server?.allergies || []).map((a) => (
            <span key={a.id} className={`rx-allergy-chip sev-${String(a.severity).toLowerCase()}`} title={a.reaction || ''}>
              {a.allergen}{a.reaction ? ` (${a.reaction})` : ''}
              {!readonly && <button type="button" onClick={() => removeAllergy(a.id)} aria-label="Remove allergy"><X size={11} /></button>}
            </span>
          ))}
          <button type="button" className="rx-link-btn" onClick={() => setModal('allergy')}>+ Add allergy</button>
        </div>
        {patient?.visit_no ? <span className="rx-muted">Visit {patient.visit_no}</span> : null}
      </div>

      {aiOn && !readonly && (
        <div className="rx-ai-bar">
          <span className="rx-ai-label"><Sparkles size={14} /> AI assist</span>
          <button type="button" className="rx-ai-btn" onClick={() => setModal('scribe')}>
            <Mic size={14} /> Scribe consultation
          </button>
          <button type="button" className="rx-ai-btn" disabled={busy === 'structure'} onClick={aiStructure}>
            {busy === 'structure' ? <Loader2 size={14} className="rx-spin" /> : <PenLine size={14} />} Structure my notes
          </button>
          <button type="button" className="rx-ai-btn" disabled={busy === 'dx'} onClick={aiDiagnosis}>
            {busy === 'dx' ? <Loader2 size={14} className="rx-spin" /> : <Stethoscope size={14} />} Suggest diagnosis
          </button>
          <button type="button" className="rx-ai-btn" disabled={busy === 'plan'} onClick={aiPlan}>
            {busy === 'plan' ? <Loader2 size={14} className="rx-spin" /> : <Sparkles size={14} />} Draft treatment plan
          </button>
          <button type="button" className="rx-ai-btn" disabled={busy === 'summary'} onClick={aiSummary}>
            {busy === 'summary' ? <Loader2 size={14} className="rx-spin" /> : <FileText size={14} />} Past visits summary
          </button>
        </div>
      )}

      <div className="rx-block">
        <button type="button" className="rx-block-toggle" onClick={() => setOpenCase((o) => !o)}>
          <ChevronDown size={16} style={{ transform: openCase ? 'none' : 'rotate(-90deg)' }} /> Case sheet — history & examination
        </button>
        {openCase && meta && (
          <CaseSheetEditor
            caseSheet={form.caseSheet}
            setCaseSheet={(cs) => patch({ caseSheet: cs })}
            meta={meta}
            readonly={readonly}
            gender={encounter?.gender}
            layoutConfig={layoutCfg}
          />
        )}
      </div>

      <div className="rx-block">
        <div className="rx-block-head">
          <span className="rx-block-title">℞ Medicines</span>
          {!readonly && (
            <div className="rx-block-tools">
              <div className="rx-dropdown">
                <button type="button" className="btn btn-secondary rx-sm"><BookMarked size={14} /> Order sets</button>
                <div className="rx-dropdown-menu">
                  {orderSets.length === 0 ? <div className="rx-muted rx-pad">No order sets yet</div> : null}
                  {orderSets.map((os) => (
                    <button key={os.id} type="button" onClick={() => applyOrderSet(os)}>
                      {os.matches ? <Sparkles size={12} /> : null} {os.name}
                      <span className="rx-muted"> · {(os.payload?.items || []).length} meds{os.owner_doctor_id ? '' : ' · hospital'}</span>
                    </button>
                  ))}
                  <hr />
                  <button type="button" disabled={!form.items.length} onClick={() => setModal('orderset')}>+ Save current as order set</button>
                </div>
              </div>
              <button type="button" className="btn btn-secondary rx-sm" onClick={async () => {
                try {
                  setModalData(await api(`/api/rx/patients/${encodeURIComponent(patient.uhid)}/history`));
                  setModal('history');
                } catch (e) {
                  notify.error('History unavailable', humanizeHospitalError(e));
                }
              }}>
                <Copy size={14} /> Copy previous Rx
              </button>
              {form.language !== 'en' && form.language !== 'hi' && aiOn ? (
                <button type="button" className="btn btn-secondary rx-sm" disabled={busy === 'translate'} onClick={translate}>
                  {busy === 'translate' ? <Loader2 size={14} className="rx-spin" /> : <Languages size={14} />} Translate
                </button>
              ) : null}
            </div>
          )}
        </div>
        <RxItemsEditor
          items={form.items}
          setItems={(items) => patch({ items })}
          readonly={readonly}
          patient={patient}
          weightKg={vitals?.weight_kg}
          language={form.language}
          notify={notify}
        />
        <AlertList alerts={alerts} />
      </div>

      <div className="rx-grid-2">
        <div className="rx-field-block">
          <label className="rx-field-label">Care & advice</label>
          <VoiceTextarea rows={3} value={form.careAdvice} onChange={(v) => patch({ careAdvice: v })} disabled={readonly} />
          {!readonly && meta?.advice_library && (
            <div className="rx-advice-chips">
              {meta.advice_library.map((a) => (
                <button
                  key={a.code}
                  type="button"
                  className="rx-chip"
                  title={a.hi}
                  onClick={() => patch({ careAdvice: [form.careAdvice, form.language === 'hi' ? `${a.en} / ${a.hi}` : a.en].filter(Boolean).join('\n') })}
                >
                  {a.en.split(' ').slice(0, 4).join(' ')}…
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="rx-field-block">
          <label className="rx-field-label">Diet & general instructions</label>
          <VoiceTextarea rows={3} value={form.diet} onChange={(v) => patch({ diet: v })} disabled={readonly} />
          <label className="rx-field-label" style={{ marginTop: 10 }}>Extra notes</label>
          <VoiceTextarea rows={2} value={form.extraNotes} onChange={(v) => patch({ extraNotes: v })} disabled={readonly} placeholder="Certificates, referrals, notes to print" />
        </div>
      </div>

      <div className="rx-followup">
        <span className="rx-field-label">Follow-up</span>
        <input type="date" className="form-input rx-compact" disabled={readonly} value={form.followUp} onChange={(e) => patch({ followUp: e.target.value })} />
        {!readonly && [[3, '3 days'], [5, '5 days'], [7, '1 week'], [15, '15 days'], [30, '1 month']].map(([n, l]) => (
          <button key={n} type="button" className="rx-chip" onClick={() => patch({ followUp: addDays(n) })}>{l}</button>
        ))}
        {!readonly && form.followUp ? <button type="button" className="rx-link-btn" onClick={() => patch({ followUp: '' })}>clear</button> : null}
      </div>

      <div className="rx-actions">
        {readonly ? (
          <>
            <button type="button" className="btn btn-primary" onClick={() => doPrint(rx.id, 'print').catch((e) => notify.error('Print failed', humanizeHospitalError(e)))}>
              <Printer size={15} /> Print on letterhead
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => doPrint(rx.id, 'digital').catch((e) => notify.error('Print failed', humanizeHospitalError(e)))}>
              <FileText size={15} /> PDF / digital copy
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => doPrint(rx.id, 'print', 'BLANK').catch(() => {})} title="Print an empty pad of this layout">
              Blank pad
            </button>
            <button type="button" className="btn btn-secondary" onClick={async () => openWhatsApp(await api(`/api/rx/${rx.id}/print-data`))}>
              <MessageCircle size={15} /> WhatsApp
            </button>
            <span className="rx-spacer" />
            <button type="button" className="btn btn-secondary" onClick={() => setModal('amend')}>Amend</button>
            <button type="button" className="btn btn-danger" onClick={() => setModal('cancel')}>Cancel Rx</button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => saveDraft().catch(() => {})}>
              <Save size={15} /> Save draft
            </button>
            {rx || dirty ? (
              <button type="button" className="btn btn-secondary" onClick={discard} title="Discard this draft">
                <Trash2 size={15} />
              </button>
            ) : null}
            <span className="rx-spacer" />
            <button type="button" className="btn btn-success" disabled={busy === 'sign'} onClick={() => sign(false)}>
              {busy === 'sign' ? <Loader2 size={15} className="rx-spin" /> : <FileSignature size={15} />} Sign & print
            </button>
          </>
        )}
      </div>

      {/* ---------- Modals ---------- */}
      {modal === 'ack' && (
        <Modal
          title="Review safety alerts before signing"
          subtitle="These are rule-based checks against the patient's allergies, age and other medicines."
          onClose={() => setModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Go back & edit</button>
              <button type="button" className="btn btn-danger" onClick={() => sign(true)}>I have reviewed — sign anyway</button>
            </>
          }
        >
          <AlertList alerts={modalData} />
        </Modal>
      )}

      {(modal === 'amend' || modal === 'cancel') && (
        <ReasonModal
          title={modal === 'amend' ? 'Amend signed prescription' : 'Cancel prescription'}
          help={modal === 'amend' ? 'A new version is created for editing. The signed version is kept on record.' : 'The prescription is marked cancelled (kept for audit).'}
          danger={modal === 'cancel'}
          onClose={() => setModal(null)}
          onSubmit={(r) => (modal === 'amend' ? amend(r) : cancelRx(r))}
        />
      )}

      {modal === 'versions' && (
        <Modal title="Prescription versions" onClose={() => setModal(null)} width={560}>
          <table className="rx-mini-table">
            <thead><tr><th>Version</th><th>Status</th><th>Rx no.</th><th>Signed</th><th>Prints</th><th /></tr></thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.id}>
                  <td>v{v.version}{v.amend_reason ? <div className="rx-muted">{v.amend_reason}</div> : null}</td>
                  <td>{v.status}</td>
                  <td>{v.rx_no || '—'}</td>
                  <td>{v.signed_at ? `${new Date(v.signed_at).toLocaleString('en-IN')} · ${v.signed_by_name || ''}` : '—'}</td>
                  <td>{v.print_count}</td>
                  <td>{v.status !== 'DRAFT' ? <button type="button" className="rx-icon-btn" onClick={() => doPrint(v.id, 'digital')} title="View / print"><Printer size={14} /></button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}

      {modal === 'history' && (
        <Modal title="Copy from a previous prescription" subtitle={`${patient?.name} · ${patient?.uhid}`} onClose={() => setModal(null)}>
          {(modalData || []).filter((h) => h.encounter_id !== encounterId).length === 0 ? <p className="rx-muted">No earlier prescriptions for this patient.</p> : null}
          {(modalData || []).filter((h) => h.encounter_id !== encounterId).map((h) => (
            <div key={h.id} className="rx-history-row">
              <div>
                <b>{new Date(h.signed_at).toLocaleDateString('en-IN')}</b> · {h.rx_no} · {h.doctor_name}
                {h.diagnoses ? <div className="rx-muted">{h.diagnoses}</div> : null}
                <div className="rx-muted">{(h.items || []).map((i) => `${i.drug_name} ${i.frequency || ''}`).join(' · ')}</div>
              </div>
              <button type="button" className="btn btn-secondary rx-sm" onClick={() => copyFrom(h.id)}><Copy size={14} /> Copy</button>
            </div>
          ))}
        </Modal>
      )}

      {modal === 'allergy' && <AllergyModal onClose={() => setModal(null)} onSave={addAllergy} />}
      {modal === 'orderset' && <OrderSetModal onClose={() => setModal(null)} onSave={saveOrderSet} count={form.items.length} />}
      {modal === 'profile' && <DoctorProfileModal onClose={() => setModal(null)} notify={notify} />}
      {modal === 'photo' && patient && (
        <PhotoModal uhid={patient.uhid} onClose={() => setModal(null)} notify={notify} onSaved={async () => { setModal(null); await load(); setServer((x) => (x ? { ...x, patient: { ...x.patient, has_photo: true, photo_rev: Date.now() } } : x)); }} />
      )}
      {modal === 'scribe' && (
        <ScribeRecorder encounterId={encounterId} notify={notify} onClose={() => setModal(null)} onApply={(s) => applyStructured(s)} />
      )}

      {modal === 'dx' && modalData && (
        <Modal title="AI differential diagnosis" subtitle="Draft for clinical judgement — click to add to the visit." onClose={() => setModal(null)}>
          {modalData.red_flags?.length ? (
            <div className="rx-alert rx-alert-major"><AlertTriangle size={14} /> <span><b>Red flags:</b> {modalData.red_flags.join('; ')}</span></div>
          ) : null}
          {modalData.diagnoses.map((d) => (
            <div key={`${d.code}-${d.label}`} className="rx-history-row">
              <div>
                <b>{d.label}</b> <span className="rx-muted">{d.code}</span>
                <span className={`rx-likely l-${d.likelihood}`}>{d.likelihood}</span>
                <div className="rx-muted">{d.reason}</div>
              </div>
              <button type="button" className="btn btn-secondary rx-sm" onClick={() => { onAddDiagnosis?.({ code: d.code, name: d.label }); notify.success('Diagnosis added', d.label); }}>
                Add
              </button>
            </div>
          ))}
          {modalData.suggested_investigations?.length ? (
            <p><b>Suggested investigations:</b> {modalData.suggested_investigations.join(', ')}</p>
          ) : null}
        </Modal>
      )}

      {modal === 'plan' && modalData && (
        <Modal
          title="AI treatment plan (draft)"
          subtitle="Mapped to your hospital formulary and checked against allergies/interactions. Tick what to add."
          onClose={() => setModal(null)}
          width={820}
          footer={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={applyPlan}><Sparkles size={15} /> Add selected</button>
            </>
          }
        >
          <AlertList alerts={modalData.alerts} />
          {modalData.warnings?.length ? <div className="rx-alert rx-alert-moderate"><AlertTriangle size={14} /><span>{modalData.warnings.join(' ')}</span></div> : null}
          <table className="rx-mini-table">
            <thead><tr><th /><th>Medicine</th><th>Dose · Frequency · Days</th><th>Why</th></tr></thead>
            <tbody>
              {modalData.items.map((it, i) => (
                <tr key={i}>
                  <td>
                    <input type="checkbox" checked={modalData.picked[i]} onChange={(e) => setModalData({ ...modalData, picked: modalData.picked.map((p, j) => (j === i ? e.target.checked : p)) })} />
                  </td>
                  <td>{it.drug_name}{!it.in_formulary ? <span className="rx-sched s-H1"> not in formulary</span> : null}</td>
                  <td>{[it.dose, it.frequency, it.timing, it.duration_days && `${it.duration_days}d`].filter(Boolean).join(' · ')}</td>
                  <td className="rx-muted">{it.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {modalData.care_advice ? (
            <label className="rx-check"><input type="checkbox" checked={modalData.useAdvice} onChange={(e) => setModalData({ ...modalData, useAdvice: e.target.checked })} /> Advice: {modalData.care_advice}</label>
          ) : null}
          {modalData.diet_instructions ? (
            <label className="rx-check"><input type="checkbox" checked={modalData.useDiet} onChange={(e) => setModalData({ ...modalData, useDiet: e.target.checked })} /> Diet: {modalData.diet_instructions}</label>
          ) : null}
          {modalData.investigations?.length ? <p className="rx-muted">Investigations to consider: {modalData.investigations.join(', ')}</p> : null}
        </Modal>
      )}

      {modal === 'summary' && modalData && (
        <Modal title="Past visits — AI summary" subtitle={`${patient?.name} · ${patient?.uhid}`} onClose={() => setModal(null)}>
          <p>{modalData.summary}</p>
          {modalData.chronic_conditions?.length ? <p><b>Chronic conditions:</b> {modalData.chronic_conditions.join(', ')}</p> : null}
          {modalData.recurring_medicines?.length ? <p><b>Recurring medicines:</b> {modalData.recurring_medicines.join(', ')}</p> : null}
          {modalData.highlights?.length ? <ul>{modalData.highlights.map((h) => <li key={h}>{h}</li>)}</ul> : null}
        </Modal>
      )}
    </section>
  );
});

function ReasonModal({ title, help, danger, onClose, onSubmit }) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      title={title}
      subtitle={help}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Back</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={!reason.trim()} onClick={() => onSubmit(reason.trim())}>Confirm</button>
        </>
      }
    >
      <VoiceTextarea rows={3} value={reason} onChange={setReason} placeholder="Reason (required, saved in audit trail)" autoFocus />
    </Modal>
  );
}

function AllergyModal({ onClose, onSave }) {
  const [f, setF] = useState({ allergen: '', reaction: '', severity: 'MODERATE', allergen_type: 'DRUG' });
  const common = ['Penicillin', 'Sulfa drugs', 'NSAIDs', 'Aspirin', 'Cephalosporins', 'Fluoroquinolones', 'Peanuts', 'Egg', 'Latex', 'Iodine contrast'];
  return (
    <Modal
      title="Add allergy"
      subtitle="Checked automatically against every prescription for this patient."
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!f.allergen.trim()} onClick={() => onSave(f)}>Add allergy</button>
        </>
      }
    >
      <input className="form-input" placeholder="Allergen (drug, class or food)" value={f.allergen} onChange={(e) => setF({ ...f, allergen: e.target.value })} autoFocus />
      <div className="rx-advice-chips">
        {common.map((c) => (
          <button key={c} type="button" className="rx-chip" onClick={() => setF({ ...f, allergen: c, allergen_type: ['Peanuts', 'Egg'].includes(c) ? 'FOOD' : ['Latex', 'Iodine contrast'].includes(c) ? 'OTHER' : 'DRUG' })}>{c}</button>
        ))}
      </div>
      <div className="rx-grid-2" style={{ marginTop: 10 }}>
        <label className="rx-inline-field"><span>Reaction</span><input className="form-input" placeholder="Rash, swelling, breathlessness…" value={f.reaction} onChange={(e) => setF({ ...f, reaction: e.target.value })} /></label>
        <label className="rx-inline-field"><span>Severity</span>
          <select className="form-select" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>
            <option value="MILD">Mild</option><option value="MODERATE">Moderate</option><option value="SEVERE">Severe / anaphylaxis</option>
          </select>
        </label>
      </div>
    </Modal>
  );
}

function OrderSetModal({ onClose, onSave, count }) {
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  return (
    <Modal
      title="Save as order set"
      subtitle={`${count} medicine(s) plus advice & diet. Reuse with one click for this diagnosis.`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={() => onSave(name.trim(), shared)}>Save</button>
        </>
      }
    >
      <input className="form-input" placeholder='e.g. "Viral fever — adult"' value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <label className="rx-check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Share with all doctors (admins only)</label>
    </Modal>
  );
}

function DoctorProfileModal({ onClose, notify }) {
  const [p, setP] = useState(null);
  const [sigFile, setSigFile] = useState(null);
  useEffect(() => {
    api('/api/rx/doctor-profile').then(setP).catch((e) => notify.error('Profile', humanizeHospitalError(e)));
  }, [notify]);
  const save = async () => {
    try {
      await api('/api/rx/doctor-profile', { method: 'PUT', body: JSON.stringify(p) });
      if (sigFile) {
        const fd = new FormData();
        fd.append('signature', sigFile);
        await api('/api/rx/doctor-profile/signature', { method: 'POST', body: fd });
      }
      notify.success('Prescription profile saved');
      onClose();
    } catch (e) {
      notify.error('Could not save', humanizeHospitalError(e));
    }
  };
  if (!p) return null;
  const f = (k, label, ph) => (
    <label className="rx-inline-field">
      <span>{label}</span>
      <input className="form-input" value={p[k] || ''} placeholder={ph} onChange={(e) => setP({ ...p, [k]: e.target.value })} />
    </label>
  );
  return (
    <Modal
      title="My prescription header & signature"
      subtitle="Printed on every prescription you sign."
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save}>Save</button>
        </>
      }
    >
      {f('display_name', 'Name as printed', p.full_name)}
      {f('qualifications', 'Qualifications', 'MBBS, MD (Medicine)')}
      {f('designation', 'Designation / speciality', 'Consultant Physician')}
      {f('registration_no', 'Registration no.', 'e.g. UPMC/12345 (NMC/State council)')}
      {f('timings', 'OPD timings', 'Mon–Sat 10 am – 2 pm')}
      <label className="rx-inline-field">
        <span>Signature image</span>
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setSigFile(e.target.files?.[0] || null)} />
      </label>
      <p className="rx-muted">{p.has_signature ? 'A signature is on file. Upload a new one to replace it.' : 'Tip: sign on white paper, photograph it, crop tightly (PNG with transparent background looks best).'}</p>
    </Modal>
  );
}

function PhotoModal({ uhid, onClose, notify, onSaved }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [live, setLive] = useState(false);
  const [blob, setBlob] = useState(null);
  const [preview, setPreview] = useState('');
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);
  const startCam = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 } });
      streamRef.current = s;
      videoRef.current.srcObject = s;
      await videoRef.current.play();
      setLive(true);
    } catch (e) {
      notify.error('Camera unavailable', e.message);
    }
  };
  const capture = () => {
    const v = videoRef.current;
    const c = document.createElement('canvas');
    const size = Math.min(v.videoWidth, v.videoHeight);
    c.width = 480;
    c.height = 560;
    const ctx = c.getContext('2d');
    const sw = size * (480 / 560);
    ctx.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - size) / 2, sw, size, 0, 0, 480, 560);
    c.toBlob((b) => {
      setBlob(b);
      setPreview(URL.createObjectURL(b));
    }, 'image/jpeg', 0.88);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setLive(false);
  };
  const upload = async () => {
    try {
      const fd = new FormData();
      fd.append('photo', blob, 'photo.jpg');
      await api(`/api/rx/patients/${encodeURIComponent(uhid)}/photo`, { method: 'POST', body: fd });
      notify.success('Patient photo saved');
      onSaved();
    } catch (e) {
      notify.error('Upload failed', humanizeHospitalError(e));
    }
  };
  return (
    <Modal
      title="Patient photo"
      subtitle="Printed on the case sheet when the layout shows “Patient photo”."
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!blob} onClick={upload}>Save photo</button>
        </>
      }
    >
      <div className="rx-photo-capture">
        <video ref={videoRef} playsInline muted style={{ display: live ? 'block' : 'none' }} />
        {!live && preview ? <img src={preview} alt="" /> : null}
      </div>
      <div className="rx-actions">
        {!live ? <button type="button" className="btn btn-secondary" onClick={startCam}><Camera size={15} /> Use webcam</button> : <button type="button" className="btn btn-primary" onClick={capture}>Capture</button>}
        <label className="btn btn-secondary">
          Upload file
          <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) { setBlob(f); setPreview(URL.createObjectURL(f)); } }} />
        </label>
      </div>
    </Modal>
  );
}
