import { suggestMealForNow } from '../mealSuggestion';
import type { MealType } from '../../db/types';

/** Local-time Date at a given hour, so these never depend on the host clock. */
function at(hour: number, minute = 0): Date {
  return new Date(2026, 0, 1, hour, minute);
}

describe('suggestMealForNow', () => {
  it('suggests the meal the clock is in, when yesterday logged it', () => {
    expect(suggestMealForNow(at(8), ['breakfast'])).toBe('breakfast');
    expect(suggestMealForNow(at(12, 30), ['lunch'])).toBe('lunch');
    expect(suggestMealForNow(at(19), ['dinner'])).toBe('dinner');
    expect(suggestMealForNow(at(22), ['snack'])).toBe('snack');
  });

  it('returns null when nothing is repeatable at all', () => {
    // No history yesterday, or today already logged every meal yesterday had.
    expect(suggestMealForNow(at(12), [])).toBeNull();
  });

  it('returns null rather than offering some OTHER meal at this hour', () => {
    // It is dinner time, but yesterday only logged breakfast and lunch.
    // Suggesting either of those now would be a non-sequitur — the honest
    // answer is silence, not a substitute.
    expect(suggestMealForNow(at(19), ['breakfast', 'lunch'])).toBeNull();
  });

  it('picks the current meal out of several repeatable ones', () => {
    // The whole point of replacing the chip row: three repeatable meals
    // must still yield exactly ONE suggestion — the one you can eat now.
    const repeatable: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
    expect(suggestMealForNow(at(8), repeatable)).toBe('breakfast');
    expect(suggestMealForNow(at(12), repeatable)).toBe('lunch');
    expect(suggestMealForNow(at(19), repeatable)).toBe('dinner');
    expect(suggestMealForNow(at(22), repeatable)).toBe('snack');
  });

  it('follows the mealType hour boundaries exactly, not its own', () => {
    // These are mealType.ts's thresholds. Asserted here so a change to
    // that mapping cannot silently leave this module behind — this is the
    // seam where a second, drifting copy of the clock logic would show up.
    expect(suggestMealForNow(at(10, 59), ['breakfast'])).toBe('breakfast');
    expect(suggestMealForNow(at(10, 59), ['lunch'])).toBeNull();
    expect(suggestMealForNow(at(11, 0), ['lunch'])).toBe('lunch');
    expect(suggestMealForNow(at(14, 59), ['lunch'])).toBe('lunch');
    expect(suggestMealForNow(at(15, 0), ['dinner'])).toBe('dinner');
    expect(suggestMealForNow(at(20, 59), ['dinner'])).toBe('dinner');
    expect(suggestMealForNow(at(21, 0), ['snack'])).toBe('snack');
    expect(suggestMealForNow(at(21, 0), ['dinner'])).toBeNull();
  });

  it('treats a pre-dawn hour as breakfast, matching mealType', () => {
    expect(suggestMealForNow(at(5), ['breakfast'])).toBe('breakfast');
  });
});
