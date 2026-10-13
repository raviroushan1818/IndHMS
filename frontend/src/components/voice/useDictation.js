import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Browser speech-to-text (Web Speech API — Chrome / Edge / Safari).
 * Supports Indian English and Hindi, live interim text and spoken punctuation.
 */

export const DICTATION_LANGS = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'bn-IN', label: 'বাংলা' },
  { code: 'mr-IN', label: 'मराठी' },
  { code: 'ta-IN', label: 'தமிழ்' },
  { code: 'te-IN', label: 'తెలుగు' },
  { code: 'gu-IN', label: 'ગુજરાતી' },
  { code: 'kn-IN', label: 'ಕನ್ನಡ' },
];

const LANG_KEY = 'indhms_dictation_lang';

export function getDictationLang() {
  try {
    return localStorage.getItem(LANG_KEY) || 'en-IN';
  } catch {
    return 'en-IN';
  }
}

export function setDictationLang(code) {
  try {
    localStorage.setItem(LANG_KEY, code);
  } catch {
    /* ignore */
  }
}

export function speechSupported() {
  return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

const SPOKEN = [
  [/\s*\b(full stop|period)\b/gi, '.'],
  [/\s*\bcomma\b/gi, ','],
  [/\s*\bquestion mark\b/gi, '?'],
  [/\s*\bcolon\b/gi, ':'],
  [/\s*\b(new line|next line)\b\s*/gi, '\n'],
  [/\s*\bnew paragraph\b\s*/gi, '\n\n'],
  [/\bslash\b/gi, '/'],
  [/\bdegree(s)? (fahrenheit|f)\b/gi, '°F'],
  [/\bdegree(s)? (celsius|c)\b/gi, '°C'],
];

export function cleanTranscript(text) {
  let t = String(text || '');
  for (const [re, rep] of SPOKEN) t = t.replace(re, rep);
  return t.replace(/[ \t]+/g, ' ').replace(/ ([.,?:])/g, '$1');
}

/** Append spoken text to an existing value with sensible spacing / capitalisation. */
export function appendText(current, addition) {
  const add = cleanTranscript(addition).trim();
  if (!add) return current || '';
  const base = current || '';
  if (!base.trim()) return add.charAt(0).toUpperCase() + add.slice(1);
  const endsSentence = /[.?!\n]\s*$/.test(base);
  const sep = /[\s\n]$/.test(base) ? '' : ' ';
  return base + sep + (endsSentence ? add.charAt(0).toUpperCase() + add.slice(1) : add);
}

export function useDictation({ onFinal, lang } = {}) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const recRef = useRef(null);
  const onFinalRef = useRef(onFinal);
  const wantRef = useRef(false);

  useEffect(() => {
    onFinalRef.current = onFinal;
  }, [onFinal]);

  const stop = useCallback(() => {
    wantRef.current = false;
    try {
      recRef.current?.stop();
    } catch {
      /* ignore */
    }
    setListening(false);
    setInterim('');
  }, []);

  const start = useCallback(() => {
    if (!speechSupported()) {
      setError('Voice typing needs Chrome or Edge.');
      return;
    }
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new Ctor();
    rec.lang = lang || getDictationLang();
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        const r = e.results[i];
        if (r.isFinal) onFinalRef.current?.(r[0].transcript);
        else live += r[0].transcript;
      }
      setInterim(live);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      setError(
        e.error === 'not-allowed'
          ? 'Microphone permission was denied. Allow the mic in the browser address bar.'
          : `Voice typing error: ${e.error}`
      );
      wantRef.current = false;
      setListening(false);
    };
    rec.onend = () => {
      // Chrome stops after silence — keep listening until the user turns it off.
      if (wantRef.current) {
        try {
          rec.start();
          return;
        } catch {
          /* fall through */
        }
      }
      setListening(false);
      setInterim('');
    };
    recRef.current = rec;
    wantRef.current = true;
    setError('');
    try {
      rec.start();
      setListening(true);
    } catch (err) {
      setError(err.message);
    }
  }, [lang]);

  const toggle = useCallback(() => (listening ? stop() : start()), [listening, start, stop]);

  useEffect(() => () => stop(), [stop]);

  return { listening, interim, error, start, stop, toggle, supported: speechSupported() };
}
