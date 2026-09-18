import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import { api } from '../../api/client';
import { parseAbhaQr, profileFromQr } from './abhaQr';
import { AbhaCreateForm, AbhaVerifyForm } from './AbhaM1Panel';
import './visit.css';
import './frontDesk.css';

export function AbhaScanModal({ open, busy, onClose, onProfile, notify, startTab = 'scan' }) {
  const [tab, setTab] = useState(startTab);
  const [cameraError, setCameraError] = useState('');
  const [hint, setHint] = useState('Point the camera at the ABHA QR');
  const [token, setToken] = useState('');
  const [showQrUrl, setShowQrUrl] = useState('');
  const [showHint, setShowHint] = useState('');
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(0);
  const handledRef = useRef(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const applyDecoded = useCallback(
    async (raw) => {
      if (handledRef.current || busy) return;
      const parsed = parseAbhaQr(raw);
      if (parsed.kind === 'empty') return;
      handledRef.current = true;
      stopCamera();
      const local = profileFromQr(parsed);
      const hasLocal = Boolean(local.full_name || local.abha_id || local.abha_number);
      if (hasLocal) {
        onProfile(local);
        return;
      }
      try {
        const profile = await api('/api/abdm/share', {
          method: 'POST',
          body: JSON.stringify({
            qr_payload: parsed.raw || raw,
            share_token: parsed.share_token || undefined,
            abha_id: local.abha_id || undefined,
          }),
        });
        onProfile({
          full_name: profile.full_name || '',
          gender: profile.gender || 'Male',
          date_of_birth: profile.date_of_birth || '',
          phone_number: profile.phone_number || '',
          abha_id: profile.abha_id || '',
          abha_number: profile.abha_number || '',
        });
      } catch (err) {
        handledRef.current = false;
        const msg = err.data?.message || err.message || 'Could not read this ABHA QR.';
        notify.warning('ABHA scan', msg);
        setHint(msg);
      }
    },
    [busy, notify, onProfile, stopCamera]
  );

  const tick = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) {
      rafRef.current = requestAnimationFrame(tick);
      return;
    }
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w && h) {
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, w, h);
      const image = ctx.getImageData(0, 0, w, h);
      const code = jsQR(image.data, w, h, { inversionAttempts: 'dontInvert' });
      if (code?.data) {
        setHint('QR read — filling patient details…');
        applyDecoded(code.data);
        return;
      }
    }
    rafRef.current = requestAnimationFrame(tick);
  }, [applyDecoded]);

  useEffect(() => {
    if (open) setTab(startTab);
  }, [open, startTab]);

  useEffect(() => {
    if (!open || tab !== 'scan') {
      stopCamera();
      return undefined;
    }
    handledRef.current = false;
    setCameraError('');
    setHint('Point the camera at the ABHA QR');
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        rafRef.current = requestAnimationFrame(tick);
      })
      .catch((err) => {
        setCameraError(
          err?.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access, or upload a QR image.'
            : 'Camera is not available on this device. Upload a QR image or paste the token.'
        );
      });
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, tab, stopCamera, tick]);

  useEffect(() => {
    if (!open || tab !== 'show') {
      setShowQrUrl('');
      return undefined;
    }
    let alive = true;
    api('/api/abdm/link')
      .then(async (d) => {
        const payload = d.patient_scan_payload || '{}';
        const url = await QRCode.toDataURL(payload, {
          width: 280,
          margin: 1,
          color: { dark: '#0b1520', light: '#ffffff' },
        });
        if (!alive) return;
        setShowQrUrl(url);
        setShowHint(
          d.link?.hip_id
            ? 'Ask the patient to open the ABHA app scanner and point it at this code.'
            : 'Save HIP ID under Settings → ABDM / ABHA so this QR identifies your facility. Patient can still scan it after HIP registration on NHA.'
        );
      })
      .catch(() => {
        if (alive) setShowHint('Could not load hospital ABDM settings.');
      });
    return () => {
      alive = false;
    };
  }, [open, tab]);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const img = new Image();
    const src = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(image.data, canvas.width, canvas.height);
      URL.revokeObjectURL(src);
      if (code?.data) applyDecoded(code.data);
      else notify.warning('ABHA scan', 'No QR code found in that image.');
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      notify.warning('ABHA scan', 'Could not read that image.');
    };
    img.src = src;
  };

  const submitPaste = (e) => {
    e.preventDefault();
    if (!token.trim()) {
      notify.info('ABHA QR', 'Scan the QR, upload an image, or paste the token first.');
      return;
    }
    applyDecoded(token.trim());
  };

  if (!open) return null;

  return createPortal(
    <div
      className="referral-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="abha-scan-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="referral-modal abha-scan-modal">
        <div className="referral-modal-header">
          <div>
            <h3 id="abha-scan-title">ABHA</h3>
            <p>Create a new ABHA, verify an existing one, scan a QR, or show your hospital QR.</p>
          </div>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>

        <div className="front-desk-mode-tabs abha-modal-tabs">
          <button type="button" className={tab === 'scan' ? 'active' : ''} onClick={() => setTab('scan')}>
            Scan QR
          </button>
          <button type="button" className={tab === 'create' ? 'active' : ''} onClick={() => setTab('create')}>
            Create ABHA
          </button>
          <button type="button" className={tab === 'verify' ? 'active' : ''} onClick={() => setTab('verify')}>
            Verify ABHA
          </button>
          <button type="button" className={tab === 'show' ? 'active' : ''} onClick={() => setTab('show')}>
            Show QR
          </button>
        </div>

        {tab === 'scan' && (
          <form onSubmit={submitPaste}>
            <div className="referral-modal-body">
              <div className="abha-camera-wrap">
                <video ref={videoRef} className="abha-camera" playsInline muted autoPlay />
                <canvas ref={canvasRef} hidden />
                {cameraError ? <p className="front-desk-hint">{cameraError}</p> : <p className="front-desk-hint">{hint}</p>}
              </div>
              <div className="form-group">
                <label htmlFor="abha-qr-file">Or upload QR image</label>
                <input id="abha-qr-file" type="file" accept="image/*" capture="environment" onChange={onFile} disabled={busy} />
              </div>
              <div className="form-group">
                <label htmlFor="abha-share-token">Or paste QR text / share token</label>
                <textarea
                  id="abha-share-token"
                  className="form-input"
                  rows={3}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="ABHA address, card JSON, or share token"
                  disabled={busy}
                />
              </div>
            </div>
            <div className="referral-modal-footer">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
                Register without QR
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Fetching…' : 'Use pasted value'}
              </button>
            </div>
          </form>
        )}

        {tab === 'create' && (
          <AbhaCreateForm open={open} onProfile={onProfile} notify={notify} onClose={onClose} />
        )}

        {tab === 'verify' && (
          <AbhaVerifyForm open={open} onProfile={onProfile} notify={notify} onClose={onClose} />
        )}

        {tab === 'show' && (
          <div className="referral-modal-body abha-show-qr">
            {showQrUrl ? (
              <img src={showQrUrl} alt="Hospital ABHA share QR for the patient to scan in the ABHA app" width={280} height={280} />
            ) : (
              <p className="front-desk-hint">Preparing hospital QR…</p>
            )}
            <p className="front-desk-hint">{showHint}</p>
            <div className="referral-modal-footer" style={{ border: 0, padding: '8px 0 0' }}>
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
