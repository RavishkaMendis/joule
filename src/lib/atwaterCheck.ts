// ═══════════════════════════════════════════════════════════════════════
// ATWATER CROSS-CHECK — macro-vs-energy consistency, PRD §6/§7.
//
// The bug that motivated this module: a real logged Open Food Facts entry
// ("H2coco Lychee Coconut Water", 1000g, 0P/67C/0F) claimed 64 kcal. 67g
// of carbohydrate alone is 268 kcal (4 kcal/g). The entry was
// arithmetically impossible, and NOTHING in this codebase caught it,
// because the only existing rail — `isPlausibleKcalPer100g` (0-900) in
// pendingEntry.ts — is one-directional: it exists to catch a value read
// ~4x too HIGH (kJ misread as kcal). A value ~4x too LOW (this bug: a kJ
// default applied to what was actually a kcal figure) sails straight
// through it, because 6.4 kcal/100g is a perfectly "plausible" number for
// SOME food, just not for one that's 6.7% carbohydrate by weight.
//
// The fix at the source (openFoodFacts.ts's `resolveKcalPer100g`) closes
// the one known cause. This module is the SYSTEMIC fix: a macro-vs-energy
// consistency check applied at every point nutrition data enters the app,
// so the next unit bug — in label OCR, a model estimate, an AFCD row
// typo, a hand-typed entry, a pot ingredient — gets caught the same way,
// regardless of which of the five input paths it came through.
//
//   expectedKcal = 4·protein_g + 4·carbs_g + 9·fat_g
//
// These are the same Atwater general factors nutrition panels themselves
// are built from (4 kcal/g for protein and carbohydrate, 9 kcal/g for
// fat) — not a stricter or looser standard than the one the food industry
// already uses to justify its own printed numbers.
//
// ── TOLERANCE — chosen to be realistic, not merely convenient ──────────
//
// Percentage: 20% of the macro-derived (expected) kcal figure.
//
//   Why 20%, not something tighter: the FDA's own nutrition-labeling
//   compliance rule (21 CFR 101.9) allows a food's LABELLED calorie count
//   to differ from an independent lab measurement by up to 20% before
//   it's considered out of compliance. This app is not a lab and isn't
//   trying to be one — reusing the tolerance regulators already accept
//   from real manufacturers is a defensible, externally-anchored choice
//   rather than an arbitrary number tuned to make tests pass. Real,
//   honest panels legitimately drift by close to this much because:
//     - Fibre is counted at 0-2 kcal/g on many panels (it's not fully
//       metabolised) but this check's plain Atwater formula has no
//       separate fibre term, so a high-fibre food (legumes, bran) looks
//       "over-energy" by design, not by error.
//     - Sugar alcohols run ~2.4 kcal/g, not the 4 kcal/g this formula
//       uses for all carbohydrate — a sugar-free product can look
//       "under-energy" for the same structural reason.
//     - Panel-level rounding (to the nearest 1, 5, or even 10 kcal, and
//       to the nearest 1g per macro) compounds across three multiplied
//       terms.
//   Why not looser than 20%: the bug this module exists to catch is a
//   ~4x (300%+) unit error. A tolerance an order of magnitude tighter
//   than that error still leaves an enormous margin to avoid crying wolf
//   on genuinely honest panels, so there is no accuracy reason to widen
//   past the externally-anchored 20% figure.
//
// Absolute floor: 50 kcal.
//
//   A pure percentage rule misfires on small entries: a splash of milk in
//   coffee at "6 kcal, 0P/1C/0F" is nominally "50% off" (4 expected vs 6
//   stated) but is obviously fine — nobody should see a disagreement
//   flagged over 2 kcal. 50 kcal is large enough to silence that noise
//   (a typical rounding/estimation spread on a small item) while staying
//   far too small to mask the bug class this exists to catch: even a
//   modest 100g portion carrying a 4x energy error is off by hundreds of
//   kcal, not tens.
//
// Both are combined as `max(0.20 * expectedKcal, 50)`, evaluated against
// whatever quantity is actually about to be logged (the entry's current
// absolute kcal/macros, not a fixed per-100g basis) — see each call site
// for why: checking at the logged quantity is what makes the coconut
// water case (which only becomes a large ABSOLUTE discrepancy once
// scaled to the real 1000g/1L bottle) actually trip the check.
//
// ── WHAT COUNTS AS "CAN'T CHECK" ─────────────────────────────────────
//
// An entry with any of the four figures missing (energy or any one
// macro) cannot be cross-checked at all — a partial panel isn't wrong,
// it's just incomplete, and inventing a missing macro as 0 to force a
// comparison would be exactly the kind of imputation this whole app's
// philosophy (CLAUDE.md: "missing data is never imputed") forbids. This
// module treats that as `status: 'unknown'`, never as a false positive OR
// a false "it's fine".
//
// Zero-macro foods (black coffee, plain water) are handled for free by
// the floor: expectedKcal is 0, so anything within 50 kcal of 0 reads as
// consistent — exactly the legitimately-zero-and-tiny range these foods
// occupy. A genuinely wrong "400 kcal" stated for a 0/0/0 water entry
// still trips the check (400 - 0 = 400 ≫ 50).
// ═══════════════════════════════════════════════════════════════════════

/** Fractional tolerance applied to the macro-derived (expected) kcal figure. See module doc for the FDA-anchored justification. */
export const ATWATER_TOLERANCE_FRACTION = 0.2;

/** Absolute kcal floor beneath which a disagreement is never flagged, regardless of percentage. See module doc for why small entries need this. */
export const ATWATER_TOLERANCE_FLOOR_KCAL = 50;

/**
 * The macro/energy figures needed to cross-check one entry — whatever unit basis the caller is checking at (per-100g, per-serving, or an absolute logged quantity), as long as every figure is on the SAME basis.
 *
 * `alcohol_g`, `polyols_g` and `fiber_g` are OPTIONAL refinements, not required inputs: absent (or null) means "this source did not say", which adds nothing to the expected energy — exactly what the check did before they existed — and never turns a checkable entry into an unknown one. They exist because three real kinds of honest label otherwise look like a unit error: a beer (alcohol is 7 kcal/g and appears in none of P/C/F), a "sugar free" bar (sugar alcohols are ~2.4 kcal/g, not 4), and a high-fibre cereal (fibre is ~2 kcal/g and is carried in or beside "carbohydrate" depending on the country's label convention).
 */
export type AtwaterInput = {
  kcal: number | null | undefined;
  protein_g: number | null | undefined;
  carbs_g: number | null | undefined;
  fat_g: number | null | undefined;
  alcohol_g?: number | null;
  polyols_g?: number | null;
  fiber_g?: number | null;
};

/** Which optional energy terms actually contributed (were present and > 0). Drives the wording of the note. */
export type AtwaterTerms = { alcohol: boolean; polyols: boolean; fiber: boolean };

export type AtwaterCheckResult =
  | {
      /** One or more of kcal/protein/carbs/fat is missing or non-finite — there is nothing to compare. Never treat this as either "consistent" or "inconsistent". */
      status: 'unknown';
    }
  | {
      /** Stated energy is within tolerance of the macro-derived figure. */
      status: 'ok';
      statedKcal: number;
      expectedKcal: number;
      diffKcal: number;
      toleranceKcal: number;
      terms?: AtwaterTerms;
    }
  | {
      /** Stated energy and macro-derived energy disagree by more than tolerance — a fact to surface, never to silently correct. */
      status: 'mismatch';
      statedKcal: number;
      expectedKcal: number;
      diffKcal: number;
      toleranceKcal: number;
      terms?: AtwaterTerms;
    };

// ── THE FACTORS THEMSELVES LIVE IN THE ENGINE ──────────────────────────
//
// `expectedKcalFromMacros` and the three 4/4/9 constants are declared in
// `src/engine/atwater.ts` and re-exported here, so every existing
// importer of these names is unaffected.
//
// The split is deliberate, and the direction of the dependency is forced:
// they are a fact about nutrition that BOTH this check and
// `engine/targets.ts` (which allocates a daily target with them) do
// arithmetic with. Keeping a second copy here — which is what this module
// used to have — meant the app could produce a target from one set of
// factors and then flag that same target as inconsistent using another.
// That is precisely the class of bug this module exists to catch, so it
// should not be possible between two files that never knew about each
// other.
//
// They cannot simply be declared here and imported from the engine:
// eslint.config.js forbids `src/engine/**` from importing outside
// `src/engine/` (PRD §3). See src/engine/atwater.ts's header for the full
// reasoning. Everything BELOW this line — the tolerance, the verdict, the
// wording — is app-layer policy and stays here.
import { expectedKcalFromMacros } from '../engine/atwater';

export {
  KCAL_PER_G_CARB,
  KCAL_PER_G_FAT,
  KCAL_PER_G_PROTEIN,
  expectedKcalFromMacros,
} from '../engine/atwater';

/** kcal per gram of ethanol (the Atwater general factor; FSANZ's 29 kJ/g is 6.9). */
export const KCAL_PER_G_ALCOHOL = 7;

/** kcal per gram of sugar alcohol (polyols) — FSANZ's 10 kJ/g. Not the 4 kcal/g of sugar. */
export const KCAL_PER_G_POLYOL = 2.4;

/** kcal per gram of dietary fibre — FSANZ's 8 kJ/g. */
export const KCAL_PER_G_FIBER = 2;

/** `max(20% of expectedKcal, 50 kcal)` — see module doc for the justification of both numbers. */
export function atwaterToleranceKcal(expectedKcal: number): number {
  return Math.max(ATWATER_TOLERANCE_FRACTION * expectedKcal, ATWATER_TOLERANCE_FLOOR_KCAL);
}

function positiveOrZero(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Cross-checks one entry's stated energy against what its own macros
 * imply. Pure, synchronous, no knowledge of where the entry came from —
 * every input path (barcode/OFF, label OCR, meal photo, AFCD, saved foods,
 * manual entry, pot ingredients) can call this identically.
 *
 * `status: 'unknown'` whenever any of the four core figures is missing/
 * non-finite — see module doc: incomplete data is not the same as
 * disagreeing data, and must never be reported as either.
 *
 * ── The two label conventions (why there are two candidates) ───────────
 * Australian panels print "carbohydrate" as AVAILABLE carbohydrate: fibre
 * and sugar alcohols sit beside it, not inside it. US-style panels (a lot
 * of Open Food Facts rows are imports) print TOTAL carbohydrate, with
 * fibre and sugar alcohols inside it. The same four printed numbers mean
 * different energy under each convention, and a record does not say which
 * it follows. So the expected energy is taken under whichever convention
 * lands closer to the stated figure:
 *
 *   additive:  4P + 4C + 9F + 7·alcohol + 2·fibre + 2.4·polyols
 *   inclusive: 4P + 4·(C − fibre − polyols) + 9F + 7·alcohol + 2·fibre + 2.4·polyols
 *
 * This is NOT a wider tolerance: the tolerance is still max(20%, 50 kcal)
 * of the expected figure, and the two candidates coincide whenever fibre
 * and polyols are zero or absent. It only stops an honest panel being
 * judged under the wrong country's convention. A 4x unit error is still
 * hundreds of kcal from both.
 */
export function checkAtwaterConsistency(input: AtwaterInput): AtwaterCheckResult {
  const { kcal, protein_g, carbs_g, fat_g } = input;

  if (
    kcal === null ||
    kcal === undefined ||
    protein_g === null ||
    protein_g === undefined ||
    carbs_g === null ||
    carbs_g === undefined ||
    fat_g === null ||
    fat_g === undefined ||
    !Number.isFinite(kcal) ||
    !Number.isFinite(protein_g) ||
    !Number.isFinite(carbs_g) ||
    !Number.isFinite(fat_g)
  ) {
    return { status: 'unknown' };
  }

  const alcohol = positiveOrZero(input.alcohol_g);
  const polyols = positiveOrZero(input.polyols_g);
  const fiber = positiveOrZero(input.fiber_g);
  const terms: AtwaterTerms = { alcohol: alcohol > 0, polyols: polyols > 0, fiber: fiber > 0 };

  const extrasKcal =
    KCAL_PER_G_ALCOHOL * alcohol + KCAL_PER_G_POLYOL * polyols + KCAL_PER_G_FIBER * fiber;
  const additive = expectedKcalFromMacros(protein_g, carbs_g, fat_g) + extrasKcal;
  const inclusive =
    expectedKcalFromMacros(protein_g, Math.max(0, carbs_g - fiber - polyols), fat_g) + extrasKcal;
  const expectedKcal = Math.abs(kcal - additive) <= Math.abs(kcal - inclusive) ? additive : inclusive;

  const diffKcal = kcal - expectedKcal;
  const toleranceKcal = atwaterToleranceKcal(expectedKcal);

  if (Math.abs(diffKcal) <= toleranceKcal) {
    return { status: 'ok', statedKcal: kcal, expectedKcal, diffKcal, toleranceKcal, terms };
  }
  return { status: 'mismatch', statedKcal: kcal, expectedKcal, diffKcal, toleranceKcal, terms };
}

/**
 * The one neutral, factual note surfaced for a mismatch (PRD §10: no red,
 * no guilt — information, never an accusation). It says WHAT doesn't add
 * up (both numbers, and the sum that produced the expected one) and WHAT
 * to do about it, and never claims which figure is right: the human, not
 * the app, decides. The formula names only the terms that were actually
 * counted, so "4P+4C+9F" is never printed for a sum that included alcohol.
 */
export function formatAtwaterNote(result: Extract<AtwaterCheckResult, { status: 'mismatch' }>): string {
  const stated = Math.round(result.statedKcal);
  const expected = Math.round(result.expectedKcal);
  const t = result.terms;
  const formula =
    '4P+4C+9F' + (t?.alcohol ? '+7×alcohol' : '') + (t?.fiber ? '+2×fibre' : '') + (t?.polyols ? '+2.4×sugar alcohol' : '');
  const lead = `Calories don't match the macros: ${formula} ≈ ${expected} kcal, but this entry says ${stated} kcal.`;
  const hint =
    result.statedKcal < result.expectedKcal
      ? "Check the label's kJ figure (kcal = kJ ÷ 4.184)."
      : 'Alcohol, sugar alcohols and fibre carry energy too — if it has any, check the label.';
  return `${lead} ${hint}`;
}
