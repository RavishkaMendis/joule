// ═══════════════════════════════════════════════════════════════════════
// STRUCTURED OUTPUT SCHEMA — PRD §8
//
// One schema, shared by all three AI paths (label OCR, meal photo, pot
// ingredients). Forcing structured output (`response_format: json_schema`
// with `strict: true`) is what lets us skip a separate parsing/regex
// layer — the model returns exactly this shape or the call fails
// structurally.
//
// Written in the OpenAPI-3.0-subset dialect (optionality = absence from
// `required`) because that is the compact form to author by hand;
// `schemaConverter.ts` mechanically translates it into the OpenAI strict
// form the API actually enforces (`additionalProperties: false`, every
// property listed in `required`, optionality expressed as a `null` union).
//
// `energy_unit_detected` is the field the whole kJ trap (PRD §6) hinges
// on: Australian nutrition panels print kJ, and if the model doesn't
// tell us which unit it read, every downstream number is silently ~4x
// too high. See mapToPendingEntry.ts for where this gets converted.
//
// ⚠️ 2026-09-29: this file was provider-neutralised when Google Gemini
// was removed (see openRouterClient.ts's header). The two type names
// below used to be `GeminiFoodItem`/`GeminiStructuredResponse` and the
// schema `GEMINI_RESPONSE_SCHEMA` — renamed, not reshaped. Nothing about
// the food-estimate shape was ever Google-specific: it is Joule's own
// contract, and OpenRouter is the only provider that now has to satisfy
// it.
// ═══════════════════════════════════════════════════════════════════════

import { NUTRIENT_IDS } from '../nutrients';

/**
 * Micronutrients per 100 g as the model reports them — keys are EXACTLY the
 * registry ids in `../nutrients` (each in that nutrient's own unit). Every
 * key is optional: absent/null means "not printed / not knowable", which
 * downstream is UNKNOWN, never zero. Typed as a plain record because the
 * model is untrusted — `mapToPendingEntry.sanitizeMicros` is what narrows
 * it to registry ids with finite, non-negative, physically possible values.
 */
export type FoodEstimateMicros = Record<string, number | null | undefined>;

/** One food item as the model reports it, before unit conversion/validation. */
export type FoodEstimateItem = {
  name: string;
  grams: number;
  kcal_per_100g: number;
  energy_unit_detected: 'kcal' | 'kJ';
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  confidence: 'exact' | 'high' | 'medium' | 'low';
  assumptions: string;
  /** Optional — label OCR transcribes what is printed; photo paths estimate. See `FoodEstimateMicros`. */
  micros_per_100g?: FoodEstimateMicros | null;
};

/** Top-level shape of every structured response used by this app. */
export type StructuredFoodResponse = {
  items: FoodEstimateItem[];
};

/**
 * The micros object as a schema node: one optional number per registry id.
 * Built from `NUTRIENT_IDS` so the schema, the prompts and the UI can never
 * disagree about a nutrient's key. No `required` list on purpose — and
 * `schemaConverter` then turns each optional key into a nullable one and
 * lists every key in `required`, which is what OpenAI strict mode demands.
 */
const MICROS_PER_100G_SCHEMA = {
  type: 'object',
  properties: Object.fromEntries(NUTRIENT_IDS.map((id) => [id, { type: 'number' }])),
} as const;

/** The food-estimate contract above, as a JSON Schema node (see the file header for the dialect). */
export const FOOD_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          grams: { type: 'number' },
          kcal_per_100g: { type: 'number' },
          energy_unit_detected: { type: 'string', enum: ['kcal', 'kJ'] },
          protein_per_100g: { type: 'number' },
          carbs_per_100g: { type: 'number' },
          fat_per_100g: { type: 'number' },
          confidence: { type: 'string', enum: ['exact', 'high', 'medium', 'low'] },
          assumptions: { type: 'string' },
          micros_per_100g: MICROS_PER_100G_SCHEMA,
        },
        required: [
          'name',
          'grams',
          'kcal_per_100g',
          'energy_unit_detected',
          'protein_per_100g',
          'carbs_per_100g',
          'fat_per_100g',
          'confidence',
          'assumptions',
        ],
      },
    },
  },
  required: ['items'],
} as const;

/**
 * Runtime guard for a parsed JSON blob before it's trusted as
 * `StructuredFoodResponse`. The response schema constrains generation but
 * does not guarantee the transport handed back valid JSON (truncated
 * output, a provider that ignored `response_format`, a safety-filtered
 * response), so this still earns its keep.
 */
export function isStructuredFoodResponse(value: unknown): value is StructuredFoodResponse {
  if (typeof value !== 'object' || value === null) return false;
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return false;
  return items.every(isFoodEstimateItem);
}

function isFoodEstimateItem(value: unknown): value is FoodEstimateItem {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === 'string' &&
    typeof v.grams === 'number' &&
    typeof v.kcal_per_100g === 'number' &&
    (v.energy_unit_detected === 'kcal' || v.energy_unit_detected === 'kJ') &&
    typeof v.protein_per_100g === 'number' &&
    typeof v.carbs_per_100g === 'number' &&
    typeof v.fat_per_100g === 'number' &&
    (v.confidence === 'exact' || v.confidence === 'high' || v.confidence === 'medium' || v.confidence === 'low') &&
    typeof v.assumptions === 'string' &&
    // Optional and deliberately lenient: a malformed micros blob must cost
    // the item its micros (sanitizeMicros drops it), never the whole response.
    (v.micros_per_100g === undefined || v.micros_per_100g === null || typeof v.micros_per_100g === 'object')
  );
}

// ═══════════════════════════════════════════════════════════════════════
// SERVING-PHOTO CONTRACT — a SECOND, much smaller contract, sibling to
// the food one above.
//
// A pot's kcal_per_g is a BATCH AVERAGE. When the user serves a portion
// that isn't average (more chicken, less rice than the batch), the batch
// average misprices that serving. The photo's whole job is to answer one
// question: "how does this portion differ from the batch average?" — so
// it returns a single bounded multiplier plus a one-sentence reason, and
// nothing else. It deliberately does NOT return grams or macros: the pot's
// per-gram values remain the only source of truth, and this only scales
// how much of that basis this one serving represents.
//
// ⚠️ THE BOUND IS OURS, NOT THE MODEL'S. The prompt asks for an honest
// number, but the schema cannot enforce a range and a model can return
// 2.1. `clampServingPhotoScale` is the safety rail that stops a bad
// response from doubling someone's dinner — it is applied on the way in
// (runs.ts) AND again on the way to the DB (potActions), because the
// bound is a property of what this app is willing to write, not of what
// any particular response happened to say.
// ═══════════════════════════════════════════════════════════════════════

/** One serving-photo adjustment as the model reports it, before clamping. */
export type ServingPhotoAdjustment = {
  /**
   * How this portion compares to the pot's batch average, as a factor.
   * 1.0 means "looks like an average serving". The model's raw guess —
   * clamped by `clampServingPhotoScale` before anything uses it.
   */
  multiplier: number;
  /**
   * One sentence naming which component is over/under-represented, shown
   * to the user verbatim.
   *
   * ⚠️ This string is NEVER STORED — only `photo_scale` reaches the
   * database (food_entry.photo_scale). That is deliberate, and it is the
   * same rule ConfirmSheet's `assumptions` follow: this is the sentence
   * shown at the moment of the decision, explaining the number the user is
   * about to accept, not a fact about the entry. Persisting it would
   * invent a historical claim ("the model said the plate was mostly
   * chicken") that later edits to the entry would make untrue, and there
   * is nothing in the app that would read it back. The decision it
   * justified is already recorded — as the multiplier.
   */
  reason: string;
  confidence: 'high' | 'medium' | 'low';
};

/**
 * Lower rail. A portion can look lighter than the batch average, but a
 * photo of a plate is a rough instrument — 0.7 is as far as this app is
 * willing to let one drag a serving down.
 */
export const SERVING_PHOTO_MIN_SCALE = 0.7;

/** Upper rail — see `SERVING_PHOTO_MIN_SCALE`. Symmetric on purpose. */
export const SERVING_PHOTO_MAX_SCALE = 1.4;

/** The serving-photo contract above, as a JSON Schema node (same dialect as FOOD_RESPONSE_SCHEMA). */
export const SERVING_PHOTO_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    multiplier: { type: 'number' },
    reason: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: ['multiplier', 'reason', 'confidence'],
} as const;

/** Runtime guard — same rationale as `isStructuredFoodResponse` above. */
export function isServingPhotoResponse(value: unknown): value is ServingPhotoAdjustment {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.multiplier === 'number' &&
    typeof v.reason === 'string' &&
    (v.confidence === 'high' || v.confidence === 'medium' || v.confidence === 'low')
  );
}

/**
 * Clamps a model-supplied multiplier into `[SERVING_PHOTO_MIN_SCALE,
 * SERVING_PHOTO_MAX_SCALE]`. A total function, deliberately: there is no
 * input for which returning "no adjustment" is not the right answer.
 *
 * NaN and ±Infinity fall back to 1.0 rather than being clamped, because
 * `Math.min`/`Math.max` propagate NaN — a plain clamp would turn a
 * malformed response into a NaN gram weight and write it to the log. 1.0
 * means "the pot's average", i.e. exactly today's behaviour.
 */
export function clampServingPhotoScale(raw: number): number {
  if (!Number.isFinite(raw)) return 1;
  return Math.min(SERVING_PHOTO_MAX_SCALE, Math.max(SERVING_PHOTO_MIN_SCALE, raw));
}
