// ═══════════════════════════════════════════════════════════════════════
// ORCHESTRATION TESTS — runLabelOcr / runMealPhoto / runPotIngredientsPhoto.
//
// Exercises the full path from a fake `fetch` response through to
// PendingEntry[], including the no-proxy degrade-gracefully behavior
// screens rely on, and that meal-photo user quantities actually reach
// the final entries (not just the lower-level mapping unit already
// covered in mapToPendingEntry.test.ts).
//
// ⚠️ 2026-09-29 — REWRITTEN when Google Gemini was removed. Two changes
// beyond the envelope/error-kind renames:
//
//   - Every test configures the proxy (the only transport left), rather
//     than setting `EXPO_PUBLIC_GEMINI_API_KEY`. There is no direct-key
//     mode any more — see transport.ts.
//   - The "OpenRouter failover" describe block is deleted outright. It
//     asserted that a Google 5xx answered via OpenRouter and that the
//     backup's confidence got capped to 'medium'. With one provider there
//     is no failover, and `applyProviderConfidenceCap` was deleted with
//     it: capping "the backup model's" self-report would now demote EVERY
//     AI entry, making the confidence ladder a constant.
// ═══════════════════════════════════════════════════════════════════════

jest.mock('../consentGate', () => ({ aiSendAllowed: jest.fn(async () => true) }));

import { runLabelOcr, runMealPhoto, runPotIngredientsPhoto, runServingPhotoAdjust } from '../runs';
import { SERVING_PHOTO_MAX_SCALE } from '../schema';
import { type ServingPhotoContext } from '../prompts';

const ORIGINAL_URL = process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
const ORIGINAL_TOKEN = process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
const ORIGINAL_FETCH = global.fetch;

/** The OpenAI-shaped envelope OpenRouter returns. */
function openRouterEnvelope(text: string) {
  return { choices: [{ message: { role: 'assistant', content: text } }] };
}

function mockFetchOnce(text: string, ok = true, status = 200) {
  global.fetch = jest.fn(async () => ({
    ok,
    status,
    statusText: '',
    json: async () => openRouterEnvelope(text),
  })) as unknown as typeof fetch;
}

/** Configures the proxy — the only AI transport this app has. */
function configureProxy(url = 'https://proxy.example/api/ai', token = 'shared-token') {
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = url;
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = token;
}

describe('run* orchestration', () => {
  beforeEach(() => {
    configureProxy();
  });

  afterEach(() => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
    global.fetch = ORIGINAL_FETCH;
  });

  it('runLabelOcr returns missing_key when the proxy is not configured, without network access', async () => {
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
    global.fetch = jest.fn() as unknown as typeof fetch;

    const result = await runLabelOcr('base64photo');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('missing_key');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('runLabelOcr converts a kJ label into a plausible kcal PendingEntry', async () => {
    mockFetchOnce(
      JSON.stringify({
        items: [
          {
            name: 'Weet-Bix',
            grams: 100,
            kcal_per_100g: 1500,
            energy_unit_detected: 'kJ',
            protein_per_100g: 12,
            carbs_per_100g: 70,
            fat_per_100g: 2,
            confidence: 'exact',
            assumptions: '',
          },
        ],
      })
    );

    const result = await runLabelOcr('base64photo');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].kcal).toBeCloseTo(358.5, 0);
    expect(result.entries[0].source).toBe('label_ocr');
  });

  it('runMealPhoto sends every photo in one request, and tells the prompt how many', async () => {
    mockFetchOnce(JSON.stringify({ items: [{ name: 'Curry', grams: 300, kcal_per_100g: 150, energy_unit_detected: 'kcal', protein_per_100g: 8, carbs_per_100g: 10, fat_per_100g: 8, confidence: 'low', assumptions: '' }] }));

    const result = await runMealPhoto(['PHOTO_A', 'PHOTO_B', 'PHOTO_C']);

    expect(result.ok).toBe(true);
    expect((global.fetch as jest.Mock).mock.calls).toHaveLength(1);
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string).payload;
    const content = body.messages[0].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    const images = content.filter((c) => c.type === 'image_url');
    expect(images.map((i) => i.image_url?.url)).toEqual([
      'data:image/jpeg;base64,PHOTO_A',
      'data:image/jpeg;base64,PHOTO_B',
      'data:image/jpeg;base64,PHOTO_C',
    ]);
    expect(content[0].text).toContain('3 photos of the SAME single meal');
  });

  it('runMealPhoto with one photo is a one-image request with the single-photo prompt', async () => {
    mockFetchOnce(JSON.stringify({ items: [{ name: 'Toast', grams: 40, kcal_per_100g: 260, energy_unit_detected: 'kcal', protein_per_100g: 9, carbs_per_100g: 48, fat_per_100g: 3, confidence: 'low', assumptions: '' }] }));
    await runMealPhoto('ONLY');
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body as string).payload;
    const content = body.messages[0].content as Array<{ type: string; text?: string }>;
    expect(content.filter((c) => c.type === 'image_url')).toHaveLength(1);
    expect(content[0].text).not.toContain('SAME single meal');
  });

  it('runMealPhoto fills micros as an estimate, runLabelOcr as label', async () => {
    const item = { name: 'Oats', grams: 100, kcal_per_100g: 370, energy_unit_detected: 'kcal', protein_per_100g: 13, carbs_per_100g: 60, fat_per_100g: 7, confidence: 'exact', assumptions: '', micros_per_100g: { fiber: 10, iron: null, sodium: -3 } };
    mockFetchOnce(JSON.stringify({ items: [item] }));
    const meal = await runMealPhoto('x');
    mockFetchOnce(JSON.stringify({ items: [item] }));
    const label = await runLabelOcr('x');
    if (!meal.ok || !label.ok) throw new Error('expected ok');
    expect(meal.entries[0].microsPer100g).toEqual({ fiber: 10 });
    expect(meal.entries[0].microsSource).toBe('estimate');
    expect(label.entries[0].microsSource).toBe('label');
  });

  it('runMealPhoto applies user quantity overrides on top of the model estimate', async () => {
    mockFetchOnce(
      JSON.stringify({
        items: [
          { name: 'Grilled chicken', grams: 120, kcal_per_100g: 165, energy_unit_detected: 'kcal', protein_per_100g: 31, carbs_per_100g: 0, fat_per_100g: 3.6, confidence: 'low', assumptions: 'visual estimate' },
        ],
      })
    );

    const result = await runMealPhoto('base64photo', {
      textNote: 'grilled chicken, about 150g',
      userQuantities: [{ name: 'chicken', grams: 150 }],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries[0].grams).toBe(150);
    expect(result.entries[0].confidence).toBe('high');
  });

  it('reports no_items (not a crash) when every item in the response is implausible', async () => {
    mockFetchOnce(
      JSON.stringify({
        items: [
          { name: 'Bad reading', grams: 100, kcal_per_100g: 5000, energy_unit_detected: 'kcal', protein_per_100g: 1, carbs_per_100g: 1, fat_per_100g: 1, confidence: 'low', assumptions: '' },
        ],
      })
    );

    const result = await runLabelOcr('base64photo');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('no_items');
  });
});

describe('runPotIngredientsPhoto', () => {
  beforeEach(() => {
    configureProxy();
  });

  afterEach(() => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
    global.fetch = ORIGINAL_FETCH;
  });

  it('maps raw ingredients from a photo into PendingEntry[] tagged meal_photo, applying the kJ rail', async () => {
    mockFetchOnce(
      JSON.stringify({
        items: [
          {
            name: 'Raw basmati rice',
            grams: 200,
            kcal_per_100g: 1500,
            energy_unit_detected: 'kJ',
            protein_per_100g: 7,
            carbs_per_100g: 78,
            fat_per_100g: 1,
            confidence: 'medium',
            assumptions: 'dry weight',
          },
        ],
      })
    );

    const result = await runPotIngredientsPhoto('base64photo');

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].source).toBe('meal_photo');
    expect(result.entries[0].grams).toBe(200);
    // 1500 kJ / 4.184 ≈ 358.5 kcal per 100 g, so 200 g ≈ 717 kcal — the
    // kJ rail ran rather than the 1500 being taken as kcal (which would
    // have been ~4x too high, PRD §6).
    expect(result.entries[0].kcal).toBeCloseTo(717, 0);
  });

  it('reports no_items when every item is implausible (unit-detection failure)', async () => {
    mockFetchOnce(
      JSON.stringify({
        items: [
          { name: 'Nonsense', grams: 100, kcal_per_100g: 9000, energy_unit_detected: 'kcal', protein_per_100g: 1, carbs_per_100g: 1, fat_per_100g: 1, confidence: 'low', assumptions: '' },
        ],
      })
    );

    const result = await runPotIngredientsPhoto('base64photo');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('no_items');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// PROXY ERROR MAPPING — the transport-level `CallError` kinds
// ('unauthorized' / 'model_not_permitted', openRouterClient.ts's
// classification) must reach the screens/capture-job queue as their own
// honest `AiRunResult.reason`, never collapsed into the generic 'network'
// bucket a plain HTTP failure gets.
// ═══════════════════════════════════════════════════════════════════════

describe('run* orchestration — proxy error mapping', () => {
  afterEach(() => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
    global.fetch = ORIGINAL_FETCH;
  });

  it("maps a proxy 401 to reason 'proxy_unauthorized', distinct from a generic network failure", async () => {
    configureProxy('https://proxy.example/api/ai', 'wrong-token');
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      statusText: '',
      json: async () => ({ error: { message: 'Unauthorized.' } }),
    })) as unknown as typeof fetch;

    const result = await runLabelOcr('base64photo');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('proxy_unauthorized');
    expect(result.reason).not.toBe('network');
  });

  it("maps the proxy's 400 'Model not permitted' to reason 'proxy_model_not_permitted'", async () => {
    configureProxy();
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 400,
      statusText: '',
      json: async () => ({ error: { message: 'Model not permitted by this proxy: openai/gpt-5-nano' } }),
    })) as unknown as typeof fetch;

    const result = await runLabelOcr('base64photo');

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('proxy_model_not_permitted');
    expect(result.detail).toContain('openai/gpt-5-nano');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// SERVING PHOTO — "nudge the pot's average".
//
// The one property that differs from every other `run*`: this path uses a
// SECOND contract, so it is the only caller of
// `callOpenRouterStructuredTyped`. That makes the interesting assertions
// (a) a food-shaped response is a parse failure here rather than a
// partial success, and (b) the clamp is applied on the way IN, so no
// caller — including a future debug screen — can ever hold an
// out-of-range multiplier.
// ═══════════════════════════════════════════════════════════════════════

describe('runServingPhotoAdjust', () => {
  const ctx: ServingPhotoContext = {
    potName: 'Chicken and rice',
    perGram: { kcal: 1.5, protein_g: 0.1, carbs_g: 0.2, fat_g: 0.05 },
  };

  beforeEach(() => {
    configureProxy();
  });

  afterEach(() => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
    global.fetch = ORIGINAL_FETCH;
  });

  it('returns missing_key when the proxy is not configured, without network access', async () => {
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
    global.fetch = jest.fn() as unknown as typeof fetch;

    const result = await runServingPhotoAdjust('base64photo', ctx);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('missing_key');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns the model adjustment, clamped on the way in', async () => {
    mockFetchOnce(JSON.stringify({ multiplier: 2.1, reason: 'More chicken than the batch average.', confidence: 'high' }));

    const result = await runServingPhotoAdjust('base64photo', ctx);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The model's 2.1 is kept as an honest report of what it saw, but the
    // number that leaves this function is already inside the bound.
    expect(result.adjustment.multiplier).toBe(SERVING_PHOTO_MAX_SCALE);
    expect(result.adjustment.reason).toBe('More chicken than the batch average.');
    expect(result.adjustment.confidence).toBe('high');
  });

  it('leaves an in-range multiplier and an honest 1.0 untouched', async () => {
    mockFetchOnce(JSON.stringify({ multiplier: 1.25, reason: 'More rice.', confidence: 'medium' }));
    const first = await runServingPhotoAdjust('base64photo', ctx);
    expect(first.ok && first.adjustment.multiplier).toBe(1.25);

    // The unusable-frame answer the prompt requires — an ordinary success,
    // not a failure, because the screen mid-log has nowhere to route one.
    mockFetchOnce(JSON.stringify({ multiplier: 1, reason: 'The photo is too blurry to judge this serving.', confidence: 'low' }));
    const second = await runServingPhotoAdjust('base64photo', ctx);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.adjustment.multiplier).toBe(1);
    expect(second.adjustment.reason).toContain('too blurry');
  });

  it('rejects a food-shaped response as a parse failure rather than accepting it', async () => {
    // The two contracts are different shapes. This is the assertion that
    // the serving-photo path really is validating against its own schema
    // and not silently reusing the food guard.
    mockFetchOnce(JSON.stringify({ items: [{ name: 'Rice', grams: 100, kcal_per_100g: 130, confidence: 'high' }] }));

    const result = await runServingPhotoAdjust('base64photo', ctx);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('parse_failed');
  });

  it("maps a proxy 401 to 'proxy_unauthorized' — the same switch every other run uses", async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      statusText: '',
      json: async () => ({ error: { message: 'Unauthorized.' } }),
    })) as unknown as typeof fetch;

    const result = await runServingPhotoAdjust('base64photo', ctx);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('proxy_unauthorized');
  });

  it("maps a plain 500 to 'service', not a proxy-specific reason", async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      json: async () => ({}),
    })) as unknown as typeof fetch;

    const result = await runServingPhotoAdjust('base64photo', ctx);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('service');
    expect(result.detail).toContain('500');
  });

  it("maps a thrown fetch to 'network'", async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('boom');
    }) as unknown as typeof fetch;

    const result = await runServingPhotoAdjust('base64photo', ctx);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('network');
    expect(result.detail).toContain('boom');
  });
});
