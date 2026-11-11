import React, { useCallback, useRef, useState } from 'react';
import { ScanLine, Camera } from 'lucide-react';
import { CameraScanner, cleanCode } from './CameraScanner';

/**
 * Barcode entry: works with USB/Bluetooth scanners (they type the code + Enter),
 * typed item codes, or the device camera.
 */
export function ScanField({ onCode, placeholder = 'Scan barcode or type item code, then Enter', autoFocus = false, disabled = false }) {
  const [value, setValue] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const inputRef = useRef(null);

  const submit = (e) => {
    e.preventDefault();
    const code = value.trim();
    if (!code) return;
    setValue('');
    onCode(cleanCode(code), code);
    inputRef.current?.focus();
  };

  const onCameraCode = useCallback(
    (code, raw) => {
      setCameraOpen(false);
      onCode(code, raw);
    },
    [onCode]
  );

  return (
    <>
      <form className="st-scan" onSubmit={submit}>
        <ScanLine size={16} className="st-scan-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          className="st-input st-scan-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          autoFocus={autoFocus}
          disabled={disabled}
          aria-label="Scan barcode"
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className="st-btn st-btn-ghost"
          onClick={() => setCameraOpen(true)}
          disabled={disabled}
          title="Scan with camera"
        >
          <Camera size={16} /> <span className="st-hide-sm">Camera</span>
        </button>
      </form>
      <CameraScanner open={cameraOpen} onClose={() => setCameraOpen(false)} onCode={onCameraCode} />
    </>
  );
}
