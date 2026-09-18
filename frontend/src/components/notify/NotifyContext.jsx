import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import './notify.css';

const NotifyContext = createContext(null);

const TONE_META = {
  success: { label: 'Success', icon: '✓' },
  info: { label: 'Information', icon: 'i' },
  warning: { label: 'Attention', icon: '!' },
  error: { label: 'Action required', icon: '×' },
};

/** Format INR for Indian hospital billing displays. */
export function formatINR(amount) {
  const n = Number(amount);
  if (Number.isNaN(n)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
  }).format(n);
}

/** Map raw API / DB errors into staff-facing Indian hospital language. */
export function humanizeHospitalError(raw) {
  const msg = String(raw || '').trim();
  if (!msg) return 'Something went wrong. Please try again or contact hospital IT support.';

  const lower = msg.toLowerCase();
  if (lower.includes('invalid input syntax for type uuid') || lower.includes('${')) {
    return 'Please select a valid active admission (encounter) before continuing.';
  }
  if (lower.includes('hard billing gate') || lower.includes('outstanding dues')) {
    const match = msg.match(/Rs\.?\s*([\d,.]+)/i) || msg.match(/₹\s*([\d,.]+)/);
    const due = match ? formatINR(match[1].replace(/,/g, '')) : null;
    return due
      ? `Discharge is blocked until dues of ${due} are cleared at the billing counter.`
      : 'Discharge is blocked until outstanding hospital dues are cleared.';
  }
  if (lower.includes('active encounter not found')) {
    return 'This admission is no longer active. Refresh the list and select another patient.';
  }
  if (lower.includes('no billing record')) {
    return 'No bill has been generated for this admission yet.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch')) {
    return 'Unable to reach the hospital server. Check your connection and try again.';
  }
  if (lower.startsWith('error:')) return msg.slice(6).trim();
  return msg.replace(/^HARD BILLING GATE:\s*/i, '');
}

export function NotifyProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((tone, title, detail, opts = {}) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const duration = opts.duration ?? (tone === 'error' || tone === 'warning' ? 7000 : 4500);
    setToasts((prev) => [...prev.slice(-4), { id, tone, title, detail, duration }]);
    return id;
  }, []);

  const api = useMemo(
    () => ({
      notify,
      success: (title, detail, opts) => notify('success', title, detail, opts),
      info: (title, detail, opts) => notify('info', title, detail, opts),
      warning: (title, detail, opts) => notify('warning', title, detail, opts),
      error: (title, detail, opts) =>
        notify('error', title, humanizeHospitalError(detail || title), opts),
      dismiss,
    }),
    [notify, dismiss]
  );

  return (
    <NotifyContext.Provider value={api}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-relevant="additions">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onClose={() => dismiss(t.id)} />
        ))}
      </div>
    </NotifyContext.Provider>
  );
}

function ToastItem({ toast, onClose }) {
  useEffect(() => {
    if (!toast.duration) return undefined;
    const t = window.setTimeout(onClose, toast.duration);
    return () => window.clearTimeout(t);
  }, [toast.duration, onClose]);

  const meta = TONE_META[toast.tone] || TONE_META.info;

  return (
    <div className={`toast toast-${toast.tone}`} role="status">
      <div className="toast-icon" aria-hidden="true">
        {meta.icon}
      </div>
      <div className="toast-body">
        <div className="toast-kicker">{meta.label}</div>
        <div className="toast-title">{toast.title}</div>
        {toast.detail && toast.detail !== toast.title && (
          <div className="toast-detail">{toast.detail}</div>
        )}
      </div>
      <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
}

export function useNotify() {
  const ctx = useContext(NotifyContext);
  if (!ctx) throw new Error('useNotify must be used within NotifyProvider');
  return ctx;
}

/** Inline banner for panels (billing gate, LIS lock, etc.). */
export function AlertBanner({ tone = 'info', title, children, onClose }) {
  const meta = TONE_META[tone] || TONE_META.info;
  return (
    <div className={`alert-banner alert-${tone}`} role="alert">
      <div className="alert-banner-icon" aria-hidden="true">
        {meta.icon}
      </div>
      <div className="alert-banner-body">
        {title && <strong>{title}</strong>}
        {children && <div className="alert-banner-text">{children}</div>}
      </div>
      {onClose && (
        <button type="button" className="alert-banner-close" onClick={onClose} aria-label="Dismiss">
          ×
        </button>
      )}
    </div>
  );
}
