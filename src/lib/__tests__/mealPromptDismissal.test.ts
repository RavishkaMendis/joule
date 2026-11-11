import { createTestDatabase } from '../../db/__tests__/testDb';
import { dismissMealPromptForDay, isMealPromptDismissed, resetMealPromptDismissalForTesting } from '../mealPromptDismissal';

describe('meal prompt dismissal', () => {
  beforeEach(() => resetMealPromptDismissalForTesting());

  test('dismissal holds for that day only', async () => {
    const db = createTestDatabase();
    expect(await isMealPromptDismissed(db, '2026-11-11')).toBe(false);

    await dismissMealPromptForDay(db, '2026-11-11');

    expect(await isMealPromptDismissed(db, '2026-11-11')).toBe(true);
    expect(await isMealPromptDismissed(db, '2026-11-12')).toBe(false); // back tomorrow, no residue
  });
});
