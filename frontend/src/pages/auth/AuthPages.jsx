import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { Button, Input, Card } from '../../components/ui';
import { BrandLogo } from '../../components/brand/BrandLogo';
import './auth.css';

function AuthBrand({ tagline = 'Hospital Management Suite' }) {
  return (
    <div className="auth-brand">
      <Link to="/" className="auth-brand-link" aria-label="IndHMS home">
        <BrandLogo variant="lockup" size="md" subtitle={tagline} />
      </Link>
      <h1 className="visually-hidden">IndHMS: Hospital Management Suite</h1>
    </div>
  );
}

export function LoginPage() {
  const { loginSuccess, user, loading } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [providers, setProviders] = useState({ google: false, microsoft: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/auth/providers').then(setProviders).catch(() => {});
  }, []);

  useEffect(() => {
    if (!loading && user) {
      navigate(user.is_superadmin ? '/platform' : '/select-hospital', { replace: true });
    }
  }, [user, loading, navigate]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      if (data.mfaRequired) {
        sessionStorage.setItem('mfaToken', data.mfaToken);
        navigate('/mfa');
        return;
      }
      if (data.mfaSetupRequired) {
        sessionStorage.setItem('mfaSetupToken', data.mfaSetupToken);
        navigate('/mfa-setup');
        return;
      }
      await loginSuccess(data.accessToken);
      navigate(data.user?.is_superadmin ? '/platform' : '/select-hospital', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const startSso = async (provider) => {
    try {
      const data = await api(`/api/auth/oidc/${provider}/start`);
      window.location.href = data.url;
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Sign in" subtitle="Use your hospital or platform credentials">
          <form onSubmit={submit}>
            <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <Input
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {error && <p className="form-error">{error}</p>}
            <Button type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
          {(providers.google || providers.microsoft) && (
            <div className="sso-row">
              {providers.google && (
                <Button type="button" variant="secondary" onClick={() => startSso('google')}>
                  Continue with Google
                </Button>
              )}
              {providers.microsoft && (
                <Button type="button" variant="secondary" onClick={() => startSso('microsoft')}>
                  Continue with Microsoft
                </Button>
              )}
            </div>
          )}
          <p className="auth-links">
            <Link to="/forgot-password">Forgot password</Link>
            {' · '}
            <Link to="/accept-invite">Accept invite</Link>
          </p>
        </Card>
      </div>
    </div>
  );
}

export function MfaVerifyPage() {
  const navigate = useNavigate();
  const { loginSuccess } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaToken: sessionStorage.getItem('mfaToken'), code }),
      });
      sessionStorage.removeItem('mfaToken');
      await loginSuccess(data.accessToken);
      navigate(data.user?.is_superadmin ? '/platform' : '/select-hospital');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Multi-factor authentication" subtitle="Enter the code from your authenticator app">
          <form onSubmit={submit}>
            <Input label="Authentication code" value={code} onChange={(e) => setCode(e.target.value)} required />
            {error && <p className="form-error">{error}</p>}
            <Button type="submit">Verify</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

export function MfaSetupPage() {
  const navigate = useNavigate();
  const { loginSuccess } = useAuth();
  const [secret, setSecret] = useState('');
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/auth/mfa/setup/start', {
      method: 'POST',
      body: JSON.stringify({ mfaSetupToken: sessionStorage.getItem('mfaSetupToken') }),
    })
      .then((d) => {
        setSecret(d.secret);
        setQr(d.qrDataUrl);
      })
      .catch((e) => setError(e.message));
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/auth/mfa/setup/confirm', {
        method: 'POST',
        body: JSON.stringify({
          mfaSetupToken: sessionStorage.getItem('mfaSetupToken'),
          secret,
          code,
        }),
      });
      sessionStorage.removeItem('mfaSetupToken');
      setBackup(data.backupCodes);
      await loginSuccess(data.accessToken);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Set up MFA" subtitle="Required for administrators">
          {qr && <img src={qr} alt="MFA QR code" className="mfa-qr" />}
          <p className="muted">Secret: {secret}</p>
          {!backup ? (
            <form onSubmit={submit}>
              <Input label="Confirm code" value={code} onChange={(e) => setCode(e.target.value)} required />
              {error && <p className="form-error">{error}</p>}
              <Button type="submit">Enable MFA</Button>
            </form>
          ) : (
            <div>
              <p>Save these backup codes:</p>
              <pre className="backup-codes">{backup.join('\n')}</pre>
              <Button type="button" onClick={() => navigate('/select-hospital')}>
                Continue
              </Button>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(params.get('token') || '');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/auth/accept-invite', {
        method: 'POST',
        body: JSON.stringify({ token, password, fullName }),
      });
      setMsg('Invite accepted. You can sign in now.');
      setTimeout(() => navigate('/login'), 1200);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Accept invitation">
          <form onSubmit={submit}>
            <Input label="Invite token" value={token} onChange={(e) => setToken(e.target.value)} required />
            <Input label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            <Input
              label="Password (min 10 chars)"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={10}
            />
            {error && <p className="form-error">{error}</p>}
            {msg && <p className="form-ok">{msg}</p>}
            <Button type="submit">Create account</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      const data = await api('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setResult(data);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Reset password">
          <form onSubmit={submit}>
            <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            {error && <p className="form-error">{error}</p>}
            {result && <p className="form-ok">{result.message}</p>}
            <Button type="submit">Send reset link</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token, setToken] = useState(params.get('token') || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      navigate('/login');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Choose a new password">
          <form onSubmit={submit}>
            <Input label="Token" value={token} onChange={(e) => setToken(e.target.value)} required />
            <Input
              label="New password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={10}
              required
            />
            {error && <p className="form-error">{error}</p>}
            <Button type="submit">Update password</Button>
          </form>
        </Card>
      </div>
    </div>
  );
}

export function AuthCallbackPage() {
  const { loginSuccess } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '');
    const params = new URLSearchParams(hash);
    const token = params.get('access_token');
    if (token) {
      loginSuccess(token).then(() => navigate('/select-hospital', { replace: true }));
    } else {
      navigate('/login');
    }
  }, [loginSuccess, navigate]);

  return <div className="auth-screen">Completing sign-in…</div>;
}

export function SelectHospitalPage() {
  const { user, memberships, selectTenant, isSuperadmin } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (isSuperadmin && !memberships.length) {
      navigate('/platform', { replace: true });
      return;
    }
    if (memberships.length === 1) {
      selectTenant(memberships[0].tenant_id);
      navigate('/app', { replace: true });
    }
  }, [memberships, isSuperadmin, navigate, selectTenant]);

  return (
    <div className="auth-screen">
      <div className="auth-panel">
        <AuthBrand />
        <Card title="Select hospital" subtitle={`Signed in as ${user?.email}`}>
          <div className="stack">
            {memberships.map((m) => (
              <Button
                key={`${m.tenant_id}-${m.role}`}
                variant="secondary"
                onClick={() => {
                  selectTenant(m.tenant_id);
                  navigate('/app');
                }}
              >
                {m.tenant_name} — {m.role}
              </Button>
            ))}
            {isSuperadmin && (
              <Button onClick={() => navigate('/platform')}>Open platform console</Button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
