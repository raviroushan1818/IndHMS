/**
 * Clinical AI assist (Gemini). Every output is a DRAFT for clinician review.
 * - Never send patient name / phone / UHID / ABHA: callers pass age, sex and clinical text only,
 *   and free text is scrubbed of known identifiers via `scrub()`.
 * - Every call is recorded in ai_usage_logs (hash of input, not the input).
 */
const crypto = require('crypto');
const config = require('../config');
const { pool } = require('../db');

const SAFETY_PREAMBLE = `You are a clinical documentation assistant inside an Indian hospital EMR (IndHMS).
Your output is a draft that a registered medical practitioner will review before use.
Rules: be conservative and evidence-based; prefer generic drug names available in India; follow Indian standard treatment guidelines (ICMR / NLEM) where applicable;
never invent patient history; if information is insufficient, say so in the relevant field; no markdown.`;

function aiEnabled() {
  return Boolean(config.gemini?.apiKey);
}

async function tenantAiEnabled(tenantId) {
  if (!aiEnabled()) return false;
  const r = await pool.query(`SELECT config FROM tenants WHERE id = $1`, [tenantId]);
  const cfg = r.rows[0]?.config || {};
  return cfg.ai_enabled !== false;
}

function scrub(text, identifiers = []) {
  let out = String(text || '');
  for (const id of identifiers.filter((x) => x && String(x).trim().length >= 3)) {
    const esc = String(id).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(esc, 'gi'), '[patient]');
  }
  // phone numbers, Aadhaar-like and ABHA-like numbers
  out = out.replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[id]').replace(/\b[6-9]\d{9}\b/g, '[phone]');
  return out;
}

async function logUsage({ tenantId, userId, feature, encounterId, input, status, error, latency }) {
  try {
    await pool.query(
      `INSERT INTO ai_usage_logs (tenant_id, user_id, feature, encounter_id, input_hash, status, error, latency_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        tenantId || null,
        userId || null,
        feature,
        encounterId || null,
        crypto.createHash('sha256').update(String(input || '')).digest('hex').slice(0, 64),
        status,
        error ? String(error).slice(0, 500) : null,
        latency || null,
      ]
    );
  } catch (e) {
    console.error('ai usage log failed:', e.message);
  }
}

function extractJson(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(t);
  } catch {
    const m = t.match(/[[{][\s\S]*[\]}]/);
    if (m) return JSON.parse(m[0]);
    throw new Error('AI returned an unreadable response. Please try again.');
  }
}

/**
 * @param {object} p
 * @param {string} p.prompt
 * @param {boolean} [p.json]
 * @param {{mime:string,data:Buffer}} [p.audio]
 */
async function generate({
  prompt,
  json = true,
  audio = null,
  file = null,
  preamble = SAFETY_PREAMBLE,
  temperature = 0.2,
  maxTokens = 2048,
  ctx = {},
}) {
  if (!aiEnabled()) {
    const err = new Error('AI is not configured on this server (GEMINI_API_KEY missing).');
    err.status = 503;
    throw err;
  }
  if (ctx.tenantId && !(await tenantAiEnabled(ctx.tenantId))) {
    const err = new Error('AI assist is turned off for this hospital (Settings → AI assist).');
    err.status = 403;
    throw err;
  }
  const model = config.gemini.model || 'gemini-flash-latest';
  const parts = [{ text: preamble ? `${preamble}\n\n${prompt}` : prompt }];
  if (audio?.data) parts.push({ inline_data: { mime_type: audio.mime, data: audio.data.toString('base64') } });
  if (file?.data) parts.push({ inline_data: { mime_type: file.mime, data: file.data.toString('base64') } });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.gemini.apiKey)}`;
  const started = Date.now();
  let status = 'OK';
  let errorMsg = null;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          ...(json ? { responseMimeType: 'application/json' } : {}),
        },
      }),
      signal: AbortSignal.timeout(audio || file ? 120000 : 45000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data?.error?.message || `AI service error (${res.status})`);
      err.status = res.status === 429 ? 429 : 502;
      throw err;
    }
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim() || '';
    if (!text) {
      const err = new Error('AI returned an empty draft. Please try again.');
      err.status = 502;
      throw err;
    }
    return json ? extractJson(text) : text;
  } catch (e) {
    status = 'ERROR';
    errorMsg = e.message;
    if (e.name === 'TimeoutError') {
      const err = new Error('AI request timed out. Please try again.');
      err.status = 504;
      throw err;
    }
    if (!e.status) e.status = 502;
    throw e;
  } finally {
    logUsage({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      feature: ctx.feature || 'generic',
      encounterId: ctx.encounterId,
      input: prompt,
      status,
      error: errorMsg,
      latency: Date.now() - started,
    });
  }
}

module.exports = { aiEnabled, tenantAiEnabled, scrub, generate };
