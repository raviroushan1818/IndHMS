import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Languages } from 'lucide-react';
import { DICTATION_LANGS, appendText, getDictationLang, setDictationLang, useDictation } from './useDictation';
import './voice.css';

/**
 * Floating "dictate into the focused field" control, available on every clinical screen.
 * Works with any text input / textarea (including React-controlled ones). Shortcut: Ctrl+Shift+M.
 */

function isTextField(el) {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return !el.readOnly && !el.disabled;
  if (el.tagName === 'INPUT') {
    const t = (el.type || 'text').toLowerCase();
    return ['text', 'search', ''].includes(t) && !el.readOnly && !el.disabled;
  }
  return false;
}

function setNativeValue(el, value) {
  const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function GlobalDictation() {
  const targetRef = useRef(null);
  const [targetLabel, setTargetLabel] = useState('');
  const [lang, setLang] = useState(getDictationLang());
  const [menu, setMenu] = useState(false);

  const onFinal = useCallback((text) => {
    const el = targetRef.current;
    if (!el || !document.body.contains(el)) return;
    setNativeValue(el, appendText(el.value, text));
  }, []);

  const { listening, interim, error, start, stop, supported } = useDictation({ onFinal, lang });

  useEffect(() => {
    const onFocus = (e) => {
      if (isTextField(e.target) && !e.target.closest('.voice-field')) {
        targetRef.current = e.target;
        const label =
          e.target.getAttribute('aria-label') ||
          e.target.placeholder ||
          e.target.closest('label')?.innerText?.split('\n')[0] ||
          e.target.closest('section')?.querySelector('h3')?.innerText ||
          'field';
        setTargetLabel(label.slice(0, 40));
      }
    };
    document.addEventListener('focusin', onFocus);
    return () => document.removeEventListener('focusin', onFocus);
  }, []);

  const toggle = useCallback(() => {
    if (listening) {
      stop();
      return;
    }
    if (!targetRef.current || !document.body.contains(targetRef.current)) {
      const active = document.activeElement;
      if (isTextField(active)) targetRef.current = active;
    }
    if (!targetRef.current) {
      setTargetLabel('');
      return;
    }
    targetRef.current.focus();
    start();
  }, [listening, start, stop]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  if (!supported) return null;

  return (
    <div className={`global-dictation${listening ? ' active' : ''}`}>
      {listening || menu || error ? (
        <div className="global-dictation-card">
          {menu ? (
            <div className="global-dictation-langs">
              {DICTATION_LANGS.map((l) => (
                <button
                  key={l.code}
                  type="button"
                  className={l.code === lang ? 'active' : ''}
                  onClick={() => {
                    setLang(l.code);
                    setDictationLang(l.code);
                    setMenu(false);
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="global-dictation-title">
                {listening ? `Listening → ${targetLabel || 'field'}` : 'Voice typing'}
              </div>
              {interim ? <div className="global-dictation-interim">{interim}</div> : null}
              {error ? <div className="mic-error">{error}</div> : null}
              {listening ? (
                <div className="global-dictation-hint">Say “full stop”, “comma”, “new line”. Ctrl+Shift+M to stop.</div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <button type="button" className="global-dictation-lang" title="Dictation language" onClick={() => setMenu((m) => !m)}>
        <Languages size={15} />
        <span>{lang.split('-')[0].toUpperCase()}</span>
      </button>
      <button
        type="button"
        className="global-dictation-btn"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        title={listening ? 'Stop voice typing (Ctrl+Shift+M)' : 'Click a text box, then press to dictate (Ctrl+Shift+M)'}
      >
        {listening ? <MicOff size={20} /> : <Mic size={20} />}
      </button>
    </div>
  );
}
