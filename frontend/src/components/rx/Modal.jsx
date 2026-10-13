import React, { useEffect } from 'react';
import { X } from 'lucide-react';

export function Modal({ title, subtitle, onClose, children, footer, width = 720 }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="rx-modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="rx-modal" style={{ width: `min(${width}px, 100%)` }}>
        <div className="rx-modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button type="button" className="rx-icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="rx-modal-body">{children}</div>
        {footer ? <div className="rx-modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}
