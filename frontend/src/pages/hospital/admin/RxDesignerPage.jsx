import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, Copy, Eye, EyeOff, History, LayoutTemplate, Plus, Printer, Ruler, Save, Trash2, Upload,
} from 'lucide-react';
import { api } from '../../../api/client';
import { PageHeader, Badge, Toast } from '../../../components/ui';
import { RxDocument, RXD_CSS, fontLinks } from '../../../components/rx/RxDocument';
import { printCalibration, printPrescription, qrFor, pageSize } from '../../../components/rx/printRx';
import { Modal } from '../../../components/rx/Modal';
import { FormatBar } from './RxFormatBar';
import { freeId, itemsFromSection } from '../../../components/rx/FreeZone';
import '../../../components/rx/rx.css';
import './rxDesigner.css';

const MM_TO_PX = 96 / 25.4;
const TABS = [
  ['page', 'Page & gaps'],
  ['header', 'Header & letterhead'],
  ['sections', 'Sections'],
  ['style', 'Style & medicines'],
  ['footer', 'Footer'],
  ['assign', 'Assign'],
];
const WIDTH_OPTIONS = [['full', 'Full width'], ['three_quarters', '¾ width'], ['two_thirds', '⅔ width'], ['half', '½ width'], ['third', '⅓ width'], ['quarter', '¼ width']];
const GRID_SECTIONS = { patient_details: 4, vitals: 6, general_exam: 6, systemic_exam: 1 };

const MODE_HELP = {
  PREPRINTED: 'Pre-printed letterhead — nothing printed in the top/bottom gaps (use on your printed stationery).',
  LETTERHEAD: 'Uploaded letterhead image as the page background.',
  BUILT_IN: 'IndHMS prints the hospital & doctor header (logo, name, address, registration).',
};

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

function NumberField({ label, value, onChange, step = 1, min, max, suffix = 'mm' }) {
  return (
    <label className="rxdz-num">
      <span>{label}</span>
      <div>
        <input type="number" step={step} min={min} max={max} value={value} onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} />
        <em>{suffix}</em>
      </div>
      {min != null && max != null ? (
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      ) : null}
    </label>
  );
}

function Toggle({ label, checked, onChange, hint }) {
  return (
    <label className="rxdz-toggle">
      <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <small>{hint}</small> : null}
      </span>
    </label>
  );
}

/** Element bottoms (px, relative to the content top) where the printer may break a page. */
function breakPoints(body) {
  const top = body.getBoundingClientRect().top;
  const sel = [
    ':scope > *', '.rxd-sec', '.rxd-row', '.rxd-row > .rxd-cell > *', '.rxd-group', '.rxd-tbl thead', '.rxd-tbl tbody tr',
    '.rxd-list li', '.rxd-sig', '.rxd-footer', '.rxd-gen-by', '.rxd-pd', '.rxd-row6', '.rxd-inline',
  ].join(',');
  const pts = new Set();
  body.querySelectorAll(sel).forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.height > 0) pts.add(Math.round(r.bottom - top));
  });
  return [...pts].sort((a, b) => a - b);
}

/** Split content of height `total` into page slices of at most `avail`, preferring element boundaries. */
function paginate(total, avail, points) {
  const slices = [];
  let start = 0;
  let guard = 0;
  while (start < total - 1 && guard < 50) {
    guard += 1;
    const limit = start + avail;
    if (limit >= total) {
      slices.push([start, total]);
      break;
    }
    const fit = points.filter((p) => p > start + avail * 0.25 && p <= limit);
    const end = fit.length ? fit[fit.length - 1] : limit;
    slices.push([start, end]);
    start = end;
  }
  return slices.length ? slices : [[0, Math.max(total, 1)]];
}

/** Scaled, paginated preview: each page keeps the top/bottom letterhead gaps, exactly like the printout. */
function PagePreview({ data, config, channel, styleOverride, letterhead, guides, maxWidth, firstPageOnly, edit }) {
  const wrapRef = useRef(null);
  const measureRef = useRef(null);
  const [width, setWidth] = useState(maxWidth || 560);
  const [qr, setQr] = useState(null);
  const [slices, setSlices] = useState([[0, 1]]);
  const { w, h } = pageSize(config);
  const m = config.margins_mm;
  const flat = useMemo(() => ({ ...config, margins_mm: { ...m, top: 0, bottom: 0 } }), [config, m]);
  const mode = channel === 'digital' ? config.header.digital_mode : config.header.print_mode;
  const availPx = Math.max(10, h - m.top - m.bottom) * MM_TO_PX;

  useEffect(() => {
    if (!wrapRef.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.min(maxWidth || 9999, e.contentRect.width)));
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [maxWidth]);
  useEffect(() => {
    qrFor(data).then(setQr).catch(() => setQr(null));
  }, [data]);

  useLayoutEffect(() => {
    const measure = () => {
      const body = measureRef.current?.querySelector('.rxd-body');
      if (!body) return;
      const total = body.getBoundingClientRect().height;
      const next = paginate(total, availPx, breakPoints(body));
      setSlices((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    document.fonts?.ready?.then(measure).catch(() => {});
  });

  const scale = width / (w * MM_TO_PX);
  const shown = firstPageOnly ? slices.slice(0, 1) : slices;
  const pageGap = 14;
  const doc = (
    <RxDocument data={data} config={flat} channel={channel} qr={qr} styleOverride={styleOverride} letterhead={null} />
  );
  const editDoc = edit ? (
    <RxDocument data={data} config={flat} channel={channel} qr={qr} styleOverride={styleOverride} letterhead={null} edit={edit} />
  ) : doc;

  return (
    <div>
      <div ref={wrapRef} className="rxdz-preview-wrap">
        {/* off-screen copy used only to measure where pages break */}
        <div ref={measureRef} className="rxdz-measure" style={{ width: `${w}mm` }} aria-hidden="true">
          {data ? doc : null}
        </div>
        <div style={{ width: w * MM_TO_PX * scale, height: (shown.length * (h * MM_TO_PX + pageGap) - pageGap) * scale }}>
          <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: `${w}mm` }}>
            {shown.map(([s0, e0], i) => (
              <div key={i} className="rxdz-page" style={{ width: `${w}mm`, height: `${h}mm`, marginBottom: pageGap }}>
                {mode === 'LETTERHEAD' && letterhead ? <img className="rxdz-page-lh" src={letterhead} alt="" /> : null}
                <div className="rxdz-window" style={{ top: `${m.top}mm`, height: e0 - s0 }}>
                  <div style={{ transform: `translateY(${-s0}px)` }}>{data ? editDoc : null}</div>
                </div>
                {guides ? (
                  <div className="rxdz-guides">
                    <div className="g-top" style={{ height: `${m.top}mm` }}><span>Top gap {m.top} mm</span></div>
                    <div className="g-bottom" style={{ height: `${m.bottom}mm` }}><span>Bottom gap {m.bottom} mm</span></div>
                    <div className="g-left" style={{ left: `${m.left}mm` }} />
                    <div className="g-right" style={{ right: `${m.right}mm` }} />
                    {slices.length > 1 ? <div className="g-pageno">Page {i + 1} of {slices.length}</div> : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
      {slices.length > 1 && guides ? (
        <p className="rxdz-overflow">
          This sample prints on {slices.length} pages. Every page keeps the {m.top} mm top and {m.bottom} mm bottom gap — nothing prints inside the red bands.
        </p>
      ) : null}
    </div>
  );
}

export function RxDesignerPage() {
  const [meta, setMeta] = useState(null);
  const [layouts, setLayouts] = useState([]);
  const [selId, setSelId] = useState('');
  const [draft, setDraft] = useState(null); // { ...layout, config }
  const [letterhead, setLetterhead] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState('page');
  const [channel, setChannel] = useState('print');
  const [styleOverride, setStyleOverride] = useState('');
  const [guides, setGuides] = useState(true);
  const [sample, setSample] = useState(null);
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState(null);
  const [versions, setVersions] = useState([]);
  const [taxonomy, setTaxonomy] = useState({ departments: [], doctors: [] });
  const [openSection, setOpenSection] = useState('');
  const [aiEnabled, setAiEnabled] = useState(true);
  const fileRef = useRef(null);

  const loadList = useCallback(async (keepId) => {
    const rows = await api('/api/rx-layouts');
    setLayouts(rows);
    const id = keepId || rows.find((r) => r.is_default && r.scope === 'HOSPITAL')?.id || rows[0]?.id;
    if (id) setSelId(id);
  }, []);

  useEffect(() => {
    api('/api/rx/meta').then(setMeta).catch(() => {});
    api('/api/rx-layouts/sample-data').then(setSample).catch(() => {});
    loadList().catch((e) => setToast(e.message));
    Promise.all([api('/api/hospital-admin/taxonomy').catch(() => ({})), api('/api/hospital-admin/taxonomy/doctors').catch(() => [])]).then(
      ([t, d]) => setTaxonomy({ departments: t.departments || [], doctors: Array.isArray(d) ? d : [] })
    );
    api('/api/hospital-admin/settings').then((s) => setAiEnabled(s?.config?.ai_enabled !== false)).catch(() => {});
  }, [loadList]);

  useEffect(() => {
    if (!selId) return;
    api(`/api/rx-layouts/${selId}`)
      .then((l) => {
        setDraft({ ...l, config: clone(l.config) });
        setLetterhead(l.letterhead || null);
        setDirty(false);
      })
      .catch((e) => setToast(e.message));
  }, [selId]);

  const cfg = draft?.config;

  // ---- undo / redo: every change goes through update() ----
  const draftRef = useRef(null);
  draftRef.current = draft;
  const past = useRef([]);
  const future = useRef([]);
  const lastPush = useRef(0);
  const [, bump] = useState(0);
  const update = useCallback((mutate, { coalesce = false } = {}) => {
    const cur = draftRef.current;
    if (!cur) return;
    const now = Date.now();
    if (!(coalesce && now - lastPush.current < 800)) {
      past.current = [...past.current.slice(-79), clone(cur)];
      future.current = [];
    }
    lastPush.current = now;
    const next = clone(cur);
    const out = mutate(next);
    setDraft(out || next);
    setDirty(true);
    bump((x) => x + 1);
  }, []);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(clone(draftRef.current));
    setDraft(prev);
    setDirty(true);
    bump((x) => x + 1);
  }, []);
  const redo = useCallback(() => {
    const nxt = future.current.pop();
    if (!nxt) return;
    past.current.push(clone(draftRef.current));
    setDraft(nxt);
    setDirty(true);
    bump((x) => x + 1);
  }, []);
  useEffect(() => {
    past.current = [];
    future.current = [];
    setSelected('');
  }, [selId]);

  // ---- direct editing on the page ----
  const [selected, setSelected] = useState('');
  const [dragKey, setDragKey] = useState('');
  const [drop, setDrop] = useState(null);
  const patchSection = useCallback((key, patch, opts) => {
    update((n) => {
      const i = n.config.sections.findIndex((x) => x.key === key);
      if (i < 0) return n;
      const cur = n.config.sections[i];
      n.config.sections[i] = { ...cur, ...patch, style: patch.style ? { ...(cur.style || {}), ...patch.style } : cur.style };
      return n;
    }, opts);
  }, [update]);
  const moveTo = useCallback((src, tgt, zone) => {
    if (src === tgt) return;
    update((n) => {
      const arr = n.config.sections;
      const from = arr.findIndex((x) => x.key === src);
      if (from < 0) return n;
      const [item] = arr.splice(from, 1);
      const j = arr.findIndex((x) => x.key === tgt);
      if (j < 0) {
        arr.splice(from, 0, item);
        return n;
      }
      const t = arr[j];
      item.visible = true;
      if (zone === 'left' || zone === 'right') {
        if (!t.width || t.width === 'full') {
          t.width = 'half';
          item.width = 'half';
        } else if (!item.width || item.width === 'full') {
          item.width = t.width;
        }
        item.column = 'full';
        t.column = 'full';
        arr.splice(zone === 'left' ? j : j + 1, 0, item);
      } else {
        arr.splice(zone === 'before' ? j : j + 1, 0, item);
      }
      return n;
    });
    setSelected(src);
  }, [update]);
  const edit = useMemo(() => ({
    selected,
    dragKey,
    drop,
    select: setSelected,
    startDrag: (k) => { setDragKey(k); setSelected(k); },
    endDrag: () => { setDragKey(''); setDrop(null); },
    setDrop,
    move: moveTo,
    patchSection,
    patchFree: (id, patch, opts) => update((n) => {
      const z = n.config.free_zone;
      const it = z?.items?.find((x) => x.id === id);
      if (it) Object.assign(it, patch);
      return n;
    }, opts),
    patchZone: (patch, opts) => update((n) => {
      n.config.free_zone = { enabled: true, height_mm: 40, items: [], ...(n.config.free_zone || {}), ...patch };
      return n;
    }, opts),
    renameField: (key, fk, text) => {
      const sec = draftRef.current?.config.sections.find((x) => x.key === key);
      patchSection(key, { field_labels: { ...(sec?.field_labels || {}), [fk]: text } });
    },
  }), [selected, dragKey, drop, moveTo, patchSection]);

  const contentWidthMm = cfg ? (cfg.page.orientation === 'landscape' ? cfg.page.height_mm : cfg.page.width_mm) - cfg.margins_mm.left - cfg.margins_mm.right : 180;
  const free = {
    enable: () => update((n) => {
      n.config.free_zone = { height_mm: 40, items: [], ...(n.config.free_zone || {}), enabled: true };
      return n;
    }),
    disable: () => update((n) => {
      if (n.config.free_zone) n.config.free_zone.enabled = false;
      return n;
    }),
    add: (field) => {
      const id = freeId();
      update((n) => {
        const z = n.config.free_zone || { height_mm: 40, items: [] };
        z.enabled = true;
        const y = (z.items || []).reduce((mx, it) => Math.max(mx, it.y_mm + (it.h_mm || 5) + 1), 0);
        const isPhoto = field === 'patient.photo';
        z.items = [...(z.items || []), {
          id, field, x_mm: isPhoto ? +(contentWidthMm - 22).toFixed(1) : 0, y_mm: isPhoto ? 0 : y, w_mm: isPhoto ? 22 : 60,
          ...(isPhoto ? { h_mm: 26 } : {}), ...(field === 'text' ? { text: 'Your text', show_label: false } : {}),
        }];
        z.height_mm = Math.max(z.height_mm, (isPhoto ? 27 : y + 6));
        n.config.free_zone = z;
        return n;
      });
      setSelected(`free:${id}`);
    },
    remove: (id) => {
      update((n) => {
        n.config.free_zone.items = n.config.free_zone.items.filter((x) => x.id !== id);
        return n;
      });
      setSelected('free_zone');
    },
    duplicate: (id) => {
      const nid = freeId();
      update((n) => {
        const it = n.config.free_zone.items.find((x) => x.id === id);
        if (it) n.config.free_zone.items.push({ ...it, id: nid, y_mm: it.y_mm + 6 });
        n.config.free_zone.height_mm = Math.max(n.config.free_zone.height_mm, (it?.y_mm || 0) + 12);
        return n;
      });
      setSelected(`free:${nid}`);
    },
    fromSection: (key) => {
      update((n) => {
        const sec = n.config.sections.find((x) => x.key === key);
        const z = n.config.free_zone || { height_mm: 10, items: [] };
        const { items, height } = itemsFromSection(sec, z, contentWidthMm);
        z.items = [...(z.items || []), ...items];
        z.height_mm = Math.max(z.height_mm || 10, height + 1);
        z.enabled = true;
        n.config.free_zone = z;
        sec.visible = false;
        return n;
      });
      setSelected('free_zone');
    },
  };

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      // number / colour boxes in the format bar use the layout's undo; text boxes keep native text undo
      const barControl = e.target.closest?.('.rxfb') && ['number', 'color', 'checkbox'].includes(e.target.type);
      const typing = (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) && !barControl;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        redo();
      } else if (!typing && selected.startsWith('free:') && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const id = selected.slice(5);
        const it = draftRef.current.config.free_zone?.items?.find((x) => x.id === id);
        if (!it) return;
        const st = e.shiftKey ? 5 : e.altKey ? 0.1 : 0.5;
        const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0;
        const dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
        update((n) => {
          const t = n.config.free_zone.items.find((x) => x.id === id);
          t.x_mm = Math.max(0, +(t.x_mm + dx).toFixed(1));
          t.y_mm = Math.max(0, +(t.y_mm + dy).toFixed(1));
          return n;
        }, { coalesce: true });
      } else if (!typing && selected.startsWith('free:') && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        free.remove(selected.slice(5));
      } else if (!typing && selected && selected !== 'free_zone' && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        patchSection(selected, { visible: false });
        setSelected('');
      } else if (!typing && e.key === 'Escape') {
        setSelected('');
      } else if (!typing && selected && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) {
        e.preventDefault();
        const arr = draftRef.current.config.sections;
        const i = arr.findIndex((x) => x.key === selected);
        const j = i + (e.key === 'ArrowUp' ? -1 : 1);
        if (j >= 0 && j < arr.length) update((n) => { const a = n.config.sections; [a[i], a[j]] = [a[j], a[i]]; return n; });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const set = (path, value) => {
    update((d) => {
      const next = d;
      const keys = path.split('.');
      let o = next;
      for (let i = 0; i < keys.length - 1; i += 1) o = o[keys[i]];
      o[keys[keys.length - 1]] = value;
      if (path === 'config.page.size' && meta?.page_sizes?.[value]) {
        next.config.page.width_mm = meta.page_sizes[value].width_mm;
        next.config.page.height_mm = meta.page_sizes[value].height_mm;
      }
      return next;
    }, { coalesce: typeof value === 'number' });
  };
  const setSection = (idx, patch) => {
    update((next) => {
      next.config.sections[idx] = { ...next.config.sections[idx], ...patch };
      return next;
    }, { coalesce: typeof Object.values(patch)[0] === 'number' });
  };
  const moveSection = (idx, dir) => {
    update((next) => {
      const arr = next.config.sections;
      const j = idx + dir;
      if (j < 0 || j >= arr.length) return next;
      [arr[idx], arr[j]] = [arr[j], arr[idx]];
      return next;
    });
  };

  const save = async () => {
    try {
      const saved = await api(`/api/rx-layouts/${draft.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: draft.name,
          scope: draft.scope,
          department_id: draft.department_id,
          doctor_id: draft.doctor_id,
          is_default: draft.is_default,
          config: draft.config,
        }),
      });
      setDraft((d) => ({ ...d, ...saved, config: clone(saved.config) }));
      setDirty(false);
      setToast(`Saved “${saved.name}” (version ${saved.version})`);
      loadList(saved.id);
    } catch (e) {
      setToast(e.message);
    }
  };

  const create = async (templateKey, copyFrom) => {
    try {
      const t = meta?.templates?.find((x) => x.key === templateKey);
      const row = await api('/api/rx-layouts', {
        method: 'POST',
        body: JSON.stringify({ template_key: templateKey, copy_from: copyFrom, name: copyFrom ? `${draft.name} (copy)` : t?.name, scope: 'HOSPITAL' }),
      });
      setModal(null);
      await loadList(row.id);
      setToast('Layout created — customise and save.');
    } catch (e) {
      setToast(e.message);
    }
  };

  const archive = async () => {
    if (!window.confirm(`Archive “${draft.name}”? Doctors using it fall back to the next matching layout.`)) return;
    try {
      await api(`/api/rx-layouts/${draft.id}`, { method: 'DELETE' });
      setSelId('');
      await loadList();
    } catch (e) {
      setToast(e.message);
    }
  };

  const uploadLetterhead = async (file) => {
    if (!file) return;
    try {
      if (dirty) await save();
      const fd = new FormData();
      fd.append('letterhead', file);
      const r = await api(`/api/rx-layouts/${draft.id}/letterhead`, { method: 'POST', body: fd });
      setLetterhead(r.letterhead);
      setToast('Letterhead uploaded');
    } catch (e) {
      setToast(e.message);
    }
  };

  const removeLetterhead = async () => {
    try {
      await api(`/api/rx-layouts/${draft.id}/letterhead`, { method: 'DELETE' });
      setLetterhead(null);
    } catch (e) {
      setToast(e.message);
    }
  };

  const openVersions = async () => {
    try {
      setVersions(await api(`/api/rx-layouts/${draft.id}/versions`));
      setModal('versions');
    } catch (e) {
      setToast(e.message);
    }
  };

  const restore = async (v) => {
    try {
      const r = await api(`/api/rx-layouts/${draft.id}/versions/${v}/restore`, { method: 'POST' });
      setDraft((d) => ({ ...d, ...r, config: clone(r.config) }));
      setDirty(false);
      setModal(null);
      setToast(`Restored version ${v}`);
    } catch (e) {
      setToast(e.message);
    }
  };

  const toggleAi = async (on) => {
    try {
      await api('/api/hospital-admin/settings', { method: 'PATCH', body: JSON.stringify({ config: { ai_enabled: on } }) });
      setAiEnabled(on);
      setToast(on ? 'AI assist enabled for doctors' : 'AI assist turned off');
    } catch (e) {
      setToast(e.message);
    }
  };

  const previewData = useMemo(() => (sample ? { ...sample, layout: { letterhead } } : null), [sample, letterhead]);
  const catalog = meta?.section_catalog || [];

  return (
    <div className="rxdz">
      <link rel="stylesheet" href={fontLinks(cfg?.typography?.font || 'Inter')} />
      <style>{RXD_CSS}</style>
      <PageHeader
        title="Prescription Designer"
        subtitle="Design the printed prescription: letterhead gaps, sections, fonts, medicine table and per-department / per-doctor layouts."
        actions={
          <label className="rxdz-ai-switch">
            <input type="checkbox" checked={aiEnabled} onChange={(e) => toggleAi(e.target.checked)} />
            AI assist for doctors
          </label>
        }
      />
      {toast ? <Toast message={toast} onClose={() => setToast('')} /> : null}

      <div className="rxdz-grid">
        {/* Layout list */}
        <aside className="rxdz-list">
          <button type="button" className="btn btn-primary rxdz-new" onClick={() => setModal('new')}>
            <Plus size={15} /> New layout
          </button>
          {layouts.map((l) => (
            <button key={l.id} type="button" className={`rxdz-list-item${l.id === selId ? ' active' : ''}`} onClick={() => {
              if (dirty && !window.confirm('Discard unsaved changes?')) return;
              setSelId(l.id);
            }}>
              <div className="rxdz-list-name">{l.name}</div>
              <div className="rxdz-list-meta">
                <Badge tone={l.scope === 'HOSPITAL' ? 'info' : l.scope === 'DEPARTMENT' ? 'warning' : 'success'}>
                  {l.scope === 'HOSPITAL' ? 'Hospital' : l.scope === 'DEPARTMENT' ? l.department_name || 'Department' : l.doctor_name || 'Doctor'}
                </Badge>
                {l.is_default ? <Badge tone="success">Default</Badge> : null}
                {l.has_letterhead ? <Badge>Letterhead</Badge> : null}
                <span>{l.config.page.size}</span>
              </div>
            </button>
          ))}
          <p className="rxdz-hint">
            Doctors get the most specific layout: their own → their department’s → the hospital default. They can also switch layout per prescription.
          </p>
        </aside>

        {/* Preview */}
        <main className="rxdz-center">
          {draft && cfg ? (
            <>
              <div className="rxdz-toolbar">
                <input className="rxdz-name" value={draft.name} onChange={(e) => { setDraft({ ...draft, name: e.target.value }); setDirty(true); }} />
                <div className="rxdz-seg">
                  <button type="button" className={channel === 'print' ? 'on' : ''} onClick={() => setChannel('print')}>Paper print</button>
                  <button type="button" className={channel === 'digital' ? 'on' : ''} onClick={() => setChannel('digital')}>PDF / digital</button>
                </div>
                <div className="rxdz-seg">
                  <button type="button" className={!styleOverride ? 'on' : ''} onClick={() => setStyleOverride('')}>Layout default</button>
                  <button type="button" className={styleOverride === 'FILLED' ? 'on' : ''} onClick={() => setStyleOverride('FILLED')}>Filled</button>
                  <button type="button" className={styleOverride === 'BLANK' ? 'on' : ''} onClick={() => setStyleOverride('BLANK')}>Blank pad</button>
                </div>
                <button type="button" className={`rxdz-icon${guides ? ' on' : ''}`} onClick={() => setGuides((g) => !g)} title="Show margin guides">
                  <Ruler size={16} />
                </button>
              </div>
              <FormatBar
                cfg={cfg}
                catalog={catalog}
                selected={selected}
                onSelect={setSelected}
                patchSection={patchSection}
                renameField={edit.renameField}
                free={free}
                patchFree={edit.patchFree}
                patchZone={edit.patchZone}
                contentWidthMm={contentWidthMm}
                update={update}
                undo={undo}
                redo={redo}
                canUndo={past.current.length > 0}
                canRedo={future.current.length > 0}
              />
              <div onClick={() => setSelected('')}>
                <PagePreview data={previewData} config={cfg} channel={channel} styleOverride={styleOverride || undefined} letterhead={letterhead} guides={guides} maxWidth={620} edit={edit} />
              </div>
              <div className="rxdz-actions">
                <button type="button" className="btn btn-primary" disabled={!dirty} onClick={save}><Save size={15} /> Save layout</button>
                <button type="button" className="btn btn-secondary" onClick={() => printPrescription({ ...sample, layout: { letterhead } }, { config: cfg, channel, style: styleOverride || undefined, letterhead })}>
                  <Printer size={15} /> Test print (sample)
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => printCalibration(cfg)}><Ruler size={15} /> Calibration page</button>
                <button type="button" className="btn btn-secondary" onClick={openVersions}><History size={15} /> Versions</button>
                <button type="button" className="btn btn-secondary" onClick={() => create(draft.template_key, draft.id)}><Copy size={15} /> Duplicate</button>
                <button type="button" className="btn btn-danger" onClick={archive}><Trash2 size={15} /></button>
              </div>
              {dirty ? <p className="rxdz-dirty">Unsaved changes — the preview shows them; doctors see them after you save.</p> : null}
            </>
          ) : (
            <p className="rxdz-hint">Loading layouts…</p>
          )}
        </main>

        {/* Settings */}
        <aside className="rxdz-settings">
          {cfg ? (
            <>
              <div className="rxdz-tabs">
                {TABS.map(([k, l]) => (
                  <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
                ))}
              </div>

              {tab === 'page' && (
                <div className="rxdz-pane">
                  <div className="rxdz-row">
                    <label className="rxdz-field"><span>Paper</span>
                      <select value={cfg.page.size} onChange={(e) => set('config.page.size', e.target.value)}>
                        {['A4', 'A5', 'LETTER', 'LEGAL', 'CUSTOM'].map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </label>
                    <label className="rxdz-field"><span>Orientation</span>
                      <select value={cfg.page.orientation} onChange={(e) => set('config.page.orientation', e.target.value)}>
                        <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
                      </select>
                    </label>
                  </div>
                  {cfg.page.size === 'CUSTOM' && (
                    <div className="rxdz-row">
                      <NumberField label="Width" value={cfg.page.width_mm} onChange={(v) => set('config.page.width_mm', v)} />
                      <NumberField label="Height" value={cfg.page.height_mm} onChange={(v) => set('config.page.height_mm', v)} />
                    </div>
                  )}
                  <h4>Letterhead gaps</h4>
                  <p className="rxdz-hint">Blank space kept at the top and bottom of every page so the prescription prints inside your letterhead’s empty area.</p>
                  <NumberField label="Top gap" value={cfg.margins_mm.top} min={0} max={150} step={0.5} onChange={(v) => set('config.margins_mm.top', v)} />
                  <NumberField label="Bottom gap" value={cfg.margins_mm.bottom} min={0} max={120} step={0.5} onChange={(v) => set('config.margins_mm.bottom', v)} />
                  <div className="rxdz-row">
                    <NumberField label="Left" value={cfg.margins_mm.left} min={0} max={60} step={0.5} onChange={(v) => set('config.margins_mm.left', v)} />
                    <NumberField label="Right" value={cfg.margins_mm.right} min={0} max={60} step={0.5} onChange={(v) => set('config.margins_mm.right', v)} />
                  </div>
                  <h4>Printer calibration</h4>
                  <p className="rxdz-hint">If your printer shifts the page, nudge everything (−20 to +20 mm). Use “Calibration page” to check.</p>
                  <div className="rxdz-row">
                    <NumberField label="Shift right" value={cfg.offset_mm.x} min={-20} max={20} step={0.5} onChange={(v) => set('config.offset_mm.x', v)} />
                    <NumberField label="Shift down" value={cfg.offset_mm.y} min={-20} max={20} step={0.5} onChange={(v) => set('config.offset_mm.y', v)} />
                  </div>
                  <h4>Spacing</h4>
                  <p className="rxdz-hint">Tighten or loosen the print. Changes show instantly in the preview.</p>
                  <div className="rxdz-row">
                    <NumberField label="Between sections" value={cfg.spacing.section_gap_mm} min={0} max={12} step={0.5} onChange={(v) => set('config.spacing.section_gap_mm', v)} />
                    <NumberField label="Between columns" value={cfg.spacing.column_gap_mm} min={0} max={20} step={0.5} onChange={(v) => set('config.spacing.column_gap_mm', v)} />
                  </div>
                  <div className="rxdz-row">
                    <NumberField label="Between fields ↔" value={cfg.spacing.field_gap_x_mm} min={0} max={15} step={0.5} onChange={(v) => set('config.spacing.field_gap_x_mm', v)} />
                    <NumberField label="Between field rows ↕" value={cfg.spacing.field_gap_y_mm} min={0} max={8} step={0.25} onChange={(v) => set('config.spacing.field_gap_y_mm', v)} />
                  </div>
                  <NumberField label="Label to value" value={cfg.spacing.label_gap_mm} min={0} max={8} step={0.25} onChange={(v) => set('config.spacing.label_gap_mm', v)} />
                  <h4>Print style</h4>
                  <div className="rxdz-row">
                    <label className="rxdz-field"><span>Default content</span>
                      <select value={cfg.print_style} onChange={(e) => set('config.print_style', e.target.value)}>
                        <option value="FILLED">Filled (typed data)</option>
                        <option value="BLANK">Blank pad (labels only, handwrite)</option>
                      </select>
                    </label>
                    <label className="rxdz-field"><span>Section heights</span>
                      <select value={cfg.section_heights} onChange={(e) => set('config.section_heights', e.target.value)}>
                        <option value="auto">Fit to content (reserve space only on blank pad)</option>
                        <option value="fixed">Always reserve space (paper-form look)</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}

              {tab === 'header' && (
                <div className="rxdz-pane">
                  <label className="rxdz-field"><span>When printing on paper</span>
                    <select value={cfg.header.print_mode} onChange={(e) => set('config.header.print_mode', e.target.value)}>
                      <option value="PREPRINTED">Pre-printed letterhead (leave gaps blank)</option>
                      <option value="LETTERHEAD">Print uploaded letterhead image</option>
                      <option value="BUILT_IN">IndHMS header</option>
                    </select>
                    <small>{MODE_HELP[cfg.header.print_mode]}</small>
                  </label>
                  <label className="rxdz-field"><span>PDF / WhatsApp / digital copy</span>
                    <select value={cfg.header.digital_mode} onChange={(e) => set('config.header.digital_mode', e.target.value)}>
                      <option value="LETTERHEAD">Uploaded letterhead image</option>
                      <option value="BUILT_IN">IndHMS header</option>
                      <option value="PREPRINTED">No header (blank gaps)</option>
                    </select>
                    <small>{MODE_HELP[cfg.header.digital_mode]}</small>
                  </label>
                  <h4>Letterhead image</h4>
                  <p className="rxdz-hint">Full-page PNG/JPEG of your letterhead (A4 at 300 dpi = 2480×3508 px). For a PDF letterhead, export page 1 as PNG.</p>
                  {letterhead ? <img className="rxdz-lh-thumb" src={letterhead} alt="Letterhead" /> : null}
                  <div className="rxdz-row">
                    <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}><Upload size={15} /> {letterhead ? 'Replace' : 'Upload'} letterhead</button>
                    {letterhead ? <button type="button" className="btn btn-secondary" onClick={removeLetterhead}>Remove</button> : null}
                    <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => uploadLetterhead(e.target.files?.[0])} />
                  </div>
                  <h4>IndHMS header options</h4>
                  <Toggle label="Hospital logo" checked={cfg.header.show_logo} onChange={(v) => set('config.header.show_logo', v)} hint="Upload the logo in Settings." />
                  <Toggle label="Doctor block (name, qualifications, reg. no.)" checked={cfg.header.show_doctor_block} onChange={(v) => set('config.header.show_doctor_block', v)} />
                  <Toggle label="Rule below header" checked={cfg.header.rule_below} onChange={(v) => set('config.header.rule_below', v)} />
                  <label className="rxdz-field"><span>Alignment</span>
                    <select value={cfg.header.align} onChange={(e) => set('config.header.align', e.target.value)}>
                      <option value="split">Hospital left · doctor right</option>
                      <option value="center">Centred</option>
                    </select>
                  </label>
                  <label className="rxdz-field"><span>Title</span><input value={cfg.header.title} onChange={(e) => set('config.header.title', e.target.value)} placeholder="Prescription / OPD Case Sheet" /></label>
                  <label className="rxdz-field"><span>Tagline</span><input value={cfg.header.tagline} onChange={(e) => set('config.header.tagline', e.target.value)} placeholder="NABH accredited · 24×7 emergency" /></label>
                </div>
              )}

              {tab === 'sections' && (
                <div className="rxdz-pane">
                  <p className="rxdz-hint">Order, show/hide and rename sections. “Left / Right” places consecutive sections side by side (like Diagnosis & Treatment).</p>
                  {cfg.sections.map((s, idx) => {
                    const cat = catalog.find((c) => c.key === s.key);
                    const open = openSection === s.key;
                    return (
                      <div key={s.key} className={`rxdz-sec${s.visible === false ? ' off' : ''}`}>
                        <div className="rxdz-sec-head">
                          <button type="button" className="rxdz-icon" onClick={() => setSection(idx, { visible: s.visible === false })} title={s.visible === false ? 'Show' : 'Hide'}>
                            {s.visible === false ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                          <button type="button" className="rxdz-sec-name" onClick={() => setOpenSection(open ? '' : s.key)}>
                            {s.label || cat?.label}
                            <small>{s.width && s.width !== 'full' ? ` · ${WIDTH_OPTIONS.find(([v]) => v === s.width)?.[1]}` : ''}{s.group_title ? ` · “${s.group_title}”` : ''}</small>
                          </button>
                          <button type="button" className="rxdz-icon" onClick={() => moveSection(idx, -1)}><ArrowUp size={13} /></button>
                          <button type="button" className="rxdz-icon" onClick={() => moveSection(idx, 1)}><ArrowDown size={13} /></button>
                        </div>
                        {open && (
                          <div className="rxdz-sec-body">
                            <label className="rxdz-field"><span>Label</span><input value={s.label} onChange={(e) => setSection(idx, { label: e.target.value })} /></label>
                            <label className="rxdz-field"><span>Heading above (group title)</span><input value={s.group_title || ''} onChange={(e) => setSection(idx, { group_title: e.target.value })} placeholder="e.g. SYSTEMIC EXAMINATION" /></label>
                            <div className="rxdz-row">
                              <label className="rxdz-field"><span>Width</span>
                                <select value={s.width || 'full'} onChange={(e) => setSection(idx, { width: e.target.value, column: 'full' })}>
                                  {WIDTH_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                                </select>
                                <small>Part-width sections next to each other share one line.</small>
                              </label>
                              {GRID_SECTIONS[s.key] ? (
                                <NumberField label="Fields per row" suffix="" min={1} max={8} value={s.cols || GRID_SECTIONS[s.key]} onChange={(v) => setSection(idx, { cols: Math.round(v) })} />
                              ) : (
                                <label className="rxdz-field"><span>Label</span>
                                  <select value={s.label_position || 'auto'} onChange={(e) => setSection(idx, { label_position: e.target.value })}>
                                    <option value="auto">Auto (same line if short)</option>
                                    <option value="inline">Same line as text</option>
                                    <option value="above">Above the text</option>
                                  </select>
                                </label>
                              )}
                            </div>
                            <NumberField label="Reserved height (blank pad / fixed mode)" value={s.min_height_mm || 0} min={0} max={80} onChange={(v) => setSection(idx, { min_height_mm: v })} />
                            {cat?.fields ? (
                              <div className="rxdz-fields">
                                {cat.fields.map(([k, l]) => (
                                  <Toggle key={k} label={l} checked={s.fields?.[k] !== false} onChange={(v) => setSection(idx, { fields: { ...(s.fields || {}), [k]: v } })} />
                                ))}
                              </div>
                            ) : null}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {tab === 'style' && (
                <div className="rxdz-pane">
                  <div className="rxdz-row">
                    <label className="rxdz-field"><span>Font</span>
                      <select value={cfg.typography.font} onChange={(e) => set('config.typography.font', e.target.value)}>
                        {(meta?.fonts || ['Inter']).map((f) => <option key={f} value={f}>{f}</option>)}
                      </select>
                    </label>
                    <label className="rxdz-field"><span>Labels</span>
                      <select value={cfg.typography.label_case} onChange={(e) => set('config.typography.label_case', e.target.value)}>
                        <option value="upper">UPPERCASE</option><option value="title">Title case</option>
                      </select>
                    </label>
                  </div>
                  <div className="rxdz-row">
                    <NumberField label="Text size" value={cfg.typography.base_pt} min={6} max={16} step={0.5} suffix="pt" onChange={(v) => set('config.typography.base_pt', v)} />
                    <NumberField label="Line spacing" value={cfg.typography.line_height} min={1} max={2.2} step={0.05} suffix="×" onChange={(v) => set('config.typography.line_height', v)} />
                  </div>
                  <div className="rxdz-row">
                    <label className="rxdz-field"><span>Headings colour</span><input type="color" value={cfg.typography.heading_color} onChange={(e) => set('config.typography.heading_color', e.target.value)} /></label>
                    <label className="rxdz-field"><span>Accent colour</span><input type="color" value={cfg.typography.accent_color} onChange={(e) => set('config.typography.accent_color', e.target.value)} /></label>
                  </div>
                  <h4>Medicines (℞)</h4>
                  <div className="rxdz-row">
                    <label className="rxdz-field"><span>Layout</span>
                      <select value={cfg.rx_table.style} onChange={(e) => set('config.rx_table.style', e.target.value)}>
                        <option value="table">Table</option><option value="list">Numbered list</option>
                      </select>
                    </label>
                    <label className="rxdz-field"><span>Symbol</span>
                      <select value={cfg.rx_table.symbol} onChange={(e) => set('config.rx_table.symbol', e.target.value)}>
                        <option value="℞">℞</option><option value="Rx">Rx</option><option value="">None</option>
                      </select>
                    </label>
                  </div>
                  <Toggle label="Generic name first (NMC guideline)" checked={cfg.rx_table.generic_first} onChange={(v) => set('config.rx_table.generic_first', v)} />
                  <Toggle label="Patient-language line under each medicine" checked={cfg.rx_table.show_local_language} onChange={(v) => set('config.rx_table.show_local_language', v)} hint="Hindi is automatic; other languages via AI translate." />
                  <div className="rxdz-fields">
                    {[['dose', 'Dose'], ['frequency', 'Frequency'], ['timing', 'When (food)'], ['duration', 'Duration'], ['quantity', 'Quantity'], ['instructions', 'Instructions']].map(([k, l]) => (
                      <Toggle key={k} label={l} checked={cfg.rx_table.columns[k]} onChange={(v) => set(`config.rx_table.columns.${k}`, v)} />
                    ))}
                  </div>
                </div>
              )}

              {tab === 'footer' && (
                <div className="rxdz-pane">
                  <Toggle label="Doctor signature block" checked={cfg.footer.show_signature} onChange={(v) => set('config.footer.show_signature', v)} hint="Doctors upload their signature from the prescription panel." />
                  <label className="rxdz-field"><span>Signature caption (blank pad)</span><input value={cfg.footer.signature_label} onChange={(e) => set('config.footer.signature_label', e.target.value)} /></label>
                  <Toggle label="QR code to verify the prescription online" checked={cfg.footer.show_qr} onChange={(v) => set('config.footer.show_qr', v)} hint="Pharmacies scan it to confirm the Rx is genuine." />
                  <Toggle label="“Generated by IndHMS” line with Rx no. & time" checked={cfg.footer.show_generated_by} onChange={(v) => set('config.footer.show_generated_by', v)} />
                  <Toggle label="Watermark reprints" checked={cfg.watermark.reprint_enabled} onChange={(v) => set('config.watermark.reprint_enabled', v)} />
                  {cfg.watermark.reprint_enabled ? (
                    <label className="rxdz-field"><span>Reprint watermark text</span><input value={cfg.watermark.reprint_text} onChange={(e) => set('config.watermark.reprint_text', e.target.value)} /></label>
                  ) : null}
                  <label className="rxdz-field"><span>Footer note</span>
                    <textarea rows={3} value={cfg.footer.text} onChange={(e) => set('config.footer.text', e.target.value)} placeholder="Not valid for medico-legal purposes · Emergency: 1800-xxx-xxxx" />
                  </label>
                </div>
              )}

              {tab === 'assign' && (
                <div className="rxdz-pane">
                  <label className="rxdz-field"><span>Used by</span>
                    <select value={draft.scope} onChange={(e) => { setDraft({ ...draft, scope: e.target.value }); setDirty(true); }}>
                      <option value="HOSPITAL">Whole hospital</option>
                      <option value="DEPARTMENT">One department</option>
                      <option value="DOCTOR">One doctor</option>
                    </select>
                  </label>
                  {draft.scope === 'DEPARTMENT' && (
                    <label className="rxdz-field"><span>Department</span>
                      <select value={draft.department_id || ''} onChange={(e) => { setDraft({ ...draft, department_id: e.target.value }); setDirty(true); }}>
                        <option value="">Choose…</option>
                        {taxonomy.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    </label>
                  )}
                  {draft.scope === 'DOCTOR' && (
                    <label className="rxdz-field"><span>Doctor</span>
                      <select value={draft.doctor_id || ''} onChange={(e) => { setDraft({ ...draft, doctor_id: e.target.value }); setDirty(true); }}>
                        <option value="">Choose…</option>
                        {taxonomy.doctors.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
                      </select>
                    </label>
                  )}
                  <Toggle
                    label={`Default for ${draft.scope === 'HOSPITAL' ? 'the hospital' : draft.scope === 'DEPARTMENT' ? 'this department' : 'this doctor'}`}
                    checked={draft.is_default}
                    onChange={(v) => { setDraft({ ...draft, is_default: v }); setDirty(true); }}
                  />
                  <p className="rxdz-hint">Version {draft.version}{draft.updated_by_name ? ` · last saved by ${draft.updated_by_name}` : ''}.</p>
                </div>
              )}
            </>
          ) : null}
        </aside>
      </div>

      {modal === 'new' && meta && (
        <Modal title="Start from a template" subtitle="Everything can be customised afterwards." onClose={() => setModal(null)} width={980}>
          <div className="rxdz-gallery">
            {meta.templates.map((t) => (
              <button key={t.key} type="button" className="rxdz-tpl" onClick={() => create(t.key)}>
                <div className="rxdz-tpl-thumb">
                  {sample ? <PagePreview data={sample} config={t.config} channel="digital" guides={false} maxWidth={200} firstPageOnly /> : <LayoutTemplate />}
                </div>
                <strong>{t.name}</strong>
                <span>{t.description}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}

      {modal === 'versions' && (
        <Modal title="Layout versions" subtitle="Every save is kept. Restore creates a new version." onClose={() => setModal(null)} width={560}>
          <table className="rx-mini-table">
            <thead><tr><th>Version</th><th>Saved</th><th>By</th><th /></tr></thead>
            <tbody>
              {versions.map((v) => (
                <tr key={v.version}>
                  <td>v{v.version} {v.version === draft.version ? <Badge tone="success">current</Badge> : null}<div className="rx-muted">{v.name}</div></td>
                  <td>{new Date(v.saved_at).toLocaleString('en-IN')}</td>
                  <td>{v.saved_by_name || '—'}</td>
                  <td>{v.version !== draft.version ? <button type="button" className="btn btn-secondary rx-sm" onClick={() => restore(v.version)}>Restore</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </div>
  );
}
