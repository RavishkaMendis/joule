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
};

/** Top-level shape of every structured response used by this app. */
export type StructuredFoodResponse = {
  items: FoodEstimateItem[];
};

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
    typeof v.assumptions === 'string'
  );
}
