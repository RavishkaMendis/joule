// ═══════════════════════════════════════════════════════════════════════
// MEAL GROUP ACTIONS — naming a logged meal group.
//
// A group's `meal_name` is stamped at log time by `suggestMealName`, which
// names the whole thing after its biggest item. For a ten-item plate that
// reads "French Fries · 10 items" — accurate about one item, misleading
// about the meal. Two fixes live here: a display label that admits when a
// name is just one component speaking for ten, and a rename.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { FoodEntryRow } from '../db/types';
import * as foodRepo from '../db/repositories/foodRepo';
import type { MealGroup } from './mealGrouping';
import { inTransaction } from './transaction';

/**
 * What a group row should be called. A standalone entry, a group of two, or a
 * group with a name that is not one of its own items passes through. A group
 * of three or more whose name IS one of its items' names is that item
 * speaking for the whole plate, so it becomes "French fries + 9 more".
 */
export function groupDisplayLabel(group: Pick<MealGroup, 'mealGroupId' | 'displayName' | 'members'>): string {
  if (group.mealGroupId === null || group.members.length < 3) return group.displayName;
  const norm = (s: string) => s.trim().toLowerCase();
  const isItemName = group.members.some((m) => norm(m.name) === norm(group.displayName));
  return isItemName ? `${group.displayName} + ${group.members.length - 1} more` : group.displayName;
}

/** Gives every member of a group the same `meal_name`. Blank names are refused rather than stored as an empty string that would silently fall back. */
export async function renameMealGroup(db: Database, members: FoodEntryRow[], name: string): Promise<void> {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error('Give the meal a name.');
  await inTransaction(db, async () => {
    for (const m of members) {
      await foodRepo.applyEntryPatch(db, m.id, { meal_name: trimmed });
    }
  });
}
