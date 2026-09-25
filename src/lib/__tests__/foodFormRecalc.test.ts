// Tests for the FoodEntryScreen form's grams ⇄ macro recalculation — the
// fix for "I cannot change the weight to recalculate the calories and the
// macros accordingly" (owner report). Pure arithmetic, so it is tested
// directly rather than through the screen.

import {
  applyFormGramsEdit,
  applyFormMacroEdit,
  basisFromLoggedNumbers,
  formatDerivedNumber,
  type FoodFormValues,
} from '../foodFormRecalc';

/** A blank form with no basis — the ordinary "start typing" state. */
function blank(): FoodFormValues {
  return { grams: '', kcal: '', protein_g: '', carbs_g: '', fat_g: '' };
}

/** The form as it looks right after a barcode/saved-food/OFF result is applied. */
function fromBarcode(): FoodFormValues {
  return {
    grams: '100',
    kcal: '250',
    protein_g: '9',
    carbs_g: '45',
    fat_g: '3',
    per100g: { kcal: 250, protein_g: 9, carbs_g: 45, fat_g: 3 },
  };
}

describe('basisFromLoggedNumbers', () => {
  it('derives a per-100g rate from a logged entry', () => {
    const basis = basisFromLoggedNumbers(150, { kcal: 375, protein_g: 15, carbs_g: 60, fat_g: 6 });
    expect(basis).not.toBeNull();
    expect(basis?.kcal).toBeCloseTo(250);
    expect(basis?.protein_g).toBeCloseTo(10);
    expect(basis?.carbs_g).toBeCloseTo(40);
    expect(basis?.fat_g).toBeCloseTo(4);
  });

  it('returns null rather than Infinity for a zero-gram entry', () => {
    expect(basisFromLoggedNumbers(0, { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 })).toBeNull();
    expect(basisFromLoggedNumbers(NaN, { kcal: 10, protein_g: 1, carbs_g: 1, fat_g: 1 })).toBeNull();
  });

  it('returns null when any macro is non-finite', () => {
    expect(basisFromLoggedNumbers(100, { kcal: NaN, protein_g: 1, carbs_g: 1, fat_g: 1 })).toBeNull();
  });
});

describe('applyFormGramsEdit — the reported bug', () => {
  it('recalculates kcal and every macro when a barcode entry’s grams change', () => {
    const edited = applyFormGramsEdit(fromBarcode(), '150');
    expect(edited.grams).toBe('150');
    expect(edited.kcal).toBe('375');
    expect(edited.protein_g).toBe('13.5');
    expect(edited.carbs_g).toBe('67.5');
    expect(edited.fat_g).toBe('4.5');
  });

  it('scales down as well as up', () => {
    const edited = applyFormGramsEdit(fromBarcode(), '50');
    expect(edited.kcal).toBe('125');
    expect(edited.protein_g).toBe('4.5');
  });

  it('does not compound across successive edits — each scales from the basis', () => {
    let form = fromBarcode();
    form = applyFormGramsEdit(form, '200');
    expect(form.kcal).toBe('500');
    form = applyFormGramsEdit(form, '100');
    expect(form.kcal).toBe('250');
  });

  it('keeps the typed text when the field is cleared mid-edit, without zeroing the macros', () => {
    const edited = applyFormGramsEdit(fromBarcode(), '');
    expect(edited.grams).toBe('');
    // Untouched, NOT zeroed — a cleared grams field must never silently
    // turn a real 375 kcal into a fabricated 0 while the user retypes.
    expect(edited.kcal).toBe('250');
  });

  it('keeps the typed text for a non-positive value', () => {
    const edited = applyFormGramsEdit(fromBarcode(), '0');
    expect(edited.grams).toBe('0');
    expect(edited.kcal).toBe('250');
  });

  it('synthesizes a basis from a complete hand-typed row, so the first gram edit still recalcs', () => {
    let form = blank();
    form = applyFormMacroEdit({ ...form, grams: '100' }, 'kcal', '500');
    form = applyFormMacroEdit(form, 'protein_g', '20');
    form = applyFormMacroEdit(form, 'carbs_g', '50');
    form = applyFormMacroEdit(form, 'fat_g', '10');
    expect(form.per100g?.kcal).toBeCloseTo(500);

    const edited = applyFormGramsEdit(form, '200');
    expect(edited.kcal).toBe('1000');
    expect(edited.protein_g).toBe('40');
    expect(edited.carbs_g).toBe('100');
    expect(edited.fat_g).toBe('20');
  });

  it('recalculates an entry being edited from its own logged numbers', () => {
    // What FoodEntryScreen does when opening a logged 150 g entry: derive
    // the basis, then let the user change the weight.
    const basis = basisFromLoggedNumbers(150, { kcal: 375, protein_g: 15, carbs_g: 60, fat_g: 6 });
    const form: FoodFormValues = {
      grams: '150',
      kcal: '375',
      protein_g: '15',
      carbs_g: '60',
      fat_g: '6',
      per100g: basis ?? undefined,
    };
    const edited = applyFormGramsEdit(form, '100');
    expect(edited.kcal).toBe('250');
    expect(edited.protein_g).toBe('10');
    expect(edited.carbs_g).toBe('40');
    expect(edited.fat_g).toBe('4');
  });

  it('leaves an incomplete row alone — there is genuinely nothing to scale from', () => {
    const form = { ...blank(), grams: '100', kcal: '500' };
    const edited = applyFormGramsEdit(form, '200');
    expect(edited.grams).toBe('200');
    expect(edited.kcal).toBe('500');
    expect(edited.per100g).toBeUndefined();
  });
});

describe('applyFormMacroEdit', () => {
  it('keeps a hand-typed macro verbatim, including a trailing decimal point', () => {
    const edited = applyFormMacroEdit(fromBarcode(), 'protein_g', '12.');
    expect(edited.protein_g).toBe('12.');
  });

  it('makes a hand correction the new ground truth for later gram edits', () => {
    // "actually the panel says 92 kcal, not 90"
    let form = applyFormMacroEdit(fromBarcode(), 'kcal', '200');
    form = applyFormGramsEdit(form, '200');
    expect(form.kcal).toBe('400');
  });

  it('does not derive a basis while the row is incomplete', () => {
    const form = applyFormMacroEdit({ ...blank(), grams: '100' }, 'kcal', '500');
    expect(form.per100g).toBeUndefined();
  });

  it('leaves an existing basis untouched while the row is mid-edit', () => {
    const withGap = { ...fromBarcode(), carbs_g: '' };
    const edited = applyFormMacroEdit(withGap, 'kcal', '300');
    expect(edited.per100g).toEqual({ kcal: 250, protein_g: 9, carbs_g: 45, fat_g: 3 });
  });
});

describe('formatDerivedNumber', () => {
  it('strips float noise and trailing zeros', () => {
    expect(formatDerivedNumber(375)).toBe('375');
    expect(formatDerivedNumber(13.5)).toBe('13.5');
    expect(formatDerivedNumber(0.1 * 3)).toBe('0.3');
    expect(formatDerivedNumber(2 / 3)).toBe('0.7');
  });
});