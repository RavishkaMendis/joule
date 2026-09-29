// ═══════════════════════════════════════════════════════════════════════
// AI TRANSPORT CONFIG — PRD §8 key handling
//
// ⚠️ 2026-09-29 — REWRITTEN when Google Gemini was removed. What this
// file used to be: a two-mode resolver (direct Google key from
// `EXPO_PUBLIC_GEMINI_API_KEY`, or Joule's own proxy when configured,
// proxy winning). What it is now: proxy only.
//
// Why the direct mode is gone rather than extended to OpenRouter. The
// direct mode existed to inline a key into the JS bundle, and PRD §8
// allowed exactly one case for it — "personal sideloaded APK only...
// do this before the APK leaves your device." That APK left: the build
// reaches a second phone via TestFlight. Adding an
// `EXPO_PUBLIC_OPENROUTER_API_KEY` direct mode would re-introduce the
// same leak with a different vendor's credential. So there is no direct
// mode at all now, and `getAiTransport()` returns null — a state every
// caller already treats as "show the add-a-key prompt" — unless a proxy
// is fully configured.
//
// If you are reading this because AI stopped working on a device: this
// is the most likely cause. `EXPO_PUBLIC_JOULE_PROXY_URL` and
// `EXPO_PUBLIC_JOULE_PROXY_TOKEN` must BOTH be set in `.env`, and the
// URL must point at the deployed proxy's `/api/ai` route (it was
// `/api/gemini` before this change — an old value 404s). See
// proxy/README.md for the deploy side.
//
// A proxy URL with no token would call the proxy unauthenticated
// (guaranteed 401) and a token with no URL has nowhere to send it, so a
// half-configured proxy is treated as "not configured" rather than
// attempted.
// ═══════════════════════════════════════════════════════════════════════

export type AiProxyConfig = {
  /** Full endpoint URL, e.g. https://.../api/ai — NOT a base to append a model id to (the proxy takes the model in the JSON body). */
  url: string;
  /** Sent as the `x-joule-token` header. Not the OpenRouter key — safe to rotate independently (see proxy/README.md). */
  token: string;
};

/**
 * Returns the configured proxy, or null if either half is missing.
 * `getAiTransport()` is the single place transport availability is
 * decided; `openRouterClient.ts` never inspects the raw env vars itself.
 */
export function getAiTransport(): AiProxyConfig | null {
  const url = process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
  const token = process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
  if (!url || url.trim().length === 0) return null;
  if (!token || token.trim().length === 0) return null;
  return { url: url.trim(), token: token.trim() };
}

/**
 * AI is available when the proxy is configured. Every AI-gated path
 * (InputMethodMenu, the capture screens) reads this — "nothing
 * configured" is an expected, non-error state that must degrade to a
 * prompt, never a crash.
 */
export function isAiConfigured(): boolean {
  return getAiTransport() !== null;
}

/** Shared copy for the "no proxy configured" state across all AI screens. */
export const AI_UNAVAILABLE_MESSAGE =
  'AI logging needs the Joule proxy: set EXPO_PUBLIC_JOULE_PROXY_URL and EXPO_PUBLIC_JOULE_PROXY_TOKEN in .env, and OPENROUTER_API_KEY on the proxy itself.';
