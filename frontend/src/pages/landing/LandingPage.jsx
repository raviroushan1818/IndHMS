import React, { useEffect, useRef } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import './landing.css';

const PHONE_DISPLAY = '+91 75207 44870';
const PHONE_TEL = '+917520744870';
const WHATSAPP_URL = 'https://wa.me/917520744870';
const EMAIL = 'indiansoftwareservicespvtltd@gmail.com';
const MAILTO = `mailto:${EMAIL}?subject=${encodeURIComponent('IndHMS hospital onboarding')}`;

const MODULES = [
  {
    id: 'registration',
    title: 'Front desk & UHID',
    copy: 'Register walk-ins and appointments with UHID generation, ABHA capture, and OPD or IPD admission from a single reception desk.',
  },
  {
    id: 'wards',
    title: 'Wards & bed board',
    copy: 'Live occupancy, transfers, nursing notes, and bed-day awareness so ward teams always know who is where.',
  },
  {
    id: 'clinical',
    title: 'Doctor new visit',
    copy: 'Structured consults, prescriptions, investigations, referrals, and printable clinical documents without leaving the visit desk.',
  },
  {
    id: 'pharmacy',
    title: 'Pharmacy',
    copy: 'Formulary-aware dispensing tied to the visit, so medicines leave the counter with a clear clinical trail.',
  },
  {
    id: 'lab',
    title: 'Pathology / LIS',
    copy: 'Order intake, result entry, attachments, and report PDFs built for Indian hospital laboratory workflows.',
  },
  {
    id: 'billing',
    title: 'GST billing & discharge',
    copy: 'Sync clinical charges to tax invoices, collect Cash / UPI / Card, then discharge via Normal, Referred, DAMA, LAMA, or Death pathways.',
  },
];

const JOURNEY = [
  { title: 'Appointment', detail: 'Book and track arrivals' },
  { title: 'Check-in', detail: 'Create the encounter' },
  { title: 'Consult', detail: 'Document the visit' },
  { title: 'Pharmacy / Lab', detail: 'Fulfil orders' },
  { title: 'Billing', detail: 'Invoice & collect' },
  { title: 'Discharge', detail: 'Close the stay' },
];

const ROLES = [
  { role: 'Reception', focus: 'Registration, admissions, billing handoff' },
  { role: 'Nurse', focus: 'Vitals, ward care, bed transfers' },
  { role: 'Doctor', focus: 'Visits, prescriptions, labs, referrals' },
  { role: 'Lab', focus: 'Orders, results, report PDFs' },
  { role: 'Pharmacy', focus: 'Dispense against visit orders' },
  { role: 'Billing', focus: 'Invoices, receipts, outstanding dues' },
  { role: 'Admin', focus: 'Staff, masters, tariffs, settings' },
];

const OUTCOMES = [
  {
    title: 'One patient context',
    copy: 'Registration, beds, visits, pharmacy, lab, and billing share the same admission — less retyping, fewer mismatches.',
  },
  {
    title: 'Role-right screens',
    copy: 'Each staff member sees the modules they need. Reception is not forced through a doctor desk, and vice versa.',
  },
  {
    title: 'India-ready money & exit',
    copy: 'INR billing, GST invoice sync, UPI/Cash/Card collection, and discharge types hospitals already use.',
  },
  {
    title: 'Documents that travel',
    copy: 'Prescriptions, lab reports, and referral letters as PDFs your teams can print or share with confidence.',
  },
];

const OPERATIONS = [
  {
    title: 'Multi-hospital ready',
    copy: 'Platform administrators provision facilities; staff with multiple assignments switch hospitals without separate logins for each site.',
  },
  {
    title: 'Masters under your control',
    copy: 'Formulary, lab formats, diagnoses, equipment, and tariffs stay editable per hospital so catalogues match local practice.',
  },
  {
    title: 'Guided onboarding',
    copy: 'In-product help and a staff manual shorten go-live time for reception, nursing, doctors, lab, and billing teams.',
  },
];

function useReveal() {
  const rootRef = useRef(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    root.classList.add('js-reveal');
    const nodes = root.querySelectorAll('[data-reveal]');
    if (!('IntersectionObserver' in window)) {
      nodes.forEach((n) => n.classList.add('is-revealed'));
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-revealed');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -4% 0px' }
    );
    nodes.forEach((n) => io.observe(n));
    // Reveal anything already on screen immediately (avoids blank first paint)
    requestAnimationFrame(() => {
      nodes.forEach((n) => {
        const rect = n.getBoundingClientRect();
        if (rect.top < window.innerHeight * 0.95 && rect.bottom > 0) {
          n.classList.add('is-revealed');
          io.unobserve(n);
        }
      });
    });
    return () => io.disconnect();
  }, []);

  return rootRef;
}

export function LandingPage() {
  const { user, loading, isSuperadmin } = useAuth();
  const rootRef = useReveal();

  if (loading) {
    return (
      <div className="lp lp-loading" aria-busy="true">
        Loading…
      </div>
    );
  }

  if (user) {
    return <Navigate to={isSuperadmin ? '/platform' : '/select-hospital'} replace />;
  }

  return (
    <div className="lp" ref={rootRef}>
      <a className="lp-skip" href="#main">
        Skip to content
      </a>

      <header className="lp-nav">
        <a className="lp-nav-brand" href="#top" aria-label="IndHMS home">
          <img src="/logo-mark.png" alt="" width={36} height={36} />
          <span>IndHMS</span>
        </a>
        <nav className="lp-nav-links" aria-label="Page">
          <a href="#capabilities">Capabilities</a>
          <a href="#journey">Journey</a>
          <a href="#operations">Operations</a>
          <a href="#security">Security</a>
          <a href="#contact">Contact</a>
        </nav>
        <div className="lp-nav-actions">
          <Link to="/login" className="lp-btn lp-btn-ghost">
            Staff sign in
          </Link>
          <a className="lp-btn lp-btn-primary" href="#contact">
            Contact us
          </a>
        </div>
      </header>

      <main id="main">
        <section className="lp-hero" id="top" aria-labelledby="lp-hero-heading">
          <div className="lp-hero-media" aria-hidden="true">
            <img
              src="/landing-ward.jpg"
              alt=""
              width={1920}
              height={1080}
              decoding="async"
              fetchPriority="high"
            />
            <div className="lp-hero-scrim" />
          </div>
          <div className="lp-hero-grid">
            <div className="lp-hero-copy">
              <p className="lp-brand-mark">IndHMS</p>
              <h1 id="lp-hero-heading">Hospital Management Suite for Indian care teams</h1>
              <p className="lp-hero-lede">
                UHID & ABHA registration, wards, clinical visits, pharmacy, pathology, GST billing, and
                discharge — one suite from Indian Software Services Pvt. Ltd.
              </p>
              <div className="lp-hero-cta">
                <Link to="/login" className="lp-btn lp-btn-primary lp-btn-lg">
                  Open staff portal
                </Link>
                <a href="#contact" className="lp-btn lp-btn-secondary lp-btn-lg">
                  WhatsApp / call us
                </a>
              </div>
            </div>
            <div className="lp-hero-aside" data-reveal>
              <img
                src="/logo-mark.png"
                alt="IndHMS mark — Hospital Management Suite"
                width={160}
                height={160}
                decoding="async"
              />
              <p>Hospital Management Suite</p>
            </div>
          </div>
        </section>

        <section className="lp-section lp-india" id="india" data-reveal aria-labelledby="india-heading">
          <p className="lp-eyebrow">Built for India</p>
          <h2 id="india-heading">Designed around how Indian hospitals actually run</h2>
          <p className="lp-section-lede">
            IndHMS follows day-to-day Indian hospital practice for identity, admissions, money, and exit —
            not a generic overseas product with local labels added later.
          </p>
          <ul className="lp-pillars">
            <li>
              <strong>UHID & ABHA</strong>
              <span>Patient identity for walk-ins, appointments, and linked ABHA details.</span>
            </li>
            <li>
              <strong>OPD & IPD</strong>
              <span>Queue check-in for outpatients and bed assignment for inpatients.</span>
            </li>
            <li>
              <strong>INR & GST billing</strong>
              <span>Clinical charges sync into draft tax invoices with Cash / UPI / Card collection.</span>
            </li>
            <li>
              <strong>Indian discharge</strong>
              <span>Normal, Referred, DAMA, LAMA, and Death — with referral letters when needed.</span>
            </li>
          </ul>
        </section>

        <section className="lp-section lp-outcomes" id="why" data-reveal aria-labelledby="why-heading">
          <div className="lp-split">
            <div>
              <p className="lp-eyebrow">Why hospitals choose IndHMS</p>
              <h2 id="why-heading">Clarity from the front desk to the billing counter</h2>
              <p className="lp-section-lede">
                Care and revenue teams work from the same encounter. That keeps queues moving, charts
                complete, and invoices aligned with what was ordered.
              </p>
              <div className="lp-outcome-list">
                {OUTCOMES.map((item) => (
                  <article key={item.title}>
                    <h3>{item.title}</h3>
                    <p>{item.copy}</p>
                  </article>
                ))}
              </div>
            </div>
            <figure className="lp-photo">
              <img
                src="/landing-hero-ops.jpg"
                alt="Calm hospital operations workspace with a clinical dashboard on screen"
                width={1600}
                height={900}
                loading="lazy"
                decoding="async"
              />
            </figure>
          </div>
        </section>

        <section className="lp-section" id="capabilities" data-reveal aria-labelledby="cap-heading">
          <p className="lp-eyebrow">Capabilities</p>
          <h2 id="cap-heading">Everything from front desk to exit in one suite</h2>
          <p className="lp-section-lede">
            Clinical and revenue teams share the same patient admission context — fewer handoff gaps,
            clearer audit trails, and less re-entry of the same facts.
          </p>
          <div className="lp-modules">
            {MODULES.map((m) => (
              <article key={m.id} className="lp-module">
                <h3>{m.title}</h3>
                <p>{m.copy}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="lp-section lp-journey" id="journey" data-reveal aria-labelledby="journey-heading">
          <div className="lp-journey-intro">
            <div>
              <p className="lp-eyebrow">Patient journey</p>
              <h2 id="journey-heading">A clear path from arrival to discharge</h2>
              <p className="lp-section-lede">
                Walk-ins still work without an appointment. Role-based navigation shows each staff member
                only the modules they need for their shift.
              </p>
            </div>
            <figure className="lp-photo lp-photo-sm">
              <img
                src="/landing-journey.jpg"
                alt="Illustrated hospital care pathway from reception through discharge"
                width={1200}
                height={900}
                loading="lazy"
                decoding="async"
              />
            </figure>
          </div>
          <ol className="lp-journey-track">
            {JOURNEY.map((step) => (
              <li key={step.title}>
                <strong>{step.title}</strong>
                <span>{step.detail}</span>
              </li>
            ))}
          </ol>
        </section>

        <section className="lp-section" id="roles" data-reveal aria-labelledby="roles-heading">
          <p className="lp-eyebrow">Teams</p>
          <h2 id="roles-heading">Role-aware workspaces, one hospital record</h2>
          <p className="lp-section-lede">
            Reception, nursing, doctors, lab, pharmacy, billing, and administrators collaborate on the same
            encounter — with permissions that match their job.
          </p>
          <div className="lp-roles">
            {ROLES.map((r) => (
              <div key={r.role} className="lp-role">
                <strong>{r.role}</strong>
                <span>{r.focus}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="lp-section lp-operations" id="operations" data-reveal aria-labelledby="ops-heading">
          <p className="lp-eyebrow">Operations</p>
          <h2 id="ops-heading">Built for day-two reality, not only day-one demos</h2>
          <p className="lp-section-lede">
            After go-live, hospitals need controllable catalogues, dependable staff access, and a path to
            grow across facilities — IndHMS is structured for that.
          </p>
          <div className="lp-ops-grid">
            {OPERATIONS.map((item) => (
              <article key={item.title} className="lp-ops-item">
                <h3>{item.title}</h3>
                <p>{item.copy}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="lp-section lp-security" id="security" data-reveal aria-labelledby="sec-heading">
          <p className="lp-eyebrow">Trust</p>
          <h2 id="sec-heading">Security suitable for hospital operations</h2>
          <p className="lp-section-lede">
            Access is credentialed, hospital-scoped, and auditable — so clinical and billing actions stay
            attributable to the right staff member.
          </p>
          <ul className="lp-security-list">
            <li>Staff sign-in with optional SSO and multi-factor authentication for administrators</li>
            <li>Per-hospital tenancy — users only see facilities they are assigned to</li>
            <li>Role-based module access across clinical and revenue desks</li>
            <li>Audit-friendly actions for invitations, clinical documents, and billing sync</li>
          </ul>
        </section>

        <section className="lp-section lp-contact" id="contact" data-reveal aria-labelledby="contact-heading">
          <p className="lp-eyebrow">Contact</p>
          <h2 id="contact-heading">Talk to Indian Software Services</h2>
          <p className="lp-section-lede">
            For hospital onboarding, demos, or support, reach us on WhatsApp, phone, or email. Staff with
            issued credentials can sign in anytime.
          </p>

          <div className="lp-contact-grid">
            <a className="lp-contact-item" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
              <span className="lp-contact-label">WhatsApp</span>
              <strong>{PHONE_DISPLAY}</strong>
              <span className="lp-contact-hint">Chat with our team on WhatsApp</span>
            </a>
            <a className="lp-contact-item" href={`tel:${PHONE_TEL}`}>
              <span className="lp-contact-label">Call</span>
              <strong>{PHONE_DISPLAY}</strong>
              <span className="lp-contact-hint">Same number for voice calls (India)</span>
            </a>
            <a className="lp-contact-item" href={MAILTO}>
              <span className="lp-contact-label">Email</span>
              <strong className="lp-contact-email">{EMAIL}</strong>
              <span className="lp-contact-hint">Hospital onboarding & product queries</span>
            </a>
          </div>

          <div className="lp-hero-cta lp-contact-cta">
            <a className="lp-btn lp-btn-primary lp-btn-lg" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
              Message on WhatsApp
            </a>
            <a className="lp-btn lp-btn-secondary lp-btn-lg" href={`tel:${PHONE_TEL}`}>
              Call {PHONE_DISPLAY}
            </a>
            <Link to="/login" className="lp-btn lp-btn-ghost lp-btn-lg">
              Staff sign in
            </Link>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-footer-brand">
          <img src="/logo-mark.png" alt="" width={40} height={40} />
          <div>
            <strong>IndHMS</strong>
            <span>Hospital Management Suite</span>
          </div>
        </div>
        <div className="lp-footer-meta">
          <p>
            Powered by{' '}
            <a href="https://indiansoftwareservices.com" rel="noopener noreferrer">
              Indian Software Services Pvt. Ltd.
            </a>
          </p>
          <p>
            WhatsApp / Call:{' '}
            <a href={`tel:${PHONE_TEL}`}>{PHONE_DISPLAY}</a>
          </p>
          <p>
            Email: <a href={MAILTO}>{EMAIL}</a>
          </p>
          <p className="lp-footer-copy">© {new Date().getFullYear()} Indian Software Services Pvt. Ltd.</p>
        </div>
        <nav className="lp-footer-nav" aria-label="Footer">
          <Link to="/login">Staff portal</Link>
          <a href="#capabilities">Capabilities</a>
          <a href="#contact">Contact</a>
          <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">
            WhatsApp
          </a>
        </nav>
      </footer>
    </div>
  );
}
