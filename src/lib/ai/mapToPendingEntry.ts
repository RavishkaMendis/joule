// ═══════════════════════════════════════════════════════════════════════
// AI RESPONSE → PendingEntry MAPPING
//
// Pure, dependency-free functions so this layer is testable against
// fixture JSON without ever touching the network (per task brief: "test
// the parsing/mapping layer against fixture JSON — never hit the live
// API in tests").
//
// Two PRD rules enforced here, both non-negotiable:
//
//   §6 the kJ trap — Australian nutrition panels print kJ. When
//   `energy_unit_detected === 'kJ'`, every per-100g energy figure is
//   converted with `kjToKcal` BEFORE it is scaled to absolute grams, and
//   every result is gated through `isPlausibleKcalPer100g` (0-900).
//   Getting the order of operations wrong (scaling before converting, or
//   skipping the gate) reintroduces the ~4x bug this field exists to
//   prevent.
//
//   §7.4 the meal-photo annotation rule — "the model identifies
//   components; the user's stated quantities always win." Where the
//   user gave an explicit gram amount for an item, that number overrides
//   whatever the model estimated, and the merged entry is never marked
//   `low` confidence purely because the model's own guess was low — the
//   user just corrected it.
//
// Provider-neutral by design: this layer only ever sees the shape in
// schema.ts, never a vendor envelope. It was written against Gemini and
// kept its name when OpenRouter became the only provider (2026-09-29) —
// `mapGeminiItemToPendingEntry` → `mapItemToPendingEntry`, and the
// now-meaningless `applyProviderConfidenceCap` deleted. See
// openRouterClient.ts's header.
// ═══════════════════════════════════════════════════════════════════════

import type { EntryConfidence, EntrySource, PendingEntry } from '../pendingEntry';
import { isPlausibleKcalPer100g, kjToKcal } from '../pendingEntry';
import type { FoodEstimateItem, FoodEstimateMicros, StructuredFoodResponse } from './schema';
import { NUTRIENTS, type MicrosPer100g, type MicrosSource } from '../nutrients';

export type MapItemResult =
  | { ok: true; entry: PendingEntry }
  | { ok: false; reason: string; item: FoodEstimateItem };

/** Limits on model output; anything outside is a misread, not a food. */
const MAX_NAME_CHARS = 120;
const MAX_ITEM_GRAMS = 5000;
/** Protein + carbs + fat cannot exceed the food's own weight; 5 g of slack for label rounding. */
const MAX_MACRO_SUM_G = 105;
const MAX_ASSUMPTION_CHARS = 500;

/**
 * Converts a single model item's per-100g energy figure to kcal,
 * honoring `energy_unit_detected`. This is the one place `kjToKcal` is
 * called from the AI paths — keep it that way so there is exactly one
 * seam to test and audit.
 */
export function normalizeKcalPer100g(item: Pick<FoodEstimateItem, 'kcal_per_100g' | 'energy_unit_detected'>): number {
  return item.energy_unit_detected === 'kJ' ? kjToKcal(item.kcal_per_100g) : item.kcal_per_100g;
}

/**
 * Narrows the model's untrusted `micros_per_100g` to a registry-keyed
 * `MicrosPer100g`: unknown keys, nulls, negatives and non-finite numbers are
 * dropped (missing is UNKNOWN, never 0), and so is anything physically
 * impossible — more than 100 g of a nutrient in 100 g of food, which is
 * what a µg/mg mix-up produces. Returns `undefined` when nothing survives,
 * so an entry never carries an empty-but-present micros object.
 */
export function sanitizeMicros(raw: FoodEstimateMicros | null | undefined): MicrosPer100g | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const out: MicrosPer100g = {};
  for (const def of NUTRIENTS) {
    const v = raw[def.id];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) continue;
    const grams = def.unit === 'g' ? v : def.unit === 'mg' ? v / 1e3 : v / 1e6;
    if (grams > 100) continue;
    out[def.id] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Provenance of a response's micros: a printed label is `'label'`; every
 * photo-based path is an `'estimate'` (a curry's vitamin K from a photo is
 * not the same evidence as a panel).
 */
export function microsSourceFor(source: EntrySource): MicrosSource {
  return source === 'label_ocr' ? 'label' : 'estimate';
}

/**
 * Maps one model item to a PendingEntry, applying the kJ conversion and
 * the 0-900 plausibility rail. Returns a discriminated result rather than
 * throwing so a caller can drop just the bad item and keep the rest of a
 * multi-item response (PRD: never dead-end the user over one bad line).
 */
export function mapItemToPendingEntry(
  item: FoodEstimateItem,
  source: EntrySource,
  rawInput?: string
): MapItemResult {
  const kcalPer100g = normalizeKcalPer100g(item);

  if (!isPlausibleKcalPer100g(kcalPer100g)) {
    return {
      ok: false,
      reason: `kcal_per_100g ${kcalPer100g.toFixed(0)} (from ${item.kcal_per_100g} ${item.energy_unit_detected}) is outside the plausible 0-900 range`,
      item,
    };
  }

  const name = item.name.trim().slice(0, MAX_NAME_CHARS);
  if (name.length === 0) return { ok: false, reason: 'item has no name', item };

  // A label is read per 100 g, so a missing amount there just means 100 g.
  const grams = source === 'label_ocr' && !(item.grams > 0) ? 100 : item.grams;
  if (!Number.isFinite(grams) || grams <= 0 || grams > MAX_ITEM_GRAMS) {
    return { ok: false, reason: `grams ${item.grams} is not a plausible amount`, item };
  }

  const macros = [item.protein_per_100g, item.carbs_per_100g, item.fat_per_100g];
  if (!macros.every((v) => Number.isFinite(v) && v >= 0 && v <= 100) || macros[0] + macros[1] + macros[2] > MAX_MACRO_SUM_G) {
    return { ok: false, reason: `macros ${macros.join('/')} per 100 g are impossible`, item };
  }

  // An unreadable label comes back as zeros the model admits it guessed. Water
  // and diet drinks also read zero, but from a panel it could actually see.
  if (source === 'label_ocr' && item.confidence === 'low' && kcalPer100g === 0 && macros.every((v) => v === 0)) {
    return { ok: false, reason: 'nothing readable on the label', item };
  }

  const scale = grams / 100;
  const per100g = {
    kcal: kcalPer100g,
    protein_g: item.protein_per_100g,
    carbs_g: item.carbs_per_100g,
    fat_g: item.fat_per_100g,
  };

  const entry: PendingEntry = {
    name,
    grams,
    kcal: per100g.kcal * scale,
    protein_g: per100g.protein_g * scale,
    carbs_g: per100g.carbs_g * scale,
    fat_g: per100g.fat_g * scale,
    confidence: item.confidence,
    source,
    per100g,
    assumptions: item.assumptions.slice(0, MAX_ASSUMPTION_CHARS) || undefined,
    rawInput,
  };

  const micros = sanitizeMicros(item.micros_per_100g);
  if (micros) {
    entry.microsPer100g = micros;
    entry.microsSource = microsSourceFor(source);
  }

  return { ok: true, entry };
}

export type MapResponseResult = {
  entries: PendingEntry[];
  /** Items dropped for failing the plausibility rail, with a reason each (surfaced for debugging, not shown raw to the user). */
  rejected: { item: FoodEstimateItem; reason: string }[];
};

/**
 * Maps a full structured response to PendingEntry[], keeping good items
 * and setting aside bad ones rather than failing the whole batch — meal
 * photos and pot-ingredient shots routinely contain several items, and
 * PRD §7.5's "one wrap, 150g chicken, tbsp of oil, bit of yoghurt"
 * example should not be discarded wholesale because one line item was
 * misread.
 */
export function mapResponseToPendingEntries(
  response: StructuredFoodResponse,
  source: EntrySource,
  rawInput?: string
): MapResponseResult {
  const entries: PendingEntry[] = [];
  const rejected: { item: FoodEstimateItem; reason: string }[] = [];

  for (const item of response.items) {
    const result = mapItemToPendingEntry(item, source, rawInput);
    if (result.ok) {
      entries.push(result.entry);
    } else {
      rejected.push({ item: result.item, reason: result.reason });
    }
  }

  return { entries, rejected };
}

/** A user-stated quantity for one meal-photo component, keyed by the component's name as the model reported it. */
export type UserQuantityOverride = {
  /** Must match a `PendingEntry.name` from the same response (case-insensitive). */
  name: string;
  grams: number;
};

/**
 * PRD §7.4: "the model identifies components; the user's stated
 * quantities always win." Applies explicit user gram overrides on top of
 * the model's estimates:
 *
 *   - Matching entry: grams (and derived macros, via its retained
 *     per100g basis) are replaced by the user's number. Confidence is
 *     promoted to 'high' (a stated quantity is no longer a guess) unless
 *     it was already 'exact'.
 *   - Non-matching entries: left as the model estimated, confidence stays
 *     whatever the model reported (typically 'low' per PRD §7.4 when no
 *     quantity was given for that item).
 *
 * Matching is case-insensitive substring matching in both directions so
 * "chicken" (user) matches "grilled chicken breast" (model) without
 * requiring exact strings from either side.
 */
export function applyUserQuantityOverrides(
  entries: PendingEntry[],
  overrides: UserQuantityOverride[]
): PendingEntry[] {
  if (overrides.length === 0) return entries;

  return entries.map((entry) => {
    const match = overrides.find((o) => namesMatch(o.name, entry.name));
    if (!match) return entry;

    const grams = match.grams;
    const scale = entry.per100g ? grams / 100 : grams / (entry.grams || 1);
    const promoted: EntryConfidence = entry.confidence === 'exact' ? 'exact' : 'high';

    return {
      ...entry,
      grams,
      kcal: entry.per100g ? entry.per100g.kcal * scale : entry.kcal * scale,
      protein_g: entry.per100g ? entry.per100g.protein_g * scale : entry.protein_g * scale,
      carbs_g: entry.per100g ? entry.per100g.carbs_g * scale : entry.carbs_g * scale,
      fat_g: entry.per100g ? entry.per100g.fat_g * scale : entry.fat_g * scale,
      confidence: promoted,
    };
  });
}

// ⚠️ `applyProviderConfidenceCap` used to live here: it demoted
// 'exact'/'high' self-reports to 'medium' when the answer came from the
// OpenRouter availability failover rather than Gemini, on the grounds
// that a small untuned backup model's confident claim was worth less
// than Gemini's. With Google removed (2026-09-29) and OpenRouter the only
// provider, every call would be "the backup model" and the cap would
// demote EVERY AI entry — turning the confidence feature into a constant.
// `EntryConfidence` is once again purely the model's own self-reported
// read on its estimate, which is all it was ever meant to be.

function namesMatch(a: string, b: string): boolean {
  const na = a.trim().toLowerCase();
  const nb = b.trim().toLowerCase();
  if (na.length === 0 || nb.length === 0) return false;
  return na === nb || na.includes(nb) || nb.includes(na);
}
