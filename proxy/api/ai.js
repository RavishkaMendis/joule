// ═══════════════════════════════════════════════════════════════════════
// AI PROXY (OpenRouter). Holds the OpenRouter key server-side.
//
// The shared app token ships inside the app, so assume an attacker has it.
// What it must not buy them is anything beyond what the app itself does:
// this function therefore REBUILDS the upstream request from an allowlist
// (nothing from the client is spread into it), caps size and cost, and rate
// limits. See proxy/README.md.
//
// Request contract (unchanged since 1.0, installed builds depend on it):
//   POST /api/ai   x-joule-token: <token>
//   { model, payload: { model, messages, response_format } }
//
// Nothing about a request or response is logged.
// ═══════════════════════════════════════════════════════════════════════

import { createHash, timingSafeEqual } from 'node:crypto';

/** Vercel function limit (seconds). The upstream timeout below stays under it. */
export const config = { maxDuration: 60 };

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const UPSTREAM_TIMEOUT_MS = 55_000;

/**
 * Models this proxy will forward to, with the server-set output cap for each.
 * Mirrors OPENROUTER_MODELS in src/lib/ai/openRouterClient.ts.
 *
 * Both are reasoning models, where the cap covers hidden reasoning as well as
 * the visible answer, so it is deliberately roomy: a cap that is too low
 * returns an empty reply.
 */
const MODELS = {
  'openai/gpt-5-nano': { maxTokens: 16_000 },
  'openai/gpt-6-luna': { maxTokens: 16_000 },
};

/** Vercel rejects bodies over 4.5 MB itself. The app stays under 4 MB. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_MESSAGES = 40;
/**
 * Bytes, not characters: a token is at least a byte, so this bounds the input
 * cost in any script. The app's largest coach prompt is well under it.
 */
const MAX_TEXT_BYTES = 100_000;
const MAX_IMAGES = 4;
const MAX_SCHEMA_BYTES = 20_000;
const IMAGE_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const RATE_WINDOW_MS = 10 * 60_000;
const DEFAULT_WINDOW_LIMIT = 40;
/**
 * Worst case per request is about US$0.02 (100 kB of text, 4 photos, 16k output
 * on the dearer model), so this holds one instance near US$2 a day.
 */
const DEFAULT_DAILY_LIMIT = 100;

/** Per-instance only: Vercel may run several instances, each with its own counts. */
const windows = new Map();
let day = { date: '', count: 0 };

export function resetRateLimitForTesting() {
  windows.clear();
  day = { date: '', count: 0 };
}

function fail(res, status, message) {
  return res.status(status).json({ error: { message } });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(res, 405, 'Method not allowed. Use POST.');
  }

  const tokens = [process.env.JOULE_PROXY_TOKEN, ...(process.env.JOULE_PROXY_TOKENS ?? '').split(',')]
    .map((t) => (t ?? '').trim())
    .filter(Boolean);
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (tokens.length === 0 || !apiKey) return fail(res, 500, 'The AI service is not set up.');

  const presented = req.headers['x-joule-token'];
  if (typeof presented !== 'string' || !matchesAny(presented, tokens)) return fail(res, 401, 'Unauthorized.');

  let body;
  try {
    // Vercel parses the body lazily; invalid JSON throws here.
    body = req.body;
  } catch {
    return fail(res, 400, 'Invalid request.');
  }
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) return fail(res, 413, 'Payload too large.');
  if (!isObject(body) || !isObject(body.payload)) return fail(res, 400, 'Missing request payload.');
  if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) return fail(res, 413, 'Payload too large.');

  const { model, payload } = body;
  if (typeof model !== 'string' || !Object.hasOwn(MODELS, model)) {
    // The app classifies on the words "not permitted". Never echo the string.
    return fail(res, 400, 'Model not permitted by this proxy.');
  }

  const messages = buildMessages(payload.messages);
  const responseFormat = buildResponseFormat(payload.response_format);
  if (!messages || !responseFormat) return fail(res, 400, 'Invalid request.');

  const limited = await rateLimit(req, presented);
  if (limited) {
    res.setHeader('Retry-After', String(limited));
    return fail(res, 429, 'Too many requests.');
  }

  const upstreamBody = {
    model,
    messages,
    response_format: responseFormat,
    // Not `max_tokens`: gpt-5-nano does not list it as supported, so the cap could be ignored.
    max_completion_tokens: MODELS[model].maxTokens,
    provider: { data_collection: 'deny' },
    stream: false,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': process.env.OPENROUTER_APP_URL || 'https://joule.invalid',
        'X-Title': 'Joule',
      },
      body: JSON.stringify(upstreamBody),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      // Upstream error text can quote the request back, so none of it is
      // passed on. A 401/403/402 is OUR account's problem: reporting it as
      // 401 would make the app blame the device's token.
      if (upstream.status === 429) return fail(res, 429, 'Too many requests.');
      if ([401, 402, 403].includes(upstream.status)) return fail(res, 503, 'The AI service is unavailable.');
      const status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
      return fail(res, status, 'The AI service returned an error.');
    }

    const text = await upstream.text();
    res.status(200);
    res.setHeader('Content-Type', 'application/json');
    return res.send(text);
  } catch {
    if (controller.signal.aborted) return fail(res, 504, 'The AI service took too long.');
    return fail(res, 502, 'The AI service could not be reached.');
  } finally {
    clearTimeout(timer);
  }
}

function isObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Every configured token is compared, so timing does not say which one matched. */
function matchesAny(presented, tokens) {
  const digest = (s) => createHash('sha256').update(s).digest();
  const mine = digest(presented);
  let found = false;
  for (const token of tokens) found = timingSafeEqual(mine, digest(token)) || found;
  return found;
}

/** A clean copy of the messages, or null if anything is outside what the app sends. */
function buildMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_MESSAGES) return null;
  let textBytes = 0;
  let images = 0;
  const addText = (t) => {
    if (typeof t !== 'string') return false;
    textBytes += Buffer.byteLength(t, 'utf8');
    return textBytes <= MAX_TEXT_BYTES;
  };

  const out = [];
  for (const message of input) {
    if (!isObject(message) || !['system', 'user', 'assistant'].includes(message.role)) return null;
    const { role, content } = message;
    if (typeof content === 'string') {
      if (!addText(content)) return null;
      out.push({ role, content });
      continue;
    }
    if (!Array.isArray(content) || content.length === 0) return null;
    const parts = [];
    for (const part of content) {
      if (!isObject(part)) return null;
      if (part.type === 'text') {
        if (!addText(part.text)) return null;
        parts.push({ type: 'text', text: part.text });
      } else if (part.type === 'image_url') {
        const url = part.image_url?.url;
        // Inline bytes only: a remote URL would make the provider fetch it.
        if (typeof url !== 'string' || !IMAGE_URL.test(url)) return null;
        if (++images > MAX_IMAGES) return null;
        parts.push({ type: 'image_url', image_url: { url } });
      } else {
        return null;
      }
    }
    out.push({ role, content: parts });
  }
  return out;
}

function buildResponseFormat(input) {
  if (!isObject(input) || input.type !== 'json_schema' || !isObject(input.json_schema)) return null;
  const { name, schema } = input.json_schema;
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) return null;
  if (!isObject(schema) || Buffer.byteLength(JSON.stringify(schema), 'utf8') > MAX_SCHEMA_BYTES) return null;
  return { type: 'json_schema', json_schema: { name, strict: true, schema } };
}

function limitFrom(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Returns 0 when the request may go ahead, else the seconds to wait.
 *
 * Always applies an in-memory sliding window per (token, IP) and a daily cap,
 * both per instance. When an Upstash / Vercel KV REST store is configured the
 * same two limits are also enforced across instances; if the store is down,
 * the in-memory limits still hold.
 */
async function rateLimit(req, token) {
  const windowLimit = limitFrom(process.env.JOULE_RATE_LIMIT, DEFAULT_WINDOW_LIMIT);
  const dailyLimit = limitFrom(process.env.JOULE_DAILY_REQUEST_LIMIT, DEFAULT_DAILY_LIMIT);
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  // Vercel overwrites x-forwarded-for, so the client cannot choose it there.
  const ip = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
  const key = createHash('sha256').update(`${token}|${ip}`).digest('hex').slice(0, 32);
  const secondsToMidnight = Math.ceil((86_400_000 - (now % 86_400_000)) / 1000);

  if (day.date !== today) day = { date: today, count: 0 };
  if (day.count >= dailyLimit) return secondsToMidnight;

  const recent = (windows.get(key) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= windowLimit) {
    windows.set(key, recent);
    return Math.ceil((recent[0] + RATE_WINDOW_MS - now) / 1000);
  }
  recent.push(now);
  windows.set(key, recent);
  if (windows.size > 1000) {
    for (const [k, times] of windows) if (now - times[times.length - 1] >= RATE_WINDOW_MS) windows.delete(k);
  }
  day.count += 1;

  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !kvToken) return 0;

  const slot = Math.floor(now / RATE_WINDOW_MS);
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${kvToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([
        ['INCR', `joule:w:${key}:${slot}`],
        ['EXPIRE', `joule:w:${key}:${slot}`, RATE_WINDOW_MS / 1000],
        ['INCR', `joule:d:${today}`],
        ['EXPIRE', `joule:d:${today}`, 172_800],
      ]),
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return 0;
    const results = await response.json();
    if (Number(results?.[2]?.result) > dailyLimit) return secondsToMidnight;
    if (Number(results?.[0]?.result) > windowLimit) return Math.ceil(((slot + 1) * RATE_WINDOW_MS - now) / 1000);
  } catch {
    return 0;
  }
  return 0;
}
