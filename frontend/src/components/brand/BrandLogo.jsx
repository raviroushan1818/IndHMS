import React from 'react';
import './brand.css';

const ALT =
  'IndHMS Logo — Hospital Management Suite by Indian Software Services Pvt. Ltd.';

/**
 * @param {'full' | 'mark' | 'lockup'} variant
 * @param {'sm' | 'md' | 'lg'} size
 */
export function BrandLogo({
  variant = 'lockup',
  size = 'md',
  subtitle,
  className = '',
  showWordmark = true,
}) {
  if (variant === 'full') {
    return (
      <div className={`brand-logo brand-logo--full brand-logo--${size} ${className}`.trim()}>
        <img src="/logo.png" alt={ALT} width={640} height={640} decoding="async" />
      </div>
    );
  }

  if (variant === 'mark') {
    return (
      <img
        className={`brand-logo brand-logo--mark brand-logo--${size} ${className}`.trim()}
        src="/logo-mark.png"
        alt={ALT}
        width={512}
        height={512}
        decoding="async"
      />
    );
  }

  return (
    <div className={`brand-logo brand-logo--lockup brand-logo--${size} ${className}`.trim()}>
      <img src="/logo-mark.png" alt="" width={512} height={512} decoding="async" aria-hidden="true" />
      <div className="brand-logo-text">
        {showWordmark && <strong>IndHMS</strong>}
        {subtitle ? <span>{subtitle}</span> : null}
      </div>
    </div>
  );
}
