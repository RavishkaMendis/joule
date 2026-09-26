// ═══════════════════════════════════════════════════════════════════════
// mealSuggestion — "what meal is it, and can I repeat yesterday's?"
//
// Replaces the old repeat-yesterday chip ROW (task: "the 'Lunch Dinner
// Snack' blocks are there for no reason; we can use this much better if
// there is no food logged"). That row offered every meal yesterday had,
// all day, whether or not the meal in question was the one you were
// about to eat — three pills of permanent screen real-estate to serve a
// decision you only ever make once, at one moment. This narrows it to
// exactly that moment: the ONE meal the clock says you are in, and only
// when repeating it is actually possible.
//
// ⚠️ This module does NOT re-derive the clock. `defaultMealTypeForHour`
// (src/lib/mealType.ts) already owns the hour→meal mapping, including the
// late-night-snack and pre-dawn-breakfast decisions documented there. A
// second set of thresholds here would be a second answer to the same
// question, and the two would drift.
//
// Pure and clock-injected: `now` is always a parameter, never `new Date()`
// read inside, so the boundary cases below are testable without mocking
// the system clock.
// ═══════════════════════════════════════════════════════════════════════

import type { MealType } from '../db/types';
import { defaultMealTypeForNow } from './mealType';

/**
 * The one meal worth offering to repeat right now, or `null` when there
 * is nothing worth showing.
 *
 * `repeatableMealTypes` is the caller's existing computation — the meal
 * types yesterday logged AND today has not (TodayScreen's
 * `repeatableMealTypes`, derived in `loadDayData`). This function adds
 * only the time filter on top; it deliberately does not re-derive which
 * meals are repeatable, because that needs the DB and this must stay pure.
 *
 * Returns `null` rather than guessing whenever:
 *   - nothing is repeatable (no history yesterday, or today already
 *     logged that meal), or
 *   - the meal the clock is in was NOT one yesterday logged — e.g. it is
 *     dinner time but yesterday only had breakfast and lunch. Offering
 *     some other meal's repeat at dinner time would be a non-sequitur;
 *     silence is the honest answer (PRD §10: a missing shortcut is
 *     data-neutral, not a gap to paper over).
 */
export function suggestMealForNow(now: Date, repeatableMealTypes: MealType[]): MealType | null {
  if (repeatableMealTypes.length === 0) return null;
  const currentMeal = defaultMealTypeForNow(now);
  return repeatableMealTypes.includes(currentMeal) ? currentMeal : null;
}
