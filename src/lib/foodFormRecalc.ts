// ═══════════════════════════════════════════════════════════════════════
// FOOD FORM RECALC — the grams ⇄ macros recalculation for FoodEntryScreen's
// free-text form (manual entry AND editing an already-logged entry).
//
// The defect this closes (owner report): "I cannot change the weight to
// recalculate the calories and the macros accordingly. This is a mandatory
// feature — same for all logged food." FoodEntryScreen's five numeric
// fields were five independent strings: typing a new `grams` changed the
// gram figure and left kcal/protein/carbs/fat exactly as they were. Unlike
// ConfirmSheet (which has always re-derived from a retained `per100g`
// basis — see pendingEntry.ts's `applyGramsEdit`), this screen had no
// basis to rescale FROM, only a number to overwrite.
//
// This module is the exact same fix, applied to that form, and it is
// deliberately the same shape as `potActions.ts`'s
// `applyIngredientGramsEdit`/`applyIngredientMacroEdit` — that pair is the
// identical fix for the identical bug on pot ingredients, and there must
// not be a third, drifting implementation of "scale this row's macros".
// Both ultimately scale through `scaleFromPer100g` from pendingEntry.ts,
// so a barcode, a saved food, a pot ingredient and this form all derive
// their numbers the same way.
//
// THE BASIS
//   `per100g` is what makes live recalculation possible: without a
//   per-gram rate there is nothing to scale. It is populated whenever the
//   screen actually knows one —
//     - a saved food / AFCD / Open Food Facts result (their own
//       `PendingEntry.per100g`), and
//     - an entry being EDITED, derived from its own stored grams/macros
//       (`basisFromLoggedNumbers`), which is what makes editing a logged
//       entry work identically to logging a fresh one.
//   A purely hand-typed entry has no basis until the moment its grams AND
//   all four macros are simultaneously valid, at which point one is
//   synthesized from those numbers — the same "your number becomes the
//   ground truth" rule `applyIngredientMacroEdit` already uses, and the
//   reason typing kcal=500 at grams=100 and then changing grams to 200
//   correctly yields 1000 kcal rather than leaving 500 sitting there.
//
// DEGRADATION
//   With neither a basis nor a complete row (a brand-new blank form being
//   filled in field by field), nothing is rescaled — there is genuinely
//   nothing to rescale from — and the typed text stands. This is the
//   honest behaviour, not a silent zero: `canSave` still blocks an
//   incomplete row exactly as before.
//
// All functions are pure, so the arithmetic is unit-tested directly rather
// than through the screen (see __tests__/foodFormRecalc.test.ts).
// ═══════════════════════════════════════════════════════════════════════

import { parseRequiredNumber } from './numericInput';
import { scaleFromPer100g, type Per100g } from './pendingEntry';

/** The four derived macro fields, on a per-100g basis. Re-exported so callers don't need two imports. */
export type Per100gBasis = Per100g;

/** The form's five numeric fields as the user sees them: raw text, so a transient "1." or "" never fights the typist. */
export type FoodFormValues = {
  grams: string;
  kcal: string;
  protein_g: string;
  carbs_g: string;
  fat_g: string;
  /**
   * The per-100g rate this row's macros scale from, when one is known.
   * `undefined` means "no rate known" — never a fabricated 0, which would
   * silently zero every macro on the next gram edit.
   */
  per100g?: Per100gBasis;
};

/** The macro fields only, as plain numbers. */
export type MacroNumbers = { kcal: number; protein_g: number; carbs_g: number; fat_g: number };

/**
 * Derives a per-100g basis from an already-logged entry's own stored
 * grams/macros. Returns null when there is no rate to derive — grams must
 * be finite and > 0 (a 0g entry has no per-gram rate at all, and dividing
 * by it is how a logged entry would otherwise come back with `Infinity`
 * macros the moment its grams were edited).
 */
export function basisFromLoggedNumbers(grams: number, macros: MacroNumbers): Per100gBasis | null {
  if (!Number.isFinite(grams) || grams <= 0) return null;
  if (!Number.isFinite(macros.kcal) || !Number.isFinite(macros.protein_g) || !Number.isFinite(macros.carbs_g) || !Number.isFinite(macros.fat_g)) {
    return null;
  }
  const scale = 100 / grams;
  return {
    kcal: macros.kcal * scale,
    protein_g: macros.protein_g * scale,
    carbs_g: macros.carbs_g * scale,
    fat_g: macros.fat_g * scale,
  };
}

/**
 * Formats a derived figure back into a field string without the float
 * noise a scale factor introduces (`0.1 * 3` → `0.30000000000000004`).
 * One decimal place, trailing zeros stripped, so an ordinary whole number
 * still reads as "375" rather than "375.0".
 */
export function formatDerivedNumber(n: number): string {
  if (!Number.isFinite(n)) return '';
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Parses the four macro fields into numbers, or null if any is blank/unparseable. */
function parseAllMacros(values: FoodFormValues): MacroNumbers | null {
  const kcal = parseRequiredNumber(values.kcal);
  const protein_g = parseRequiredNumber(values.protein_g);
  const carbs_g = parseRequiredNumber(values.carbs_g);
  const fat_g = parseRequiredNumber(values.fat_g);
  if (!kcal.valid || !protein_g.valid || !carbs_g.valid || !fat_g.valid) return null;
  return {
    kcal: kcal.value as number,
    protein_g: protein_g.value as number,
    carbs_g: carbs_g.value as number,
    fat_g: fat_g.value as number,
  };
}

/** Writes an absolute macro set back into the form's field strings. */
function macrosToFields(macros: MacroNumbers): Pick<FoodFormValues, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'> {
  return {
    kcal: formatDerivedNumber(macros.kcal),
    protein_g: formatDerivedNumber(macros.protein_g),
    carbs_g: formatDerivedNumber(macros.carbs_g),
    fat_g: formatDerivedNumber(macros.fat_g),
  };
}

/**
 * Applies a grams-field edit: rewrites kcal/protein/carbs/fat to match the
 * new gram amount, from the row's `per100g` basis when one is known, or
 * from a basis synthesized from the row's own prior (complete) numbers.
 *
 * A blank/invalid or non-positive typed value only updates the grams text
 * — there is nothing to scale to, and the macro fields are deliberately
 * left untouched rather than zeroed (the save button already refuses an
 * incomplete row).
 */
export function applyFormGramsEdit(values: FoodFormValues, gramsText: string): FoodFormValues {
  const parsed = parseRequiredNumber(gramsText);
  if (!parsed.valid || parsed.value === null || parsed.value <= 0) {
    return { ...values, grams: gramsText };
  }
  const grams = parsed.value;

  if (values.per100g) {
    const scaled = scaleFromBasis(values.per100g, grams);
    return { ...values, grams: gramsText, ...macrosToFields(scaled) };
  }

  // No basis yet — synthesize one from the numbers already on screen, but
  // only when they're all present (see this file's DEGRADATION note).
  const priorGrams = parseRequiredNumber(values.grams);
  if (!priorGrams.valid || priorGrams.value === null || priorGrams.value <= 0) {
    return { ...values, grams: gramsText };
  }
  const priorMacros = parseAllMacros(values);
  if (!priorMacros) return { ...values, grams: gramsText };

  const basis = basisFromLoggedNumbers(priorGrams.value, priorMacros);
  if (!basis) return { ...values, grams: gramsText };

  const scaled = scaleFromBasis(basis, grams);
  return { ...values, grams: gramsText, ...macrosToFields(scaled), per100g: basis };
}

/**
 * Applies a hand-edit to one macro field. The typed text is kept verbatim
 * (never reformatted mid-keystroke — that is exactly what makes "12.5"
 * impossible to type), and the row's basis is re-synthesized the moment
 * grams + all four macros are simultaneously valid. That makes the user's
 * correction the new ground truth a later grams edit scales from, instead
 * of silently keeping an older scanned basis underneath an edited number —
 * `applyIngredientMacroEdit`'s rule, applied here.
 *
 * While the row is still incomplete, an EXISTING basis is left untouched
 * rather than cleared, so an in-progress multi-keystroke edit can't destroy
 * a perfectly good basis over one interim character.
 */
export function applyFormMacroEdit(
  values: FoodFormValues,
  field: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g',
  text: string
): FoodFormValues {
  const updated: FoodFormValues = { ...values, [field]: text };
  const grams = parseRequiredNumber(updated.grams);
  if (!grams.valid || grams.value === null || grams.value <= 0) return updated;
  const macros = parseAllMacros(updated);
  if (!macros) return updated;
  const basis = basisFromLoggedNumbers(grams.value, macros);
  return basis ? { ...updated, per100g: basis } : updated;
}

/**
 * The four macro field strings for a basis scaled to `grams` — what a
 * saved-food / AFCD / Open Food Facts tap populates the form with, so the
 * values the user first sees are already derived from the same basis a
 * later grams edit rescales from (no second rounding path).
 */
export function macroStringsFromBasis(
  basis: Per100gBasis,
  grams: number
): Pick<FoodFormValues, 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'> {
  return macrosToFields(scaleFromBasis(basis, grams));
}

/**
 * Scales a per-100g basis to an absolute gram amount. Thin wrapper over
 * pendingEntry.ts's `scaleFromPer100g` (through which every other scaling
 * path in the app already goes) so there stays exactly one place that
 * multiplies a basis by grams.
 */
export function scaleFromBasis(basis: Per100gBasis, grams: number): MacroNumbers {
  return scaleFromPer100g(basis, grams);
}