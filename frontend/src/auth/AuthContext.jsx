import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getAccessToken, setAccessToken, getTenantId, setTenantId } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tenantId, setTenantIdState] = useState(getTenantId());

  const loadMe = useCallback(async () => {
    if (!getAccessToken()) {
      setUser(null);
      setMemberships([]);
      setLoading(false);
      return;
    }
    try {
      const data = await api('/api/auth/me');
      setUser(data.user);
      setMemberships(data.memberships || []);
      if (!getTenantId() && data.memberships?.length === 1) {
        setTenantId(data.memberships[0].tenant_id);
        setTenantIdState(data.memberships[0].tenant_id);
      }
    } catch {
      setAccessToken(null);
      setUser(null);
      setMemberships([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const loginSuccess = async (accessToken) => {
    setAccessToken(accessToken);
    setLoading(true);
    await loadMe();
  };

  const logout = async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    setAccessToken(null);
    setTenantId(null);
    setTenantIdState(null);
    setUser(null);
    setMemberships([]);
  };

  const selectTenant = (id) => {
    setTenantId(id);
    setTenantIdState(id);
  };

  const value = {
    user,
    memberships,
    loading,
    isSuperadmin: !!user?.is_superadmin,
    tenantId,
    loginSuccess,
    logout,
    selectTenant,
    reload: loadMe,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
