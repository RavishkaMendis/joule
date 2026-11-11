// ═══════════════════════════════════════════════════════════════════════
// Open Food Facts → micronutrients and energy-bearing extras.
//
// Everything here was checked against live Australian products pulled from
// the OFF search API (2026-11-11), not against the documentation:
//
//   - `${key}_100g` is in GRAMS for every mass nutrient, whatever unit the
//     label printed (`${key}_unit`): vitamin B12 arrives as 2.5e-7 for
//     0.25 µg, sodium as 0.0168 for 16.8 mg. Converting to a registry
//     nutrient's own unit is therefore ×1000 (mg) or ×1e6 (µg), and the
//     result needs rounding because 0.324 × 1000 is 324.00000000000006.
//   - `alcohol_100g` is NOT grams. It is % vol (`alcohol_unit: '% vol'`),
//     so it has to be converted before it can mean energy.
//   - Folate is filed under `vitamin-b9` on some products and `folates` on
//     others (a real Weet-Bix row has only the latter).
//   - Several products carry `0` for vitamins and minerals that no
//     Australian panel declares (a Tim Tam with vitamin A, K, zinc and
//     magnesium all "0"). A 0 there is "not declared", not "none". The
//     honesty rule (src/lib/nutrients.ts: absent is unknown, never zero)
//     means those are dropped. Zeros for fibre, sugars, saturated fat and
//     sodium are kept: those are on every compliant panel, so a 0 is a
//     declaration.
// ═══════════════════════════════════════════════════════════════════════

import { NUTRIENTS, type MicrosPer100g, type NutrientDef, type NutrientId } from '../nutrients';
import type { EnergyBasis } from '../pendingEntry';

type RawNutriments = Record<string, number | string | null | undefined>;

function toNumber(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'string' ? Number(v) : v;
  return Number.isFinite(n) ? n : null;
}

/** Panel-minimum nutrients: a printed 0 is a real declaration. Everything else, 0 means "not declared". */
const ZERO_IS_REAL: ReadonlySet<NutrientId> = new Set(['fiber', 'sugars', 'saturated_fat', 'sodium']);

/** Grams → this nutrient's unit. */
function fromGrams(grams: number, unit: NutrientDef['unit']): number {
  const scaled = unit === 'g' ? grams : unit === 'mg' ? grams * 1e3 : grams * 1e6;
  // 6 significant figures: removes float noise without losing real precision.
  return Number(scaled.toPrecision(6));
}

/** OFF stems to try, in order, for a registry nutrient. */
function stemsFor(def: NutrientDef): string[] {
  if (def.id === 'folate') return [def.offKey, 'folates'];
  return [def.offKey];
}

/** Micronutrients per 100 g from an OFF `nutriments` object. Sparse: a nutrient OFF did not supply is simply absent. */
export function extractMicrosPer100g(n: RawNutriments): MicrosPer100g {
  const out: MicrosPer100g = {};
  for (const def of NUTRIENTS) {
    let grams: number | null = null;
    for (const stem of stemsFor(def)) {
      grams = toNumber(n[`${stem}_100g`]);
      if (grams !== null) break;
    }
    // Sodium can be derived from salt when only salt was entered (sodium = 40% of salt by mass).
    if (grams === null && def.id === 'sodium') {
      const salt = toNumber(n['salt_100g']);
      if (salt !== null) grams = salt * 0.4;
    }
    // Negative or > 100 g per 100 g is not a nutrient amount; skip rather than store.
    if (grams === null || !(grams >= 0) || grams > 100) continue;
    if (grams === 0 && !ZERO_IS_REAL.has(def.id)) continue;
    out[def.id] = fromGrams(grams, def.unit);
  }
  return out;
}

/** Ethanol density, g/ml. */
const ETHANOL_G_PER_ML = 0.789;

/** Nothing sold is 96% ABV or above; a larger number is a data-entry slip (a real Coca-Cola row carried 100). */
const MAX_PLAUSIBLE_ABV = 96;

/**
 * Grams of ethanol per 100 g (treated as per 100 ml — right for drinks,
 * which is the only place alcohol energy matters). OFF stores `% vol`; a
 * row that declares `alcohol_unit: 'g'` is taken at its word.
 */
export function alcoholGramsPer100g(n: RawNutriments): number | null {
  const raw = toNumber(n['alcohol_100g']);
  if (raw === null || raw <= 0) return null;
  const unit = String(n['alcohol_unit'] ?? '').toLowerCase();
  if (unit === 'g') return raw <= 100 ? raw : null;
  if (raw >= MAX_PLAUSIBLE_ABV) return null;
  return Number((raw * ETHANOL_G_PER_ML).toPrecision(4));
}

function gramsOrNull(v: number | string | null | undefined): number | null {
  const x = toNumber(v);
  return x !== null && x > 0 && x <= 100 ? x : null;
}

/** The alcohol / polyols / fibre per 100 g OFF supplied (each only when present and > 0). */
export function extractEnergyExtras(n: RawNutriments): Pick<EnergyBasis, 'alcohol_g' | 'polyols_g' | 'fiber_g'> {
  const out: Pick<EnergyBasis, 'alcohol_g' | 'polyols_g' | 'fiber_g'> = {};
  const alcohol = alcoholGramsPer100g(n);
  if (alcohol !== null) out.alcohol_g = alcohol;
  const polyols = gramsOrNull(n['polyols_100g']);
  if (polyols !== null) out.polyols_g = polyols;
  const fiber = gramsOrNull(n['fiber_100g']);
  if (fiber !== null) out.fiber_g = fiber;
  return out;
}

/**
 * True when the macro fields of a panel are not visibly corrupt, which is
 * the precondition for trusting them to arbitrate between two conflicting
 * energy figures. Three tells, all seen in real rows: an impossible ABV, a
 * sugar figure above total carbohydrate, and macros summing past 100 g per
 * 100 g.
 */
export function panelLooksSane(n: RawNutriments): boolean {
  const abv = toNumber(n['alcohol_100g']);
  const alcoholUnit = String(n['alcohol_unit'] ?? '').toLowerCase();
  if (abv !== null && alcoholUnit !== 'g' && abv >= MAX_PLAUSIBLE_ABV) return false;
  const p = toNumber(n['proteins_100g']) ?? 0;
  const c = toNumber(n['carbohydrates_100g']);
  const f = toNumber(n['fat_100g']) ?? 0;
  const sugars = toNumber(n['sugars_100g']);
  if (c !== null && sugars !== null && sugars > c + 0.5) return false;
  if (p + (c ?? 0) + f > 105) return false;
  return true;
}
