import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Rnd } from 'react-rnd';
import { api, fetchPdfBlob, getAccessToken, getTenantId } from '../../../api/client';
import { PageHeader, Card, Button, Input, Badge, Toast } from '../../../components/ui';
import { useNotify } from '../../../components/notify/NotifyContext';
import './prescriptionTemplates.css';

// Must match the fixed `size: 'A4'` PDFKit uses in prescriptionPdf.js.
const PAGE_WIDTH_PT = 595.28;
const PAGE_HEIGHT_PT = 841.89;
const LETTERHEAD_PREVIEW_WIDTH = 480;

const DEFAULT_PATIENT_BOX = { x: 36, y: 170, width: 523, height: 52 };
const DEFAULT_VITALS_BAR = { x: 36, y: 230, width: 523, height: 30 };

const SECTION_META = {
  header: 'Hospital header & doctor block',
  patient_box: 'Patient demographics box',
  vitals_bar: 'Vitals bar (+ blank general exam)',
  clinical_history: 'History (complaints + blank Hx)',
  systemic_exam: 'Systemic exam blanks (CVS/CNS/RS/Abdomen)',
  body_diagram: 'Body / anatomy diagram image',
  custom_fields: 'Custom input fields (blank lines / checkboxes)',
  diagnosis_plan: 'Diagnosis & advice',
  rx_table: 'Rx medicine table',
  diet_instructions: 'Diet & instructions',
  signature_footer: 'Signature & footer',
};

const VITAL_FIELD_OPTS = [
  ['weight_kg', 'Weight'],
  ['bp', 'BP'],
  ['pulse_bpm', 'Pulse'],
  ['spo2', 'SpO₂'],
  ['temp_c', 'Temp'],
];

const RX_COLUMN_OPTS = [
  ['name', 'Medicine'],
  ['dose', 'Dose'],
  ['schedule', 'Schedule'],
  ['timing', 'Timing'],
  ['days', 'Days'],
  ['route', 'Route'],
  ['qty', 'Qty'],
];

const DEFAULT_RX_COLUMN_WIDTHS = {
  name: 34,
  dose: 18,
  schedule: 14,
  days: 10,
  timing: 14,
  route: 10,
  qty: 10,
};

const FONT_FAMILY_OPTS = [
  ['Helvetica', 'Sans (Helvetica)'],
  ['Times-Roman', 'Serif (Times)'],
  ['Courier', 'Monospace (Courier)'],
];

const STYLE_COLOR_FIELDS = [
  ['colors.heading', 'Headings'],
  ['colors.body', 'Body text'],
  ['colors.muted', 'Muted text'],
  ['colors.border', 'Box border'],
  ['colors.divider', 'Divider line'],
  ['colors.ruled', 'Ruled blanks'],
  ['colors.zebra', 'Table stripe'],
  ['colors.sectionBarBg', 'Section bar'],
  ['colors.sectionBarText', 'Section bar text'],
];

const STYLE_SIZE_FIELDS = [
  ['fontSizes.title', 'Title'],
  ['fontSizes.heading', 'Section heading'],
  ['fontSizes.body', 'Body'],
  ['fontSizes.label', 'Label'],
  ['fontSizes.small', 'Small print'],
];

function getPath(obj, path) {
  return path.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), obj);
}

function setPath(obj, path, value) {
  const parts = path.split('.');
  const next = obj ? JSON.parse(JSON.stringify(obj)) : {};
  let cur = next;
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur[parts[i]] = cur[parts[i]] && typeof cur[parts[i]] === 'object' ? cur[parts[i]] : {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
  return next;
}

/**
 * Shared style controls for both the global theme (`style` === `inherited`,
 * always fully populated) and a per-section override (`style` sparse,
 * `inherited` the resolved global theme used for placeholder values).
 */
function StyleEditor({ style, inherited, onChange, showTable, fallbacks }) {
  const val = (path, fallback) => {
    const own = getPath(style, path);
    if (own != null) return own;
    const inh = getPath(inherited, path);
    if (inh != null) return inh;
    const custom = fallbacks && fallbacks[path];
    return custom != null ? custom : fallback;
  };
  const set = (path, value) => onChange(setPath(style, path, value));

  return (
    <div className="stack rx-tpl-style" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="row" style={{ gap: 4 }}>
          Font
          <select
            className="form-select"
            value={val('fontFamily', 'Helvetica')}
            onChange={(e) => set('fontFamily', e.target.value)}
          >
            {FONT_FAMILY_OPTS.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="row" style={{ gap: 4 }}>
          Line height
          <input
            type="number"
            className="form-input"
            style={{ width: 60 }}
            min={0.8}
            max={2}
            step={0.1}
            value={val('lineHeight', 1)}
            onChange={(e) => set('lineHeight', Number(e.target.value) || 1)}
          />
        </label>
        <label className="row" style={{ gap: 4 }}>
          Border width
          <input
            type="number"
            className="form-input"
            style={{ width: 60 }}
            min={0.2}
            max={3}
            step={0.1}
            value={val('borderWidth', 0.8)}
            onChange={(e) => set('borderWidth', Number(e.target.value) || 0.8)}
          />
        </label>
        <label className="row" style={{ gap: 4 }}>
          Bar height
          <input
            type="number"
            className="form-input"
            style={{ width: 60 }}
            min={12}
            max={28}
            value={val('sectionBarHeight', 16)}
            onChange={(e) => set('sectionBarHeight', Number(e.target.value) || 16)}
          />
        </label>
      </div>

      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        {STYLE_SIZE_FIELDS.map(([path, label]) => (
          <label key={path} className="row" style={{ gap: 4, fontSize: '0.75rem' }}>
            {label}
            <input
              type="number"
              className="form-input"
              style={{ width: 48 }}
              min={5}
              max={28}
              value={val(path, 9)}
              onChange={(e) => set(path, Number(e.target.value) || 9)}
            />
          </label>
        ))}
      </div>

      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        {STYLE_COLOR_FIELDS.map(([path, label]) => (
          <label key={path} className="row" style={{ gap: 4, fontSize: '0.75rem' }}>
            {label}
            <input
              type="color"
              value={val(path, '#0f172a') || '#0f172a'}
              onChange={(e) => set(path, e.target.value)}
            />
          </label>
        ))}
      </div>

      {showTable && (
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="row" style={{ gap: 4 }}>
            Header row height
            <input
              type="number"
              className="form-input"
              style={{ width: 60 }}
              min={10}
              max={30}
              value={val('table.headerHeight', 14)}
              onChange={(e) => set('table.headerHeight', Number(e.target.value) || 14)}
            />
          </label>
          <label className="row" style={{ gap: 4 }}>
            Row height
            <input
              type="number"
              className="form-input"
              style={{ width: 60 }}
              min={10}
              max={34}
              value={val('table.rowHeight', 16)}
              onChange={(e) => set('table.rowHeight', Number(e.target.value) || 16)}
            />
          </label>
          <label className="row" style={{ gap: 4 }}>
            <input
              type="checkbox"
              checked={val('table.zebraEnabled', true) !== false}
              onChange={(e) => set('table.zebraEnabled', e.target.checked)}
            />
            Zebra striping
          </label>
        </div>
      )}
    </div>
  );
}

function SectionStylePanel({ section, globalStyle, accent, onChange, showTable }) {
  const hasOverride = Boolean(section.style && Object.keys(section.style).length);
  return (
    <div className="stack rx-tpl-opts rx-tpl-style-panel" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 10, alignItems: 'center' }}>
        <label className="row" style={{ gap: 6, fontSize: '0.8rem' }}>
          <input
            type="checkbox"
            checked={hasOverride}
            onChange={(e) => onChange(e.target.checked ? {} : undefined)}
          />
          Override appearance for this section
        </label>
        {hasOverride && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '2px 8px', fontSize: '0.75rem' }}
            onClick={() => onChange(undefined)}
          >
            Reset to global
          </button>
        )}
      </div>
      {hasOverride && (
        <StyleEditor
          style={section.style}
          inherited={globalStyle}
          onChange={onChange}
          showTable={showTable}
          fallbacks={{ 'colors.sectionBarBg': accent }}
        />
      )}
    </div>
  );
}

function RxColumnWidthsEditor({ columns, widths, onChange }) {
  const w = widths || {};
  const total = columns.reduce((sum, k) => sum + Number(w[k] ?? DEFAULT_RX_COLUMN_WIDTHS[k] ?? 12), 0);
  return (
    <div className="row rx-tpl-opts" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
      {columns.map((k) => {
        const label = (RX_COLUMN_OPTS.find(([key]) => key === k) || [k, k])[1];
        return (
          <label key={k} className="row" style={{ gap: 4, fontSize: '0.75rem' }}>
            {label} %
            <input
              type="number"
              className="form-input"
              style={{ width: 52 }}
              min={5}
              max={60}
              value={w[k] ?? DEFAULT_RX_COLUMN_WIDTHS[k] ?? 12}
              onChange={(e) => onChange({ ...w, [k]: Number(e.target.value) || 12 })}
            />
          </label>
        );
      })}
      <span className="muted" style={{ fontSize: '0.75rem' }}>
        Total {total}% (auto-normalized to fill the table width)
      </span>
    </div>
  );
}

const CLINICAL_TOGGLES = [
  ['showAllergiesBlank', 'Allergies blank', 'allergies'],
  ['showComplaints', 'Chief complaints', 'complaints'],
  ['showPastHistoryBlank', 'Past history blank', 'past_history'],
  ['showPastMedsBlank', 'Past medication blank', 'past_meds'],
  ['showFamilyHistoryBlank', 'Family history blank', 'family_history'],
  ['showInvestigationsBlank', 'Investigations blank', 'investigations'],
];

function newField(label = 'New field') {
  return {
    id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    label,
    kind: 'line',
    lines: 1,
    required: false,
  };
}

function newBodyDiagramSection() {
  return {
    id: `body_diagram_${Date.now()}`,
    type: 'body_diagram',
    enabled: true,
    label: 'Body diagram',
    options: {
      image_path: '',
      caption: 'Mark findings on the diagram',
      maxHeight: 140,
      showNoteLines: true,
      noteLines: 3,
      placement: 'image_left',
    },
  };
}

function newCustomFieldsSection() {
  return {
    id: `custom_fields_${Date.now()}`,
    type: 'custom_fields',
    enabled: true,
    label: 'Custom fields',
    options: {
      columns: 1,
      fields: [newField('New field')],
    },
  };
}

/** Backfills `layout.letterhead` for templates saved before this feature
 *  existed, so the UI never has to null-check it everywhere. */
function withLetterheadDefaults(layout) {
  if (layout?.letterhead) return layout;
  return { ...layout, letterhead: { enabled: false, letterheadId: null, patientBox: null, vitalsBar: null } };
}

function diagramAssetUrl(storedPath) {
  if (!storedPath) return '';
  return `/api/prescription-templates/assets?path=${encodeURIComponent(storedPath)}`;
}

function moveItem(list, from, to) {
  if (to < 0 || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function FieldListEditor({ fields, onChange, title = 'Input fields' }) {
  const list = Array.isArray(fields) ? fields : [];
  const patchField = (i, patch) => {
    const next = list.map((f, idx) => (idx === i ? { ...f, ...patch } : f));
    onChange(next);
  };
  return (
    <div className="stack rx-tpl-fields" style={{ gap: 6, width: '100%' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: '0.8rem' }}>{title}</strong>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: '2px 8px', fontSize: '0.75rem' }}
          onClick={() => onChange([...list, newField()])}
        >
          + Add field
        </button>
      </div>
      {!list.length && <span className="muted" style={{ fontSize: '0.75rem' }}>No custom fields yet.</span>}
      {list.map((f, i) => (
        <div key={f.id || i} className="rx-tpl-field-row">
          <Input
            value={f.label || ''}
            placeholder="Field label"
            onChange={(e) => patchField(i, { label: e.target.value })}
            style={{ flex: 1, minWidth: 120 }}
          />
          <select
            className="form-select"
            value={f.kind || 'line'}
            onChange={(e) => {
              const kind = e.target.value;
              patchField(i, {
                kind,
                lines: kind === 'lines' ? Math.max(2, f.lines || 2) : 1,
              });
            }}
            style={{ width: 110 }}
          >
            <option value="line">Single line</option>
            <option value="lines">Multi-line</option>
            <option value="checkbox">Checkbox</option>
          </select>
          {f.kind === 'lines' && (
            <input
              type="number"
              className="form-input"
              style={{ width: 52 }}
              min={1}
              max={8}
              title="Lines"
              value={f.lines ?? 2}
              onChange={(e) => patchField(i, { lines: Number(e.target.value) || 2 })}
            />
          )}
          <label className="row" style={{ gap: 4, fontSize: '0.75rem' }}>
            <input
              type="checkbox"
              checked={Boolean(f.required)}
              onChange={(e) => patchField(i, { required: e.target.checked })}
            />
            Req.
          </label>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '2px 6px' }}
            disabled={i === 0}
            onClick={() => onChange(moveItem(list, i, i - 1))}
          >
            ↑
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '2px 6px' }}
            disabled={i === list.length - 1}
            onClick={() => onChange(moveItem(list, i, i + 1))}
          >
            ↓
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '2px 6px' }}
            onClick={() => onChange(list.filter((_, idx) => idx !== i))}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

function StringListEditor({ items, onChange, placeholder = 'Item' }) {
  const list = Array.isArray(items) ? items : [];
  return (
    <div className="stack" style={{ gap: 4, width: '100%' }}>
      {list.map((item, i) => (
        <div key={i} className="row" style={{ gap: 6, alignItems: 'center' }}>
          <Input
            value={item}
            placeholder={placeholder}
            onChange={(e) => {
              const next = list.slice();
              next[i] = e.target.value;
              onChange(next);
            }}
            style={{ flex: 1 }}
          />
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '2px 6px' }}
            onClick={() => onChange(list.filter((_, idx) => idx !== i))}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-secondary"
        style={{ padding: '2px 8px', alignSelf: 'flex-start', fontSize: '0.75rem' }}
        onClick={() => onChange([...list, ''])}
      >
        + Add item
      </button>
    </div>
  );
}

const LETTERHEAD_BOX_SPECS = [
  { key: 'patientBox', label: 'Patient details', color: '#2563eb', fallback: DEFAULT_PATIENT_BOX },
  { key: 'vitalsBar', label: 'Vitals', color: '#0f9d58', fallback: DEFAULT_VITALS_BAR },
];

/**
 * Drag-and-resize editor for where the patient-details box and vitals bar
 * land on top of an uploaded letterhead background. Works entirely in
 * on-screen pixels and converts to/from PDF points (the units stored in
 * layout.letterhead) via a single width-based scale factor.
 */
function LetterheadPositionEditor({ bgUrl, letterhead, onChange }) {
  const scale = LETTERHEAD_PREVIEW_WIDTH / PAGE_WIDTH_PT;
  const previewHeight = PAGE_HEIGHT_PT * scale;

  return (
    <div
      style={{
        position: 'relative',
        width: LETTERHEAD_PREVIEW_WIDTH,
        height: previewHeight,
        maxWidth: '100%',
        border: '1px solid var(--border, #d0d7de)',
        borderRadius: 6,
        overflow: 'hidden',
        background: bgUrl ? `url(${bgUrl})` : '#f6f7f9',
        backgroundSize: '100% 100%',
        backgroundRepeat: 'no-repeat',
      }}
    >
      {!bgUrl && (
        <div className="muted" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.8rem' }}>
          Loading letterhead preview…
        </div>
      )}
      {LETTERHEAD_BOX_SPECS.map(({ key, label, color, fallback }) => {
        const box = letterhead[key] || fallback;
        return (
          <Rnd
            key={key}
            bounds="parent"
            size={{ width: box.width * scale, height: box.height * scale }}
            position={{ x: box.x * scale, y: box.y * scale }}
            onDragStop={(evt, d) => {
              onChange(key, { ...box, x: Math.round(d.x / scale), y: Math.round(d.y / scale) });
            }}
            onResizeStop={(evt, dir, ref, delta, pos) => {
              onChange(key, {
                x: Math.round(pos.x / scale),
                y: Math.round(pos.y / scale),
                width: Math.round(ref.offsetWidth / scale),
                height: Math.round(ref.offsetHeight / scale),
              });
            }}
            style={{
              border: `2px dashed ${color}`,
              background: `${color}22`,
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'flex-start',
            }}
          >
            <span
              style={{
                background: color,
                color: '#fff',
                fontSize: '0.65rem',
                padding: '1px 6px',
                borderRadius: '0 0 4px 0',
                whiteSpace: 'nowrap',
              }}
            >
              {label}
            </span>
          </Rnd>
        );
      })}
    </div>
  );
}

async function loadAuthUrl(url) {
  if (!url) return '';
  const headers = {};
  const token = getAccessToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const tenantId = getTenantId();
  if (tenantId) headers['X-Tenant-Id'] = tenantId;
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) return '';
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

async function loadAuthImageUrl(storedPath) {
  if (!storedPath) return '';
  return loadAuthUrl(diagramAssetUrl(storedPath));
}

export function PrescriptionTemplatesPage() {
  const notify = useNotify();
  const [templates, setTemplates] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const [diagramThumbs, setDiagramThumbs] = useState({});
  const [specialtyCatalog, setSpecialtyCatalog] = useState([]);
  const [specialtyFilter, setSpecialtyFilter] = useState('');
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [packs, setPacks] = useState([]);
  const [packsBusy, setPacksBusy] = useState(false);
  const [selectedPackCode, setSelectedPackCode] = useState('');
  const [packPreviewUrl, setPackPreviewUrl] = useState('');
  const [packPreviewBusy, setPackPreviewBusy] = useState(false);
  const [packImportBusy, setPackImportBusy] = useState(false);
  const [letterheads, setLetterheads] = useState([]);
  const [letterheadBgUrl, setLetterheadBgUrl] = useState('');
  const [letterheadUploadBusy, setLetterheadUploadBusy] = useState(false);

  const load = useCallback(async () => {
    const rows = await api('/api/prescription-templates?all=1');
    setTemplates(Array.isArray(rows) ? rows : []);
    return rows;
  }, []);

  useEffect(() => {
    api('/api/prescription-templates/specialty-catalog')
      .then((rows) => setSpecialtyCatalog(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  const loadLetterheads = useCallback(async () => {
    try {
      const rows = await api('/api/prescription-letterheads');
      setLetterheads(Array.isArray(rows) ? rows : []);
    } catch (e) {
      notify.error('Letterheads', e.message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadLetterheads();
  }, [loadLetterheads]);

  const activeLetterheadId = draft?.layout?.letterhead?.enabled
    ? draft.layout.letterhead.letterheadId
    : null;
  const activeLetterhead = useMemo(
    () => letterheads.find((l) => l.id === activeLetterheadId) || null,
    [letterheads, activeLetterheadId]
  );

  useEffect(() => {
    let cancelled = false;
    setLetterheadBgUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    if (!activeLetterhead) return undefined;
    loadAuthUrl(activeLetterhead.previewUrl).then((url) => {
      if (!cancelled && url) setLetterheadBgUrl(url);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLetterhead?.id]);

  const specialtyNameByCode = useMemo(
    () => new Map(specialtyCatalog.map((s) => [s.code, s.name])),
    [specialtyCatalog]
  );

  useEffect(() => {
    load()
      .then((rows) => {
        const def = rows.find((t) => t.is_default) || rows[0];
        if (def) {
          setSelectedId(def.id);
          setDraft({
            name: def.name,
            description: def.description || '',
            is_default: def.is_default,
            is_active: def.is_active,
            specialty_code: def.specialty_code || '',
            layout: withLetterheadDefaults(JSON.parse(JSON.stringify(def.layout))),
          });
        }
      })
      .catch((e) => notify.error('Templates', e.message));
  }, [load, notify]);

  const selectTemplate = (t) => {
    setSelectedId(t.id);
    setDraft({
      name: t.name,
      description: t.description || '',
      is_default: t.is_default,
      is_active: t.is_active,
      specialty_code: t.specialty_code || '',
      layout: withLetterheadDefaults(JSON.parse(JSON.stringify(t.layout))),
    });
    setPreviewUrl((u) => {
      if (u) URL.revokeObjectURL(u);
      return '';
    });
  };

  const sections = draft?.layout?.sections || [];

  useEffect(() => {
    let cancelled = false;
    const paths = sections
      .filter((s) => s.type === 'body_diagram' && s.options?.image_path)
      .map((s) => s.options.image_path);
    const unique = [...new Set(paths)];
    unique.forEach(async (p) => {
      if (diagramThumbs[p]) return;
      try {
        const url = await loadAuthImageUrl(p);
        if (!cancelled && url) {
          setDiagramThumbs((prev) => ({ ...prev, [p]: url }));
        }
      } catch {
        /* ignore */
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections]);

  const updateSection = (idx, patch) => {
    setDraft((d) => {
      const sectionsNext = d.layout.sections.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      return { ...d, layout: { ...d.layout, sections: sectionsNext } };
    });
  };

  const updateBranding = (patch) => {
    setDraft((d) => ({
      ...d,
      layout: { ...d.layout, branding: { ...d.layout.branding, ...patch } },
    }));
  };

  const updateLetterhead = (patch) => {
    setDraft((d) => ({
      ...d,
      layout: { ...d.layout, letterhead: { ...d.layout.letterhead, ...patch } },
    }));
  };

  const updatePage = (patch) => {
    setDraft((d) => ({
      ...d,
      layout: { ...d.layout, page: { ...d.layout.page, ...patch } },
    }));
  };

  const updateStyle = (nextStyle) => {
    setDraft((d) => ({ ...d, layout: { ...d.layout, style: nextStyle } }));
  };

  const updateSectionStyle = (idx, nextStyle) => {
    setDraft((d) => {
      const sectionsNext = d.layout.sections.map((s, i) => {
        if (i !== idx) return s;
        const copy = { ...s };
        if (!nextStyle || !Object.keys(nextStyle).length) {
          delete copy.style;
        } else {
          copy.style = nextStyle;
        }
        return copy;
      });
      return { ...d, layout: { ...d.layout, sections: sectionsNext } };
    });
  };

  const refreshPreview = async () => {
    if (!draft?.layout) return;
    setPreviewBusy(true);
    try {
      const url = await fetchPdfBlob('/api/prescription-templates/preview', {
        method: 'POST',
        body: JSON.stringify({ layout: draft.layout }),
      });
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (e) {
      notify.error('Preview failed', e.message);
    } finally {
      setPreviewBusy(false);
    }
  };

  useEffect(() => {
    if (!draft?.layout) return undefined;
    const t = setTimeout(() => {
      refreshPreview();
    }, 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.layout, draft?.name]);

  const save = async () => {
    if (!selectedId || !draft) return;
    setBusy(true);
    try {
      await api(`/api/prescription-templates/${selectedId}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: draft.name,
          description: draft.description,
          layout: draft.layout,
          is_default: draft.is_default,
          is_active: draft.is_active,
          specialty_code: draft.specialty_code || null,
        }),
      });
      setToast('Template saved');
      const rows = await load();
      const cur = rows.find((r) => r.id === selectedId);
      if (cur) selectTemplate(cur);
    } catch (e) {
      notify.error('Save failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const createNew = async () => {
    setBusy(true);
    try {
      const created = await api('/api/prescription-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: 'New prescription template',
          description: 'Custom template',
          is_default: false,
        }),
      });
      await load();
      selectTemplate(created);
      setToast('Template created');
    } catch (e) {
      notify.error('Create failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async () => {
    if (!selectedId) return;
    setBusy(true);
    try {
      const created = await api(`/api/prescription-templates/${selectedId}/duplicate`, {
        method: 'POST',
      });
      await load();
      selectTemplate(created);
      setToast('Template duplicated');
    } catch (e) {
      notify.error('Duplicate failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const closePackPreview = () => {
    setPackPreviewUrl((u) => {
      if (u) URL.revokeObjectURL(u);
      return '';
    });
  };

  const openGallery = async () => {
    setGalleryOpen(true);
    setSelectedPackCode('');
    closePackPreview();
    setPacksBusy(true);
    try {
      const rows = await api('/api/prescription-templates/packs');
      setPacks(Array.isArray(rows) ? rows : []);
    } catch (e) {
      notify.error('Templates', e.message);
    } finally {
      setPacksBusy(false);
    }
  };

  const closeGallery = () => {
    setGalleryOpen(false);
    setSelectedPackCode('');
    closePackPreview();
  };

  const previewPack = async (specialtyCode) => {
    setSelectedPackCode(specialtyCode);
    setPackPreviewBusy(true);
    try {
      const url = await fetchPdfBlob(`/api/prescription-templates/packs/${specialtyCode}/preview`, {
        method: 'POST',
      });
      setPackPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    } catch (e) {
      notify.error('Preview failed', e.message);
    } finally {
      setPackPreviewBusy(false);
    }
  };

  const importPack = async (specialtyCode) => {
    setPackImportBusy(true);
    try {
      const created = await api(`/api/prescription-templates/packs/${specialtyCode}/import`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await load();
      selectTemplate(created);
      closeGallery();
      setToast('Specialty template imported — customize it below.');
    } catch (e) {
      notify.error('Import failed', e.message);
    } finally {
      setPackImportBusy(false);
    }
  };

  const packsByCategory = useMemo(() => {
    const groups = new Map();
    packs.forEach((p) => {
      const key = p.category || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    });
    return Array.from(groups.entries());
  }, [packs]);

  const visibleTemplates = useMemo(() => {
    if (!specialtyFilter) return templates;
    if (specialtyFilter === '__none__') return templates.filter((t) => !t.specialty_code);
    return templates.filter((t) => t.specialty_code === specialtyFilter);
  }, [templates, specialtyFilter]);

  const usedSpecialtyCodes = useMemo(
    () => [...new Set(templates.map((t) => t.specialty_code).filter(Boolean))],
    [templates]
  );

  const deactivate = async () => {
    if (!selectedId) return;
    setBusy(true);
    try {
      await api(`/api/prescription-templates/${selectedId}`, { method: 'DELETE' });
      const rows = await load();
      const next = rows.find((t) => t.is_active) || rows[0];
      if (next) selectTemplate(next);
      setToast('Template deactivated');
    } catch (e) {
      notify.error('Deactivate failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const deleteTemplate = async () => {
    if (!selectedId || !draft) return;
    if (!window.confirm(`Permanently delete “${draft.name}”? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api(`/api/prescription-templates/${selectedId}/permanent`, { method: 'DELETE' });
      const rows = await load();
      const next = rows.find((t) => t.is_default) || rows[0];
      if (next) selectTemplate(next);
      else setDraft(null);
      setToast('Template deleted');
    } catch (e) {
      notify.error('Delete failed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const enabledCount = useMemo(() => sections.filter((s) => s.enabled).length, [sections]);

  return (
    <div className="stack rx-tpl-page">
      <PageHeader
        title="Prescription templates"
        subtitle="Compose professional OPD prescription layouts. Toggle and reorder sections — blank ruled lines print for fields not yet captured in Doctor Station."
      />
      {toast && <Toast message={toast} onClose={() => setToast('')} />}

      <div className="rx-tpl-grid">
        <Card title="Templates">
          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button type="button" onClick={createNew} disabled={busy}>
                New template
              </Button>
              <Button type="button" variant="secondary" onClick={duplicate} disabled={busy || !selectedId}>
                Duplicate
              </Button>
            </div>
            <Button type="button" variant="secondary" onClick={openGallery} disabled={busy}>
              Browse specialty templates
            </Button>
            {usedSpecialtyCodes.length > 0 && (
              <label className="stack" style={{ gap: 4 }}>
                <span className="muted">Filter by specialty</span>
                <select
                  className="form-select"
                  value={specialtyFilter}
                  onChange={(e) => setSpecialtyFilter(e.target.value)}
                >
                  <option value="">All templates</option>
                  <option value="__none__">Unspecified</option>
                  {usedSpecialtyCodes.map((code) => (
                    <option key={code} value={code}>
                      {specialtyNameByCode.get(code) || code}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <ul className="rx-tpl-list">
              {visibleTemplates.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className={`rx-tpl-list-item ${t.id === selectedId ? 'active' : ''}`}
                    onClick={() => selectTemplate(t)}
                  >
                    <strong>{t.name}</strong>
                    <span className="muted">{t.code}</span>
                    <span className="rx-tpl-badges">
                      {t.is_default && <Badge tone="info">Default</Badge>}
                      {!t.is_active && <Badge>Inactive</Badge>}
                      {t.specialty_code && (
                        <Badge>{specialtyNameByCode.get(t.specialty_code) || t.specialty_code}</Badge>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card title="Composer">
          {!draft ? (
            <p className="muted">Select a template</p>
          ) : (
            <div className="stack" style={{ gap: 14 }}>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <label className="stack" style={{ flex: 1, minWidth: 180 }}>
                  <span className="muted">Name</span>
                  <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                </label>
                <label className="stack" style={{ flex: 2, minWidth: 220 }}>
                  <span className="muted">Description</span>
                  <Input
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </label>
                <label className="stack" style={{ flex: 1, minWidth: 180 }}>
                  <span className="muted">Specialty</span>
                  <select
                    className="form-select"
                    value={draft.specialty_code || ''}
                    onChange={(e) => setDraft({ ...draft, specialty_code: e.target.value })}
                  >
                    <option value="">Not specialty-specific</option>
                    {specialtyCatalog.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="row" style={{ gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <label className="row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.is_default)}
                    onChange={(e) => setDraft({ ...draft, is_default: e.target.checked })}
                  />
                  Hospital default
                </label>
                <label className="row" style={{ gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={draft.is_active !== false}
                    onChange={(e) => setDraft({ ...draft, is_active: e.target.checked })}
                  />
                  Active
                </label>
                <label className="row" style={{ gap: 6 }}>
                  Accent
                  <input
                    type="color"
                    value={draft.layout?.page?.accent || '#0f172a'}
                    onChange={(e) => updatePage({ accent: e.target.value })}
                  />
                </label>
                <span className="muted">{enabledCount} sections enabled</span>
              </div>

              <div className="rx-tpl-branding">
                <strong>Header branding</strong>
                {activeLetterheadId && (
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.78rem' }}>
                    Disabled — your letterhead paper already carries the logo, timings and doctor details, so this
                    block is skipped when printing on it.
                  </p>
                )}
                <fieldset
                  disabled={Boolean(activeLetterheadId)}
                  style={{ border: 0, padding: 0, margin: 0, opacity: activeLetterheadId ? 0.5 : 1 }}
                >
                <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
                  <label className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={draft.layout.branding?.showLogo !== false}
                      onChange={(e) => updateBranding({ showLogo: e.target.checked })}
                    />
                    Logo
                  </label>
                  <label className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={draft.layout.branding?.showTimings !== false}
                      onChange={(e) => updateBranding({ showTimings: e.target.checked })}
                    />
                    Timings
                  </label>
                  <label className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={draft.layout.branding?.showDoctorBlock !== false}
                      onChange={(e) => updateBranding({ showDoctorBlock: e.target.checked })}
                    />
                    Doctor block
                  </label>
                  <label className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={draft.layout.branding?.showQualificationBlank !== false}
                      onChange={(e) => updateBranding({ showQualificationBlank: e.target.checked })}
                    />
                    Qual. blank
                  </label>
                  <label className="row" style={{ gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={draft.layout.branding?.showRegNoBlank !== false}
                      onChange={(e) => updateBranding({ showRegNoBlank: e.target.checked })}
                    />
                    Reg. No. blank
                  </label>
                </div>
                <label className="stack" style={{ marginTop: 8 }}>
                  <span className="muted">Timings override (optional)</span>
                  <Input
                    value={draft.layout.branding?.timingsOverride || ''}
                    placeholder="e.g. 10:00 AM – 02:00 PM | 07:00 PM – 09:00 PM"
                    onChange={(e) => updateBranding({ timingsOverride: e.target.value })}
                  />
                </label>
                </fieldset>
              </div>

              <div className="rx-tpl-branding">
                <strong>Letterhead</strong>
                <p className="muted" style={{ margin: '4px 0 8px', fontSize: '0.8rem' }}>
                  Print onto your hospital's pre-printed letterhead instead of the header above. Upload it once (PDF
                  or image), then drag the patient-details and vitals boxes to land in its blank space.
                </p>
                <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <select
                    value={activeLetterheadId || ''}
                    onChange={(e) => {
                      const id = e.target.value || null;
                      const lh = draft.layout.letterhead || {};
                      updateLetterhead({
                        enabled: Boolean(id),
                        letterheadId: id,
                        patientBox: lh.patientBox || DEFAULT_PATIENT_BOX,
                        vitalsBar: lh.vitalsBar || DEFAULT_VITALS_BAR,
                      });
                    }}
                  >
                    <option value="">None (plain template)</option>
                    {letterheads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer', margin: 0 }}>
                    {letterheadUploadBusy ? 'Uploading…' : 'Upload new…'}
                    <input
                      type="file"
                      accept="application/pdf,image/png,image/jpeg"
                      style={{ display: 'none' }}
                      disabled={letterheadUploadBusy}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          setLetterheadUploadBusy(true);
                          const fd = new FormData();
                          fd.append('letterhead', file);
                          fd.append('name', file.name.replace(/\.[^.]+$/, ''));
                          const created = await api('/api/prescription-letterheads', {
                            method: 'POST',
                            body: fd,
                          });
                          await loadLetterheads();
                          const lh = draft.layout.letterhead || {};
                          updateLetterhead({
                            enabled: true,
                            letterheadId: created.id,
                            patientBox: lh.patientBox || DEFAULT_PATIENT_BOX,
                            vitalsBar: lh.vitalsBar || DEFAULT_VITALS_BAR,
                          });
                          setToast('Letterhead uploaded — position the boxes below, then save the template');
                        } catch (err) {
                          notify.error('Letterhead upload failed', err.message);
                        } finally {
                          setLetterheadUploadBusy(false);
                          e.target.value = '';
                        }
                      }}
                    />
                  </label>
                  {activeLetterheadId && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={async () => {
                        if (!window.confirm(`Delete letterhead "${activeLetterhead?.name}"?`)) return;
                        try {
                          await api(`/api/prescription-letterheads/${activeLetterheadId}`, { method: 'DELETE' });
                          await loadLetterheads();
                          updateLetterhead({ enabled: false, letterheadId: null });
                        } catch (err) {
                          notify.error('Could not delete letterhead', err.message);
                        }
                      }}
                    >
                      Delete
                    </button>
                  )}
                </div>

                {activeLetterheadId && (
                  <div style={{ marginTop: 12 }}>
                    <p className="muted" style={{ fontSize: '0.75rem' }}>
                      Drag and resize the boxes so they land in the blank space on your letterhead. Everything else
                      in the prescription still flows normally beneath them.
                    </p>
                    <LetterheadPositionEditor
                      bgUrl={letterheadBgUrl}
                      letterhead={draft.layout.letterhead}
                      onChange={(key, box) => updateLetterhead({ [key]: box })}
                    />
                  </div>
                )}
              </div>

              <div className="rx-tpl-branding">
                <strong>Appearance &amp; typography</strong>
                <p className="muted" style={{ margin: '4px 0 8px', fontSize: '0.8rem' }}>
                  Global theme for the whole prescription. Individual sections can override any of this below.
                </p>
                <StyleEditor
                  style={draft.layout.style}
                  inherited={draft.layout.style}
                  onChange={updateStyle}
                  showTable
                  fallbacks={{ 'colors.sectionBarBg': draft.layout.page?.accent }}
                />
              </div>

              <div className="stack" style={{ gap: 8 }}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <strong>Sections</strong>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          layout: {
                            ...d.layout,
                            sections: [...d.layout.sections, newCustomFieldsSection()],
                          },
                        }))
                      }
                    >
                      + Input fields
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          layout: {
                            ...d.layout,
                            sections: [...d.layout.sections, newBodyDiagramSection()],
                          },
                        }))
                      }
                    >
                      + Body diagram
                    </Button>
                  </div>
                </div>
                <p className="muted" style={{ margin: 0 }}>
                  Toggle sections, rename labels, add/edit blank input fields, and reorder with ↑ ↓. Custom fields print as ruled blanks or checkboxes on the Rx.
                </p>
                {sections.map((s, idx) => (
                  <div key={s.id || idx} className={`rx-tpl-section ${s.enabled ? '' : 'off'}`}>
                    <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        type="checkbox"
                        checked={s.enabled !== false}
                        onChange={(e) => updateSection(idx, { enabled: e.target.checked })}
                      />
                      <Input
                        value={s.label || ''}
                        onChange={(e) => updateSection(idx, { label: e.target.value })}
                        style={{ flex: 1, minWidth: 140 }}
                      />
                      <span className="muted" style={{ fontSize: '0.75rem' }}>
                        {SECTION_META[s.type] || s.type}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '2px 8px' }}
                        disabled={idx === 0}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            layout: {
                              ...d.layout,
                              sections: moveItem(d.layout.sections, idx, idx - 1),
                            },
                          }))
                        }
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ padding: '2px 8px' }}
                        disabled={idx === sections.length - 1}
                        onClick={() =>
                          setDraft((d) => ({
                            ...d,
                            layout: {
                              ...d.layout,
                              sections: moveItem(d.layout.sections, idx, idx + 1),
                            },
                          }))
                        }
                      >
                        ↓
                      </button>
                      {['body_diagram', 'custom_fields'].includes(s.type) && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: '2px 8px' }}
                          onClick={() =>
                            setDraft((d) => ({
                              ...d,
                              layout: {
                                ...d.layout,
                                sections: d.layout.sections.filter((_, i) => i !== idx),
                              },
                            }))
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    {s.type === 'patient_box' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                          {[
                            ['showCareOf', 'C/O'],
                            ['showAddress', 'Address'],
                            ['showPhotoPlaceholder', 'Photo box'],
                            ['showOpVisit', 'OP / Rx no.'],
                          ].map(([key, label]) => (
                            <label key={key} className="row" style={{ gap: 4 }}>
                              <input
                                type="checkbox"
                                checked={s.options?.[key] !== false}
                                onChange={(e) =>
                                  updateSection(idx, {
                                    options: { ...s.options, [key]: e.target.checked },
                                  })
                                }
                              />
                              {label}
                            </label>
                          ))}
                        </div>
                        <FieldListEditor
                          title="Extra input fields on this section"
                          fields={s.options?.extraFields}
                          onChange={(extraFields) =>
                            updateSection(idx, { options: { ...s.options, extraFields } })
                          }
                        />
                      </div>
                    )}
                    {s.type === 'vitals_bar' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                          {VITAL_FIELD_OPTS.map(([key, label]) => {
                            const selected = s.options?.fields || [
                              'weight_kg',
                              'bp',
                              'pulse_bpm',
                              'spo2',
                              'temp_c',
                            ];
                            return (
                              <label key={key} className="row" style={{ gap: 4 }}>
                                <input
                                  type="checkbox"
                                  checked={selected.includes(key)}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...selected.filter((f) => f !== key), key]
                                      : selected.filter((f) => f !== key);
                                    const ordered = VITAL_FIELD_OPTS.map(([k]) => k).filter((k) =>
                                      next.includes(k)
                                    );
                                    updateSection(idx, {
                                      options: {
                                        ...s.options,
                                        fields: ordered.length ? ordered : ['bp'],
                                      },
                                    });
                                  }}
                                />
                                {label}
                              </label>
                            );
                          })}
                        </div>
                        <label className="row" style={{ gap: 4 }}>
                          <input
                            type="checkbox"
                            checked={s.options?.showGeneralExamBlank !== false}
                            onChange={(e) =>
                              updateSection(idx, {
                                options: { ...s.options, showGeneralExamBlank: e.target.checked },
                              })
                            }
                          />
                          Blank general exam row
                        </label>
                        {s.options?.showGeneralExamBlank !== false && (
                          <div className="stack" style={{ gap: 4 }}>
                            <span className="muted" style={{ fontSize: '0.75rem' }}>
                              General exam checkboxes (edit / add / remove)
                            </span>
                            <StringListEditor
                              items={
                                s.options?.generalExamItems || [
                                  'Edema',
                                  'Icterus',
                                  'Cyanosis',
                                  'Clubbing',
                                  'Tongue',
                                ]
                              }
                              placeholder="Exam item"
                              onChange={(generalExamItems) =>
                                updateSection(idx, {
                                  options: { ...s.options, generalExamItems },
                                })
                              }
                            />
                          </div>
                        )}
                        <FieldListEditor
                          title="Extra input fields"
                          fields={s.options?.extraFields}
                          onChange={(extraFields) =>
                            updateSection(idx, { options: { ...s.options, extraFields } })
                          }
                        />
                      </div>
                    )}
                    {s.type === 'clinical_history' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        {CLINICAL_TOGGLES.map(([key, label, labelKey]) => (
                          <div key={key} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                            <label className="row" style={{ gap: 4, minWidth: 160 }}>
                              <input
                                type="checkbox"
                                checked={s.options?.[key] !== false}
                                onChange={(e) =>
                                  updateSection(idx, {
                                    options: { ...s.options, [key]: e.target.checked },
                                  })
                                }
                              />
                              {label}
                            </label>
                            {s.options?.[key] !== false && (
                              <Input
                                value={s.options?.labels?.[labelKey] || ''}
                                placeholder="Rename label on PDF"
                                style={{ flex: 1, minWidth: 160 }}
                                onChange={(e) =>
                                  updateSection(idx, {
                                    options: {
                                      ...s.options,
                                      labels: {
                                        ...(s.options?.labels || {}),
                                        [labelKey]: e.target.value,
                                      },
                                    },
                                  })
                                }
                              />
                            )}
                          </div>
                        ))}
                        <FieldListEditor
                          title="Extra input fields"
                          fields={s.options?.extraFields}
                          onChange={(extraFields) =>
                            updateSection(idx, { options: { ...s.options, extraFields } })
                          }
                        />
                      </div>
                    )}
                    {s.type === 'systemic_exam' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        <span className="muted" style={{ fontSize: '0.75rem' }}>
                          Systems (edit names, add, remove)
                        </span>
                        <StringListEditor
                          items={s.options?.systems || ['CVS', 'CNS', 'RS', 'Abdomen']}
                          placeholder="System"
                          onChange={(systems) =>
                            updateSection(idx, { options: { ...s.options, systems } })
                          }
                        />
                        <label className="row" style={{ gap: 4 }}>
                          <input
                            type="checkbox"
                            checked={s.options?.showLocalFindingsBlank !== false}
                            onChange={(e) =>
                              updateSection(idx, {
                                options: {
                                  ...s.options,
                                  showLocalFindingsBlank: e.target.checked,
                                },
                              })
                            }
                          />
                          Local findings blank
                        </label>
                        {s.options?.showLocalFindingsBlank !== false && (
                          <Input
                            value={s.options?.labels?.local_findings || ''}
                            placeholder="Rename local findings label"
                            onChange={(e) =>
                              updateSection(idx, {
                                options: {
                                  ...s.options,
                                  labels: {
                                    ...(s.options?.labels || {}),
                                    local_findings: e.target.value,
                                  },
                                },
                              })
                            }
                          />
                        )}
                        <FieldListEditor
                          title="Extra input fields"
                          fields={s.options?.extraFields}
                          onChange={(extraFields) =>
                            updateSection(idx, { options: { ...s.options, extraFields } })
                          }
                        />
                      </div>
                    )}
                    {s.type === 'custom_fields' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        <label className="row" style={{ gap: 6 }}>
                          Columns
                          <select
                            className="form-select"
                            value={s.options?.columns || 1}
                            onChange={(e) =>
                              updateSection(idx, {
                                options: { ...s.options, columns: Number(e.target.value) || 1 },
                              })
                            }
                          >
                            <option value={1}>1 column</option>
                            <option value={2}>2 columns</option>
                          </select>
                        </label>
                        <FieldListEditor
                          title="Fields (add / rename / reorder / remove)"
                          fields={s.options?.fields}
                          onChange={(fields) =>
                            updateSection(idx, { options: { ...s.options, fields } })
                          }
                        />
                      </div>
                    )}
                    {s.type === 'diagnosis_plan' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                          <label className="row" style={{ gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={s.options?.showProvisionalDiagnosis !== false}
                              onChange={(e) =>
                                updateSection(idx, {
                                  options: {
                                    ...s.options,
                                    showProvisionalDiagnosis: e.target.checked,
                                  },
                                })
                              }
                            />
                            Diagnosis box
                          </label>
                          <label className="row" style={{ gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={s.options?.showAdvicePlan !== false}
                              onChange={(e) =>
                                updateSection(idx, {
                                  options: { ...s.options, showAdvicePlan: e.target.checked },
                                })
                              }
                            />
                            Advice / plan box
                          </label>
                        </div>
                        <Input
                          value={s.options?.labels?.diagnosis || ''}
                          placeholder="Rename diagnosis label"
                          onChange={(e) =>
                            updateSection(idx, {
                              options: {
                                ...s.options,
                                labels: {
                                  ...(s.options?.labels || {}),
                                  diagnosis: e.target.value,
                                },
                              },
                            })
                          }
                        />
                        <Input
                          value={s.options?.labels?.advice || ''}
                          placeholder="Rename advice / plan label"
                          onChange={(e) =>
                            updateSection(idx, {
                              options: {
                                ...s.options,
                                labels: {
                                  ...(s.options?.labels || {}),
                                  advice: e.target.value,
                                },
                              },
                            })
                          }
                        />
                        <FieldListEditor
                          title="Extra input fields"
                          fields={s.options?.extraFields}
                          onChange={(extraFields) =>
                            updateSection(idx, { options: { ...s.options, extraFields } })
                          }
                        />
                      </div>
                    )}
                    {s.type === 'rx_table' && (
                      <div className="row rx-tpl-opts" style={{ gap: 10, flexWrap: 'wrap' }}>
                        {RX_COLUMN_OPTS.map(([key, label]) => {
                          const cols = s.options?.columns || [
                            'name',
                            'dose',
                            'schedule',
                            'days',
                            'timing',
                          ];
                          return (
                            <label key={key} className="row" style={{ gap: 4 }}>
                              <input
                                type="checkbox"
                                checked={cols.includes(key)}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...cols.filter((c) => c !== key), key]
                                    : cols.filter((c) => c !== key);
                                  const ordered = RX_COLUMN_OPTS.map(([k]) => k).filter((k) =>
                                    next.includes(k)
                                  );
                                  updateSection(idx, {
                                    options: {
                                      ...s.options,
                                      columns: ordered.length ? ordered : ['name'],
                                    },
                                  });
                                }}
                              />
                              {label}
                            </label>
                          );
                        })}
                      </div>
                    )}
                    {s.type === 'rx_table' && (
                      <RxColumnWidthsEditor
                        columns={s.options?.columns || ['name', 'dose', 'schedule', 'days', 'timing']}
                        widths={s.options?.columnWidths}
                        onChange={(columnWidths) =>
                          updateSection(idx, { options: { ...s.options, columnWidths } })
                        }
                      />
                    )}
                    {s.type === 'body_diagram' && (
                      <div className="stack rx-tpl-opts" style={{ gap: 8 }}>
                        <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              try {
                                setBusy(true);
                                const fd = new FormData();
                                fd.append('diagram', file);
                                const uploaded = await api('/api/prescription-templates/assets/diagram', {
                                  method: 'POST',
                                  body: fd,
                                });
                                updateSection(idx, {
                                  options: { ...s.options, image_path: uploaded.path },
                                  enabled: true,
                                });
                                const thumb = await loadAuthImageUrl(uploaded.path);
                                if (thumb) {
                                  setDiagramThumbs((prev) => ({ ...prev, [uploaded.path]: thumb }));
                                }
                                setToast('Diagram uploaded — save the template to keep it');
                              } catch (err) {
                                notify.error('Diagram upload failed', err.message);
                              } finally {
                                setBusy(false);
                                e.target.value = '';
                              }
                            }}
                          />
                          {s.options?.image_path ? (
                            <span className="muted" style={{ fontSize: '0.75rem' }}>
                              Image on file
                            </span>
                          ) : (
                            <span className="muted" style={{ fontSize: '0.75rem' }}>
                              Upload ear / eye / tooth / body chart, etc.
                            </span>
                          )}
                        </div>
                        {s.options?.image_path && diagramThumbs[s.options.image_path] && (
                          <img
                            src={diagramThumbs[s.options.image_path]}
                            alt="Diagram preview"
                            className="rx-tpl-diagram-thumb"
                          />
                        )}
                        <Input
                          value={s.options?.caption || ''}
                          placeholder="Caption under section title"
                          onChange={(e) =>
                            updateSection(idx, {
                              options: { ...s.options, caption: e.target.value },
                            })
                          }
                        />
                        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
                          <label className="row" style={{ gap: 4 }}>
                            Layout
                            <select
                              className="form-select"
                              value={s.options?.placement || 'image_left'}
                              onChange={(e) =>
                                updateSection(idx, {
                                  options: { ...s.options, placement: e.target.value },
                                })
                              }
                            >
                              <option value="image_left">Image + notes side-by-side</option>
                              <option value="full">Full-width image</option>
                            </select>
                          </label>
                          <label className="row" style={{ gap: 4 }}>
                            Max height
                            <input
                              type="number"
                              className="form-input"
                              style={{ width: 80 }}
                              min={60}
                              max={280}
                              value={s.options?.maxHeight || 140}
                              onChange={(e) =>
                                updateSection(idx, {
                                  options: { ...s.options, maxHeight: Number(e.target.value) || 140 },
                                })
                              }
                            />
                          </label>
                          <label className="row" style={{ gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={s.options?.showNoteLines !== false}
                              onChange={(e) =>
                                updateSection(idx, {
                                  options: { ...s.options, showNoteLines: e.target.checked },
                                })
                              }
                            />
                            Note lines
                          </label>
                          <label className="row" style={{ gap: 4 }}>
                            Lines
                            <input
                              type="number"
                              className="form-input"
                              style={{ width: 60 }}
                              min={0}
                              max={8}
                              value={s.options?.noteLines ?? 3}
                              onChange={(e) =>
                                updateSection(idx, {
                                  options: { ...s.options, noteLines: Number(e.target.value) || 0 },
                                })
                              }
                            />
                          </label>
                        </div>
                      </div>
                    )}
                    <SectionStylePanel
                      section={s}
                      globalStyle={draft.layout.style}
                      accent={draft.layout.page?.accent}
                      showTable={s.type === 'rx_table'}
                      onChange={(nextStyle) => updateSectionStyle(idx, nextStyle)}
                    />
                  </div>
                ))}
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Button type="button" onClick={save} disabled={busy}>
                  {busy ? 'Saving…' : 'Save template'}
                </Button>
                <Button type="button" variant="secondary" onClick={refreshPreview} disabled={previewBusy}>
                  {previewBusy ? 'Preview…' : 'Refresh preview'}
                </Button>
                {!draft.is_default && draft.is_active !== false && (
                  <Button type="button" variant="secondary" onClick={deactivate} disabled={busy}>
                    Deactivate
                  </Button>
                )}
                {!draft.is_default && (
                  <Button type="button" variant="danger" onClick={deleteTemplate} disabled={busy}>
                    Delete
                  </Button>
                )}
              </div>
            </div>
          )}
        </Card>

        <Card title="Live PDF preview">
          <div className="rx-tpl-preview">
            {previewBusy && !previewUrl && <p className="muted">Generating preview…</p>}
            {previewUrl ? (
              <iframe title="Prescription preview" src={previewUrl} className="rx-tpl-iframe" />
            ) : (
              <p className="muted">Preview appears here with sample patient data.</p>
            )}
          </div>
        </Card>
      </div>

      {galleryOpen && (
        <div className="rx-tpl-gallery-backdrop" onClick={closeGallery}>
          <div className="rx-tpl-gallery-modal" onClick={(e) => e.stopPropagation()}>
            <div className="rx-tpl-gallery-header">
              <strong>Browse specialty templates</strong>
              <Button type="button" variant="secondary" onClick={closeGallery}>
                Close
              </Button>
            </div>
            <div className="rx-tpl-gallery-body">
              {packsBusy && <p className="muted">Loading specialty templates…</p>}
              {!packsBusy && !selectedPackCode && (
                <div className="stack" style={{ gap: 4 }}>
                  {packsByCategory.map(([category, items]) => (
                    <div className="rx-tpl-gallery-category" key={category}>
                      <h4>{category}</h4>
                      <div className="rx-tpl-gallery-grid">
                        {items.map((p) => (
                          <button
                            type="button"
                            key={p.specialtyCode}
                            className="rx-tpl-gallery-card"
                            onClick={() => previewPack(p.specialtyCode)}
                          >
                            <strong>{p.specialtyName}</strong>
                            <span className="muted" style={{ fontSize: '0.8rem' }}>
                              {p.description}
                            </span>
                            {p.alreadyImported && <Badge tone="info">Already imported</Badge>}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {selectedPackCode && (
                <div className="rx-tpl-gallery-preview">
                  <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Button type="button" variant="secondary" onClick={() => setSelectedPackCode('')}>
                      ← Back to gallery
                    </Button>
                    <Button
                      type="button"
                      onClick={() => importPack(selectedPackCode)}
                      disabled={packImportBusy}
                    >
                      {packImportBusy ? 'Importing…' : 'Use this template'}
                    </Button>
                  </div>
                  {packPreviewBusy && !packPreviewUrl && <p className="muted">Generating preview…</p>}
                  {packPreviewUrl && (
                    <iframe title="Specialty template preview" src={packPreviewUrl} className="rx-tpl-iframe" />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
