import React from 'react';
import { Mic, MicOff } from 'lucide-react';
import { appendText, useDictation } from './useDictation';
import './voice.css';

/** Mic toggle that appends dictated text through onChange(nextValue). */
export function MicButton({ value, onChange, title = 'Voice typing', size = 16, className = '' }) {
  const valueRef = React.useRef(value);
  valueRef.current = value;
  const { listening, toggle, supported, error, interim } = useDictation({
    onFinal: (t) => onChange(appendText(valueRef.current, t)),
  });
  if (!supported) return null;
  return (
    <span className={`mic-wrap ${className}`}>
      <button
        type="button"
        className={`mic-btn${listening ? ' listening' : ''}`}
        onClick={toggle}
        title={listening ? 'Stop voice typing' : title}
        aria-pressed={listening}
      >
        {listening ? <MicOff size={size} /> : <Mic size={size} />}
      </button>
      {listening && interim ? <span className="mic-interim">{interim}</span> : null}
      {error ? <span className="mic-error">{error}</span> : null}
    </span>
  );
}

/** Textarea with a built-in mic in the corner. */
export function VoiceTextarea({ value, onChange, className = 'form-textarea', rows = 3, ...rest }) {
  return (
    <div className="voice-field">
      <textarea className={className} rows={rows} value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest} />
      <MicButton value={value || ''} onChange={onChange} className="voice-field-mic" />
    </div>
  );
}

/** Single-line input with a mic. */
export function VoiceInput({ value, onChange, className = 'form-input', ...rest }) {
  return (
    <div className="voice-field voice-field-inline">
      <input className={className} value={value || ''} onChange={(e) => onChange(e.target.value)} {...rest} />
      <MicButton value={value || ''} onChange={onChange} className="voice-field-mic" size={14} />
    </div>
  );
}
