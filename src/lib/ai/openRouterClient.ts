// ═══════════════════════════════════════════════════════════════════════
// OPENROUTER REST CLIENT
//
// Talks to `openrouter.ai/api/v1/chat/completions` via `fetch` — no SDK
// dependency, same as the Gemini client this replaced. Always through
// Joule's own proxy (`proxy/api/ai.js`, deployed separately): OpenRouter's
// key is server-side only, exactly as Google's was, so this file has one
// request path rather than two. `transport.ts`'s `getAiTransport()`
// supplies the proxy URL + token (null → AI is simply not configured).
//
// ⚠️ 2026-09-29 — REWRITTEN: Google Gemini removed, OpenRouter promoted
// from last-resort failover to the only provider. Read this before
// "restoring" anything you remember being here:
//
//   - **The Google branch is gone.** `generativelanguage.googleapis.com`,
//     the `generateContent` envelope, `MODEL_FALLBACKS` (the chain of
//     Google ids), `isModelDeprecationError` (Google's 404s that name a
//     replacement model), and the `callWithModelFallback` walker that
//     consumed it. The owner was getting 15+ gateway errors and asked for
//     Google to be removed outright rather than demoted.
//
//   - **There is no provider failover any more.** `maybeFailoverToOpenRouter`
//     and `isAvailabilityFailure` existed to catch a Google outage by
//     retrying against a different company. With one provider left there
//     is no second company to retry against, so the failover is not
//     "unused" — it is structurally impossible and deleted.
//
//   - **There is no model fallback chain any more — deliberately.** The
//     chain was a response to Google 404ing with the replacement id in the
//     body. OpenRouter reports an unknown/retired model as a `400` with a
//     message and no replacement ("not a valid model ID"), so there is
//     nothing to walk to and guessing the next id is precisely the
//     behaviour that produced the gemini-2.5 retirement mess. A retired
//     model now surfaces as an honest `http_error` naming it, and the fix
//     is a one-line change in `OPENROUTER_MODELS` below mirrored in the
//     proxy's `ALLOWED_MODELS` (see the drift-hazard note below).
//
//   - **`AiProvider` is gone.** Every successful call is OpenRouter, so a
//     "which provider answered" field would be a constant.
//
// What survived intact: the strict structured-output contract (one parse
// retry with a sterner reminder, then hand the caller `{ ok: false }` so
// the screen drops to manual entry — PRD §8), the proxy-specific error
// classification (`unauthorized` / `model_not_permitted`), and the
// request/response envelope for OpenRouter's OpenAI-shaped API.
//
// ⚠️ DRIFT HAZARD: `OPENROUTER_MODELS` below is mirrored by
// `ALLOWED_MODELS` in `proxy/api/ai.js` (the deployed proxy — read-only
// from here). If a model is added/removed in one but not the other, the
// proxy will 400 a model this client believes is fine ("Model not
// permitted by this proxy"), surfaced here as
// `CallError.kind === 'model_not_permitted'`. Update both files together.
//
// ⚠️ WHY THESE TWO MODELS (chosen 2026-09-29 against the live OpenRouter
// catalog, filtered on `input_modalities` containing `image` AND
// `supported_parameters` containing `structured_outputs` — a model that
// can't see the photo, or can't be forced into the response schema, is
// useless here however cheap it is):
//
//   - `labelOcr` reads one nutrition panel. An easy, highly-constrained
//     vision task, so the cheapest known-good vision model wins.
//   - `mealPhoto` identifies several components on a plate — the app's
//     hardest vision task, and the same tier pot ingredients uses. The
//     owner asked for "cheapest but accurate"; this is the cheapest model
//     in the catalog that is also a strong general vision model. It is
//     ~7x cheaper than the Gemini tier it replaces.
//
// Both are `openai/*` — one vendor, two tiers. At ~6-10 calls/day the
// owner's real spend was ~$0.70 over 3+ weeks on Gemini; these are
// cheaper per token.
// ═══════════════════════════════════════════════════════════════════════

import { getAiTransport, type AiProxyConfig } from './transport';
import { aiSendAllowed } from './consentGate';
import { fetchWithTimeout, TimeoutError, TIMEOUT_MS } from '../fetchWithTimeout';
import { convertToOpenAiStrictSchema, type JsonSchemaNode } from './schemaConverter';
import { FOOD_RESPONSE_SCHEMA, isStructuredFoodResponse, type StructuredFoodResponse } from './schema';

export const OPENROUTER_MODELS = {
  /** Label OCR: single nutrition-panel photo, structured JSON out. */
  labelOcr: 'openai/gpt-5-nano',
  /** Meal photo + pot ingredients: harder multi-component vision task. */
  mealPhoto: 'openai/gpt-6-luna',
} as const;

export type InlineMediaPart = {
  /** MIME type, e.g. 'image/jpeg'. Images only — see `buildOpenRouterBody`. */
  mimeType: string;
  /** Base64-encoded bytes, no `data:` prefix. */
  base64Data: string;
};

/**
 * Everything that varies between one structured call and another: the
 * name the schema is announced under, the schema itself, and the runtime
 * guard for the parsed result.
 *
 * These three belong together as one value rather than as three separate
 * parameters because a mismatch between them fails *quietly* — a guard
 * that is laxer than its schema accepts a half-shaped object and the
 * caller reads `undefined` off it, and a schema announced under the wrong
 * name is invisible in the request. Bundling them means there is exactly
 * one place to get all three right, and adding a second AI path (the
 * serving-photo adjustment) cannot accidentally reuse the food guard.
 */
export type StructuredContract<T> = {
  /** Announced to the API as `json_schema.name`. */
  name: string;
  /** OpenAPI-3.0-subset schema node; converted to OpenAI strict form on the way out. */
  schema: JsonSchemaNode;
  /** A parsed response failing this is a parse failure, not a partial success. */
  isResponse: (value: unknown) => value is T;
};

/** The food/meal/ingredient contract — the app's original and still its main structured call. */
export const FOOD_CONTRACT: StructuredContract<StructuredFoodResponse> = {
  name: 'joule_structured_response',
  schema: FOOD_RESPONSE_SCHEMA,
  isResponse: isStructuredFoodResponse,
};

export type TypedStructuredCallResult<T> =
  | { ok: true; response: T; rawText: string; retried: boolean }
  | { ok: false; error: CallError };

/**
 * The food contract's result — the shape every pre-existing caller and test
 * was written against. Kept as a plain (non-generic) name for exactly that
 * reason; new contracts use `TypedStructuredCallResult<T>` directly.
 */
export type StructuredCallResult = TypedStructuredCallResult<StructuredFoodResponse>;

export type CallError =
  | { kind: 'missing_key' }
  /** The owner has not allowed AI (or withdrew it). Nothing was sent. */
  | { kind: 'consent_required' }
  | { kind: 'http_error'; status: number; message: string }
  /** Proxy rejected the request: missing/wrong `x-joule-token`. Distinct from `network_error` on purpose: this is a config/credentials problem on Joule's own proxy, not a connectivity one, and needs a different user action (fix the token) from either "no proxy" or "can't reach the internet". */
  | { kind: 'unauthorized'; message: string }
  /** Proxy's `ALLOWED_MODELS` rejected this model id (its 400 "Model not permitted..." response) — the drift hazard documented above: the app thinks a model is fine but the proxy's mirrored allowlist hasn't been updated. */
  | { kind: 'model_not_permitted'; message: string }
  | { kind: 'network_error'; message: string }
  /** The model ran out of output room (finish_reason "length"). Asking again would cost the same and end the same. */
  | { kind: 'truncated' }
  | { kind: 'parse_failed_twice'; lastRawText: string };

/**
 * Calls an OpenRouter model with a text prompt plus optional inline media,
 * forcing strict structured JSON output. On a parse failure (invalid
 * JSON, or JSON that doesn't match `StructuredFoodResponse`), retries
 * exactly once with a sterner prompt reminder before giving up — per PRD
 * §8 "reject and retry once on parse failure, then fall back to manual
 * entry". The "fall back to manual entry" half of that sentence is the
 * caller's job: this function just reports `{ ok: false }` so the screen
 * can route there.
 *
 * ⚠️ Signature is load-bearing: this is the food path's original shape and
 * `openRouterClient.test.ts` calls it positionally with `fetchImpl` fourth.
 * It now delegates to `callOpenRouterStructuredTyped` with `FOOD_CONTRACT`
 * rather than carrying its own copy of the retry logic — do not "tidy" it
 * into the generic form, and do not add a parameter.
 */
export async function callOpenRouterStructured(
  modelId: string,
  prompt: string,
  media?: InlineMediaPart | InlineMediaPart[],
  fetchImpl: typeof fetch = fetch
): Promise<StructuredCallResult> {
  return callOpenRouterStructuredTyped(FOOD_CONTRACT, modelId, prompt, media, fetchImpl);
}

/**
 * The same call, against any contract. Everything about retry, error
 * classification and envelope extraction is identical — only what the
 * response is forced into, and what counts as a parse failure, come from
 * `contract`. See `StructuredContract` for why those travel together.
 */
export async function callOpenRouterStructuredTyped<T>(
  contract: StructuredContract<T>,
  modelId: string,
  prompt: string,
  media?: InlineMediaPart | InlineMediaPart[],
  fetchImpl: typeof fetch = fetch
): Promise<TypedStructuredCallResult<T>> {
  const config = getAiTransport();
  if (!config) return { ok: false, error: { kind: 'missing_key' } };
  if (!(await aiSendAllowed())) return { ok: false, error: { kind: 'consent_required' } };

  const first = await callOnce(contract, modelId, prompt, media, config, fetchImpl);
  if (first.kind === 'ok') {
    return { ok: true, response: first.response, rawText: first.rawText, retried: false };
  }
  // HTTP and network failures are never retried in-process: a 500/429/401
  // will not answer differently a second time, and retrying would only
  // slow the error down. (This is what the old Gemini client's model
  // chain did NOT do either — it only walked on a deprecation 404.)
  if (first.kind === 'http_error') {
    return { ok: false, error: classifyHttpError(first.status, first.message) };
  }
  if (first.kind === 'network_error') {
    return { ok: false, error: first };
  }
  if (first.kind === 'truncated') return { ok: false, error: first };

  // First attempt parsed to invalid/malformed JSON — retry once with a
  // stricter reminder, per PRD §8.
  const retryPrompt = `${prompt}\n\nIMPORTANT: Your previous response could not be parsed. Respond with ONLY valid JSON matching the required schema — no markdown fences, no commentary, no trailing text.`;
  const second = await callOnce(contract, modelId, retryPrompt, media, config, fetchImpl);
  if (second.kind === 'ok') {
    return { ok: true, response: second.response, rawText: second.rawText, retried: true };
  }
  if (second.kind === 'http_error') {
    return { ok: false, error: classifyHttpError(second.status, second.message) };
  }
  if (second.kind === 'network_error') {
    return { ok: false, error: second };
  }
  if (second.kind === 'truncated') return { ok: false, error: second };

  return { ok: false, error: { kind: 'parse_failed_twice', lastRawText: second.rawText } };
}

/**
 * Reclassifies a raw HTTP failure into the proxy-specific error kinds
 * above when the shape matches. Every request goes through the proxy now
 * (there is no direct transport left to gate on), so no `transport.kind`
 * check is needed — but the classification is still deliberately narrow:
 * a bare 401 or a 400 whose body doesn't say "not permitted" stays a
 * plain `http_error` rather than being misattributed to Joule's proxy.
 */
function classifyHttpError(status: number, message: string): CallError {
  if (status === 401) return { kind: 'unauthorized', message };
  if (status === 400 && /not permitted/i.test(message)) return { kind: 'model_not_permitted', message };
  return { kind: 'http_error', status, message };
}

type CallOnceResult<T> =
  | { kind: 'ok'; response: T; rawText: string }
  | { kind: 'parse_failed'; rawText: string }
  | { kind: 'truncated' }
  | { kind: 'http_error'; status: number; message: string }
  | { kind: 'network_error'; message: string };

/** Under the proxy's 4 MB body cap, with room for headers. Base64 and JSON are ASCII. */
const MAX_REQUEST_CHARS = 3_900_000;

export const TIMEOUT_MESSAGE = 'This is taking too long. Check your connection and try again.';

type Reply =
  | { ok: true; parsed: true; json: unknown }
  | { ok: true; parsed: false }
  | { ok: false; status: number; message: string };

/** Reads the whole response while the timeout is still running: a server can send headers and stall. */
async function readReply(res: Response): Promise<Reply> {
  if (!res.ok) {
    let message = res.statusText;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {
      // Body wasn't JSON; keep statusText.
    }
    return { ok: false, status: res.status, message };
  }
  try {
    return { ok: true, parsed: true, json: await res.json() };
  } catch (err) {
    // A dropped connection is not a malformed answer, and must not be retried as one.
    if (err instanceof Error && err.name === 'AbortError') throw err;
    return { ok: true, parsed: false };
  }
}

async function callOnce<T>(
  contract: StructuredContract<T>,
  modelId: string,
  prompt: string,
  media: InlineMediaPart | InlineMediaPart[] | undefined,
  config: AiProxyConfig,
  fetchImpl: typeof fetch
): Promise<CallOnceResult<T>> {
  // Contract (proxy/api/ai.js, proxy/README.md): POST the model id and the
  // untouched chat-completions body together; auth is the `x-joule-token`
  // header, never a URL query param.
  const payload = buildOpenRouterBody(contract, modelId, prompt, media);

  const body = JSON.stringify({ model: modelId, payload });
  if (body.length > MAX_REQUEST_CHARS) {
    return { kind: 'http_error', status: 413, message: 'Request too large to send' };
  }

  let reply: Reply;
  try {
    reply = await fetchWithTimeout<Reply>(
      config.url,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-joule-token': config.token }, body },
      TIMEOUT_MS.ai,
      { fetchImpl, read: readReply }
    );
  } catch (err) {
    if (err instanceof TimeoutError) return { kind: 'network_error', message: TIMEOUT_MESSAGE };
    return { kind: 'network_error', message: err instanceof Error ? err.message : String(err) };
  }

  if (!reply.ok) return { kind: 'http_error', status: reply.status, message: reply.message };
  if (!reply.parsed) return { kind: 'parse_failed', rawText: '<non-JSON HTTP response>' };
  const json = reply.json;

  if ((json as { choices?: { finish_reason?: unknown }[] } | null)?.choices?.[0]?.finish_reason === 'length') {
    return { kind: 'truncated' };
  }
  const rawText = extractText(json);
  if (rawText === null) return { kind: 'parse_failed', rawText: JSON.stringify(json) };

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { kind: 'parse_failed', rawText };
  }

  if (!contract.isResponse(parsed)) {
    return { kind: 'parse_failed', rawText };
  }

  return { kind: 'ok', response: parsed, rawText };
}

/**
 * Builds an OpenAI-shaped chat-completions body.
 *
 * Images only. The old client had a `hasOnlyImageMedia` guard because
 * Gemini's multimodal parts could carry audio (the meal-photo voice note,
 * PRD §7.4) while OpenRouter's `content` array has no agreed audio shape —
 * it skipped failover rather than guess. The voice note was removed
 * outright on 2026-09-29 (see captureJobs/types.ts), so `image_url` is now
 * the only media part this app can produce and no guard is needed.
 */
function buildOpenRouterBody<T>(
  contract: StructuredContract<T>,
  modelId: string,
  prompt: string,
  media: InlineMediaPart | InlineMediaPart[] | undefined
): Record<string, unknown> {
  const content: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
  const mediaParts = media ? (Array.isArray(media) ? media : [media]) : [];
  for (const part of mediaParts) {
    content.push({ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.base64Data}` } });
  }

  return {
    model: modelId,
    messages: [{ role: 'user', content }],
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: contract.name,
        strict: true,
        schema: convertToOpenAiStrictSchema(contract.schema),
      },
    },
  };
}

/** Pulls the model's text output out of an OpenAI-shaped chat-completions envelope. */
function extractText(json: unknown): string | null {
  if (typeof json !== 'object' || json === null) return null;
  const choices = (json as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const message = (choices[0] as { message?: unknown })?.message;
  const content = (message as { content?: unknown })?.content;
  return typeof content === 'string' ? content : null;
}
