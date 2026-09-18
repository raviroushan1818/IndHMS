import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const TITLES = {
  '/': 'IndHMS: Hospital Management Suite | Indian Software Services',
  '/login': 'Sign in | IndHMS Hospital Management Suite',
  '/mfa': 'Multi-factor authentication | IndHMS',
  '/mfa-setup': 'Set up MFA | IndHMS',
  '/forgot-password': 'Forgot password | IndHMS',
  '/reset-password': 'Reset password | IndHMS',
  '/accept-invite': 'Accept invite | IndHMS',
  '/select-hospital': 'Select hospital | IndHMS',
  '/platform': 'Platform | IndHMS',
  '/app': 'Clinical workspace | IndHMS',
  '/app/manual': 'User manual | IndHMS',
  '/app/admin/staff': 'Staff | IndHMS',
  '/app/admin/masters': 'Masters | IndHMS',
  '/app/admin/prescription-templates': 'Prescription templates | IndHMS',
  '/app/admin/settings': 'Settings | IndHMS',
};

const DEFAULT_TITLE = 'IndHMS: Hospital Management Suite | Indian Software Services';

export function DocumentTitle() {
  const { pathname } = useLocation();

  useEffect(() => {
    const exact = TITLES[pathname];
    if (exact) {
      document.title = exact;
      return;
    }
    if (pathname.startsWith('/platform')) {
      document.title = 'Platform | IndHMS';
      return;
    }
    if (pathname.startsWith('/app')) {
      document.title = 'Hospital | IndHMS';
      return;
    }
    document.title = DEFAULT_TITLE;
  }, [pathname]);

  return null;
}
