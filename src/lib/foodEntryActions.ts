// ═══════════════════════════════════════════════════════════════════════
// FOOD ENTRY ACTIONS — thin, testable orchestration over foodRepo.
//
// Kept out of components so the "what happens when you tap a quick-add
// chip" / "what happens when you save a manual entry" logic is plain,
// Node-testable functions rather than buried in a component's onPress.
// This is also where the PRD §9.1 10-second test is enforced structurally:
// `logQuickAdd` is a single call, no confirmation step, one tap in the UI.
//
// `pendingEntryFromSavedFood`/`recordSavedFoodUse` below are the
// counterpart for FoodsScreen's "Saved foods" tab (task brief: "make a
// saved-food row tappable"): unlike `logQuickAdd`, that path deliberately
// does NOT skip the confirmation sheet — `default_grams` is only a
// captured guess from whenever the food was first logged, and committing
// to it blindly there is exactly how wrong data gets in. So a saved-food
// row builds a `PendingEntry` and hands it to the shared `ConfirmSheet`
// instead, which does its own `foodRepo.addEntry` write on confirm; the
// use_count bump has to happen separately from FoodsScreen's confirm
// handler because ConfirmSheet has no notion that a given PendingEntry
// came from an existing saved_food row.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { FoodEntryRow, MealType, SavedFoodRow } from '../db/types';
import * as foodRepo from '../db/repositories/foodRepo';
import * as nutrientRepo from '../db/repositories/nutrientRepo';
import type { MicrosPer100g, MicrosSource } from './nutrients';
import { generateId } from './ids';
import { macroStringsFromBasis, scaleFromBasis, type FoodFormValues } from './foodFormRecalc';
import { parseRequiredNumber } from './numericInput';
import { defaultMealTypeForNow } from './mealType';
import { findSavedFoodByName } from './savedFoodActions';
import { runAction } from './runAction';
import { showToast } from './toast';
import { inTransaction } from './transaction';
import { scaleFromPer100g, type PendingEntry } from './pendingEntry';

/**
 * Quick-add's default confidence for a saved_food row that predates
 * schema v3 (saved_food.confidence is NULL) — see that column's doc in
 * src/db/types.ts. `exact` is wrong: we have no record the underlying
 * numbers came from a barcode/label scan, only that the user saved them
 * at some point in the past, possibly from a low-confidence photo/voice
 * estimate (PRD §10: "A ±15% photo estimate must not look identical to a
 * barcode scan" — silently promoting an old save to `exact` is exactly
 * that violation). `high` is chosen instead: the user deliberately saved
 * this food and is now deliberately re-selecting it from their own
 * library, which is a real, repeated assertion — the same reasoning
 * PRD §7.4 already applies to a stated quantity on a quick-add oil/ghee
 * preset (pendingEntry.ts's `pendingEntryFromQuickAdd`, also `high`, never
 * `exact`). `exact` stays reserved for barcode/label-panel reads, which
 * this is not.
 */
export const LEGACY_SAVED_FOOD_CONFIDENCE: FoodEntryRow['confidence'] = 'high';

/**
 * Log a quick-add chip / saved-food tap: one call, no dialog. Scales the
 * saved food's per-100g macros by its stored `default_grams`, writes a
 * food_entry with source 'manual' (it's a manually-curated saved food, not
 * an AI/barcode read) and confidence carried over from the saved_food row
 * itself (schema v3) — not hardcoded 'exact', since the food may have been
 * saved from a `low`/`medium` photo or voice estimate (PRD §10: "Confidence
 * always visible"). A saved_food row from before this column existed has
 * `confidence: null`; see LEGACY_SAVED_FOOD_CONFIDENCE for the documented
 * default applied in that case. Bumps use_count/last_used so quick-add
 * ranking keeps adapting. Defaults to logging against today, but the date
 * is threaded through explicitly (PRD §10: everything editable forever) so
 * a caller editing a past day can reuse this.
 */
export async function logQuickAdd(
  db: Database,
  savedFood: SavedFoodRow,
  date: string,
  loggedAt: number = Date.now(),
  mealType: MealType = defaultMealTypeForNow(new Date(loggedAt))
): Promise<FoodEntryRow> {
  return inTransaction(db, () => writeQuickAdd(db, savedFood, date, loggedAt, mealType));
}

async function writeQuickAdd(
  db: Database,
  savedFood: SavedFoodRow,
  date: string,
  loggedAt: number,
  mealType: MealType
): Promise<FoodEntryRow> {
  const grams = savedFood.default_grams;
  const scale = grams / 100;

  const entry = await foodRepo.addEntry(db, {
    id: generateId('entry'),
    date,
    logged_at: loggedAt,
    name: savedFood.name,
    grams,
    kcal: savedFood.kcal_per_100g * scale,
    protein_g: savedFood.protein_per_100g * scale,
    carbs_g: savedFood.carbs_per_100g * scale,
    fat_g: savedFood.fat_per_100g * scale,
    source: 'manual',
    confidence: savedFood.confidence ?? LEGACY_SAVED_FOOD_CONFIDENCE,
    meal_type: mealType,
  });

  await foodRepo.incrementUse(db, savedFood.id, loggedAt);

  // A saved food's micronutrients travel with it into the entry (per-100g,
  // so the entry's grams scale them). A saved food with none stored writes
  // nothing — unknown stays unknown, it is never filled with zeros.
  const stored = await nutrientRepo.getForSavedFood(db, savedFood.id);
  if (stored) await nutrientRepo.setForEntry(db, entry.id, stored.micros, stored.source);

  return entry;
}

/**
 * Builds a `PendingEntry` from a saved-food library row, for FoodsScreen's
 * "Saved foods" tab (task brief: "make a saved-food row tappable"). Grams
 * default to the row's `default_grams` — the same starting point
 * `logQuickAdd` uses — but this is only a starting point: `per100g` is
 * populated with the saved food's REAL per-100g values so the shared
 * `ConfirmSheet` can rescale macros exactly via `scaleFromPer100g` as the
 * user edits grams, rather than the row's stale absolute macros ever
 * being scaled directly (task brief: "saved_food stores real per-100g
 * values, so scaling is exact here").
 *
 * Confidence carries over from the saved_food row (schema v3), with the
 * same `LEGACY_SAVED_FOOD_CONFIDENCE` fallback `logQuickAdd` uses for a
 * pre-v3 row where `confidence` is NULL — see that constant's doc above
 * for the full reasoning (PRD §10: "Confidence always visible" — this
 * must not silently promote a low/medium-confidence saved food to
 * `exact` just because it's being tapped from the library).
 *
 * `source: 'manual'` for the same reason `logQuickAdd` uses it: this is a
 * manually-curated saved food being manually re-selected, not a fresh
 * AI/barcode read.
 */
export function pendingEntryFromSavedFood(savedFood: SavedFoodRow): PendingEntry {
  const per100g = {
    kcal: savedFood.kcal_per_100g,
    protein_g: savedFood.protein_per_100g,
    carbs_g: savedFood.carbs_per_100g,
    fat_g: savedFood.fat_per_100g,
  };
  const grams = savedFood.default_grams;

  return {
    name: savedFood.name,
    grams,
    ...scaleFromPer100g(per100g, grams),
    confidence: savedFood.confidence ?? LEGACY_SAVED_FOOD_CONFIDENCE,
    source: 'manual',
    per100g,
  };
}

/**
 * `pendingEntryFromSavedFood` plus the saved food's stored micronutrients,
 * so logging it through the shared sheet carries them into the new entry.
 * Kept separate because the original is pure and synchronous and several
 * callers render it inline; this one has to read the DB. Anything with a
 * `Database` in hand should prefer this one.
 */
export async function loadPendingEntryFromSavedFood(db: Database, savedFood: SavedFoodRow): Promise<PendingEntry> {
  const entry = pendingEntryFromSavedFood(savedFood);
  const stored = await nutrientRepo.getForSavedFood(db, savedFood.id);
  return stored ? { ...entry, microsPer100g: stored.micros, microsSource: stored.source } : entry;
}

/**
 * Bumps a saved food's `use_count`/`last_used` once the shared
 * `ConfirmSheet` has logged it via `pendingEntryFromSavedFood` above.
 * ConfirmSheet's own `foodRepo.addEntry` write has no idea a given
 * `PendingEntry` originated from an existing `saved_food` row — this is
 * called explicitly from FoodsScreen's confirmation callback so the
 * saved-food list's most-used-first ordering (`foodRepo.searchSavedFood`)
 * keeps adapting from this path exactly as it already does for one-tap
 * `logQuickAdd`.
 */
export async function recordSavedFoodUse(db: Database, savedFoodId: string, usedAt: number = Date.now()): Promise<void> {
  await foodRepo.incrementUse(db, savedFoodId, usedAt);
}

export type ManualEntryInput = {
  date: string;
  name: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  /** Confidence is a plain-text estimate typed in by the user unless stated otherwise. */
  confidence?: FoodEntryRow['confidence'];
  /**
   * Defaults to 'manual'. FoodEntryScreen passes 'afcd' or 'barcode' when
   * the entry originated from a search-cascade hit (PRD §10: "Confidence
   * always visible" — an AFCD/OFF-sourced entry should keep the source
   * icon that reflects where its numbers actually came from, not be
   * silently relabelled 'manual' just because it went through the same
   * free-text form as a hand-typed entry).
   */
  source?: FoodEntryRow['source'];
  saveToMyFoods?: boolean;
  /**
   * Micronutrients per 100 g and their source, when the origin knows them
   * (an Open Food Facts result). Optional and sparse — absent means unknown,
   * and nothing is written. Stored against the entry (and the saved food,
   * when `saveToMyFoods`).
   */
  microsPer100g?: MicrosPer100g;
  microsSource?: MicrosSource;
  /** Defaults to the meal for the time of day; `null` leaves it unsorted. */
  mealType?: MealType | null;
  /** Editing only: a meal change moves every item of this group, not just the one opened. */
  mealGroupId?: string | null;
};

/**
 * Free-text manual entry (PRD §9.1 "manual food entry"). Optionally saves
 * the food to `saved_food` so the personal library grows and it becomes a
 * future quick-add candidate — the per-100g macros stored are derived from
 * whatever grams/macros the user entered this time.
 */
export async function logManualEntry(
  db: Database,
  input: ManualEntryInput,
  loggedAt: number = Date.now()
): Promise<{ entry: FoodEntryRow; savedFood: SavedFoodRow | null }> {
  // Entry, rollup, nutrients and saved food land together or not at all.
  return inTransaction(db, () => writeManualEntry(db, input, loggedAt));
}

async function writeManualEntry(
  db: Database,
  input: ManualEntryInput,
  loggedAt: number
): Promise<{ entry: FoodEntryRow; savedFood: SavedFoodRow | null }> {
  const entry = await foodRepo.addEntry(db, {
    id: generateId('entry'),
    date: input.date,
    logged_at: loggedAt,
    name: input.name,
    grams: input.grams,
    kcal: input.kcal,
    protein_g: input.protein_g,
    carbs_g: input.carbs_g,
    fat_g: input.fat_g,
    source: input.source ?? 'manual',
    confidence: input.confidence ?? 'exact',
    meal_type: input.mealType === undefined ? defaultMealTypeForNow(new Date(loggedAt)) : input.mealType,
  });
  if (input.microsPer100g) {
    await nutrientRepo.setForEntry(db, entry.id, input.microsPer100g, input.microsSource ?? 'label');
  }

  let savedFood: SavedFoodRow | null = null;
  // Already in the library under this name: keep that one, don't pile up copies.
  if (input.saveToMyFoods && input.grams > 0 && !(await findSavedFoodByName(db, input.name))) {
    const scale = 100 / input.grams;
    savedFood = await foodRepo.addSavedFood(db, {
      id: generateId('food'),
      name: input.name,
      kcal_per_100g: input.kcal * scale,
      protein_per_100g: input.protein_g * scale,
      carbs_per_100g: input.carbs_g * scale,
      fat_per_100g: input.fat_g * scale,
      default_grams: input.grams,
      // The originating entry's own confidence, not hardcoded 'exact' —
      // see saved_food.confidence's doc (src/db/types.ts) and
      // logQuickAdd's doc above for why this matters (PRD §10).
      confidence: entry.confidence,
    });
    if (input.microsPer100g) {
      await nutrientRepo.setForSavedFood(db, savedFood.id, input.microsPer100g, input.microsSource ?? 'label');
    }
  }

  return { entry, savedFood };
}

export type FormNumberField = 'grams' | 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g';
/** What the form was filled with: the strings it showed and the figures behind them. */
export type FormPrefill = { fields: FoodFormValues; exact: Record<FormNumberField, number> };

/**
 * The number to store for one field of the food form. The form shows figures
 * to 1 dp; storing what it shows would change them when only the name was
 * edited. So a field still showing what it was filled with keeps the exact
 * figure, one still showing the grams recalculation keeps the exact product,
 * and only a typed value is taken as typed. NaN when blank or unreadable.
 */
export function exactFormNumber(field: FormNumberField, fields: FoodFormValues, prefill: FormPrefill | null): number {
  if (prefill && fields[field] === prefill.fields[field]) {
    // Macros only stay exact while the grams they belong to are unchanged.
    if (field === 'grams' || fields.grams === prefill.fields.grams) return prefill.exact[field];
  }
  const typed = parseRequiredNumber(fields[field]);
  if (!typed.valid) return NaN;
  if (field !== 'grams' && fields.per100g) {
    const grams = exactFormNumber('grams', fields, prefill);
    if (grams > 0 && fields[field] === macroStringsFromBasis(fields.per100g, grams)[field]) {
      return scaleFromBasis(fields.per100g, grams)[field];
    }
  }
  return typed.value;
}

export type ManualEntryEditInput = Partial<ManualEntryInput>;

/** Edit an existing entry — works identically for today or any past day (PRD §10). */
export async function editFoodEntry(
  db: Database,
  id: string,
  patch: ManualEntryEditInput
): Promise<FoodEntryRow> {
  await inTransaction(db, async () => {
    await foodRepo.applyEntryPatch(db, id, {
      date: patch.date,
      name: patch.name,
      grams: patch.grams,
      kcal: patch.kcal,
      protein_g: patch.protein_g,
      carbs_g: patch.carbs_g,
      fat_g: patch.fat_g,
      meal_type: patch.mealType ?? undefined,
    });
    if (patch.mealType && patch.mealGroupId) {
      for (const member of await foodRepo.getEntriesByGroup(db, patch.mealGroupId)) {
        await foodRepo.applyEntryPatch(db, member.id, { meal_type: patch.mealType });
      }
    }
  });
  const row = await foodRepo.getEntry(db, id);
  if (!row) throw new Error(`editFoodEntry: no food_entry ${id}`);
  return row;
}

/** Moves one row or a whole meal to another meal. */
export async function changeMealType(db: Database, entryIds: string[], mealType: MealType): Promise<void> {
  await inTransaction(db, async () => {
    for (const id of entryIds) await foodRepo.applyEntryPatch(db, id, { meal_type: mealType });
  });
}

// Screens that stay mounted while a toast's "Undo" runs have no focus event
// to reload on, so they listen here.
type LogListener = () => void;
const logListeners = new Set<LogListener>();
export function subscribeLogChanges(listener: LogListener): () => void {
  logListeners.add(listener);
  return () => {
    logListeners.delete(listener);
  };
}
export function notifyLogChanged(): void {
  logListeners.forEach((l) => l());
}

function offerUndo(db: Database, deleted: foodRepo.DeletedEntries, label: string): void {
  showToast(`Deleted ${label}`, {
    actionLabel: 'Undo',
    onAction: async () => {
      if (await runAction('bring that back', () => foodRepo.restoreDeleted(db, deleted))) notifyLogChanged();
    },
  });
}

const shortName = (name: string) => (name.length > 32 ? `${name.slice(0, 31)}…` : name);

export async function deleteFoodEntry(db: Database, id: string): Promise<void> {
  const deleted = await foodRepo.deleteEntry(db, id);
  if (deleted) offerUndo(db, deleted, shortName(deleted.entries[0].name));
}

export async function deleteMealGroup(db: Database, mealGroupId: string): Promise<void> {
  const deleted = await foodRepo.deleteGroup(db, mealGroupId);
  if (!deleted) return;
  const n = deleted.entries.length;
  offerUndo(db, deleted, n === 1 ? shortName(deleted.entries[0].name) : `${n} items`);
}

/**
 * R2 — "repeat yesterday's [meal]". Builds a `PendingEntry` from an
 * already-logged entry so it can be replayed through the shared
 * `ConfirmSheet` rather than re-written to `food_entry` directly (same
 * "always a human beat before save" rule every other input path follows —
 * see CLAUDE.md). `per100g` is derived from this entry's own grams/macros
 * so the sheet can rescale live if the user adjusts the replayed portion.
 *
 * `source` is always downgraded to `'manual'`, the same convention
 * `pendingEntryFromSavedFood`/`logQuickAdd` use: this is a manual replay of
 * a stored past entry, not a fresh barcode/photo/voice capture, regardless
 * of what the original entry's source was. `confidence` is carried over
 * unchanged — PRD §10 forbids laundering a `low`/`medium` estimate into
 * `exact` just because it's being re-selected rather than re-measured.
 *
 * Deliberately drops `pot_id`/`tare_g`/`meal_group_id` — `PendingEntry` has
 * no fields for any of them, so a pot-sourced entry naturally replays as a
 * plain manual one instead of carrying stale bookkeeping (a repeat of a
 * pot serving must not silently re-deduct from `pot.remaining_g`).
 */
export function pendingEntryFromFoodEntry(entry: FoodEntryRow): PendingEntry {
  const per100g =
    entry.grams > 0
      ? {
          kcal: entry.kcal * (100 / entry.grams),
          protein_g: entry.protein_g * (100 / entry.grams),
          carbs_g: entry.carbs_g * (100 / entry.grams),
          fat_g: entry.fat_g * (100 / entry.grams),
        }
      : undefined;

  return {
    name: entry.name,
    grams: entry.grams,
    kcal: entry.kcal,
    protein_g: entry.protein_g,
    carbs_g: entry.carbs_g,
    fat_g: entry.fat_g,
    confidence: entry.confidence,
    source: 'manual',
    per100g,
    // With no weight there is no per-100 g rate, and the sheet must still let it be logged.
    ...(per100g ? {} : { noWeight: true }),
  };
}

/**
 * The logged entries for one meal slot on one date — the read side of R2's
 * "repeat yesterday's [meal]" (caller passes `previousDay(date)` from
 * `dateNav.ts`; kept generic here rather than importing that module, since
 * "which date" is a UI decision, not this function's concern). Standalone
 * entries (`meal_type` NULL) are excluded — there is no meal slot to
 * attribute them to, so they can't be "repeated" as a group.
 */
export async function getEntriesForMealOnDate(
  db: Database,
  date: string,
  mealType: NonNullable<FoodEntryRow['meal_type']>
): Promise<FoodEntryRow[]> {
  const entries = await foodRepo.getEntriesForDate(db, date);
  return entries.filter((e) => e.meal_type === mealType);
}

/** Every entry from `getEntriesForMealOnDate`, converted and ready for the shared `ConfirmSheet`. */
export async function pendingEntriesForMealOnDate(
  db: Database,
  date: string,
  mealType: NonNullable<FoodEntryRow['meal_type']>
): Promise<PendingEntry[]> {
  const entries = await getEntriesForMealOnDate(db, date, mealType);
  // A repeated meal keeps its micronutrients: the per-100g values are copied
  // onto the replayed PendingEntry, and the shared sheet re-saves them.
  return Promise.all(
    entries.map(async (e) => {
      const pending = pendingEntryFromFoodEntry(e);
      const stored = await nutrientRepo.getForEntry(db, e.id);
      return stored ? { ...pending, microsPer100g: stored.micros, microsSource: stored.source } : pending;
    })
  );
}
