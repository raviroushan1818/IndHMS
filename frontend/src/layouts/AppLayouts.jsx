import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { BrandLogo } from '../components/brand/BrandLogo';
import './shell.css';

export function PlatformLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandLogo variant="lockup" size="sm" subtitle="Platform" />
        </div>
        <nav>
          <NavLink to="/platform">Dashboard</NavLink>
          <NavLink to="/platform/hospitals">Hospitals</NavLink>
          <NavLink to="/platform/audit">Audit</NavLink>
        </nav>
        <div className="sidebar-footer">
          <div className="user-chip">{user?.full_name || user?.email}</div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}

const ROLE_NAV = {
  hospital_admin: [
    ['Dashboard', '/app'],
    ['Reception', '/app/reception'],
    ['Wards', '/app/wards'],
    ['Doctor', '/app/doctor'],
    ['Lab', '/app/lab'],
    ['Billing', '/app/billing'],
    ['Staff', '/app/admin/staff'],
    ['Settings', '/app/admin/settings'],
  ],
  reception: [
    ['Dashboard', '/app'],
    ['Reception', '/app/reception'],
    ['Wards', '/app/wards'],
    ['Billing', '/app/billing'],
  ],
  doctor: [
    ['Dashboard', '/app'],
    ['Doctor', '/app/doctor'],
    ['Wards', '/app/wards'],
    ['Lab', '/app/lab'],
  ],
  nurse: [
    ['Dashboard', '/app'],
    ['Wards', '/app/wards'],
    ['Lab', '/app/lab'],
  ],
  lab: [
    ['Dashboard', '/app'],
    ['Lab', '/app/lab'],
  ],
  billing: [
    ['Dashboard', '/app'],
    ['Billing', '/app/billing'],
    ['Reception', '/app/reception'],
  ],
};

export function HospitalLayout() {
  const { user, memberships, tenantId, selectTenant, logout } = useAuth();
  const navigate = useNavigate();
  const current = memberships.filter((m) => m.tenant_id === tenantId);
  const roles = current.map((m) => m.role);
  const hospitalName = current[0]?.tenant_name || 'Hospital';

  const links = new Map();
  roles.forEach((role) => {
    (ROLE_NAV[role] || []).forEach(([label, path]) => links.set(path, label));
  });
  if (user?.is_superadmin && !links.size) {
    ROLE_NAV.hospital_admin.forEach(([label, path]) => links.set(path, label));
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <BrandLogo variant="lockup" size="sm" subtitle={hospitalName} />
        </div>
        {memberships.length > 1 && (
          <select
            className="tenant-switch"
            value={tenantId || ''}
            onChange={(e) => selectTenant(e.target.value)}
          >
            {memberships.map((m) => (
              <option key={`${m.tenant_id}-${m.role}`} value={m.tenant_id}>
                {m.tenant_name} ({m.role})
              </option>
            ))}
          </select>
        )}
        <nav>
          {[...links.entries()].map(([path, label]) => (
            <NavLink key={path} to={path} end={path === '/app'}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="user-chip">
            {user?.full_name}
            <small>{roles.join(', ')}</small>
          </div>
          {user?.is_superadmin && (
            <NavLink to="/platform" className="btn btn-ghost">
              Platform
            </NavLink>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
