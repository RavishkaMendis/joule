// ═══════════════════════════════════════════════════════════════════════
// OPENROUTER CLIENT TESTS — fake `fetch` only, never the live API.
//
// ⚠️ 2026-09-29 — REWRITTEN alongside openRouterClient.ts, when Google
// Gemini was removed and OpenRouter became the only provider. What this
// file used to cover and deliberately no longer does:
//
//   - The model-deprecation fallback chain (`MODEL_FALLBACKS` /
//     `isModelDeprecationError` / the walker). There is no chain any more
//     — OpenRouter reports a retired model as a plain 400 with no
//     replacement to walk to, so a retired id surfaces as an honest
//     `http_error` naming it. A test asserting "it walks to the next
//     model" would be asserting behaviour that no longer exists.
//   - The Google→OpenRouter availability failover. With one provider
//     left there is no second company to retry against.
//   - Audio inline parts. The meal-photo voice note was removed outright
//     (see src/lib/captureJobs/types.ts), so `image_url` is the only
//     media part this app can construct; `buildOpenRouterBody` no longer
//     needs — or has — the "images only" guard those tests exercised.
//   - The direct-key transport. There is no `EXPO_PUBLIC_*_API_KEY` path
//     left (PRD §8: the key never ships in the bundle), so every call in
//     here goes through the proxy and every "direct vs proxy" precedence
//     assertion is gone with it.
//
// What it covers now: missing-config short-circuit, malformed-JSON
// retry-then-give-up (PRD §8: "reject and retry once on parse failure"),
// schema-mismatch rejection, HTTP/network error passthrough (which must
// NOT trigger the JSON-retry path — a different failure mode), the exact
// proxy request contract, and the proxy-specific error classification.
// ═══════════════════════════════════════════════════════════════════════

jest.mock('../consentGate', () => ({ aiSendAllowed: jest.fn(async () => true) }));

import { callOpenRouterStructured, OPENROUTER_MODELS } from '../openRouterClient';

const ORIGINAL_URL = process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
const ORIGINAL_TOKEN = process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;

/** The OpenAI-shaped envelope OpenRouter returns. */
function openRouterEnvelope(text: string) {
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

type FakeResponse = { ok: boolean; status?: number; json: () => Promise<unknown>; statusText?: string };

type FakeFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function fakeFetchSequence(responses: FakeResponse[]) {
  let call = 0;
  const impl: FakeFetch = async () => {
    const r = responses[Math.min(call, responses.length - 1)];
    call += 1;
    return {
      ok: r.ok,
      status: r.status ?? 200,
      statusText: r.statusText ?? '',
      json: r.json,
    } as unknown as Response;
  };
  return jest.fn(impl);
}

function validItemsJson() {
  return JSON.stringify({
    items: [
      {
        name: 'Rice',
        grams: 100,
        kcal_per_100g: 130,
        energy_unit_detected: 'kcal',
        protein_per_100g: 2.7,
        carbs_per_100g: 28,
        fat_per_100g: 0.3,
        confidence: 'high',
        assumptions: '',
      },
    ],
  });
}

/** Configures the proxy env vars — the only transport this client has. */
function configureProxy(url = 'https://proxy.example/api/ai', token = 'shared-token') {
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = url;
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = token;
}

beforeEach(() => {
  configureProxy();
});

afterEach(() => {
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
});

describe('callOpenRouterStructured', () => {
  it('short-circuits with missing_key and never calls fetch when no proxy is configured', async () => {
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
    const fetchImpl = jest.fn();

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('missing_key');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('succeeds on the first attempt with valid structured JSON', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope(validItemsJson()) }]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.retried).toBe(false);
    expect(result.response.items).toHaveLength(1);
    expect(result.response.items[0].name).toBe('Rice');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries once on malformed JSON and succeeds on the second attempt', async () => {
    const fetchImpl = fakeFetchSequence([
      { ok: true, json: async () => openRouterEnvelope('not json at all') },
      { ok: true, json: async () => openRouterEnvelope(validItemsJson()) },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.labelOcr, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.retried).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // The retry carries the sterner reminder, per PRD §8.
    const secondBody = JSON.parse((fetchImpl as jest.Mock).mock.calls[1][1].body as string);
    expect(secondBody.payload.messages[0].content[0].text).toContain('could not be parsed');
  });

  it('gives up after the retry also fails to parse, falling back to manual entry (parse_failed_twice)', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope('still not json') }]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.labelOcr, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('parse_failed_twice');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('gives up when the response JSON does not match the schema (e.g. missing energy_unit_detected)', async () => {
    const missingUnit = JSON.stringify({
      items: [
        {
          name: 'Rice',
          grams: 100,
          kcal_per_100g: 130,
          protein_per_100g: 2.7,
          carbs_per_100g: 28,
          fat_per_100g: 0.3,
          confidence: 'high',
          assumptions: '',
        },
      ],
    });
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope(missingUnit) }]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('parse_failed_twice');
  });

  it('treats a response envelope with no assistant text as a parse failure, not a crash', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => ({ choices: [] }) }]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('parse_failed_twice');
  });

  it('treats a non-JSON HTTP body as a parse failure, not a crash', async () => {
    const fetchImpl = fakeFetchSequence([
      {
        ok: true,
        json: async () => {
          throw new Error('Unexpected token < in JSON');
        },
      },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('parse_failed_twice');
  });

  it('does not retry on an HTTP error — surfaces it immediately', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({}) }]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('http_error');
    if (result.error.kind !== 'http_error') return;
    expect(result.error.status).toBe(500);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('surfaces the upstream error message rather than the bare status text', async () => {
    const fetchImpl = fakeFetchSequence([
      { ok: false, status: 429, statusText: 'Too Many Requests', json: async () => ({ error: { message: 'Rate limit exceeded for this key' } }) },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('http_error');
    if (result.error.kind !== 'http_error') return;
    expect(result.error.message).toBe('Rate limit exceeded for this key');
  });

  it('does not retry on a network error — surfaces it immediately', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new Error('Network request failed');
    });

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl as unknown as typeof fetch);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('network_error');
    if (result.error.kind !== 'network_error') return;
    expect(result.error.message).toBe('Network request failed');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('proxy request contract', () => {
  it('POSTs to the configured URL with the x-joule-token header and a { model, payload } body', async () => {
    configureProxy('https://proxy.example/api/ai', 'shared-token');
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope(validItemsJson()) }]);

    await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    const [url, init] = (fetchImpl as jest.Mock).mock.calls[0];
    expect(url).toBe('https://proxy.example/api/ai');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json', 'x-joule-token': 'shared-token' });

    const sent = JSON.parse(init.body as string);
    // The allowlist lives on the proxy; the app names the model twice —
    // once for the proxy's validation, once inside the body it forwards —
    // and they must agree or the proxy would forward a different model
    // than the one it validated.
    expect(sent.model).toBe(OPENROUTER_MODELS.mealPhoto);
    expect(sent.payload.model).toBe(OPENROUTER_MODELS.mealPhoto);

    // Auth is header-only — the token must never ride in the URL, where
    // it would land in proxy access logs.
    expect(url).not.toContain('shared-token');
  });

  it('builds an OpenAI-shaped chat-completions body with a strict json_schema response format', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope(validItemsJson()) }]);

    await callOpenRouterStructured(OPENROUTER_MODELS.labelOcr, 'read this label', undefined, fetchImpl);

    const sent = JSON.parse((fetchImpl as jest.Mock).mock.calls[0][1].body as string);
    expect(sent.payload.messages).toHaveLength(1);
    expect(sent.payload.messages[0].role).toBe('user');
    expect(sent.payload.messages[0].content[0]).toEqual({ type: 'text', text: 'read this label' });

    const format = sent.payload.response_format;
    expect(format.type).toBe('json_schema');
    expect(format.json_schema.strict).toBe(true);
    // The schema is mechanically converted, not hand-written: OpenAI's
    // strict mode requires additionalProperties:false everywhere.
    expect(format.json_schema.schema.additionalProperties).toBe(false);
  });

  it('sends an inline image as a data-URL content part when given a single media part', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope(validItemsJson()) }]);

    await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', { mimeType: 'image/jpeg', base64Data: 'BASE64PHOTO' }, fetchImpl);

    const sent = JSON.parse((fetchImpl as jest.Mock).mock.calls[0][1].body as string);
    const content = sent.payload.messages[0].content;
    expect(content).toHaveLength(2);
    expect(content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,BASE64PHOTO' } });
  });

  it('sends every part of an array of media, in order', async () => {
    const fetchImpl = fakeFetchSequence([{ ok: true, json: async () => openRouterEnvelope(validItemsJson()) }]);

    await callOpenRouterStructured(
      OPENROUTER_MODELS.mealPhoto,
      'prompt',
      [
        { mimeType: 'image/jpeg', base64Data: 'FRONT' },
        { mimeType: 'image/png', base64Data: 'BACK' },
      ],
      fetchImpl
    );

    const sent = JSON.parse((fetchImpl as jest.Mock).mock.calls[0][1].body as string);
    const content = sent.payload.messages[0].content;
    expect(content).toHaveLength(3);
    expect(content[1].image_url.url).toBe('data:image/jpeg;base64,FRONT');
    expect(content[2].image_url.url).toBe('data:image/png;base64,BACK');
  });
});

describe('proxy error classification', () => {
  it("surfaces a proxy 401 as its own distinct 'unauthorized' error, not a generic HTTP failure", async () => {
    const fetchImpl = fakeFetchSequence([
      { ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({ error: { message: 'Unauthorized.' } }) },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('unauthorized');
  });

  it("surfaces the proxy's 400 'Model not permitted' as its own distinct error (the allowlist drift hazard)", async () => {
    const fetchImpl = fakeFetchSequence([
      {
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        json: async () => ({ error: { message: 'Model not permitted by this proxy: openai/gpt-6-luna' } }),
      },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('model_not_permitted');
    if (result.error.kind !== 'model_not_permitted') return;
    expect(result.error.message).toContain('openai/gpt-6-luna');
  });

  it('leaves a 400 that is not an allowlist rejection as a plain http_error', async () => {
    // Deliberately narrow: an unrelated 400 (a malformed body, a bad
    // schema) must not be misattributed to the proxy's allowlist, or the
    // user is told to go update a list that was never the problem.
    const fetchImpl = fakeFetchSequence([
      { ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ error: { message: 'Invalid response_format schema' } }) },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('http_error');
    if (result.error.kind !== 'http_error') return;
    expect(result.error.status).toBe(400);
  });

  it('leaves a 500 as a plain http_error even when the body happens to mention permissions', async () => {
    const fetchImpl = fakeFetchSequence([
      { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({ error: { message: 'Internal error while checking model not permitted' } }) },
    ]);

    const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'prompt', undefined, fetchImpl);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.kind).toBe('http_error');
  });
});

describe('OPENROUTER_MODELS', () => {
  it('names one model per AI path, both from the single permitted vendor tier', () => {
    // Both ids must also be present in proxy/api/ai.js's ALLOWED_MODELS —
    // a mismatch 400s at runtime. This can't assert against the deployed
    // proxy from here, but pinning the exact ids at least makes the
    // mirrored edit impossible to miss in review.
    expect(OPENROUTER_MODELS.labelOcr).toBe('openai/gpt-5-nano');
    expect(OPENROUTER_MODELS.mealPhoto).toBe('openai/gpt-6-luna');
  });
});

describe('an answer cut off for length', () => {
  it('is reported as truncated after one call, not retried as garbled', async () => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 't';
    const fetchImpl = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ finish_reason: 'length', message: { content: '' } }] }),
    })) as unknown as typeof fetch;
    const result = await callOpenRouterStructured('openai/gpt-5-nano', 'x', undefined, fetchImpl);
    expect(result).toEqual({ ok: false, error: { kind: 'truncated' } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
