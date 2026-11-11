// ═══════════════════════════════════════════════════════════════════════
// SERVING PHOTO — the bounded multiplier contract, its prompt, and its
// safety rail.
//
// Three separate properties, one file, because they only mean anything
// together: the prompt asks for an honest raw number, the schema states
// the shape, and `clampServingPhotoScale` is the only thing standing
// between a model that answers 2.1 and a dinner that doubles. A test for
// the clamp alone would not notice the prompt being rewritten to ask for
// a photo-and-grams estimate, which is the failure that makes the clamp
// irrelevant.
//
// The prompt assertions are deliberately about what the prompt REFUSES to
// ask for. The whole design (see prompts.ts) is that the pot's per-gram
// basis is the source of truth and this call only reports how one plate
// sat against it — so the useful assertions are "it states a baseline"
// and "it says not to restate it".
// ═══════════════════════════════════════════════════════════════════════

import {
  clampServingPhotoScale,
  isServingPhotoResponse,
  SERVING_PHOTO_MAX_SCALE,
  SERVING_PHOTO_MIN_SCALE,
  SERVING_PHOTO_RESPONSE_SCHEMA,
} from '../schema';
import { buildServingPhotoPrompt, type ServingPhotoContext } from '../prompts';
import { convertToOpenAiStrictSchema, type JsonSchemaNode } from '../schemaConverter';

const CTX: ServingPhotoContext = {
  potName: 'Chicken and rice',
  perGram: { kcal: 1.5, protein_g: 0.1, carbs_g: 0.2, fat_g: 0.05 },
};

describe('clampServingPhotoScale', () => {
  it('pulls a too-high model answer down to the ceiling', () => {
    // The headline case: a model that answers 2.1 must not be able to
    // double someone's dinner.
    expect(clampServingPhotoScale(2.1)).toBe(SERVING_PHOTO_MAX_SCALE);
  });

  it('lifts a too-low model answer up to the floor', () => {
    expect(clampServingPhotoScale(0.5)).toBe(SERVING_PHOTO_MIN_SCALE);
  });

  it('leaves an in-range value untouched, including both bounds exactly', () => {
    expect(clampServingPhotoScale(1.0)).toBe(1.0);
    expect(clampServingPhotoScale(1.25)).toBe(1.25);
    expect(clampServingPhotoScale(SERVING_PHOTO_MIN_SCALE)).toBe(SERVING_PHOTO_MIN_SCALE);
    expect(clampServingPhotoScale(SERVING_PHOTO_MAX_SCALE)).toBe(SERVING_PHOTO_MAX_SCALE);
  });

  it('falls back to 1.0 — not a clamp — for NaN and ±Infinity', () => {
    // Math.min/Math.max propagate NaN, so a plain clamp would turn a
    // malformed response into a NaN gram weight and write it to the log.
    // 1.0 means "the pot's average", i.e. exactly the pre-feature behaviour.
    expect(clampServingPhotoScale(NaN)).toBe(1);
    expect(clampServingPhotoScale(Infinity)).toBe(1);
    expect(clampServingPhotoScale(-Infinity)).toBe(1);
  });

  it('is a total function — every input returns a finite, in-range number', () => {
    const inputs = [NaN, Infinity, -Infinity, 0, -1, 1e9, -1e9, 0.7, 1.4, 1.4000001];
    for (const raw of inputs) {
      const out = clampServingPhotoScale(raw);
      expect(Number.isFinite(out)).toBe(true);
      expect(out).toBeGreaterThanOrEqual(SERVING_PHOTO_MIN_SCALE);
      expect(out).toBeLessThanOrEqual(SERVING_PHOTO_MAX_SCALE);
    }
  });
});

describe('isServingPhotoResponse', () => {
  it('accepts a well-formed adjustment', () => {
    expect(isServingPhotoResponse({ multiplier: 1.2, reason: 'More chicken.', confidence: 'high' })).toBe(true);
  });

  it('accepts an out-of-range multiplier — the guard checks shape, the clamp owns the bound', () => {
    // Deliberate: rejecting it here would turn a usable answer into a
    // transport failure, and the clamp already makes the number safe.
    expect(isServingPhotoResponse({ multiplier: 9, reason: 'x', confidence: 'low' })).toBe(true);
  });

  it('rejects anything missing a required field or carrying a bad confidence', () => {
    expect(isServingPhotoResponse(null)).toBe(false);
    expect(isServingPhotoResponse('nope')).toBe(false);
    expect(isServingPhotoResponse({ reason: 'x', confidence: 'high' })).toBe(false);
    expect(isServingPhotoResponse({ multiplier: 1, confidence: 'high' })).toBe(false);
    expect(isServingPhotoResponse({ multiplier: 1, reason: 'x' })).toBe(false);
    expect(isServingPhotoResponse({ multiplier: '1.2', reason: 'x', confidence: 'high' })).toBe(false);
    expect(isServingPhotoResponse({ multiplier: 1, reason: 'x', confidence: 'exact' })).toBe(false);
  });
});

describe('SERVING_PHOTO_RESPONSE_SCHEMA in OpenAI strict mode', () => {
  it('converts to a strict object with every property required', () => {
    const converted = convertToOpenAiStrictSchema(SERVING_PHOTO_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
    expect(converted.type).toBe('object');
    expect(converted.additionalProperties).toBe(false);
    expect((converted.required as string[]).sort()).toEqual(['confidence', 'multiplier', 'reason']);
  });

  it('preserves the confidence enum', () => {
    const converted = convertToOpenAiStrictSchema(SERVING_PHOTO_RESPONSE_SCHEMA as unknown as JsonSchemaNode);
    const confidence = (converted.properties as Record<string, JsonSchemaNode>).confidence;
    expect(confidence.type).toBe('string');
    expect(confidence.enum).toEqual(['high', 'medium', 'low']);
  });
});

describe('buildServingPhotoPrompt', () => {
  const prompt = buildServingPhotoPrompt(CTX);

  it('names the pot and states the batch average as per-100g, not per-gram', () => {
    // "0.15 g protein per gram" is not a number anyone can reason about;
    // "15 g protein per 100 g" is. The prompt restates the pot's basis in
    // the unit a vision model can actually compare a plate against.
    expect(prompt).toContain('Chicken and rice');
    expect(prompt).toContain('150 kcal');
    expect(prompt).toContain('20 g carbs');
  });

  it('tells the model the average is not its to restate, and to return only a multiplier', () => {
    expect(prompt).toContain('NOT yours to restate');
    expect(prompt).toMatch(/do NOT estimate grams, calories, or macros/i);
  });

  it('requires a 1.0 answer with an honest reason for an unusable frame — never a failure', () => {
    // The screen is mid-log and has nowhere to route an AI error to, so a
    // blurry photo or a closed lid must come back as an ordinary answer.
    expect(prompt).toContain('return multiplier 1.0');
    expect(prompt).toContain('NEVER return an error');
  });

  it('asks for a one-sentence reason shown to the user verbatim', () => {
    expect(prompt).toMatch(/ONE short sentence/);
    expect(prompt).toContain('shown to the user verbatim');
  });
});

describe('buildServingPhotoPrompt — optional owner note', () => {
  it('is unchanged when there is no note (or only whitespace)', () => {
    expect(buildServingPhotoPrompt({ ...CTX, textNote: '   ' })).toBe(buildServingPhotoPrompt(CTX));
    expect(buildServingPhotoPrompt(CTX)).not.toContain('owner added this note');
  });

  it('includes the note as context, without widening the output contract', () => {
    const prompt = buildServingPhotoPrompt({ ...CTX, textNote: 'mostly chicken, picked the peas out' });
    expect(prompt).toContain('mostly chicken, picked the peas out');
    expect(prompt).toContain('you still return only the multiplier, reason and confidence');
    // the never-fail rule still comes after it
    expect(prompt.indexOf('owner added this note')).toBeLessThan(prompt.indexOf('NEVER return an error'));
  });
});
