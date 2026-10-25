import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { TourProvider, ProductTour, useTour } from '../components/tour/TourContext';
import { useTheme } from '../theme/ThemeContext';
import { BrandLogo } from '../components/brand/BrandLogo';
import {
  CLINICAL_MODULE_META,
  NAV_GROUPS,
  allowedTabsForRoles,
  defaultHomeForRoles,
  normalizeClinicalTab,
} from './clinicalNav';
import { GlobalDictation } from '../components/voice/GlobalDictation';
import '../styles/clinical.css';
import './hospitalShell.css';

const SIDEBAR_KEY = 'indhms.sidebar';

const MODULE_ICONS = {
  frontdesk: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  appointments: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
      <path d="m9 16 2 2 4-4" />
    </svg>
  ),
  wards: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M2 20h20" />
      <path d="M5 17V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12" />
      <path d="M9 20v-4h6v4" />
    </svg>
  ),
  vitals: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </svg>
  ),
  doctor: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="m12 14 4-4 4 4-4 4-4-4z" />
      <path d="M4 20V10c0-2.2 1.8-4 4-4h8c2.2 0 4 1.8 4 4v10" />
      <path d="M12 4v2" />
    </svg>
  ),
  records: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
      <path d="M10 9H8" />
    </svg>
  ),
  lab: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M22 10v6M2 10v6" />
      <path d="M6 12h12" />
      <path d="M12 2v20" />
    </svg>
  ),
  billing: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <line x1="12" y1="1" x2="12" y2="23" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  ),
  discharge: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  ),
  ot: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 19h18" />
      <path d="M5 19v-5h14v5" />
      <path d="M9 14V9a3 3 0 0 1 6 0v5" />
      <path d="M12 3v2" />
      <path d="M5.6 5.6l1.4 1.4M18.4 5.6 17 7" />
    </svg>
  ),
  store: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 7h18v13H3z" />
      <path d="M16 7V4H8v3" />
      <path d="M3 12h18" />
    </svg>
  ),
};

const NAV_ICONS = {
  clinical: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </svg>
  ),
  manual: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </svg>
  ),
  staff: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  masters: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 2 2 7l10 5 10-5-10-5z" />
      <path d="M2 17l10 5 10-5" />
      <path d="M2 12l10 5 10-5" />
    </svg>
  ),
  settings: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
    </svg>
  ),
  prescription: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 12h2.5a1.5 1.5 0 0 1 0 3H8v-3zm0 3v3m2.2-3 3 3" />
    </svg>
  ),
  platform: (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </svg>
  ),
};

function readSidebarCollapsed() {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(collapsed) {
  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
  } catch {
    /* ignore */
  }
}

function ShellChrome() {
  const { user, memberships, tenantId, selectTenant, logout, isSuperadmin } = useAuth();
  const { startTour } = useTour();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  const current = memberships.filter((m) => m.tenant_id === tenantId);
  const roles = useMemo(() => {
    const r = current.map((m) => m.role);
    if (isSuperadmin && !r.length) return ['hospital_admin'];
    return r;
  }, [current, isSuperadmin]);
  const hospitalName = current[0]?.tenant_name || 'Hospital';
  const isAdmin = roles.includes('hospital_admin') || isSuperadmin;
  const isLab = roles.includes('lab');
  const onClinical = location.pathname === '/app' || location.pathname === '/app/';
  const homeTab = defaultHomeForRoles(roles);
  const activeTab = normalizeClinicalTab(searchParams.get('tab') || homeTab, homeTab);

  const allowedTabs = useMemo(() => new Set(allowedTabsForRoles(roles)), [roles]);

  const clinicalHomeHref = allowedTabs.size
    ? `/app?tab=${onClinical && allowedTabs.has(activeTab) ? activeTab : homeTab}`
    : '/app';

  const groupedModules = useMemo(() => {
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.modules
        .map((id) => CLINICAL_MODULE_META.find((m) => m.id === id))
        .filter((m) => m && allowedTabs.has(m.id)),
    })).filter((g) => g.items.length > 0);
  }, [allowedTabs]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      writeSidebarCollapsed(next);
      return next;
    });
  }, []);

  const closeMobile = useCallback(() => setMobileOpen(false), []);

  useEffect(() => {
    closeMobile();
  }, [location.pathname, location.search, closeMobile]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') closeMobile();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, closeMobile]);

  const navClass = ({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`;

  return (
    <div
      className={`hospital-shell ${collapsed ? 'sidebar-collapsed' : ''} ${mobileOpen ? 'sidebar-mobile-open' : ''} ${
        onClinical ? 'clinical-embed' : 'admin-embed'
      }`}
    >
      {mobileOpen && (
        <button type="button" className="sidebar-backdrop" aria-label="Close menu" onClick={closeMobile} />
      )}

      <aside className="hospital-sidebar" data-tour="shell-nav" aria-label="Hospital navigation">
        <div className="sidebar-header">
          <div className="sidebar-brand">
            {collapsed ? (
              <BrandLogo variant="mark" size="sm" />
            ) : (
              <BrandLogo variant="lockup" size="sm" subtitle={hospitalName} />
            )}
          </div>
          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              {collapsed ? <path d="M9 18l6-6-6-6" /> : <path d="M15 18l-6-6 6-6" />}
            </svg>
          </button>
        </div>

        <nav className="sidebar-nav" data-tour="clinical-tabs">
          <div className="sidebar-section">
            <div className="sidebar-section-label sidebar-label">Hospital</div>
            <NavLink
              to={clinicalHomeHref}
              end
              className={() => `sidebar-link${onClinical ? ' active' : ''}`}
              title="Clinical"
              onClick={closeMobile}
            >
              <span className="sidebar-icon">{NAV_ICONS.clinical}</span>
              <span className="sidebar-label">Clinical</span>
            </NavLink>
            <NavLink to="/app/manual" className={navClass} title="Manual" onClick={closeMobile}>
              <span className="sidebar-icon">{NAV_ICONS.manual}</span>
              <span className="sidebar-label">Manual</span>
            </NavLink>
            {isAdmin && (
              <>
                <NavLink to="/app/admin/staff" className={navClass} title="Staff" onClick={closeMobile}>
                  <span className="sidebar-icon">{NAV_ICONS.staff}</span>
                  <span className="sidebar-label">Staff</span>
                </NavLink>
                <NavLink to="/app/admin/masters" className={navClass} title="Masters" onClick={closeMobile}>
                  <span className="sidebar-icon">{NAV_ICONS.masters}</span>
                  <span className="sidebar-label">Masters</span>
                </NavLink>
                <NavLink to="/app/admin/prescription" className={navClass} title="Prescription designer" onClick={closeMobile}>
                  <span className="sidebar-icon">{NAV_ICONS.prescription}</span>
                  <span className="sidebar-label">Rx Designer</span>
                </NavLink>
                <NavLink to="/app/admin/settings" className={navClass} title="Settings" onClick={closeMobile}>
                  <span className="sidebar-icon">{NAV_ICONS.settings}</span>
                  <span className="sidebar-label">Settings</span>
                </NavLink>
              </>
            )}
            {!isAdmin && isLab && (
              <NavLink to="/app/admin/masters" className={navClass} title="Lab formats" onClick={closeMobile}>
                <span className="sidebar-icon">{NAV_ICONS.masters}</span>
                <span className="sidebar-label">Lab formats</span>
              </NavLink>
            )}
            {isSuperadmin && (
              <NavLink to="/platform" className={navClass} title="Platform" onClick={closeMobile}>
                <span className="sidebar-icon">{NAV_ICONS.platform}</span>
                <span className="sidebar-label">Platform</span>
              </NavLink>
            )}
          </div>

          {groupedModules.map((group) => (
            <div key={group.id} className="sidebar-section">
              <div className="sidebar-section-label sidebar-label">{group.label}</div>
              {group.items.map((mod) => (
                <NavLink
                  key={mod.id}
                  to={`/app?tab=${mod.id}`}
                  data-tour={mod.tour}
                  title={mod.label}
                  onClick={closeMobile}
                  className={() => `sidebar-link${onClinical && activeTab === mod.id ? ' active' : ''}`}
                >
                  <span className="sidebar-icon">{MODULE_ICONS[mod.id]}</span>
                  <span className="sidebar-label">{mod.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          {memberships.length > 1 && (
            <select
              value={tenantId || ''}
              onChange={(e) => selectTenant(e.target.value)}
              className="tenant-select"
              aria-label="Switch hospital"
              title="Switch hospital"
            >
              {memberships.map((m) => (
                <option key={`${m.tenant_id}-${m.role}`} value={m.tenant_id}>
                  {m.tenant_name} ({m.role})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="sidebar-action-btn"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            <span className="sidebar-icon">
              {theme === 'dark' ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                </svg>
              )}
            </span>
            <span className="sidebar-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
          <button
            type="button"
            className="sidebar-action-btn help-tour-btn"
            title="Help"
            onClick={() => {
              closeMobile();
              if (!onClinical) navigate('/app');
              window.setTimeout(() => startTour(0), onClinical ? 0 : 350);
            }}
          >
            <span className="sidebar-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                <line x1="12" y1="17" x2="12.01" y2="17" />
              </svg>
            </span>
            <span className="sidebar-label">Help</span>
          </button>
          <div className="sidebar-user" title={user?.full_name || user?.email || ''}>
            <span className="sidebar-user-avatar" aria-hidden="true">
              {(user?.full_name || user?.email || 'U').charAt(0).toUpperCase()}
            </span>
            <span className="sidebar-label user-pill">{user?.full_name || user?.email}</span>
          </div>
          <button
            type="button"
            className="sidebar-action-btn"
            title="Sign out"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            <span className="sidebar-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
            </span>
            <span className="sidebar-label">Sign out</span>
          </button>
        </div>
      </aside>

      <div className="hospital-main">
        <header className="hospital-topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="sidebar-mobile-toggle"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Open menu"
              title="Open menu"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
            </button>
            <button
              type="button"
              className="sidebar-desktop-toggle"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M9 3v18" />
              </svg>
            </button>
            <div className="topbar-brand" data-tour="shell-brand">
              <BrandLogo variant="lockup" size="sm" subtitle={hospitalName} />
            </div>
          </div>
          <div className="topbar-right">
            {memberships.length > 1 && (
              <select
                value={tenantId || ''}
                onChange={(e) => selectTenant(e.target.value)}
                className="tenant-select"
                aria-label="Switch hospital"
              >
                {memberships.map((m) => (
                  <option key={`${m.tenant_id}-${m.role}`} value={m.tenant_id}>
                    {m.tenant_name} ({m.role})
                  </option>
                ))}
              </select>
            )}
            <NavLink
              to={clinicalHomeHref}
              end
              className={() => (onClinical ? 'top-link active' : 'top-link')}
            >
              Clinical
            </NavLink>
            <NavLink to="/app/manual" className={({ isActive }) => (isActive ? 'top-link active' : 'top-link')}>
              Manual
            </NavLink>
            {isAdmin && (
              <>
                <NavLink to="/app/admin/staff" className={({ isActive }) => (isActive ? 'top-link active' : 'top-link')}>
                  Staff
                </NavLink>
                <NavLink to="/app/admin/masters" className={({ isActive }) => (isActive ? 'top-link active' : 'top-link')}>
                  Masters
                </NavLink>
                <NavLink to="/app/admin/prescription" className={({ isActive }) => (isActive ? 'top-link active' : 'top-link')}>
                  Rx Designer
                </NavLink>
                <NavLink to="/app/admin/settings" className={({ isActive }) => (isActive ? 'top-link active' : 'top-link')}>
                  Settings
                </NavLink>
              </>
            )}
            {!isAdmin && isLab && (
              <NavLink to="/app/admin/masters" className={({ isActive }) => (isActive ? 'top-link active' : 'top-link')}>
                Lab formats
              </NavLink>
            )}
            {isSuperadmin && (
              <NavLink to="/platform" className="top-link">
                Platform
              </NavLink>
            )}
            <button
              type="button"
              className="theme-toggle-btn"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              type="button"
              className="help-tour-btn"
              data-tour="shell-help"
              onClick={() => {
                if (!onClinical) navigate('/app');
                window.setTimeout(() => startTour(0), onClinical ? 0 : 350);
              }}
            >
              Help
            </button>
            <span className="user-pill">{user?.full_name || user?.email}</span>
            <button
              type="button"
              className="signout-btn"
              onClick={async () => {
                await logout();
                navigate('/login');
              }}
            >
              Sign out
            </button>
          </div>
        </header>
        <div className="hospital-body">
          <Outlet />
        </div>
        <GlobalDictation />
      </div>
      <ProductTour />
    </div>
  );
}

export function HospitalShell() {
  return (
    <TourProvider>
      <ShellChrome />
    </TourProvider>
  );
}
