import React, { useEffect, useRef, useState } from 'react';
import { X, Camera } from 'lucide-react';

/**
 * Camera barcode / QR scanner (EAN-13, UPC, Code-128, Code-39, GS1 DataMatrix, QR …).
 * ZXing is loaded on demand so it never weighs down the normal page load.
 */
export function CameraScanner({ open, onClose, onCode, title = 'Scan barcode' }) {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Starting camera…');

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setError('');
    setStatus('Starting camera…');

    (async () => {
      try {
        const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (cancelled) return;
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.ITF,
          BarcodeFormat.DATA_MATRIX,
          BarcodeFormat.QR_CODE,
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false },
          videoRef.current,
          (result) => {
            if (!result || cancelled) return;
            cancelled = true;
            controlsRef.current?.stop();
            if (navigator.vibrate) navigator.vibrate(60);
            onCodeRef.current(cleanCode(result.getText()), result.getText());
          }
        );
        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setStatus('Hold the barcode inside the frame');
      } catch (e) {
        if (cancelled) return;
        setError(
          e?.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in the browser, or use a USB scanner / type the code.'
            : 'No camera available on this device. Use a USB barcode scanner or type the code.'
        );
      }
    })();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="st-modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onMouseDown={onClose}>
      <div className="st-modal st-scanner" onMouseDown={(e) => e.stopPropagation()}>
        <div className="st-modal-head">
          <h3>
            <Camera size={18} /> {title}
          </h3>
          <button type="button" className="st-icon-btn" onClick={onClose} aria-label="Close scanner">
            <X size={18} />
          </button>
        </div>
        {error ? (
          <div className="st-alert danger">{error}</div>
        ) : (
          <>
            <div className="st-scanner-view">
              <video ref={videoRef} muted playsInline />
              <div className="st-scanner-frame" aria-hidden="true" />
            </div>
            <p className="st-muted st-center">{status}</p>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * GS1 DataMatrix on medicine packs carries (01)GTIN(17)expiry(10)batch.
 * We keep the GTIN as the item barcode; plain codes pass through unchanged.
 */
export function cleanCode(raw) {
  const s = String(raw || '').replace(/[\u001d]/g, '|').trim();
  const gtin = s.match(/^\(?01\)?(\d{14})/);
  if (gtin) return gtin[1].replace(/^0+(?=\d{13}$)/, '');
  return s;
}

/** Parse batch / expiry from a GS1 string when present (used to prefill GRN lines). */
export function parseGs1(raw) {
  const s = String(raw || '').replace(/[\u001d]/g, '|');
  const out = {};
  const exp = s.match(/\(?17\)?(\d{2})(\d{2})(\d{2})/);
  if (exp) {
    const y = 2000 + Number(exp[1]);
    const m = Number(exp[2]);
    let d = Number(exp[3]);
    if (d === 0) d = new Date(Date.UTC(y, m, 0)).getUTCDate();
    out.expiry_date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const batch = s.match(/\(?10\)?([^|()]{1,20})/);
  if (batch) out.batch_no = batch[1];
  return out;
}
