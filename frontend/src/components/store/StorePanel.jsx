import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  PackagePlus,
  PackageMinus,
  ArrowLeftRight,
  ClipboardList,
  CalendarClock,
  Tags,
  History,
  RefreshCw,
  Warehouse,
} from 'lucide-react';
import { api } from '../../api/client';
import { errMsg, fmtMoney } from './storeUtils';
import { StockTab } from './StockTab';
import { ReceiveTab } from './ReceiveTab';
import { IssueTab } from './IssueTab';
import { TransferTab } from './TransferTab';
import { RequisitionsTab } from './RequisitionsTab';
import { ExpiryTab } from './ExpiryTab';
import { CatalogueTab } from './CatalogueTab';
import { LedgerTab } from './LedgerTab';
import './store.css';

const LOCATION_KEY = 'indhms.store.location';
const TAB_KEY = 'indhms.store.tab';

const TABS = [
  { id: 'stock', label: 'Stock', icon: Boxes },
  { id: 'receive', label: 'Receive (GRN)', icon: PackagePlus, need: 'admin' },
  { id: 'issue', label: 'Issue', icon: PackageMinus, need: 'write' },
  { id: 'transfer', label: 'Transfer', icon: ArrowLeftRight, need: 'admin' },
  { id: 'requisitions', label: 'Requisitions', icon: ClipboardList },
  { id: 'expiry', label: 'Expiry', icon: CalendarClock },
  { id: 'catalogue', label: 'Items & vendors', icon: Tags },
  { id: 'ledger', label: 'Ledger', icon: History },
];

function readStored(key, fallback) {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

export function StorePanel({ notify, roles = [] }) {
  const can = useMemo(
    () => ({
      admin: roles.some((r) => ['hospital_admin', 'pharmacy'].includes(r)),
      write: roles.some((r) => ['hospital_admin', 'pharmacy', 'nurse'].includes(r)),
      adjust: roles.includes('hospital_admin'),
    }),
    [roles]
  );
  const tabs = useMemo(() => TABS.filter((t) => !t.need || can[t.need]), [can]);

  const [locations, setLocations] = useState([]);
  const [locationId, setLocationId] = useState(() => readStored(LOCATION_KEY, ''));
  const [tab, setTab] = useState(() => readStored(TAB_KEY, 'stock'));
  const [summary, setSummary] = useState(null);
  const [items, setItems] = useState([]);
  const [stockFilter, setStockFilter] = useState('all');
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(false);

  const location = locations.find((l) => l.id === locationId) || null;

  useEffect(() => {
    api('/api/store/locations')
      .then((rows) => {
        const active = (Array.isArray(rows) ? rows : []).filter((l) => l.is_active !== false);
        setLocations(active);
        setLocationId((cur) => (cur === 'all' || active.some((l) => l.id === cur) ? cur : active[0]?.id || 'all'));
      })
      .catch((e) => notify.error('Store unavailable', errMsg(e)));
  }, [notify]);

  const scopedLocation = locationId && locationId !== 'all' ? locationId : '';

  const loadShared = useCallback(async () => {
    if (!locationId) return;
    setLoading(true);
    const qs = scopedLocation ? `?location_id=${encodeURIComponent(scopedLocation)}` : '';
    try {
      const [s, its] = await Promise.all([api(`/api/store/summary${qs}`), api(`/api/store/items${qs}`)]);
      setSummary(s);
      setItems(Array.isArray(its) ? its : []);
    } catch (e) {
      notify.error('Store refresh failed', errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [locationId, scopedLocation, notify]);

  useEffect(() => {
    loadShared();
  }, [loadShared, version]);

  useEffect(() => {
    if (locationId) writeStored(LOCATION_KEY, locationId);
  }, [locationId]);

  useEffect(() => {
    writeStored(TAB_KEY, tab);
  }, [tab]);

  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) setTab('stock');
  }, [tabs, tab]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  const goStock = (filter) => {
    setStockFilter(filter);
    setTab('stock');
  };

  const kpis = summary
    ? [
        {
          label: 'Items in stock',
          value: `${summary.in_stock}`,
          sub: `of ${summary.items} catalogued`,
          onClick: () => goStock('all'),
        },
        { label: 'Stock value', value: fmtMoney(summary.stock_value, { compact: true }), sub: 'at last purchase cost', onClick: () => goStock('all') },
        {
          label: 'Low stock',
          value: summary.low_stock,
          sub: 'at or below reorder level',
          tone: summary.low_stock ? 'warning' : '',
          onClick: () => goStock('low'),
        },
        {
          label: 'Out of stock',
          value: summary.out_of_stock,
          sub: 'need replenishment',
          tone: summary.out_of_stock ? 'danger' : '',
          onClick: () => goStock('out'),
        },
        {
          label: 'Expiring ≤ 90 days',
          value: summary.expiring_90,
          sub: `${summary.expiring_30} within 30 days`,
          tone: summary.expiring_30 ? 'warning' : '',
          onClick: () => setTab('expiry'),
        },
        {
          label: 'Expired',
          value: summary.expired_batches,
          sub: summary.expired_batches ? `${fmtMoney(summary.expired_value)} to write off` : 'nothing expired',
          tone: summary.expired_batches ? 'danger' : '',
          onClick: () => setTab('expiry'),
        },
        {
          label: 'Requisitions',
          value: summary.requisitions_pending + summary.requisitions_approved,
          sub: `${summary.requisitions_pending} awaiting approval`,
          tone: summary.requisitions_pending ? 'info' : '',
          onClick: () => setTab('requisitions'),
        },
      ]
    : [];

  const ctx = {
    notify,
    can,
    locations,
    locationId: scopedLocation,
    location,
    items,
    refresh,
    version,
  };

  const needsLocation = ['receive', 'issue', 'transfer'].includes(tab) && !scopedLocation;

  return (
    <div className="st-root">
      <div className="st-header">
        <div>
          <h2>Hospital Store</h2>
          <p>Stock, purchases, issues, transfers and expiry — barcode and bill-scan ready.</p>
        </div>
        <div className="st-header-actions">
          <label className="st-location">
            <Warehouse size={16} aria-hidden="true" />
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)} aria-label="Store location">
              <option value="all">All locations</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="st-btn st-btn-ghost" onClick={refresh} disabled={loading} title="Refresh">
            <RefreshCw size={15} className={loading ? 'st-spin' : ''} /> <span className="st-hide-sm">Refresh</span>
          </button>
        </div>
      </div>

      <div className="st-kpis">
        {summary
          ? kpis.map((k) => (
              <button type="button" key={k.label} className={`st-kpi ${k.tone || ''}`} onClick={k.onClick}>
                <span className="st-kpi-label">{k.label}</span>
                <span className="st-kpi-value">{k.value}</span>
                <span className="st-kpi-sub">{k.sub}</span>
              </button>
            ))
          : Array.from({ length: 7 }).map((_, i) => <div key={i} className="st-kpi st-skeleton" />)}
      </div>

      <nav className="st-tabs" role="tablist" aria-label="Store sections">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`st-tab ${tab === t.id ? 'on' : ''}`}
              onClick={() => setTab(t.id)}
            >
              <Icon size={15} aria-hidden="true" />
              {t.label}
              {t.id === 'requisitions' && summary?.requisitions_pending > 0 && (
                <span className="st-tab-badge">{summary.requisitions_pending}</span>
              )}
              {t.id === 'expiry' && summary?.expired_batches > 0 && <span className="st-tab-badge danger">{summary.expired_batches}</span>}
            </button>
          );
        })}
      </nav>

      <section className="st-body">
        {needsLocation ? (
          <div className="st-empty">
            <Warehouse size={28} />
            <p>Choose a specific store location above to {tab === 'receive' ? 'receive goods' : tab === 'issue' ? 'issue items' : 'transfer stock'}.</p>
          </div>
        ) : (
          <>
            {tab === 'stock' && <StockTab {...ctx} filter={stockFilter} setFilter={setStockFilter} />}
            {tab === 'receive' && <ReceiveTab {...ctx} />}
            {tab === 'issue' && <IssueTab {...ctx} />}
            {tab === 'transfer' && <TransferTab {...ctx} />}
            {tab === 'requisitions' && <RequisitionsTab {...ctx} />}
            {tab === 'expiry' && <ExpiryTab {...ctx} />}
            {tab === 'catalogue' && <CatalogueTab {...ctx} />}
            {tab === 'ledger' && <LedgerTab {...ctx} />}
          </>
        )}
      </section>
    </div>
  );
}
