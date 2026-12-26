// The client fails closed without consent, gives up on a hung request, and
// refuses impossible model output.

const mockAllowed = jest.fn(async () => true);
jest.mock('../consentGate', () => ({ aiSendAllowed: () => mockAllowed() }));

import { TIMEOUT_MS } from '../../fetchWithTimeout';
import { callOpenRouterStructured, OPENROUTER_MODELS } from '../openRouterClient';
import { mapResponseToPendingEntries } from '../mapToPendingEntry';
import { runMealPhoto } from '../runs';
import type { FoodEstimateItem } from '../schema';

const item: FoodEstimateItem = {
  name: 'Rice',
  grams: 200,
  kcal_per_100g: 130,
  energy_unit_detected: 'kcal',
  protein_per_100g: 3,
  carbs_per_100g: 28,
  fat_per_100g: 0.3,
  confidence: 'low',
  assumptions: '',
};
const reply = (items: unknown[]) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ items }) } }] }),
});
const originalFetch = global.fetch;

beforeEach(() => {
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 't';
  mockAllowed.mockResolvedValue(true);
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('consent', () => {
  it('sends nothing without it, and says so with a typed reason', async () => {
    mockAllowed.mockResolvedValue(false);
    global.fetch = jest.fn() as unknown as typeof fetch;

    expect(await runMealPhoto('AAAA')).toEqual({ ok: false, reason: 'consent_required' });
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('a hung request', () => {
  it.each(['headers', 'body'])('gives up while waiting for the %s', async (stage) => {
    jest.useFakeTimers();
    const never = new Promise<never>(() => {});
    const fetchImpl = jest.fn(() =>
      stage === 'headers' ? never : Promise.resolve({ ok: true, status: 200, json: () => never })
    ) as unknown as typeof fetch;

    const pending = callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'p', undefined, fetchImpl);
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS.ai + 1);

    expect(await pending).toEqual({
      ok: false,
      error: { kind: 'network_error', message: 'This is taking too long. Check your connection and try again.' },
    });
  });

  it('reports 429 as too many requests', async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 429, statusText: '', json: async () => ({}) })) as never;
    expect(await runMealPhoto('AAAA')).toMatchObject({ ok: false, reason: 'rate_limited' });
  });
});

describe('model output', () => {
  it.each([
    ['negative grams', { grams: -5 }],
    ['enormous grams', { grams: 90_000 }],
    ['infinite grams', { grams: Infinity }],
    ['negative protein', { protein_per_100g: -1 }],
    ['120 g of fat per 100 g', { fat_per_100g: 120 }],
    ['macros over the food weight', { protein_per_100g: 60, carbs_per_100g: 60 }],
    ['a NaN macro', { carbs_per_100g: NaN }],
    ['no name', { name: '   ' }],
    ['negative energy', { kcal_per_100g: -1 }],
    ['unreadably high kJ', { kcal_per_100g: 9000, energy_unit_detected: 'kJ' as const }],
  ])('drops an item with %s', (_label, patch) => {
    const out = mapResponseToPendingEntries({ items: [{ ...item, ...patch }] }, 'meal_photo');
    expect(out.entries).toHaveLength(0);
    expect(out.rejected).toHaveLength(1);
  });

  it('trims an endless name, and reads a label with no amount as 100 g', () => {
    const [entry] = mapResponseToPendingEntries(
      { items: [{ ...item, name: 'x'.repeat(500), grams: 0 }] },
      'label_ocr'
    ).entries;
    expect(entry.name).toHaveLength(120);
    expect(entry.grams).toBe(100);
  });

  it('tells the owner when an item was left out', async () => {
    global.fetch = jest.fn(async () => reply([item, { ...item, grams: -1 }])) as never;
    const result = await runMealPhoto('AAAA');
    if (!result.ok) throw new Error('expected entries');
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].assumptions).toMatch(/1 item left out/);
  });
});
