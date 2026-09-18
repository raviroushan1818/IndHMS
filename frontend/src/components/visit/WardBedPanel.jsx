import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { humanizeHospitalError } from '../notify/NotifyContext';
import { PdfViewerModal } from '../pdf/PdfViewer';
import { TransferPatientModal } from './TransferPatientModal';
import { CARE_LOCATIONS, WARD_TYPE_LABELS } from '../../layouts/clinicalNav';
import { formatVitalsRecorder } from './vitalsMeta';
import './ward.css';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'meds', label: 'Medications' },
  { id: 'care', label: 'Care' },
  { id: 'diet', label: 'Diet' },
  { id: 'visitors', label: 'Visitors' },
];

const EMPTY_VITALS = {
  weight_kg: '',
  temp_c: '',
  pulse_bpm: '',
  bp_systolic: '',
  bp_diastolic: '',
  spo2: '',
};

function fmtWhen(value) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(value);
  }
}

function canWriteClinical(roles) {
  return roles.some((r) => ['hospital_admin', 'nurse', 'doctor'].includes(r));
}

function canManageVisitors(roles) {
  return roles.some((r) => ['hospital_admin', 'nurse', 'doctor', 'reception'].includes(r));
}

export function WardBedPanel({ beds, roles = [], notify, onBedsChanged }) {
  const writeClinical = canWriteClinical(roles);
  const writeVisitors = canManageVisitors(roles);
  const [searchParams, setSearchParams] = useSearchParams();

  const locFromUrl = String(searchParams.get('loc') || 'ALL').toUpperCase();
  const locationFilter = CARE_LOCATIONS.some((c) => c.id === locFromUrl) ? locFromUrl : 'ALL';

  const setLocationFilter = useCallback(
    (id) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (!next.get('tab')) next.set('tab', 'wards');
          if (id === 'ALL') next.delete('loc');
          else next.set('loc', id);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const [chartBedId, setChartBedId] = useState('');
  const [chart, setChart] = useState(null);
  const [tab, setTab] = useState('overview');
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState({ open: false, path: '', title: '', filename: '' });
  const [transferOpen, setTransferOpen] = useState(false);

  const [noteText, setNoteText] = useState('');
  const [treatment, setTreatment] = useState({ name: '', details: '' });
  const [visitSummary, setVisitSummary] = useState('');
  const [prn, setPrn] = useState({ name: '', dose: '', dose_unit: 'tab', form: 'TABLET', route: 'Oral', reason: '' });
  const [prnSuggestions, setPrnSuggestions] = useState([]);
  const [prnSelectedCode, setPrnSelectedCode] = useState('');
  const [saveToFormulary, setSaveToFormulary] = useState(true);
  const [vitalsForm, setVitalsForm] = useState(EMPTY_VITALS);
  const [dietId, setDietId] = useState('');
  const [dietQuery, setDietQuery] = useState('');
  const [selectedDiet, setSelectedDiet] = useState(null);
  const [mealItemQuery, setMealItemQuery] = useState('');
  const [selectedMealItem, setSelectedMealItem] = useState(null);
  const [customMealItem, setCustomMealItem] = useState('');
  const [visitor, setVisitor] = useState({ visitor_name: '', relation: '', purpose: '' });
  const [storeLocations, setStoreLocations] = useState([]);
  const [storeItems, setStoreItems] = useState([]);
  const [supplySearch, setSupplySearch] = useState('');
  const [supplyForm, setSupplyForm] = useState({ location_id: '', store_item_id: '', qty: '1', notes: '' });
  const isDoctor = roles.some((r) => r === 'doctor' || r === 'hospital_admin');

  const filteredDiets = useMemo(() => {
    const q = dietQuery.trim().toLowerCase();
    const list = chart?.diet_options || [];
    if (!q) return list;
    return list.filter(
      (d) =>
        String(d.name || '').toLowerCase().includes(q) ||
        String(d.code || '').toLowerCase().includes(q) ||
        String(d.description || '').toLowerCase().includes(q)
    );
  }, [chart?.diet_options, dietQuery]);

  const filteredMenuItems = useMemo(() => {
    const q = mealItemQuery.trim().toLowerCase();
    const list = chart?.menu_items || [];
    if (!q) return list.slice(0, 12);
    return list
      .filter(
        (d) =>
          String(d.name || '').toLowerCase().includes(q) ||
          String(d.code || '').toLowerCase().includes(q) ||
          String(d.category || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [chart?.menu_items, mealItemQuery]);

  const doctorTimeline = useMemo(
    () =>
      (chart?.timeline || []).filter((ev) => ev.type === 'clinician_visit' || ev.type === 'prescription'),
    [chart?.timeline]
  );

  const loadChart = useCallback(
    async (bedId) => {
      if (!bedId) {
        setChart(null);
        return;
      }
      try {
        setBusy(true);
        const data = await api(`/api/beds/${bedId}/chart`);
        const [locs, items] = await Promise.all([
          api('/api/store/locations').catch(() => []),
          api('/api/store/items').catch(() => []),
        ]);
        setChart(data);
        setStoreLocations(Array.isArray(locs) ? locs : []);
        setStoreItems(Array.isArray(items) ? items : []);
        if (!supplyForm.location_id && Array.isArray(locs) && locs.length) {
          const wardMapped = locs.find((l) => l.ward_id && l.ward_id === data.bed?.ward_id);
          setSupplyForm((prev) => ({ ...prev, location_id: wardMapped?.id || locs[0].id }));
        }
        setDietId(data.diet_order?.diet_id || '');
        setSelectedDiet(
          data.diet_order
            ? {
                id: data.diet_order.diet_id,
                name: data.diet_order.diet_name,
                source: data.diet_order.source,
              }
            : null
        );
        setDietQuery('');
        setMealItemQuery('');
        setSelectedMealItem(null);
        setCustomMealItem('');
        if (data.vitals) {
          setVitalsForm({
            weight_kg: data.vitals.weight_kg ?? '',
            temp_c: data.vitals.temp_c ?? '',
            pulse_bpm: data.vitals.pulse_bpm ?? '',
            bp_systolic: data.vitals.bp_systolic ?? '',
            bp_diastolic: data.vitals.bp_diastolic ?? '',
            spo2: data.vitals.spo2 ?? '',
          });
        } else {
          setVitalsForm(EMPTY_VITALS);
        }
      } catch (e) {
        notify.error('Could not open bed chart', humanizeHospitalError(e));
        setChart(null);
        setChartBedId('');
      } finally {
        setBusy(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    if (chartBedId) loadChart(chartBedId);
  }, [chartBedId, loadChart]);

  useEffect(() => {
    if (!chartBedId) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (transferOpen) {
          setTransferOpen(false);
          return;
        }
        setTransferOpen(false);
        setChartBedId('');
        setChart(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [chartBedId, transferOpen]);

  useEffect(() => {
    const q = prn.name.trim();
    if (q.length < 1) {
      setPrnSuggestions([]);
      return undefined;
    }
    const t = setTimeout(() => {
      api(`/api/drugs/suggest?q=${encodeURIComponent(q)}`)
        .then((rows) => {
          const list = Array.isArray(rows) ? rows : [];
          setPrnSuggestions(list.filter((d) => d.category !== 'equipment').slice(0, 12));
        })
        .catch(() => setPrnSuggestions([]));
    }, 200);
    return () => clearTimeout(t);
  }, [prn.name]);

  const pickPrnMedicine = (d) => {
    const unit = d.unit || 'tab';
    const doseUnit = /tab|tablet/i.test(unit) ? 'tab' : /ml|bottle/i.test(unit) ? 'ml' : unit;
    setPrn({
      ...prn,
      name: d.name,
      dose_unit: doseUnit,
      form: d.form || (doseUnit === 'ml' ? 'SYRUP' : 'TABLET'),
      route: d.route || 'Oral',
    });
    setPrnSelectedCode(d.id || d.code || '');
    setPrnSuggestions([]);
    setSaveToFormulary(false);
  };

  const resetPrnForm = () => {
    setPrn({ name: '', dose: '', dose_unit: 'tab', form: 'TABLET', route: 'Oral', reason: '' });
    setPrnSelectedCode('');
    setPrnSuggestions([]);
    setSaveToFormulary(true);
  };

  const submitPrn = async (e) => {
    e.preventDefault();
    const name = prn.name.trim();
    if (!name) return;
    if (saveToFormulary && !prnSelectedCode) {
      try {
        const created = await api('/api/drugs', {
          method: 'POST',
          body: JSON.stringify({
            name,
            unit: prn.dose_unit || 'Nos',
            form: prn.form,
            route: prn.route,
          }),
        });
        setPrnSelectedCode(created.code || created.id || '');
        notify.success('Saved to formulary', `${name} is now in hospital medicines.`);
      } catch (err) {
        notify.warning('Formulary save skipped', humanizeHospitalError(err));
      }
    }
    const ok = await post('/chart/prn', prn, 'PRN added');
    if (ok) resetPrnForm();
  };

  const handleBedClick = async (b) => {
    if (b.bed_status === 'PENDING_CLEANING') {
      try {
        await api(`/api/beds/${b.bed_id}/clean`, { method: 'POST', body: '{}' });
        notify.success('Bed cleaned', `${b.bed_number} is vacant.`);
        onBedsChanged?.();
      } catch (e) {
        notify.error('Housekeeping failed', humanizeHospitalError(e));
      }
      return;
    }
    if (b.bed_status === 'OCCUPIED') {
      setTab('overview');
      setChartBedId(b.bed_id);
    }
  };

  const closeChart = () => {
    setTransferOpen(false);
    setChartBedId('');
    setChart(null);
  };

  const refresh = async () => {
    await loadChart(chartBedId);
    onBedsChanged?.();
  };

  const post = async (path, body, successTitle) => {
    try {
      setBusy(true);
      await api(`/api/beds/${chartBedId}${path}`, {
        method: 'POST',
        body: JSON.stringify(body || {}),
      });
      if (successTitle) notify.success(successTitle);
      await refresh();
      return true;
    } catch (e) {
      notify.error('Update failed', humanizeHospitalError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const filteredBeds = useMemo(() => {
    const loc = CARE_LOCATIONS.find((c) => c.id === locationFilter);
    if (!loc?.wardTypes) return beds || [];
    const allowed = new Set(loc.wardTypes.map((t) => String(t).toUpperCase()));
    return (beds || []).filter((b) => allowed.has(String(b.ward_type || '').toUpperCase()));
  }, [beds, locationFilter]);

  const census = useMemo(() => {
    const list = filteredBeds;
    return {
      total: list.length,
      vacant: list.filter((b) => b.bed_status === 'VACANT').length,
      occupied: list.filter((b) => b.bed_status === 'OCCUPIED').length,
      cleaning: list.filter((b) => b.bed_status === 'PENDING_CLEANING').length,
    };
  }, [filteredBeds]);

  const canTransfer = roles.some((r) =>
    ['hospital_admin', 'doctor', 'nurse', 'reception'].includes(r)
  );
  const canUseStore = roles.some((r) => ['hospital_admin', 'nurse', 'doctor', 'pharmacy'].includes(r));

  const wardNames = useMemo(
    () => [...new Set(filteredBeds.map((b) => b.ward_name).filter(Boolean))],
    [filteredBeds]
  );

  const filteredStoreItems = useMemo(() => {
    const q = supplySearch.trim().toLowerCase();
    const list = storeItems || [];
    if (!q) return list.slice(0, 40);
    return list
      .filter(
        (it) =>
          String(it.name || '').toLowerCase().includes(q) ||
          String(it.code || '').toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [storeItems, supplySearch]);

  return (
    <div className="ward-panel" data-tour="ward-panel">
      <div className="panel-header">
        <h2>Bed Board</h2>
        <p>
          Hospital census by care setting — Emergency, ICU, wards, and OT recovery. Open an occupied
          bed for the care chart, or transfer ER ↔ ICU ↔ Ward. Cleaning beds: click to confirm
          housekeeping.
        </p>
      </div>

      <div className="care-loc-chips" role="group" aria-label="Care setting filter">
        {CARE_LOCATIONS.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`care-loc-chip ${locationFilter === c.id ? 'on' : ''}`}
            onClick={() => setLocationFilter(c.id)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="bed-board-census" aria-live="polite">
        <span>
          <strong>{census.occupied}</strong> occupied
        </span>
        <span>
          <strong>{census.vacant}</strong> vacant
        </span>
        <span>
          <strong>{census.cleaning}</strong> cleaning
        </span>
        <span className="bed-board-census-total">{census.total} beds in view</span>
      </div>

      {wardNames.map((wardName) => {
        const wardBeds = filteredBeds.filter((b) => b.ward_name === wardName);
        const vacant = wardBeds.filter((b) => b.bed_status === 'VACANT').length;
        const wardType = wardBeds[0]?.ward_type;
        return (
          <div key={wardName} className="ward-block">
            <h3 className="ward-block-title">
              {wardName}{' '}
              {wardType ? (
                <span className="ward-type-pill">{WARD_TYPE_LABELS[wardType] || wardType}</span>
              ) : null}{' '}
              <span className="ward-block-meta">
                {vacant} / {wardBeds.length} Vacant
              </span>
            </h3>
            <div className="beds-grid">
              {wardBeds.map((b) => (
                <button
                  type="button"
                  key={b.bed_id}
                  className={`bed-item ${String(b.bed_status || '').toLowerCase()} ${
                    chartBedId === b.bed_id ? 'selected' : ''
                  }`}
                  onClick={() => handleBedClick(b)}
                >
                  <div className="bed-number">{b.bed_number}</div>
                  <span className="bed-status-pill">{String(b.bed_status || '').replace(/_/g, ' ')}</span>
                  {b.patient_name ? (
                    <div className="bed-patient" title={b.patient_name}>
                      {b.patient_name}
                    </div>
                  ) : b.bed_status === 'PENDING_CLEANING' ? (
                    <div className="bed-patient bed-clean-hint">Click to clean</div>
                  ) : (
                    <div className="bed-patient bed-empty">Empty</div>
                  )}
                </button>
              ))}
            </div>
          </div>
        );
      })}

      {filteredBeds.length === 0 && (
        <div className="visit-empty" style={{ padding: '24px 0', color: 'var(--text-muted)' }}>
          No beds in this care setting.
        </div>
      )}

      {chartBedId &&
        chart &&
        createPortal(
          <div
            className="bed-chart-overlay"
            role="dialog"
            aria-modal="true"
            aria-label="Bed care chart"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeChart();
            }}
          >
            <div className="bed-chart">
              <header className="bed-chart-header">
                <div className="bed-chart-identity">
                  <div className="bed-chart-eyebrow">
                    Bed care chart · {chart.bed.ward_name} · {chart.bed.bed_number}
                    {chart.bed.ward_type
                      ? ` · ${WARD_TYPE_LABELS[chart.bed.ward_type] || chart.bed.ward_type}`
                      : ''}
                  </div>
                  <h2>
                    {chart.patient.full_name}
                    <span className="bed-chart-uhid">{chart.patient.uhid}</span>
                  </h2>
                  <div className="bed-chart-meta-row">
                    <span className="bed-pill">{chart.encounter.encounter_type}</span>
                    <span>Admitted {fmtWhen(chart.encounter.admitted_at)}</span>
                    {chart.encounter.doctor_name ? <span>Dr {chart.encounter.doctor_name}</span> : null}
                    {chart.patient.gender ? <span>{chart.patient.gender}</span> : null}
                  </div>
                </div>
                <div className="bed-chart-header-actions">
                  {canTransfer && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setTransferOpen(true)}
                    >
                      Transfer
                    </button>
                  )}
                  <button type="button" className="btn btn-primary bed-chart-close" onClick={closeChart}>
                    Close
                  </button>
                </div>
              </header>

              <nav className="bed-chart-tabs">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`bed-chart-tab ${tab === t.id ? 'on' : ''}`}
                    onClick={() => setTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </nav>

              <div className="bed-chart-body">
                {tab === 'overview' && (
                  <div className="bed-chart-section stack-gap">
                    <div className="bed-overview-grid">
                      <section className="bed-panel-card">
                        <h3>Admission summary</h3>
                        <dl className="bed-kv">
                          <div>
                            <dt>Ward / bed</dt>
                            <dd>
                              {chart.bed.ward_name} · {chart.bed.bed_number}
                            </dd>
                          </div>
                          <div>
                            <dt>Primary doctor</dt>
                            <dd>{chart.encounter.doctor_name || 'Unassigned'}</dd>
                          </div>
                          <div>
                            <dt>Complaint</dt>
                            <dd>{chart.encounter.chief_complaint || '—'}</dd>
                          </div>
                          <div>
                            <dt>Diet</dt>
                            <dd>{chart.diet_order?.diet_name || 'Not assigned'}</dd>
                          </div>
                        </dl>
                        {chart.diagnoses?.length > 0 ? (
                          <div className="chip-row">
                            {chart.diagnoses.map((d) => (
                              <span key={d.code} className="badge info chip">
                                {d.code}: {d.label}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="bed-empty-hint">No diagnoses recorded on this admission yet.</p>
                        )}
                      </section>

                      <section className="bed-panel-card">
                        <h3>Latest vitals</h3>
                        {chart.vitals ? (
                          <>
                            <p className="muted">{formatVitalsRecorder(chart.vitals)}</p>
                            <div className="vitals-grid bed-vitals-grid">
                              {[
                                ['Temp', chart.vitals.temp_c, '°C'],
                                ['Pulse', chart.vitals.pulse_bpm, ''],
                                [
                                  'BP',
                                  chart.vitals.bp_systolic != null
                                    ? `${chart.vitals.bp_systolic}/${chart.vitals.bp_diastolic || '—'}`
                                    : null,
                                  '',
                                ],
                                ['SpO₂', chart.vitals.spo2, '%'],
                                ['Weight', chart.vitals.weight_kg, 'kg'],
                              ].map(([label, val, unit]) => (
                                <div key={label} className="vital-field bed-vital-tile">
                                  <span>{label}</span>
                                  <strong>
                                    {val != null && val !== '' ? `${val}${unit}` : '—'}
                                  </strong>
                                </div>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="bed-empty-hint">No vitals yet — record them under Care.</p>
                        )}
                      </section>
                    </div>

                    <div className="bed-stat-row">
                      <button type="button" className="bed-stat" onClick={() => setTab('timeline')}>
                        <span>Timeline events</span>
                        <strong>{chart.timeline?.length || 0}</strong>
                      </button>
                      <button type="button" className="bed-stat" onClick={() => setTab('meds')}>
                        <span>Prescriptions</span>
                        <strong>{chart.prescriptions?.length || 0}</strong>
                      </button>
                      <button type="button" className="bed-stat" onClick={() => setTab('care')}>
                        <span>Lab orders</span>
                        <strong>{chart.lab_orders?.length || 0}</strong>
                      </button>
                      <button type="button" className="bed-stat" onClick={() => setTab('visitors')}>
                        <span>Open visitors</span>
                        <strong>
                          {(chart.visitors || []).filter((v) => !v.checked_out_at).length}
                        </strong>
                      </button>
                    </div>

                    <section className="bed-panel-card">
                      <div className="bed-card-head">
                        <h3>Recent activity</h3>
                        <button type="button" className="btn btn-ghost" onClick={() => setTab('timeline')}>
                          Full timeline
                        </button>
                      </div>
                      {(chart.timeline || []).length === 0 ? (
                        <p className="bed-empty-hint">
                          Activity appears here as doctors prescribe, nurses record vitals, and care is given.
                        </p>
                      ) : (
                        <ul className="timeline-list compact">
                          {chart.timeline.slice(0, 6).map((ev, idx) => (
                            <li key={`ov-${ev.type}-${idx}`} className={`timeline-item type-${ev.type}`}>
                              <div className="timeline-when">{fmtWhen(ev.at)}</div>
                              <div>
                                <strong>{ev.title}</strong>
                                {ev.detail ? <div className="timeline-detail">{ev.detail}</div> : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    {chart.encounter.clinical_notes ? (
                      <section className="bed-panel-card">
                        <h3>Clinical notes</h3>
                        <p className="bed-notes-text">{chart.encounter.clinical_notes}</p>
                      </section>
                    ) : null}
                  </div>
                )}

                {tab === 'timeline' && (
                <div className="bed-chart-section stack-gap">
                  <section className="bed-panel-card">
                    <div className="bed-card-head">
                      <h3>Doctor visits & prescriptions</h3>
                      {writeClinical && (
                        <form
                          className="bed-form-row"
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const ok = await post(
                              '/chart/clinician-visits',
                              {
                                summary: visitSummary || 'Bedside clinical review',
                                role_label: isDoctor ? 'doctor' : 'nurse',
                              },
                              'Visit logged'
                            );
                            if (ok) setVisitSummary('');
                          }}
                        >
                          <input
                            className="form-input"
                            placeholder="What did the doctor/nurse do on this visit?"
                            value={visitSummary}
                            onChange={(e) => setVisitSummary(e.target.value)}
                          />
                          <button type="submit" className="btn btn-primary" disabled={busy}>
                            Log visit
                          </button>
                        </form>
                      )}
                    </div>
                    {doctorTimeline.length === 0 ? (
                      <p className="bed-empty-hint">
                        No doctor visits or prescriptions recorded yet for this admission.
                      </p>
                    ) : (
                      <ul className="timeline-list compact">
                        {doctorTimeline.map((ev, idx) => (
                          <li key={`doc-${idx}-${ev.at}`} className={`timeline-item type-${ev.type}`}>
                            <div className="timeline-when">{fmtWhen(ev.at)}</div>
                            <div>
                              <strong>{ev.title}</strong>
                              {ev.detail ? <div className="timeline-detail">{ev.detail}</div> : null}
                              {ev.type === 'prescription' && Array.isArray(ev.meta?.items) && (
                                <ul className="timeline-rx">
                                  {ev.meta.items.map((it, i) => (
                                    <li key={i}>
                                      {it.name}
                                      {it.dose ? ` · ${it.dose}${it.doseUnit ? ` ${it.doseUnit}` : ''}` : ''}
                                      {it.days ? ` · ${it.days}d` : ''}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <h3>Full clinical timeline</h3>
                  {(chart.timeline || []).length === 0 ? (
                    <div className="visit-empty">No events yet for this admission.</div>
                  ) : (
                    <ul className="timeline-list">
                      {chart.timeline.map((ev, idx) => (
                        <li key={`${ev.type}-${idx}-${ev.at}`} className={`timeline-item type-${ev.type}`}>
                          <div className="timeline-when">{fmtWhen(ev.at)}</div>
                          <div>
                            <strong>{ev.title}</strong>
                            {ev.detail ? <div className="timeline-detail">{ev.detail}</div> : null}
                            {ev.type === 'prescription' && Array.isArray(ev.meta?.items) && (
                              <ul className="timeline-rx">
                                {ev.meta.items.map((it, i) => (
                                  <li key={i}>
                                    {it.name}
                                    {it.dose ? ` · ${it.dose}${it.doseUnit ? ` ${it.doseUnit}` : ''}` : ''}
                                    {it.days ? ` · ${it.days}d` : ''}
                                    {it.formLabel || it.form ? ` · ${it.formLabel || it.form}` : ''}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {ev.type === 'lab' && ev.meta?.id && (
                              <div className="timeline-actions">
                                <button
                                  type="button"
                                  className="btn btn-ghost"
                                  style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                                  onClick={() =>
                                    setPdf({
                                      open: true,
                                      path: `/api/lab-orders/${ev.meta.id}/pdf`,
                                      title: ev.meta.test_name || 'Lab report',
                                      filename: `lab-${ev.meta.id}.pdf`,
                                    })
                                  }
                                >
                                  View report
                                </button>
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {tab === 'meds' && (
                <div className="bed-chart-section stack-gap">
                  <h3>Doctor prescriptions</h3>
                  {(chart.active_rx_items || []).length === 0 ? (
                    <div className="visit-empty">No prescription items on this admission.</div>
                  ) : (
                    <div className="rx-list">
                      {chart.active_rx_items.map((it) => (
                        <div key={it.line_key} className="rx-row">
                          <div>
                            <div className="rx-row-title">
                              <strong>{it.name}</strong>
                              {it.formLabel || it.form ? (
                                <span className="rx-badge-form">{it.formLabel || it.form}</span>
                              ) : null}
                            </div>
                            <div className="visit-queue-meta">
                              {[
                                [it.dose, it.doseUnit].filter(Boolean).join(' '),
                                it.days ? `${it.days} days` : '',
                                it.route,
                                it.doctor_name ? `Dr ${it.doctor_name}` : '',
                                fmtWhen(it.prescribed_at),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          {writeClinical && (
                            <div className="mar-actions">
                              {['GIVEN', 'HELD', 'REFUSED'].map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  className={`btn ${st === 'GIVEN' ? 'btn-primary' : 'btn-ghost'}`}
                                  style={{ padding: '4px 8px', fontSize: '0.7rem' }}
                                  disabled={busy}
                                  onClick={() =>
                                    post(
                                      '/chart/medications/administer',
                                      {
                                        prescription_id: it.prescription_id,
                                        drug_id: it.id || it.drug_id,
                                        drug_name: it.name,
                                        dose_given: [it.dose, it.doseUnit].filter(Boolean).join(' ') || '1',
                                        status: st,
                                      },
                                      `Marked ${st.toLowerCase()}`
                                    )
                                  }
                                >
                                  {st === 'GIVEN' ? 'Give' : st === 'HELD' ? 'Hold' : 'Refuse'}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <h3>PRN / one-off medicines</h3>
                  {(chart.prn_medications || []).length > 0 && (
                    <div className="rx-list">
                      {chart.prn_medications.map((p) => (
                        <div key={p.id} className="rx-row">
                          <div>
                            <strong>{p.name}</strong>
                            <div className="visit-queue-meta">
                              {[p.dose, p.dose_unit].filter(Boolean).join(' ')}
                              {p.form ? ` · ${p.form}` : ''}
                              {p.reason ? ` · ${p.reason}` : ''}
                              {p.ordered_by_name ? ` · ${p.ordered_by_name}` : ''}
                            </div>
                          </div>
                          {writeClinical && p.is_active && (
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ padding: '4px 8px', fontSize: '0.7rem' }}
                              disabled={busy}
                              onClick={() =>
                                post(
                                  '/chart/medications/administer',
                                  {
                                    prn_medication_id: p.id,
                                    drug_id: p.id,
                                    drug_name: p.name,
                                    dose_given: [p.dose, p.dose_unit].filter(Boolean).join(' ') || '1',
                                    status: 'GIVEN',
                                  },
                                  'PRN given'
                                )
                              }
                            >
                              Give PRN
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {writeClinical && (
                    <form className="bed-form-grid" onSubmit={submitPrn}>
                      <h4>Add PRN / one-off</h4>
                      <div className="rx-suggest-wrap">
                        <input
                          className="form-input"
                          placeholder="Search hospital medicines or type a new name"
                          value={prn.name}
                          onChange={(e) => {
                            setPrn({ ...prn, name: e.target.value });
                            setPrnSelectedCode('');
                            setSaveToFormulary(true);
                          }}
                          autoComplete="off"
                          required
                        />
                        {prnSuggestions.length > 0 && (
                          <ul className="suggestions-list rx-suggest-list">
                            {prnSuggestions.map((d) => (
                              <li
                                key={d.id || d.name}
                                className="suggestion-item"
                                onMouseDown={(ev) => {
                                  ev.preventDefault();
                                  pickPrnMedicine(d);
                                }}
                              >
                                {d.name}
                                <span className="visit-queue-meta">
                                  {' '}
                                  · in-house
                                  {d.unit ? ` · ${d.unit}` : ''}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="bed-form-row">
                        <input
                          className="form-input"
                          placeholder="Dose"
                          value={prn.dose}
                          onChange={(e) => setPrn({ ...prn, dose: e.target.value })}
                        />
                        <input
                          className="form-input"
                          placeholder="Unit"
                          value={prn.dose_unit}
                          onChange={(e) => setPrn({ ...prn, dose_unit: e.target.value })}
                        />
                        <select
                          className="form-select"
                          value={prn.form}
                          onChange={(e) => setPrn({ ...prn, form: e.target.value })}
                        >
                          {['TABLET', 'CAPSULE', 'SYRUP', 'SACHET', 'INJECTION', 'DROP', 'OTHER'].map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        className="form-input"
                        placeholder="Reason (optional)"
                        value={prn.reason}
                        onChange={(e) => setPrn({ ...prn, reason: e.target.value })}
                      />
                      {!prnSelectedCode && prn.name.trim() ? (
                        <label
                          style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}
                        >
                          <input
                            type="checkbox"
                            checked={saveToFormulary}
                            onChange={(e) => setSaveToFormulary(e.target.checked)}
                          />
                          Also save as new hospital medicine (keeps formulary record)
                        </label>
                      ) : null}
                      {prnSelectedCode ? (
                        <p className="visit-queue-meta" style={{ margin: 0 }}>
                          Using formulary item · {prnSelectedCode}
                        </p>
                      ) : null}
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Add PRN
                      </button>
                    </form>
                  )}

                  <h3>Administration log</h3>
                  {(chart.administrations || []).length === 0 ? (
                    <div className="visit-empty">No doses recorded yet.</div>
                  ) : (
                    <ul className="timeline-list compact">
                      {chart.administrations.map((a) => (
                        <li key={a.id} className="timeline-item">
                          <div className="timeline-when">{fmtWhen(a.administered_at)}</div>
                          <div>
                            <strong>
                              {a.status}: {a.drug_name || a.drug_id}
                            </strong>
                            <div className="timeline-detail">
                              {a.dose_given}
                              {a.administered_by_name ? ` · ${a.administered_by_name}` : ''}
                              {a.notes ? ` · ${a.notes}` : ''}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {tab === 'care' && (
                <div className="bed-chart-section stack-gap">
                  <h3>Vitals</h3>
                  {(chart.vitals_history || []).length > 0 && (
                    <ul className="timeline-list compact">
                      {chart.vitals_history.slice(0, 10).map((v) => (
                        <li key={v.id} className="timeline-item">
                          <div className="timeline-when">{fmtWhen(v.recorded_at)}</div>
                          <div>
                            {[
                              v.temp_c != null ? `${v.temp_c}°C` : null,
                              v.pulse_bpm != null ? `P ${v.pulse_bpm}` : null,
                              v.bp_systolic != null ? `BP ${v.bp_systolic}/${v.bp_diastolic || '—'}` : null,
                              v.spo2 != null ? `SpO₂ ${v.spo2}%` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Recorded'}
                            {v.recorded_by_name ? ` · ${v.recorded_by_name}` : ''}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  {writeClinical && (
                    <form
                      className="bed-form-grid"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        await post('/chart/vitals', vitalsForm, 'Vitals saved');
                      }}
                    >
                      <div className="vitals-grid bed-vitals-grid">
                        {[
                          ['weight_kg', 'Weight'],
                          ['temp_c', 'Temp'],
                          ['pulse_bpm', 'Pulse'],
                          ['bp_systolic', 'BP SYS'],
                          ['bp_diastolic', 'BP DIA'],
                          ['spo2', 'SpO₂'],
                        ].map(([key, label]) => (
                          <label key={key} className="vital-field">
                            <span>{label}</span>
                            <input
                              className="form-input"
                              value={vitalsForm[key]}
                              onChange={(e) => setVitalsForm({ ...vitalsForm, [key]: e.target.value })}
                            />
                          </label>
                        ))}
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Record vitals
                      </button>
                    </form>
                  )}

                  <h3>Labs / reports</h3>
                  {(chart.lab_orders || []).length === 0 ? (
                    <div className="visit-empty">No lab orders.</div>
                  ) : (
                    <div className="rx-list">
                      {chart.lab_orders.map((lo) => (
                        <div key={lo.id} className="rx-row">
                          <div>
                            <strong>{lo.test_name || lo.test_code}</strong>
                            <div className="visit-queue-meta">
                              {lo.status} · {fmtWhen(lo.resulted_at || lo.ordered_at)}
                            </div>
                          </div>
                          <div className="mar-actions">
                            <button
                              type="button"
                              className="btn btn-ghost"
                              style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                              onClick={() =>
                                setPdf({
                                  open: true,
                                  path: lo.pdfUrl,
                                  title: lo.test_name || 'Lab',
                                  filename: `lab-${lo.id}.pdf`,
                                })
                              }
                            >
                              PDF
                            </button>
                            {lo.attachmentUrl && (
                              <button
                                type="button"
                                className="btn btn-ghost"
                                style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                                onClick={() =>
                                  setPdf({
                                    open: true,
                                    path: lo.attachmentUrl,
                                    title: lo.attachment_name || 'Attachment',
                                    filename: lo.attachment_name || 'attachment',
                                  })
                                }
                              >
                                File
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {canUseStore && (
                    <>
                      <h3>Supplies issue (Store linked)</h3>
                      <form
                        className="bed-form-grid"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          try {
                            setBusy(true);
                            await api('/api/store/issues', {
                              method: 'POST',
                              body: JSON.stringify({
                                location_id: supplyForm.location_id,
                                store_item_id: supplyForm.store_item_id,
                                encounter_id: chart.encounter.id,
                                qty: Number(supplyForm.qty || 1),
                                notes: supplyForm.notes || `Issued from Bed Board ${chart.bed.bed_number}`,
                              }),
                            });
                            notify.success('Supply issued', 'Inventory and billing have been updated.');
                            setSupplyForm((prev) => ({ ...prev, qty: '1', notes: '' }));
                            await refresh();
                          } catch (err) {
                            notify.error('Supply issue failed', humanizeHospitalError(err));
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <div className="bed-form-row">
                          <select
                            className="form-select"
                            value={supplyForm.location_id}
                            onChange={(e) =>
                              setSupplyForm((prev) => ({ ...prev, location_id: e.target.value }))
                            }
                            required
                          >
                            <option value="">Select store location</option>
                            {storeLocations.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </select>
                          <input
                            className="form-input"
                            placeholder="Search bandage / linen / consumable"
                            value={supplySearch}
                            onChange={(e) => setSupplySearch(e.target.value)}
                          />
                        </div>
                        <select
                          className="form-select"
                          value={supplyForm.store_item_id}
                          onChange={(e) =>
                            setSupplyForm((prev) => ({ ...prev, store_item_id: e.target.value }))
                          }
                          required
                        >
                          <option value="">Select item</option>
                          {filteredStoreItems.map((it) => (
                            <option key={it.id} value={it.id}>
                              {it.name} ({it.code}) · On hand {Number(it.qty_on_hand || 0)}
                            </option>
                          ))}
                        </select>
                        <div className="bed-form-row">
                          <input
                            className="form-input"
                            type="number"
                            min="0.001"
                            step="0.001"
                            value={supplyForm.qty}
                            onChange={(e) =>
                              setSupplyForm((prev) => ({ ...prev, qty: e.target.value }))
                            }
                            required
                          />
                          <input
                            className="form-input"
                            placeholder="Notes (optional)"
                            value={supplyForm.notes}
                            onChange={(e) =>
                              setSupplyForm((prev) => ({ ...prev, notes: e.target.value }))
                            }
                          />
                        </div>
                        <button type="submit" className="btn btn-primary" disabled={busy}>
                          Issue supplies
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={busy}
                          onClick={async () => {
                            try {
                              setBusy(true);
                              await api('/api/store/requisitions', {
                                method: 'POST',
                                body: JSON.stringify({
                                  encounter_id: chart.encounter.id,
                                  notes: `Requested from Bed Board ${chart.bed.bed_number}`,
                                  lines: [
                                    {
                                      store_item_id: supplyForm.store_item_id,
                                      qty_requested: Number(supplyForm.qty || 1),
                                      notes: supplyForm.notes || null,
                                    },
                                  ],
                                }),
                              });
                              notify.success('Requisition sent', 'Store queue updated for approval/issue.');
                            } catch (err) {
                              notify.error('Requisition failed', humanizeHospitalError(err));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          Request from store
                        </button>
                      </form>
                    </>
                  )}

                  <h3>Clinician visit log</h3>
                  {(chart.clinician_visits || []).map((v) => (
                    <div key={v.id} className="care-line">
                      <strong>{fmtWhen(v.visited_at)}</strong> — {v.visited_by_name || 'Clinician'}:{' '}
                      {v.summary}
                    </div>
                  ))}
                  {writeClinical && (
                    <form
                      className="bed-form-row"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await post(
                          '/chart/clinician-visits',
                          { summary: visitSummary },
                          'Visit logged'
                        );
                        if (ok) setVisitSummary('');
                      }}
                    >
                      <input
                        className="form-input"
                        placeholder="Doctor/nurse visit summary…"
                        value={visitSummary}
                        onChange={(e) => setVisitSummary(e.target.value)}
                        required
                      />
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Log visit
                      </button>
                    </form>
                  )}

                  <h3>Notes</h3>
                  {(chart.notes || []).map((n) => (
                    <div key={n.id} className="care-line">
                      <strong>{fmtWhen(n.recorded_at)}</strong> ({n.recorded_by_name || 'Staff'}): {n.note_text}
                    </div>
                  ))}
                  {writeClinical && (
                    <form
                      className="bed-form-row"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await post('/chart/notes', { note_text: noteText }, 'Note saved');
                        if (ok) setNoteText('');
                      }}
                    >
                      <input
                        className="form-input"
                        placeholder="Nursing / clinical note…"
                        value={noteText}
                        onChange={(e) => setNoteText(e.target.value)}
                        required
                      />
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Add note
                      </button>
                    </form>
                  )}

                  <h3>Treatments</h3>
                  {(chart.treatments || []).map((t) => (
                    <div key={t.id} className="care-line">
                      <strong>{fmtWhen(t.given_at)}</strong> — {t.name}
                      {t.details ? `: ${t.details}` : ''} ({t.given_by_name || 'Staff'})
                    </div>
                  ))}
                  {writeClinical && (
                    <form
                      className="bed-form-grid"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await post('/chart/treatments', treatment, 'Treatment recorded');
                        if (ok) setTreatment({ name: '', details: '' });
                      }}
                    >
                      <input
                        className="form-input"
                        placeholder="Treatment (e.g. Nebulization, Dressing)"
                        value={treatment.name}
                        onChange={(e) => setTreatment({ ...treatment, name: e.target.value })}
                        required
                      />
                      <input
                        className="form-input"
                        placeholder="Details (optional)"
                        value={treatment.details}
                        onChange={(e) => setTreatment({ ...treatment, details: e.target.value })}
                      />
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Add treatment
                      </button>
                    </form>
                  )}
                </div>
              )}

              {tab === 'diet' && (
                <div className="bed-chart-section stack-gap">
                  <section className="bed-panel-card">
                    <h3>Current diet plan</h3>
                    <p className="bed-notes-text">
                      {chart.diet_order
                        ? `${chart.diet_order.diet_name}${
                            chart.diet_order.notes ? ` — ${chart.diet_order.notes}` : ''
                          }`
                        : 'No diet assigned.'}
                    </p>
                    {writeClinical && (
                      <div className="bed-form-grid" style={{ marginTop: 12 }}>
                        <label className="rx-field">
                          <span>Search in-house diet catalogue</span>
                          <input
                            className="form-input"
                            placeholder="Search Normal, Soft, Diabetic, Renal…"
                            value={dietQuery}
                            onChange={(e) => {
                              setDietQuery(e.target.value);
                              setSelectedDiet(null);
                              setDietId('');
                            }}
                          />
                        </label>
                        {dietQuery.trim() && !selectedDiet && (
                          <ul className="suggestions-list rx-suggest-list">
                            {filteredDiets.map((d) => (
                              <li
                                key={d.id}
                                className="suggestion-item"
                                onClick={() => {
                                  setSelectedDiet(d);
                                  setDietId(d.id);
                                  setDietQuery(d.name);
                                }}
                              >
                                <strong>{d.name}</strong>
                                {d.description ? ` — ${d.description}` : ''}
                                {d.source ? ` · ${d.source}` : ''}
                              </li>
                            ))}
                            {!filteredDiets.length && (
                              <li className="suggestion-item muted">No catalogue match</li>
                            )}
                          </ul>
                        )}
                        {selectedDiet && (
                          <div className="rx-selected">
                            <div>
                              <span className="rx-selected-label">Selected diet</span>
                              <strong>{selectedDiet.name}</strong>
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              onClick={() => {
                                setSelectedDiet(null);
                                setDietId('');
                                setDietQuery('');
                              }}
                            >
                              Clear
                            </button>
                          </div>
                        )}
                        {dietQuery.trim() && !selectedDiet && (
                          <button
                            type="button"
                            className="rx-custom-link"
                            onClick={() =>
                              setSelectedDiet({
                                id: null,
                                name: dietQuery.trim(),
                                source: 'outside',
                                custom: true,
                              })
                            }
                          >
                            Use custom / outside diet: “{dietQuery.trim()}”
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={busy || (!dietId && !selectedDiet?.custom && !selectedDiet?.name)}
                          onClick={async () => {
                            try {
                              setBusy(true);
                              const body = selectedDiet?.custom || (!dietId && selectedDiet?.name)
                                ? {
                                    custom_name: selectedDiet.name || dietQuery.trim(),
                                    source: selectedDiet.source || 'outside',
                                  }
                                : { diet_id: dietId || selectedDiet?.id };
                              await api(`/api/beds/${chartBedId}/chart/diet`, {
                                method: 'PUT',
                                body: JSON.stringify(body),
                              });
                              notify.success('Diet assigned');
                              await refresh();
                            } catch (err) {
                              notify.error('Diet update failed', humanizeHospitalError(err));
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          Assign diet
                        </button>
                      </div>
                    )}
                  </section>

                  <section className="bed-panel-card">
                    <h3>Meal log — in-house or outside item</h3>
                    {writeClinical && (
                      <>
                        <label className="rx-field">
                          <span>Food item (search kitchen menu or type outside product)</span>
                          <input
                            className="form-input"
                            placeholder="Search khichdi, soup, toast… or type outside item"
                            value={mealItemQuery}
                            onChange={(e) => {
                              setMealItemQuery(e.target.value);
                              setSelectedMealItem(null);
                              setCustomMealItem(e.target.value);
                            }}
                          />
                        </label>
                        {mealItemQuery.trim() && !selectedMealItem && (
                          <ul className="suggestions-list rx-suggest-list">
                            {filteredMenuItems.map((m) => (
                              <li
                                key={m.id}
                                className="suggestion-item"
                                onClick={() => {
                                  setSelectedMealItem(m);
                                  setMealItemQuery(m.name);
                                  setCustomMealItem('');
                                }}
                              >
                                <strong>{m.name}</strong>
                                {m.category ? ` · ${m.category}` : ''} · in-house
                              </li>
                            ))}
                          </ul>
                        )}
                        {mealItemQuery.trim() && !selectedMealItem && (
                          <button
                            type="button"
                            className="rx-custom-link"
                            onClick={() => {
                              setSelectedMealItem(null);
                              setCustomMealItem(mealItemQuery.trim());
                            }}
                          >
                            Use outside / manual item: “{mealItemQuery.trim()}”
                          </button>
                        )}
                        {(selectedMealItem || customMealItem) && (
                          <div className="rx-selected">
                            <div>
                              <span className="rx-selected-label">Item for next meal log</span>
                              <strong>{selectedMealItem?.name || customMealItem}</strong>
                              <span className="rx-badge-custom">
                                {selectedMealItem ? 'In-house' : 'Outside'}
                              </span>
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost"
                              onClick={() => {
                                setSelectedMealItem(null);
                                setCustomMealItem('');
                                setMealItemQuery('');
                              }}
                            >
                              Clear
                            </button>
                          </div>
                        )}
                        <div className="meal-actions">
                          {['breakfast', 'lunch', 'dinner', 'snack'].map((meal) => (
                            <div key={meal} className="meal-chip-row">
                              <span className="meal-label">{meal}</span>
                              {['GIVEN', 'REFUSED', 'NPO'].map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  className={`meal-status-btn meal-${st.toLowerCase()}`}
                                  disabled={busy}
                                  onClick={() =>
                                    post(
                                      '/chart/diet/meals',
                                      {
                                        meal,
                                        status: st,
                                        menu_item_id: selectedMealItem?.id || undefined,
                                        item_name:
                                          selectedMealItem?.name || customMealItem || undefined,
                                        item_source: selectedMealItem
                                          ? 'inhouse'
                                          : customMealItem
                                            ? 'outside'
                                            : undefined,
                                      },
                                      `${meal} · ${st}`
                                    )
                                  }
                                >
                                  {st}
                                </button>
                              ))}
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                    <ul className="timeline-list compact" style={{ marginTop: 12 }}>
                      {(chart.meal_logs || []).map((m) => (
                        <li key={m.id} className="timeline-item">
                          <div className="timeline-when">{fmtWhen(m.logged_at)}</div>
                          <div>
                            <strong>
                              {m.meal} · {m.status}
                            </strong>
                            <div className="timeline-detail">
                              {[m.item_name, m.item_source, m.logged_by_name].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                </div>
              )}

              {tab === 'visitors' && (
                <div className="bed-chart-section stack-gap">
                  <h3>Visitors & entries</h3>
                  {writeVisitors && (
                    <form
                      className="bed-form-grid"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const ok = await post('/chart/visitors', visitor, 'Visitor checked in');
                        if (ok) setVisitor({ visitor_name: '', relation: '', purpose: '' });
                      }}
                    >
                      <input
                        className="form-input"
                        placeholder="Visitor name"
                        value={visitor.visitor_name}
                        onChange={(e) => setVisitor({ ...visitor, visitor_name: e.target.value })}
                        required
                      />
                      <div className="bed-form-row">
                        <input
                          className="form-input"
                          placeholder="Relation"
                          value={visitor.relation}
                          onChange={(e) => setVisitor({ ...visitor, relation: e.target.value })}
                        />
                        <input
                          className="form-input"
                          placeholder="Purpose"
                          value={visitor.purpose}
                          onChange={(e) => setVisitor({ ...visitor, purpose: e.target.value })}
                        />
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={busy}>
                        Check in
                      </button>
                    </form>
                  )}
                  <div className="rx-list">
                    {(chart.visitors || []).map((v) => (
                      <div key={v.id} className="rx-row">
                        <div>
                          <strong>{v.visitor_name}</strong>
                          <div className="visit-queue-meta">
                            {[v.relation, v.purpose, `In ${fmtWhen(v.checked_in_at)}`, v.checked_out_at ? `Out ${fmtWhen(v.checked_out_at)}` : 'On ward']
                              .filter(Boolean)
                              .join(' · ')}
                          </div>
                        </div>
                        {writeVisitors && !v.checked_out_at && (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            disabled={busy}
                            onClick={async () => {
                              try {
                                setBusy(true);
                                await api(`/api/beds/${chartBedId}/chart/visitors/${v.id}`, {
                                  method: 'PATCH',
                                  body: '{}',
                                });
                                notify.success('Visitor checked out');
                                await refresh();
                              } catch (err) {
                                notify.error('Checkout failed', humanizeHospitalError(err));
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            Check out
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>,
          document.body
        )}

      <PdfViewerModal
        open={pdf.open}
        path={pdf.path}
        title={pdf.title}
        filename={pdf.filename}
        onClose={() => setPdf({ open: false, path: '', title: '', filename: '' })}
      />

      {transferOpen && chart && (
        <TransferPatientModal
          open={transferOpen}
          onClose={() => setTransferOpen(false)}
          notify={notify}
          beds={beds}
          encounterId={chart.encounter.id}
          patientName={chart.patient.full_name}
          uhid={chart.patient.uhid}
          currentLabel={`${chart.bed.ward_name} · ${chart.bed.bed_number}`}
          excludeBedId={chart.bed.bed_id}
          onTransferred={async (res) => {
            setTransferOpen(false);
            closeChart();
            onBedsChanged?.();
            if (res?.to_bed_id) {
              setTab('overview');
              setChartBedId(res.to_bed_id);
            }
          }}
        />
      )}
    </div>
  );
}
