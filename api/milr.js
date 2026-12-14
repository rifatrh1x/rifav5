// Milr fast brain — Vercel serverless function (POST /api/milr).
//
// If the GEMINI_API_KEY environment variable is set in the Vercel project,
// Milr answers fast through Google Gemini (free tier) and streams the reply
// back as Server-Sent Events:  data: {"delta":"..."}  ...  data: [DONE]
// If no key is set, returns 501 {"error":"no_key"} and the client silently
// falls back to the free Pollinations brain. The key is read only from the
// environment, never logged and never returned to the client.
//
// Rifat: paste the key in Vercel Rifav project > Settings > Environment
// Variables as GEMINI_API_KEY, then redeploy. Never put it in code or chat.

const MODELS = ['gemini-3.8-flash', 'gemini-2.5-flash'];
const MAX_MESSAGES = 24;
const MAX_MESSAGE_CHARS = 16000; // system prompt (knowledge+accuracy) is ~9.8k chars
const MAX_TOTAL_CHARS = 45000;

function sendJson(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 200000) reject(new Error('body-too-large'));
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function validateMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) return null;
  let total = 0;
  const messages = [];
  for (const m of input) {
    if (!m || typeof m !== 'object') return null;
    const role = m.role;
    const content = typeof m.content === 'string' ? m.content : '';
    if (!['system', 'user', 'assistant', 'model'].includes(role)) return null;
    if (!content || content.length > MAX_MESSAGE_CHARS) return null;
    total += content.length;
    if (total > MAX_TOTAL_CHARS) return null;
    messages.push({ role, content });
  }
  if (!messages.some((m) => m.role === 'user')) return null;
  return messages;
}

function toGeminiBody(messages) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }],
    }));
  const body = {
    contents,
    generationConfig: { temperature: 0.8, maxOutputTokens: 1024 },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return body;
}

async function callGemini(model, key, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 55000);
  try {
    return await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: controller.signal,
      }
    );
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });

  const key = process.env.GEMINI_API_KEY;
  if (!key) return sendJson(res, 501, { error: 'no_key' });

  let payload;
  try {
    payload = await readBody(req);
  } catch (e) {
    return sendJson(res, 400, { error: 'bad_json' });
  }
  const messages = validateMessages(payload && payload.messages);
  if (!messages) return sendJson(res, 400, { error: 'bad_messages' });

  const body = toGeminiBody(messages);
  let upstream = null;
  let lastStatus = 0;
  for (const model of MODELS) {
    try {
      const r = await callGemini(model, key, body);
      if (r.ok && r.body) { upstream = r; break; }
      lastStatus = r.status;
      try { await r.text(); } catch (e) { /* ignore */ }
    } catch (e) {
      lastStatus = 0;
    }
  }
  if (!upstream) return sendJson(res, 502, { error: 'gemini_failed', status: lastStatus });

  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sentAny = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const parsed = JSON.parse(data);
          const parts = (parsed.candidates && parsed.candidates[0] &&
            parsed.candidates[0].content && parsed.candidates[0].content.parts) || [];
          const text = parts.map((p) => p.text || '').join('');
          if (text) {
            sentAny = true;
            res.write('data: ' + JSON.stringify({ delta: text }) + '\n\n');
          }
        } catch (e) { /* skip malformed SSE line */ }
      }
    }
  } catch (e) {
    // Stream broke midway; client keeps whatever arrived.
  }
  if (!sentAny) res.write('data: ' + JSON.stringify({ error: 'empty' }) + '\n\n');
  res.write('data: [DONE]\n\n');
  res.end();
};
