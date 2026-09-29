// ═══════════════════════════════════════════════════════════════════════
// AI PROXY (OpenRouter) — PRD §8 build-order item 17 ("mandatory before
// any APK leaves your device").
//
// ⚠️ 2026-09-29 — REWRITTEN: Google Gemini removed, OpenRouter promoted
// from last-resort failover to the only provider. Read this before
// "restoring" anything you remember being here:
//
//   - **The Google branch is gone.** `GEMINI_BASE`, `ALLOWED_GOOGLE_MODELS`,
//     `handleGoogle`, and the `provider` field on the request contract.
//     The owner was getting 15+ gateway errors from Google and asked for
//     it to be removed outright rather than demoted.
//
//   - **The route is `/api/ai`, not `/api/gemini`.** The old path was
//     named after the provider it fronted; with one provider left that
//     name was a lie. Deploy this BEFORE publishing an EAS update that
//     points the app at the new URL — an app on `/api/ai` against an
//     undeployed proxy 404s on every call.
//
//   - **`provider` is no longer part of the contract.** It used to
//     default to `'google'` for older clients; there is no older client
//     anymore, and silently defaulting an unknown request to some
//     provider would hide a real misconfig.
//
// Why a proxy at all: the Joule app used to call Google directly with the
// key inlined into the bundle via EXPO_PUBLIC_. That is acceptable for a
// personally sideloaded APK and NOT acceptable once the build reaches a
// second person's phone (TestFlight puts the bundle on Apple's servers
// and hers), because anyone who unpacks it has the key. The OpenRouter
// key is NEVER read from a client env var, only from this server's own
// environment.
//
// ─── What this does and does not protect ───
//
// It DOES stop the OpenRouter API key from ever being present on a
// device. A leaked JOULE_PROXY_TOKEN can be rotated here in seconds
// without touching the upstream account; a leaked API key cannot.
//
// It does NOT make the client trustworthy. The shared token still ships
// inside the app bundle and is extractable by anyone willing to unpack an
// IPA. What that buys an attacker is quota on a paid account, behind a
// model allowlist, on an endpoint that can be revoked — not an upstream
// credential. That is the honest security posture, and it is the one
// PRD §8 asks for.
//
// ─── Request contract ───
//
//   POST /api/ai
//   x-joule-token: <JOULE_PROXY_TOKEN>
//   { model: string, payload: object }
//
// `payload` is the untouched OpenAI-shaped chat-completions body for
// OpenRouter — this proxy does not interpret it beyond size-checking and
// forcing `payload.model` to match the validated `model`. Auth is the
// header, never a URL query param.
// ═══════════════════════════════════════════════════════════════════════

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

/**
 * Models this proxy will forward to. Mirrors `OPENROUTER_MODELS` in
 * src/lib/ai/openRouterClient.ts — update both together, or the app will
 * 400 with "Model not permitted by this proxy" for a model it believes is
 * fine (surfaced to the user as `proxy_model_not_permitted`).
 *
 * An allowlist rather than a pattern: even though OpenRouter's model id
 * isn't interpolated into a URL today, a permissive check here is one
 * refactor away from becoming a traversal surface, and an explicit list
 * makes "what can this endpoint spend my credits on" answerable at a
 * glance.
 */
const ALLOWED_MODELS = new Set([
  // Label OCR — one nutrition panel, cheap and highly constrained.
  'openai/gpt-5-nano',
  // Meal photo + pot ingredients — harder multi-component vision task.
  'openai/gpt-6-luna',
]);

/** Requests carry base64 images — generous, but not unbounded. */
const MAX_BODY_BYTES = 12 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: { message: 'Method not allowed. Use POST.' } });
  }

  const expectedToken = process.env.JOULE_PROXY_TOKEN;
  if (!expectedToken) {
    return res.status(500).json({ error: { message: 'Proxy misconfigured: JOULE_PROXY_TOKEN is not set.' } });
  }

  const presented = req.headers['x-joule-token'];
  if (typeof presented !== 'string' || !safeEqual(presented, expectedToken)) {
    // Deliberately terse: a detailed reason helps whoever is probing.
    return res.status(401).json({ error: { message: 'Unauthorized.' } });
  }

  const { model, payload } = req.body ?? {};

  if (!payload || typeof payload !== 'object') {
    return res.status(400).json({ error: { message: 'Missing request payload.' } });
  }

  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, 'utf8') > MAX_BODY_BYTES) {
    return res.status(413).json({ error: { message: 'Payload too large.' } });
  }

  if (typeof model !== 'string' || !ALLOWED_MODELS.has(model)) {
    return res.status(400).json({
      error: { message: `Model not permitted by this proxy: ${String(model)}` },
    });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  // Fail loudly on misconfiguration rather than calling OpenRouter with an
  // undefined key — the client's own AI paths depend on this being a real
  // 500 it can report, not a confusing unrelated failure.
  if (!apiKey) {
    return res.status(500).json({ error: { message: 'Proxy misconfigured: OPENROUTER_API_KEY is not set.' } });
  }

  // Force the upstream model to the one this proxy just validated — never
  // trust a `payload.model` the client could have set to something else
  // while passing a permitted top-level `model`.
  const forwardPayload = { ...payload, model };

  try {
    const upstream = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        // OpenRouter attribution headers (their docs ask for these to
        // identify the calling app for their own leaderboard/analytics;
        // informational, not secret). `HTTP-Referer` defaults to a
        // clearly-inert placeholder rather than a fabricated real-looking
        // URL — set OPENROUTER_APP_URL if this app ever gets a public page
        // worth attributing to.
        'HTTP-Referer': process.env.OPENROUTER_APP_URL || 'https://joule.invalid',
        'X-Title': 'Joule',
      },
      body: JSON.stringify(forwardPayload),
    });

    const text = await upstream.text();

    // Pass the status and body through untouched. The app's own error
    // classification (classifyHttpError in openRouterClient.ts) depends on
    // seeing OpenRouter's real status and message — in particular the 400
    // that says "not permitted", which the client turns into its own
    // distinct, differently-worded failure. Rewriting those would break it.
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/json');
    return res.send(text);
  } catch (err) {
    return res.status(502).json({
      error: { message: `Upstream request failed: ${err instanceof Error ? err.message : String(err)}` },
    });
  }
}

/** Length-independent comparison, so token checking doesn't leak length by timing. */
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
