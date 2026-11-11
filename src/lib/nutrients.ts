// ═══════════════════════════════════════════════════════════════════════
// nutrients.ts — the micronutrient registry. ORCHESTRATOR-OWNED CONTRACT.
//
// Every micronutrient Joule knows about is defined here exactly once:
// its id, display unit, Open Food Facts key, and Australian reference
// value. The data layer (Open Food Facts parsing, storage), the AI layer
// (estimates from photos) and the UI (daily report) all import these ids
// rather than spelling nutrient names themselves — so a nutrient cannot be
// "fibre" in one file and "fiber_g" in another.
//
// Scope is deliberately the set a food database or a label can actually
// supply. Cronometer tracks ~80 nutrients because it is backed by lab
// composition tables; Joule's sources are Open Food Facts (packaged foods,
// patchy coverage beyond the label minimum) and AI photo estimates (rough).
// Shipping 80 rows that are blank for 90% of entries would make the report
// look broken. These 16 are the ones that show up often enough to total.
//
// Reference values: NHMRC Nutrient Reference Values for Australia and New
// Zealand, adults 19–50. RDI where one exists, otherwise AI (Adequate
// Intake). Sodium uses the Suggested Dietary Target (2000 mg) as a ceiling,
// not a goal. Saturated fat and sugars have no NRV, so they carry `null`
// and the report shows the amount only — inventing a target for them
// would put a number on screen with nothing behind it.
//
// ⚠️ HONESTY RULE (same spirit as "missing data is never imputed"):
// a day's micronutrient total is only ever the sum of entries that HAD a
// value. The report must say how many of the day's entries contributed
// ("based on 5 of 8 entries"), and must never present a partial total as
// if it were the day's intake. A missing value is unknown, never zero.
// ═══════════════════════════════════════════════════════════════════════

export type NutrientUnit = 'g' | 'mg' | 'µg';

export type NutrientId =
  | 'fiber'
  | 'sugars'
  | 'saturated_fat'
  | 'sodium'
  | 'potassium'
  | 'calcium'
  | 'iron'
  | 'magnesium'
  | 'zinc'
  | 'vitamin_a'
  | 'vitamin_c'
  | 'vitamin_d'
  | 'vitamin_e'
  | 'vitamin_k'
  | 'vitamin_b12'
  | 'folate';

export type NutrientGroup = 'carbs_fats' | 'minerals' | 'vitamins';

/** How the reference value should be read. A 'limit' is a ceiling, never a goal. */
export type NutrientKind = 'target' | 'limit' | 'info';

export type NutrientDef = {
  id: NutrientId;
  label: string;
  unit: NutrientUnit;
  group: NutrientGroup;
  kind: NutrientKind;
  /**
   * Open Food Facts `nutriments` key stem. OFF exposes `${offKey}_100g`
   * normalised to GRAMS for every nutrient, with the originally entered
   * unit in `${offKey}_unit`. Converting grams → this def's `unit` is the
   * parser's job (×1000 for mg, ×1e6 for µg) — verify against live data,
   * don't trust this comment.
   */
  offKey: string;
  /** Reference value per day in `unit`, by sex. null = no NRV exists. */
  reference: { male: number; female: number } | null;
};

export const NUTRIENTS: readonly NutrientDef[] = [
  { id: 'fiber', label: 'Fibre', unit: 'g', group: 'carbs_fats', kind: 'target', offKey: 'fiber', reference: { male: 30, female: 25 } },
  { id: 'sugars', label: 'Sugars', unit: 'g', group: 'carbs_fats', kind: 'info', offKey: 'sugars', reference: null },
  { id: 'saturated_fat', label: 'Saturated fat', unit: 'g', group: 'carbs_fats', kind: 'info', offKey: 'saturated-fat', reference: null },

  { id: 'sodium', label: 'Sodium', unit: 'mg', group: 'minerals', kind: 'limit', offKey: 'sodium', reference: { male: 2000, female: 2000 } },
  { id: 'potassium', label: 'Potassium', unit: 'mg', group: 'minerals', kind: 'target', offKey: 'potassium', reference: { male: 3800, female: 2800 } },
  { id: 'calcium', label: 'Calcium', unit: 'mg', group: 'minerals', kind: 'target', offKey: 'calcium', reference: { male: 1000, female: 1000 } },
  { id: 'iron', label: 'Iron', unit: 'mg', group: 'minerals', kind: 'target', offKey: 'iron', reference: { male: 8, female: 18 } },
  { id: 'magnesium', label: 'Magnesium', unit: 'mg', group: 'minerals', kind: 'target', offKey: 'magnesium', reference: { male: 420, female: 320 } },
  { id: 'zinc', label: 'Zinc', unit: 'mg', group: 'minerals', kind: 'target', offKey: 'zinc', reference: { male: 14, female: 8 } },

  { id: 'vitamin_a', label: 'Vitamin A', unit: 'µg', group: 'vitamins', kind: 'target', offKey: 'vitamin-a', reference: { male: 900, female: 700 } },
  { id: 'vitamin_c', label: 'Vitamin C', unit: 'mg', group: 'vitamins', kind: 'target', offKey: 'vitamin-c', reference: { male: 45, female: 45 } },
  { id: 'vitamin_d', label: 'Vitamin D', unit: 'µg', group: 'vitamins', kind: 'target', offKey: 'vitamin-d', reference: { male: 5, female: 5 } },
  { id: 'vitamin_e', label: 'Vitamin E', unit: 'mg', group: 'vitamins', kind: 'target', offKey: 'vitamin-e', reference: { male: 10, female: 7 } },
  { id: 'vitamin_k', label: 'Vitamin K', unit: 'µg', group: 'vitamins', kind: 'target', offKey: 'vitamin-k', reference: { male: 70, female: 60 } },
  { id: 'vitamin_b12', label: 'Vitamin B12', unit: 'µg', group: 'vitamins', kind: 'target', offKey: 'vitamin-b12', reference: { male: 2.4, female: 2.4 } },
  { id: 'folate', label: 'Folate', unit: 'µg', group: 'vitamins', kind: 'target', offKey: 'vitamin-b9', reference: { male: 400, female: 400 } },
] as const;

export const NUTRIENT_IDS: readonly NutrientId[] = NUTRIENTS.map((n) => n.id);

const BY_ID: ReadonlyMap<NutrientId, NutrientDef> = new Map(NUTRIENTS.map((n) => [n.id, n]));

export function getNutrient(id: NutrientId): NutrientDef {
  const def = BY_ID.get(id);
  if (!def) throw new Error(`Unknown nutrient id: ${id}`);
  return def;
}

export function isNutrientId(value: string): value is NutrientId {
  return BY_ID.has(value as NutrientId);
}

/**
 * Micronutrient amounts per 100 g of a food, in each nutrient's own `unit`.
 * Sparse by design: an absent key means UNKNOWN, never zero. A food that
 * genuinely contains none of a nutrient carries an explicit 0.
 */
export type MicrosPer100g = Partial<Record<NutrientId, number>>;

/**
 * Where a set of micronutrient values came from. A photo estimate of a
 * curry's vitamin K is not the same evidence as a printed label, and the
 * report shows which is which — the "confidence always visible" rule.
 */
export type MicrosSource = 'label' | 'database' | 'estimate';

/** Scale per-100g micros to an absolute amount for `grams` of the food. */
export function scaleMicros(per100g: MicrosPer100g, grams: number): MicrosPer100g {
  const out: MicrosPer100g = {};
  if (!Number.isFinite(grams) || grams < 0) return out;
  for (const id of NUTRIENT_IDS) {
    const v = per100g[id];
    if (v === undefined || !Number.isFinite(v) || v < 0) continue;
    out[id] = (v * grams) / 100;
  }
  return out;
}
