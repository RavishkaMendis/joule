// ═══════════════════════════════════════════════════════════════════════
// PotCreateScreen — pure ingredient-row validation tests (audit finding:
// grams/macro fields were only checked for "something was typed", never
// for a sane sign — a stray minus sign or a "0g" typo passed every
// existing check and would corrupt this pot's kcal_per_g). This repo has
// no React Native Testing Library (see OnboardingScreen.test.ts's note),
// so this exercises `ingredientRowIsValid` directly, same pattern as that
// file's `validateOnboardingStep`.
// ═══════════════════════════════════════════════════════════════════════

import { ingredientRowDensityProblem, ingredientRowIsValid } from '../PotCreateScreen';

const VALID_ROW = { gramsRaw: '200', kcal: '260', protein_g: '5', carbs_g: '57', fat_g: '0.4' };

describe('ingredientRowIsValid', () => {
  it('accepts a fully and validly typed row', () => {
    expect(ingredientRowIsValid(VALID_ROW)).toBe(true);
  });

  it('accepts a macro that is exactly 0 (e.g. fat in a black coffee)', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, fat_g: '0' })).toBe(true);
  });

  it('rejects a blank field', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '' })).toBe(false);
    expect(ingredientRowIsValid({ ...VALID_ROW, kcal: '' })).toBe(false);
  });

  it('AUDIT FIX: rejects zero grams — an ingredient cannot contribute zero grams to a batch', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '0' })).toBe(false);
  });

  it('AUDIT FIX: rejects negative grams (a stray minus sign) — this used to silently pass and corrupt kcal_per_g', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '-200' })).toBe(false);
  });

  it('AUDIT FIX: rejects a negative macro value', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, kcal: '-260' })).toBe(false);
    expect(ingredientRowIsValid({ ...VALID_ROW, protein_g: '-5' })).toBe(false);
    expect(ingredientRowIsValid({ ...VALID_ROW, carbs_g: '-1' })).toBe(false);
    expect(ingredientRowIsValid({ ...VALID_ROW, fat_g: '-0.1' })).toBe(false);
  });

  it('rejects a non-numeric field', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: 'abc' })).toBe(false);
  });

  // PRD §6's named trap. This row shape is shared by all four ingredient
  // entry paths (barcode/photo/search/manually typed) and every one of
  // them lands in the same editable text fields, so an upstream rail is
  // discarded the moment a field is touched. Downstream, this row's
  // calories become `kcal_per_g` for the whole pot — so a kJ panel typed
  // into `kcal (total)` would be multiplied into every serving ever logged
  // from it, not just one entry.
  it('rejects a kJ panel typed into kcal — 2500 kJ of rice is 598 kcal, not 2500', () => {
    // 200 g raw basmati: ~2500 kJ on an Australian panel.
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '200', kcal: '2500' })).toBe(false);
    // The converted figure passes.
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '200', kcal: '598' })).toBe(true);
  });

  it('accepts the most energy-dense real food — pure oil is ~884 kcal/100 g, just inside the rail', () => {
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '100', kcal: '884' })).toBe(true);
    expect(ingredientRowIsValid({ ...VALID_ROW, gramsRaw: '100', kcal: '950' })).toBe(false);
  });

  it('says WHY the row is refused, rather than leaving Save mysteriously disabled', () => {
    const problem = ingredientRowDensityProblem({ gramsRaw: '200', kcal: '2500' });
    expect(problem).not.toBeNull();
    expect(problem?.kcalPer100g).toBeCloseTo(1250, 6);

    // Valid rows produce no note at all, including a 0 kcal one.
    expect(ingredientRowDensityProblem({ gramsRaw: '200', kcal: '598' })).toBeNull();
    expect(ingredientRowDensityProblem({ gramsRaw: '200', kcal: '0' })).toBeNull();
    // Incomplete rows stay silent too — the note is not an error message
    // for "you haven't finished typing".
    expect(ingredientRowDensityProblem({ gramsRaw: '', kcal: '2500' })).toBeNull();
  });
});
