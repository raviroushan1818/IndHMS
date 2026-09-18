const config = require('../config');

/**
 * Draft lab remarks from structured results via Gemini.
 * Returns editable text — never auto-publishes without clinician review.
 */
async function generateLabRemarks({
  testName,
  testCode,
  patientName,
  gender,
  components = [],
  freeText = '',
  existingRemarks = '',
}) {
  const apiKey = config.gemini?.apiKey;
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add it to .env to enable AI remarks.'
    );
    err.status = 503;
    throw err;
  }

  const model = config.gemini.model || 'gemini-flash-latest';
  const lines = (components || [])
    .filter((c) => String(c.value ?? '').trim() !== '')
    .map((c) => {
      const ref =
        c.ref_note ||
        (c.ref_low != null && c.ref_high != null ? `${c.ref_low}-${c.ref_high}` : '');
      const flag = c.flag ? ` [${c.flag}]` : '';
      return `- ${c.name || c.code}: ${c.value}${c.unit ? ` ${c.unit}` : ''}${
        ref ? ` (ref ${ref})` : ''
      }${flag}`;
    })
    .join('\n');

  const prompt = `You write short, clear remarks for a hospital lab report in India.
Audience: doctors reading the PDF. Tone: calm, plain English (or simple medical English).

Output rules:
- Write 2–4 complete sentences only.
- Do not use markdown, bullets, symbols like ^, or shorthand codes alone.
- Spell out findings in words. Example: "Eosinophils are low at 18% (reference 1–6%)." is wrong if 18 is high — use the flag correctly: H = high, L = low, N = within reference.
- Mention only values that are High (H) or Low (L). If all are Normal (N), say results are within reference ranges.
- Do not diagnose disease, suggest drugs, or invent patient history.
- End with a short line that clinical correlation is advised.
- Do not copy raw table rows; paraphrase into readable remarks.

Test name: ${testName || testCode || 'Laboratory test'}
Test code: ${testCode || '—'}
Patient: ${patientName || '—'} (${gender || 'sex not recorded'})
Entered results:
${lines || (freeText ? `- Narrative result: ${freeText}` : '- No component values entered yet')}
${existingRemarks ? `Staff notes to incorporate if useful: ${existingRemarks}` : ''}
`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 400,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      `Gemini API error (${res.status})`;
    const err = new Error(msg);
    err.status = res.status >= 400 && res.status < 600 ? res.status : 502;
    throw err;
  }

  const text =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('')?.trim() ||
    '';
  if (!text) {
    const err = new Error('Gemini returned an empty remarks draft.');
    err.status = 502;
    throw err;
  }
  return text;
}

module.exports = { generateLabRemarks };
