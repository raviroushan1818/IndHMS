import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAuth } from '../../auth/AuthContext';
import { buildTourSteps, tourStorageKey } from './tourSteps';
import './tour.css';

const TourContext = createContext(null);

function readDone(key) {
  try {
    return localStorage.getItem(key) === 'done';
  } catch {
    return false;
  }
}

function writeDone(key) {
  try {
    localStorage.setItem(key, 'done');
  } catch {
    /* ignore */
  }
}

export function TourProvider({ children }) {
  const { user, memberships, tenantId, isSuperadmin } = useAuth();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const clinicalTabSetter = useRef(null);
  const autoStarted = useRef(false);

  const roles = useMemo(() => {
    const r = memberships.filter((m) => m.tenant_id === tenantId).map((m) => m.role);
    if (isSuperadmin && !r.length) return ['hospital_admin'];
    return r;
  }, [memberships, tenantId, isSuperadmin]);

  const steps = useMemo(() => buildTourSteps(roles), [roles]);
  const storageKey = useMemo(
    () => tourStorageKey(user?.id, tenantId),
    [user?.id, tenantId]
  );

  const registerClinicalTabSetter = useCallback((fn) => {
    clinicalTabSetter.current = fn;
    return () => {
      if (clinicalTabSetter.current === fn) clinicalTabSetter.current = null;
    };
  }, []);

  const applyStepSideEffects = useCallback(
    (step) => {
      if (step?.tab && clinicalTabSetter.current) {
        clinicalTabSetter.current(step.tab);
      }
    },
    []
  );

  const startTour = useCallback(
    (fromIndex = 0) => {
      if (!steps.length) return;
      const i = Math.min(Math.max(fromIndex, 0), steps.length - 1);
      setIndex(i);
      setOpen(true);
      applyStepSideEffects(steps[i]);
    },
    [steps, applyStepSideEffects]
  );

  const finishTour = useCallback(() => {
    writeDone(storageKey);
    setOpen(false);
  }, [storageKey]);

  const skipTour = useCallback(() => {
    writeDone(storageKey);
    setOpen(false);
  }, [storageKey]);

  const next = useCallback(() => {
    setIndex((prev) => {
      const n = prev + 1;
      if (n >= steps.length) {
        writeDone(storageKey);
        setOpen(false);
        return prev;
      }
      applyStepSideEffects(steps[n]);
      return n;
    });
  }, [steps, storageKey, applyStepSideEffects]);

  const back = useCallback(() => {
    setIndex((prev) => {
      const n = Math.max(prev - 1, 0);
      applyStepSideEffects(steps[n]);
      return n;
    });
  }, [steps, applyStepSideEffects]);

  // Auto-start once per user+tenant after first authenticated visit
  useEffect(() => {
    autoStarted.current = false;
  }, [storageKey]);

  useEffect(() => {
    if (!user || !tenantId || !steps.length || autoStarted.current) return;
    if (readDone(storageKey)) return;
    autoStarted.current = true;
    const t = window.setTimeout(() => startTour(0), 700);
    return () => window.clearTimeout(t);
  }, [user, tenantId, steps.length, storageKey, startTour]);

  const value = {
    open,
    index,
    steps,
    step: steps[index] || null,
    startTour,
    finishTour,
    skipTour,
    next,
    back,
    registerClinicalTabSetter,
  };

  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

export function useTour() {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error('useTour must be used within TourProvider');
  return ctx;
}

function useTargetRect(selector, open) {
  const [rect, setRect] = useState(null);

  useEffect(() => {
    if (!open || !selector) {
      setRect(null);
      return undefined;
    }

    let raf = 0;
    const measure = () => {
      const el = document.querySelector(selector);
      if (!el || el.classList.contains('hidden')) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 2 && r.height < 2) {
        setRect(null);
        return;
      }
      setRect({
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
        bottom: r.bottom,
        right: r.right,
      });
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    };

    raf = window.requestAnimationFrame(measure);
    const onResize = () => {
      window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(measure);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    const timer = window.setTimeout(measure, 220);
    const timer2 = window.setTimeout(measure, 500);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.clearTimeout(timer2);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [selector, open]);

  return rect;
}

export function ProductTour() {
  const { open, index, steps, step, next, back, skipTour, finishTour } = useTour();
  const rect = useTargetRect(step?.target, open);
  const cardRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') skipTour();
      if (e.key === 'ArrowRight' || e.key === 'Enter') next();
      if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, next, back, skipTour]);

  if (!open || !step) return null;

  const isLast = index >= steps.length - 1;
  const placement = step.placement || 'bottom';
  const pad = 8;

  const spotlightStyle = rect
    ? {
        top: Math.max(rect.top - pad, 8),
        left: Math.max(rect.left - pad, 8),
        width: rect.width + pad * 2,
        height: rect.height + pad * 2,
      }
    : null;

  let cardStyle = { top: '20%', left: '50%', transform: 'translateX(-50%)' };
  if (rect) {
    const gap = 14;
    const preferBottom = placement === 'bottom' || rect.bottom + 220 < window.innerHeight;
    if (preferBottom && placement !== 'top') {
      cardStyle = {
        top: Math.min(rect.bottom + gap, window.innerHeight - 200),
        left: Math.min(Math.max(rect.left, 16), window.innerWidth - 360),
        transform: 'none',
      };
    } else {
      cardStyle = {
        top: Math.max(rect.top - gap - 180, 16),
        left: Math.min(Math.max(rect.left, 16), window.innerWidth - 360),
        transform: 'none',
      };
    }
  }

  return (
    <div className="tour-root" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {spotlightStyle ? (
        <div className="tour-spotlight" style={spotlightStyle} aria-hidden="true" />
      ) : (
        <div className="tour-backdrop" aria-hidden="true" />
      )}
      <button type="button" className="tour-dismiss-layer" aria-label="Close tour overlay" onClick={skipTour} />
      <div className="tour-card" style={cardStyle} ref={cardRef}>
        <div className="tour-progress">
          <span>
            Step {index + 1} of {steps.length}
          </span>
          <div className="tour-progress-bar">
            <div style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
          </div>
        </div>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.body}</p>
        <div className="tour-actions">
          <button type="button" className="tour-btn ghost" onClick={skipTour}>
            Skip tour
          </button>
          <div className="tour-actions-right">
            <button type="button" className="tour-btn ghost" onClick={back} disabled={index === 0}>
              Back
            </button>
            {isLast ? (
              <button type="button" className="tour-btn primary" onClick={finishTour}>
                Finish
              </button>
            ) : (
              <button type="button" className="tour-btn primary" onClick={next}>
                Next
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
