import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import { PlatformLayout } from './layouts/AppLayouts';
import {
  LoginPage,
  MfaVerifyPage,
  MfaSetupPage,
  AcceptInvitePage,
  ForgotPasswordPage,
  ResetPasswordPage,
  AuthCallbackPage,
  SelectHospitalPage,
} from './pages/auth/AuthPages';
import {
  PlatformDashboard,
  HospitalsPage,
  HospitalDetailPage,
  PlatformAuditPage,
} from './pages/platform/PlatformPages';
import { StaffPage, SettingsPage } from './pages/hospital/admin/AdminPages';
import { MastersPage } from './pages/hospital/admin/MastersPage';
import { RxDesignerPage } from './pages/hospital/admin/RxDesignerPage';
import { RxVerifyPage } from './pages/RxVerifyPage';
import { PublicBookingPage } from './pages/booking/PublicBookingPage';
import { ClinicalWorkspace } from './pages/hospital/ClinicalWorkspace';
import { HospitalShell } from './layouts/HospitalShell';
import { ManualPage } from './pages/ManualPage';
import { LandingPage } from './pages/landing/LandingPage';

function Protected({ children, role }) {
  const { user, loading, isSuperadmin, tenantId, memberships } = useAuth();
  if (loading) return <div className="auth-screen">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (role === 'superadmin' && !isSuperadmin) return <Navigate to="/select-hospital" replace />;
  if (role === 'hospital') {
    if (!tenantId && !isSuperadmin) return <Navigate to="/select-hospital" replace />;
    if (!tenantId && isSuperadmin && !memberships.length) return <Navigate to="/platform" replace />;
  }
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/rx/verify/:id/:token" element={<RxVerifyPage />} />
      <Route path="/book/:code" element={<PublicBookingPage />} />
      <Route path="/mfa" element={<MfaVerifyPage />} />
      <Route path="/mfa-setup" element={<MfaSetupPage />} />
      <Route path="/accept-invite" element={<AcceptInvitePage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route
        path="/select-hospital"
        element={
          <Protected>
            <SelectHospitalPage />
          </Protected>
        }
      />

      <Route
        path="/platform"
        element={
          <Protected role="superadmin">
            <PlatformLayout />
          </Protected>
        }
      >
        <Route index element={<PlatformDashboard />} />
        <Route path="hospitals" element={<HospitalsPage />} />
        <Route path="hospitals/:id" element={<HospitalDetailPage />} />
        <Route path="audit" element={<PlatformAuditPage />} />
      </Route>

      <Route
        path="/app"
        element={
          <Protected role="hospital">
            <HospitalShell />
          </Protected>
        }
      >
        <Route index element={<ClinicalWorkspace />} />
        <Route path="manual" element={<ManualPage />} />
        <Route path="admin/staff" element={<StaffPage />} />
        <Route path="admin/masters" element={<MastersPage />} />
        <Route path="admin/settings" element={<SettingsPage />} />
        <Route path="admin/prescription" element={<RxDesignerPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
