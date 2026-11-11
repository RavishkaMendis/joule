// ═══════════════════════════════════════════════════════════════════════
// SAVED FOOD ACTIONS — the write side of "my foods": save one from the log,
// edit one, delete one.
//
// Lives here rather than in foodEntryActions.ts (which logs entries and owns
// the saved_food -> PendingEntry direction) so editing the LIBRARY stays a
// separate concern from writing the LOG.
//
// ⚠️ EDITING A SAVED FOOD NEVER REWRITES HISTORY. `food_entry` carries its
// own grams and macros (a snapshot taken when the food was eaten) and has no
// reference back to `saved_food` at all — so a corrected kcal/100g changes
// what the NEXT serving will be, and nothing already logged. Past days are a
// record of what was eaten, and the TDEE engine reads them; silently moving
// them because someone fixed a typo in the library would change measured
// expenditure after the fact. The test in savedFoodActions.test.ts pins this.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { FoodEntryRow, SavedFoodRow } from '../db/types';
import * as foodRepo from '../db/repositories/foodRepo';
import { generateId } from './ids';
import { isPlausibleKcalPer100g } from './pendingEntry';
import { parseRequiredNumber } from './numericInput';

/** The numbers a person edits about a saved food. All macros are per 100 g — the unit the library stores and the Foods list already shows. */
export type SavedFoodDraft = {
  name: string;
  default_grams: number;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
};

/** Slack for rounding on a label: 100 g of fat is 100 g, but 33.4 + 33.4 + 33.4 should not be refused. */
const MACRO_GRAMS_PER_100G_CEILING = 101;

/**
 * The shared "is this a coherent per-100g basis" check, used by the saved-food
 * and template-item editors alike. Returns a plain sentence for the first
 * problem, or null. Never clamps — a wrong number is for the person to fix.
 */
export function validateFoodBasis(b: {
  name: string;
  grams: number;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
}): string | null {
  if (b.name.trim().length === 0) return 'Give it a name.';
  if (!Number.isFinite(b.grams) || b.grams <= 0) return 'Grams must be more than 0.';
  const nums = [b.kcal_per_100g, b.protein_per_100g, b.carbs_per_100g, b.fat_per_100g];
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return 'Calories and macros need a number, 0 or more.';
  if (!isPlausibleKcalPer100g(b.kcal_per_100g)) {
    return `${Math.round(b.kcal_per_100g)} kcal per 100 g is too high — nothing edible passes 900. If the label is in kJ, divide by 4.184.`;
  }
  if (b.protein_per_100g + b.carbs_per_100g + b.fat_per_100g > MACRO_GRAMS_PER_100G_CEILING) {
    return 'Protein, carbs and fat add up to more than 100 g in 100 g.';
  }
  return null;
}

export function validateSavedFoodDraft(d: SavedFoodDraft): string | null {
  return validateFoodBasis({
    name: d.name,
    grams: d.default_grams,
    kcal_per_100g: d.kcal_per_100g,
    protein_per_100g: d.protein_per_100g,
    carbs_per_100g: d.carbs_per_100g,
    fat_per_100g: d.fat_per_100g,
  });
}

export type SaveEntryResult = { food: SavedFoodRow; created: boolean };

/**
 * "Save to my foods" from an already-logged entry (Today's row action).
 * Derives per-100g from the entry's OWN grams/macros — the same snapshot
 * `logManualEntry`'s `saveToMyFoods` branch takes — and carries its
 * confidence over rather than promoting it to `exact` (PRD §10).
 *
 * A food already saved under the same name (case-insensitive) is returned
 * as-is with `created: false` instead of piling up a duplicate: tapping Save
 * twice, or saving the same lunch from two days, must not fill the library
 * with copies that then rank against each other. The existing row is left
 * untouched — it may have been deliberately corrected.
 *
 * Throws when the entry has no grams to derive a rate from, or when
 * `addSavedFood`'s energy rail rejects the density; callers report that.
 */
export async function saveEntryToMyFoods(db: Database, entry: FoodEntryRow): Promise<SaveEntryResult> {
  if (!(entry.grams > 0)) {
    throw new Error('This entry has no weight, so there is no per-100 g rate to save.');
  }

  const existing = (await foodRepo.searchSavedFood(db, entry.name.trim())).find(
    (f) => f.name.trim().toLowerCase() === entry.name.trim().toLowerCase()
  );
  if (existing) return { food: existing, created: false };

  const scale = 100 / entry.grams;
  const food = await foodRepo.addSavedFood(db, {
    id: generateId('food'),
    name: entry.name.trim(),
    kcal_per_100g: entry.kcal * scale,
    protein_per_100g: entry.protein_g * scale,
    carbs_per_100g: entry.carbs_g * scale,
    fat_per_100g: entry.fat_g * scale,
    default_grams: entry.grams,
    confidence: entry.confidence,
  });
  return { food, created: true };
}

/** Saves the edit. Validates first; writes only `saved_food` — see this file's header. */
export async function updateSavedFoodDetails(db: Database, id: string, draft: SavedFoodDraft): Promise<SavedFoodRow> {
  const problem = validateSavedFoodDraft(draft);
  if (problem) throw new Error(problem);
  return foodRepo.updateSavedFood(db, id, { ...draft, name: draft.name.trim() });
}

/** Removes the library row only. Entries already logged from it are records of what was eaten and stay exactly as they were. */
export async function deleteSavedFoodById(db: Database, id: string): Promise<void> {
  await foodRepo.deleteSavedFood(db, id);
}

/** The editor's raw text fields. Text, not numbers, so a half-typed "1." never fights the typist. */
export type FoodBasisTexts = { name: string; grams: string; kcal: string; protein: string; carbs: string; fat: string };

export function textsFromBasis(b: {
  name: string;
  grams: number;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
}): FoodBasisTexts {
  const t = (n: number) => String(Math.round(n * 10) / 10);
  return { name: b.name, grams: t(b.grams), kcal: t(b.kcal_per_100g), protein: t(b.protein_per_100g), carbs: t(b.carbs_per_100g), fat: t(b.fat_per_100g) };
}

/** Text -> numbers. Blank or unparseable becomes NaN (never 0), which `validateFoodBasis` then refuses with a sentence. */
export function basisFromTexts(t: FoodBasisTexts) {
  const n = (s: string) => {
    const p = parseRequiredNumber(s);
    return p.valid ? p.value : NaN;
  };
  return {
    name: t.name,
    grams: n(t.grams),
    kcal_per_100g: n(t.kcal),
    protein_per_100g: n(t.protein),
    carbs_per_100g: n(t.carbs),
    fat_per_100g: n(t.fat),
  };
}
