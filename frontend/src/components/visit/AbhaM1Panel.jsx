import React, { useEffect, useState } from 'react';
import { api } from '../../api/client';

const ENROL_CONSENT =
  'I, hereby declare that I am voluntarily sharing my Aadhaar number and demographic information issued by UIDAI, with National Health Authority (NHA) for the sole purpose of creation of ABHA number. I understand that my ABHA number can be used and shared for purposes as may be notified by ABDM from time to time including provision of healthcare services. Further, I am aware that my personal identifiable information (Name, Address, Age, Date of Birth, Gender and Photograph) may be made available to the entities working in the National Digital Health Ecosystem (NDHE) which inter alia includes stakeholders and entities such as healthcare professionals (e.g. doctors), facilities (e.g. hospitals, laboratories) and other service providers etc. which are registered with or connected to the Ayushman Bharat Digital Mission (ABDM) and these entities may use my personal identifiable information for the purpose of providing healthcare or any other services.';

function apiMessage(err, fallback) {
  return err?.data?.message || err?.message || fallback;
}

function digits(value, len) {
  return String(value || '')
    .replace(/\D/g, '')
    .slice(0, len);
}

export function AbhaCreateForm({ open, onProfile, notify, onClose }) {
  const [consent, setConsent] = useState(false);
  const [aadhaar, setAadhaar] = useState('');
  const [mobile, setMobile] = useState('');
  const [otp, setOtp] = useState('');
  const [txnId, setTxnId] = useState('');
  const [masked, setMasked] = useState('');
  const [otpHint, setOtpHint] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) return undefined;
    setConsent(false);
    setAadhaar('');
    setMobile('');
    setOtp('');
    setTxnId('');
    setMasked('');
    setOtpHint('');
    return undefined;
  }, [open]);

  const sendOtp = async (e) => {
    e.preventDefault();
    if (!consent) {
      notify.warning(
        'Consent required',
        'The patient must agree to ABDM enrolment before Aadhaar OTP is sent.'
      );
      return;
    }
    setBusy(true);
    try {
      const data = await api('/api/abdm/m1/enrol/otp', {
        method: 'POST',
        body: JSON.stringify({ aadhaar, consent: true }),
      });
      const last4 = digits(aadhaar, 12).slice(-4);
      setMasked(last4 ? `XXXX-XXXX-${last4}` : '');
      setAadhaar('');
      setTxnId(data.txn_id);
      setOtpHint(data.message || 'OTP sent to the Aadhaar-linked mobile.');
      notify.success('OTP sent', data.message || 'Enter the OTP from the patient’s Aadhaar mobile.');
    } catch (err) {
      notify.warning('Could not send OTP', apiMessage(err, 'Check ABDM settings and the Aadhaar number.'));
    } finally {
      setBusy(false);
    }
  };

  const createAbha = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const profile = await api('/api/abdm/m1/enrol/verify', {
        method: 'POST',
        body: JSON.stringify({ txn_id: txnId, otp, mobile }),
      });
      onProfile(profile);
    } catch (err) {
      notify.warning('Could not create ABHA', apiMessage(err, 'Check the OTP and try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (!txnId) {
    return (
      <form onSubmit={sendOtp}>
        <div className="referral-modal-body">
          <p className="front-desk-hint">
            Aadhaar is used only to request OTP from NHA. It is not stored in IndHMS.
          </p>
          <div className="abha-consent">{ENROL_CONSENT}</div>
          <label className="abha-consent-row">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              disabled={busy}
            />
            <span>Patient has read and agrees to this ABDM enrolment consent.</span>
          </label>
          <div className="form-group">
            <label htmlFor="abha-enrol-aadhaar">Aadhaar number</label>
            <input
              id="abha-enrol-aadhaar"
              className="form-input"
              inputMode="numeric"
              autoComplete="off"
              value={aadhaar}
              onChange={(e) => setAadhaar(digits(e.target.value, 12))}
              placeholder="12-digit Aadhaar"
              disabled={busy}
            />
          </div>
          <div className="form-group">
            <label htmlFor="abha-enrol-mobile">Mobile to link with ABHA</label>
            <input
              id="abha-enrol-mobile"
              className="form-input"
              inputMode="numeric"
              autoComplete="off"
              value={mobile}
              onChange={(e) => setMobile(digits(e.target.value, 10))}
              placeholder="10-digit mobile"
              disabled={busy}
            />
          </div>
        </div>
        <div className="referral-modal-footer">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || !consent}>
            {busy ? 'Sending OTP…' : 'Send Aadhaar OTP'}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={createAbha}>
      <div className="referral-modal-body">
        <p className="front-desk-hint">
          {otpHint} {masked ? `Aadhaar ${masked} was used for this request and is no longer kept on this screen.` : ''}
        </p>
        <div className="form-group">
          <label htmlFor="abha-enrol-mobile-confirm">Mobile to link with ABHA</label>
          <input
            id="abha-enrol-mobile-confirm"
            className="form-input"
            inputMode="numeric"
            autoComplete="off"
            value={mobile}
            onChange={(e) => setMobile(digits(e.target.value, 10))}
            placeholder="10-digit mobile"
            disabled={busy}
            required
          />
        </div>
        <div className="form-group">
          <label htmlFor="abha-enrol-otp">OTP</label>
          <input
            id="abha-enrol-otp"
            className="form-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={otp}
            onChange={(e) => setOtp(digits(e.target.value, 6))}
            placeholder="6-digit OTP"
            disabled={busy}
            required
          />
        </div>
      </div>
      <div className="referral-modal-footer">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => {
            setTxnId('');
            setOtp('');
            setMasked('');
          }}
        >
          Start over
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || otp.length < 4}>
          {busy ? 'Creating…' : 'Create ABHA'}
        </button>
      </div>
    </form>
  );
}

export function AbhaVerifyForm({ open, onProfile, notify, onClose }) {
  const [hint, setHint] = useState('abha-address');
  const [loginId, setLoginId] = useState('');
  const [consent, setConsent] = useState(false);
  const [otp, setOtp] = useState('');
  const [txnId, setTxnId] = useState('');
  const [otpHint, setOtpHint] = useState('');
  const [usedHint, setUsedHint] = useState('abha-address');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) return undefined;
    setHint('abha-address');
    setLoginId('');
    setConsent(false);
    setOtp('');
    setTxnId('');
    setOtpHint('');
    setUsedHint('abha-address');
    return undefined;
  }, [open]);

  const sendOtp = async (e) => {
    e.preventDefault();
    if (hint === 'aadhaar' && !consent) {
      notify.warning('Consent required', 'The patient must agree before Aadhaar is used to verify ABHA.');
      return;
    }
    setBusy(true);
    try {
      const data = await api('/api/abdm/m1/verify/otp', {
        method: 'POST',
        body: JSON.stringify({
          hint,
          login_id: loginId,
          consent: hint === 'aadhaar' ? consent : true,
        }),
      });
      if (hint === 'aadhaar') setLoginId('');
      setTxnId(data.txn_id);
      setUsedHint(data.hint || hint);
      setOtpHint(data.message || 'OTP sent.');
      notify.success('OTP sent', data.message || 'Enter the OTP to verify ABHA.');
    } catch (err) {
      notify.warning('Could not send OTP', apiMessage(err, 'Check the identifier and ABDM settings.'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const profile = await api('/api/abdm/m1/verify/confirm', {
        method: 'POST',
        body: JSON.stringify({ txn_id: txnId, otp, hint: usedHint }),
      });
      onProfile(profile);
    } catch (err) {
      notify.warning('Could not verify ABHA', apiMessage(err, 'Check the OTP and try again.'));
    } finally {
      setBusy(false);
    }
  };

  if (!txnId) {
    return (
      <form onSubmit={sendOtp}>
        <div className="referral-modal-body">
          <p className="front-desk-hint">Verify an existing ABHA and fill the registration form.</p>
          <div className="form-group">
            <label htmlFor="abha-verify-hint">Verify using</label>
            <select
              id="abha-verify-hint"
              className="form-select"
              value={hint}
              onChange={(e) => setHint(e.target.value)}
              disabled={busy}
            >
              <option value="abha-address">ABHA address</option>
              <option value="abha-number">ABHA number</option>
              <option value="mobile">Mobile</option>
              <option value="aadhaar">Aadhaar</option>
            </select>
          </div>
          {hint === 'aadhaar' && (
            <label className="abha-consent-row">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                disabled={busy}
              />
              <span>
                Patient consents to verify existing ABHA using Aadhaar OTP. Aadhaar is not stored in
                IndHMS.
              </span>
            </label>
          )}
          <div className="form-group">
            <label htmlFor="abha-verify-id">
              {hint === 'abha-address'
                ? 'ABHA address'
                : hint === 'abha-number'
                  ? 'ABHA number'
                  : hint === 'mobile'
                    ? 'Mobile number'
                    : 'Aadhaar number'}
            </label>
            <input
              id="abha-verify-id"
              className="form-input"
              autoComplete="off"
              inputMode={hint === 'abha-address' ? 'text' : 'numeric'}
              value={loginId}
              onChange={(e) =>
                setLoginId(
                  hint === 'abha-address'
                    ? e.target.value
                    : digits(e.target.value, hint === 'aadhaar' ? 12 : hint === 'abha-number' ? 14 : 10)
                )
              }
              placeholder={
                hint === 'abha-address'
                  ? 'name@abdm'
                  : hint === 'abha-number'
                    ? '14-digit ABHA number'
                    : hint === 'mobile'
                      ? '10-digit mobile'
                      : '12-digit Aadhaar'
              }
              disabled={busy}
            />
          </div>
        </div>
        <div className="referral-modal-footer">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy || (hint === 'aadhaar' && !consent)}>
            {busy ? 'Sending OTP…' : 'Send OTP'}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={confirm}>
      <div className="referral-modal-body">
        <p className="front-desk-hint">{otpHint}</p>
        <div className="form-group">
          <label htmlFor="abha-verify-otp">OTP</label>
          <input
            id="abha-verify-otp"
            className="form-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={otp}
            onChange={(e) => setOtp(digits(e.target.value, 6))}
            placeholder="6-digit OTP"
            disabled={busy}
            required
          />
        </div>
      </div>
      <div className="referral-modal-footer">
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => {
            setTxnId('');
            setOtp('');
          }}
        >
          Start over
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || otp.length < 4}>
          {busy ? 'Verifying…' : 'Verify ABHA'}
        </button>
      </div>
    </form>
  );
}
