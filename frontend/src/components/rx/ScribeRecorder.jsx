import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, Loader2, Sparkles } from 'lucide-react';
import { api } from '../../api/client';
import { Modal } from './Modal';

const MAX_SECONDS = 360;
const SAMPLE_RATE = 16000;

function encodeWav(chunks, sampleRate) {
  const length = chunks.reduce((s, c) => s + c.length, 0);
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeStr = (o, s) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)));
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length * 2, true);
  let off = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i += 1) {
      const s = Math.max(-1, Math.min(1, c[i]));
      view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      off += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}

function downsample(input, from, to) {
  if (from === to) return new Float32Array(input);
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += input[j];
    out[i] = sum / Math.max(1, end - start);
  }
  return out;
}

export function ScribeRecorder({ encounterId, onClose, onApply, notify }) {
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState('idle'); // idle | recording | processing | done
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const ctxRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);

  const cleanup = () => {
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    ctxRef.current?.close().catch(() => {});
    streamRef.current = null;
    ctxRef.current = null;
  };
  useEffect(() => cleanup, []);

  const start = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      chunksRef.current = [];
      proc.onaudioprocess = (e) => {
        const data = e.inputBuffer.getChannelData(0);
        chunksRef.current.push(downsample(data, ctx.sampleRate, SAMPLE_RATE));
        let peak = 0;
        for (let i = 0; i < data.length; i += 64) peak = Math.max(peak, Math.abs(data[i]));
        setLevel(peak);
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      ctxRef.current = ctx;
      streamRef.current = stream;
      setSecs(0);
      setState('recording');
      timerRef.current = setInterval(() => {
        setSecs((s) => {
          if (s + 1 >= MAX_SECONDS) stop();
          return s + 1;
        });
      }, 1000);
    } catch (e) {
      setError(e.name === 'NotAllowedError' ? 'Microphone permission denied.' : e.message);
    }
  };

  const stop = async () => {
    if (!ctxRef.current) return;
    cleanup();
    setState('processing');
    const blob = encodeWav(chunksRef.current, SAMPLE_RATE);
    chunksRef.current = [];
    try {
      const fd = new FormData();
      fd.append('audio', blob, 'consult.wav');
      fd.append('encounter_id', encounterId);
      fd.append('consent', 'true');
      const r = await api('/api/ai/scribe', { method: 'POST', body: fd });
      setResult(r);
      setState('done');
    } catch (e) {
      setError(e.message);
      setState('idle');
    }
  };

  const s = result?.structured || {};
  const mmss = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;

  return (
    <Modal
      title="AI consultation scribe"
      subtitle="Records the conversation, transcribes (English / Hindi / Hinglish) and drafts the case sheet for your review."
      onClose={() => {
        cleanup();
        onClose();
      }}
      width={760}
      footer={
        state === 'done' ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setResult(null); setState('idle'); }}>
              Record again
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                onApply(s);
                notify?.success?.('Scribe draft applied', 'Review every field before signing.');
                onClose();
              }}
            >
              <Sparkles size={15} /> Apply to visit
            </button>
          </>
        ) : null
      }
    >
      {state === 'idle' && (
        <>
          <label className="rx-check rx-consent">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Patient (or attendant) has given verbal consent to record this consultation for documentation. Audio is not stored.
          </label>
          <button type="button" className="btn btn-primary rx-scribe-start" disabled={!consent} onClick={start}>
            <Mic size={16} /> Start recording
          </button>
          <p className="rx-muted">Maximum {MAX_SECONDS / 60} minutes. Speak naturally; mention findings and the plan aloud for best results.</p>
        </>
      )}
      {state === 'recording' && (
        <div className="rx-scribe-live">
          <div className="rx-scribe-dot" />
          <div className="rx-scribe-time">{mmss}</div>
          <div className="rx-scribe-meter"><span style={{ width: `${Math.min(100, level * 180)}%` }} /></div>
          <button type="button" className="btn btn-danger" onClick={stop}>
            <Square size={15} /> Stop & draft
          </button>
        </div>
      )}
      {state === 'processing' && (
        <div className="rx-scribe-live">
          <Loader2 className="rx-spin" size={22} /> Transcribing and structuring… (usually 10–40 s)
        </div>
      )}
      {error ? <div className="rx-alert rx-alert-major">{error}</div> : null}
      {state === 'done' && (
        <div className="rx-scribe-result">
          <div className="rx-grid-2">
            <div>
              <h4>Draft case sheet</h4>
              {s.complaints?.length ? <p><b>Complaints:</b> {s.complaints.join(', ')}</p> : null}
              {s.history_present_illness ? <p><b>HPI:</b> {s.history_present_illness}</p> : null}
              {s.diagnoses?.length ? <p><b>Diagnosis:</b> {s.diagnoses.map((d) => d.label).join(', ')}</p> : null}
              {s.medicines?.length ? (
                <p><b>Medicines:</b> {s.medicines.map((m) => [m.name, m.dose, m.frequency, m.duration_days && `${m.duration_days}d`].filter(Boolean).join(' ')).join('; ')}</p>
              ) : null}
              {s.investigations?.length ? <p><b>Investigations:</b> {s.investigations.join(', ')}</p> : null}
              {s.care_advice ? <p><b>Advice:</b> {s.care_advice}</p> : null}
              {s.follow_up_days ? <p><b>Follow-up:</b> {s.follow_up_days} days</p> : null}
            </div>
            <div>
              <h4>Transcript</h4>
              <div className="rx-transcript">{result.transcript}</div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
