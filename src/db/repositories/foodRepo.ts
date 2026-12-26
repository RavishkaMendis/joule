// ═══════════════════════════════════════════════════════════════════════
// foodRepo — CRUD on `food_entry` and `saved_food` (PRD §3, §9.1, §9.4).
//
// Every food_entry mutation (add/update/delete) triggers
// intakeRepo.recomputeDay for the affected date so day_intake never
// drifts from its source rows. On update, if `date` itself changes, both
// the old and new dates are recomputed.
//
// Pot servings (`pot_id` set) take a share of the pot when logged (potRepo),
// so deleting one, or changing its amount, gives that share back in the same
// transaction. A deleted pot is left alone.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import type { FoodEntryRow, SavedFoodRow } from '../types';
import type { FoodNutrientRow } from './nutrientRepo';
import { isPlausibleKcalPer100g } from '../../lib/pendingEntry';
import { inTransaction } from '../../lib/transaction';
import * as intakeRepo from './intakeRepo';
import { entryPotShare, getPot, movePotFraction } from './potRepo';

export type NewFoodEntry = {
  id: string;
  date: string;
  logged_at: number;
  name: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  source: FoodEntryRow['source'];
  confidence: FoodEntryRow['confidence'];
  pot_id?: string | null;
  raw_input?: string | null;
  /** Schema v2, all additive/optional — every existing caller keeps compiling and keeps writing NULL here. */
  meal_type?: FoodEntryRow['meal_type'];
  meal_group_id?: string | null;
  meal_name?: string | null;
  /** Schema v14, portion servings only. Written by potRepo.logPortion; here so an edit can change it. */
  pot_fraction?: number | null;
};

export async function addEntry(db: Database, entry: NewFoodEntry): Promise<FoodEntryRow> {
  await db.runAsync(
    `INSERT INTO food_entry
       (id, date, logged_at, name, grams, kcal, protein_g, carbs_g, fat_g, source, confidence, pot_id, raw_input, meal_type, meal_group_id, meal_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.id,
      entry.date,
      entry.logged_at,
      entry.name,
      entry.grams,
      entry.kcal,
      entry.protein_g,
      entry.carbs_g,
      entry.fat_g,
      entry.source,
      entry.confidence,
      entry.pot_id ?? null,
      entry.raw_input ?? null,
      entry.meal_type ?? null,
      entry.meal_group_id ?? null,
      entry.meal_name ?? null,
    ]
  );

  await intakeRepo.recomputeDay(db, entry.date);

  const row = await getEntry(db, entry.id);
  if (!row) throw new Error(`addEntry: failed to read back food_entry ${entry.id}`);
  return row;
}

export async function getEntry(db: Database, id: string): Promise<FoodEntryRow | null> {
  return db.getFirstAsync<FoodEntryRow>('SELECT * FROM food_entry WHERE id = ?', [id]);
}

export async function getEntriesForDate(db: Database, date: string): Promise<FoodEntryRow[]> {
  return db.getAllAsync<FoodEntryRow>('SELECT * FROM food_entry WHERE date = ? ORDER BY logged_at ASC', [date]);
}

export async function getEntriesInRange(db: Database, startDate: string, endDate: string): Promise<FoodEntryRow[]> {
  return db.getAllAsync<FoodEntryRow>(
    'SELECT * FROM food_entry WHERE date >= ? AND date <= ? ORDER BY date ASC, logged_at ASC',
    [startDate, endDate]
  );
}

/** The share of its pot `row` stands for, at the pot's current cooked weight. */
async function potShare(db: Database, row: FoodEntryRow): Promise<number> {
  const pot = row.pot_id ? await getPot(db, row.pot_id) : null;
  return pot ? entryPotShare(row, pot.total_weight_g) : 0;
}

export type EntryPatch = Partial<Omit<NewFoodEntry, 'id'>>;

/**
 * `updateEntry` without its own transaction, for callers that change several
 * rows as one save (renaming or moving a whole meal). Call it inside
 * `inTransaction` only.
 *
 * If `date` is included in `patch` and differs from the entry's current date,
 * both days' rollups are recomputed (PRD §10, editing a 3-week-old entry).
 */
export async function applyEntryPatch(db: Database, id: string, patch: EntryPatch): Promise<void> {
  const existing = await getEntry(db, id);
  if (!existing) throw new Error(`updateEntry: no food_entry with id ${id}`);

  const merged: FoodEntryRow = { ...existing };
  // An `undefined` in the patch means "leave it", never "write NULL".
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
  }

  // A portion whose grams change (and nothing said about its share) scales with them.
  if (existing.pot_fraction && patch.pot_fraction === undefined && existing.grams > 0 && merged.grams !== existing.grams) {
    merged.pot_fraction = (existing.pot_fraction * merged.grams) / existing.grams;
  }

  await db.runAsync(
    `UPDATE food_entry SET
       date = ?, logged_at = ?, name = ?, grams = ?, kcal = ?, protein_g = ?, carbs_g = ?, fat_g = ?,
       source = ?, confidence = ?, pot_id = ?, raw_input = ?, meal_type = ?, meal_group_id = ?, meal_name = ?, pot_fraction = ?
     WHERE id = ?`,
    [
      merged.date,
      merged.logged_at,
      merged.name,
      merged.grams,
      merged.kcal,
      merged.protein_g,
      merged.carbs_g,
      merged.fat_g,
      merged.source,
      merged.confidence,
      merged.pot_id,
      merged.raw_input,
      merged.meal_type,
      merged.meal_group_id,
      merged.meal_name,
      merged.pot_fraction ?? null,
      id,
    ]
  );

  if (existing.pot_id && merged.pot_id === existing.pot_id) {
    const delta = (await potShare(db, existing)) - (await potShare(db, merged));
    await movePotFraction(db, existing.pot_id, delta);
  }

  await intakeRepo.recomputeDay(db, merged.date);
  if (merged.date !== existing.date) {
    await intakeRepo.recomputeDay(db, existing.date);
  }
}

/** Partial update of one entry. See `applyEntryPatch`. */
export async function updateEntry(db: Database, id: string, patch: EntryPatch): Promise<FoodEntryRow> {
  await inTransaction(db, () => applyEntryPatch(db, id, patch));
  const row = await getEntry(db, id);
  if (!row) throw new Error(`updateEntry: failed to read back food_entry ${id}`);
  return row;
}

/** Everything a delete removed or moved — enough for `restoreDeleted` to put it back exactly. */
export type DeletedEntries = {
  entries: FoodEntryRow[];
  nutrients: FoodNutrientRow[];
  potCredits: { potId: string; fraction: number }[];
};

async function deleteRows(db: Database, rows: FoodEntryRow[]): Promise<DeletedEntries> {
  const deleted: DeletedEntries = { entries: rows, nutrients: [], potCredits: [] };
  for (const row of rows) {
    // Read before the delete: ON DELETE CASCADE takes these with the entry.
    deleted.nutrients.push(
      ...(await db.getAllAsync<FoodNutrientRow>('SELECT * FROM food_nutrient WHERE food_entry_id = ?', [row.id]))
    );
    await db.runAsync('DELETE FROM food_entry WHERE id = ?', [row.id]);
    if (row.pot_id) {
      const fraction = await movePotFraction(db, row.pot_id, await potShare(db, row));
      if (fraction !== 0) deleted.potCredits.push({ potId: row.pot_id, fraction });
    }
  }
  for (const date of new Set(rows.map((r) => r.date))) {
    await intakeRepo.recomputeDay(db, date);
  }
  return deleted;
}

/** `undefined` (and no write) when there is no such entry. */
export async function deleteEntry(db: Database, id: string): Promise<DeletedEntries | undefined> {
  const existing = await getEntry(db, id);
  if (!existing) return undefined;
  return inTransaction(db, () => deleteRows(db, [existing]));
}

// ─── meal grouping (schema v2) ──────────────────────────────────────────

/** All entries sharing a meal_group_id, in log order — the components of one collapsed Today row. */
export async function getEntriesByGroup(db: Database, mealGroupId: string): Promise<FoodEntryRow[]> {
  return db.getAllAsync<FoodEntryRow>(
    'SELECT * FROM food_entry WHERE meal_group_id = ? ORDER BY logged_at ASC',
    [mealGroupId]
  );
}

/**
 * Deletes every entry in a meal group, recomputing the rollup for every
 * distinct date touched. Safe to call for a group with no rows (no-op).
 */
export async function deleteGroup(db: Database, mealGroupId: string): Promise<DeletedEntries | undefined> {
  const members = await getEntriesByGroup(db, mealGroupId);
  if (members.length === 0) return undefined;
  return inTransaction(db, () => deleteRows(db, members));
}

async function insertRow(db: Database, table: 'food_entry' | 'food_nutrient', row: object): Promise<void> {
  // Built from the row's own keys so every column comes back, including ones
  // added by later schema versions.
  const columns = Object.keys(row);
  await db.runAsync(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    Object.values(row)
  );
}

/** Undo for `deleteEntry` / `deleteGroup`: same rows, same ids, and the pot gives the grams up again. */
export async function restoreDeleted(db: Database, deleted: DeletedEntries): Promise<void> {
  await inTransaction(db, async () => {
    for (const row of deleted.entries) await insertRow(db, 'food_entry', row);
    for (const row of deleted.nutrients) await insertRow(db, 'food_nutrient', row);
    for (const credit of deleted.potCredits) await movePotFraction(db, credit.potId, -credit.fraction);
    for (const date of new Set(deleted.entries.map((r) => r.date))) {
      await intakeRepo.recomputeDay(db, date);
    }
  });
}

// ─── saved_food ──────────────────────────────────────────────────────────

export type NewSavedFood = {
  id: string;
  name: string;
  barcode?: string | null;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  default_grams: number;
  /**
   * Schema v3, additive/optional — every existing caller keeps compiling
   * and keeps writing NULL here. Callers that DO know the originating
   * entry's confidence (ConfirmSheet.tsx, foodEntryActions.logManualEntry)
   * pass it through explicitly; see saved_food.confidence's doc in
   * src/db/types.ts for why NULL is not the same as `exact`.
   */
  confidence?: SavedFoodRow['confidence'];
};

/**
 * PRD §6's energy rail, enforced at the one point every `saved_food` row
 * passes through. A saved food is not a single log — it is a persistent
 * rate that will be scaled into every future entry made from it, so a
 * wrong `kcal_per_100g` here is multiplied by every serving anyone ever
 * logs, permanently. Both current callers (ConfirmSheet's "save to my
 * foods", and `logManualEntry`'s) already run the rail upstream, so this
 * is a backstop rather than the only defence — but it is the only one a
 * FUTURE caller cannot forget to add, which is how the manual-entry and
 * pot-ingredient paths ended up without it in the first place.
 *
 * Throws rather than clamping or silently declining to write, because a
 * repository that drops a write is indistinguishable from one that
 * succeeded at every call site — the same failure shape as ConfirmSheet's
 * old silent partial save. Both callers already handle a throw
 * (ConfirmSheet wraps it in its transaction and reports it; logManualEntry
 * propagates it), so refusing loudly is safe here and staying quiet is
 * not.
 *
 * Rows written before this rail existed are not scanned by it — Data
 * health already classifies implausible-density and zero-energy-with-
 * macros food_entries (src/lib/dataHealth.ts), which is where an existing
 * bad row should be found and corrected, not here.
 */
function assertPlausibleSavedFoodEnergy(kcalPer100g: number, name: string): void {
  if (!isPlausibleKcalPer100g(kcalPer100g)) {
    throw new Error(
      `saved_food "${name}": ${Math.round(kcalPer100g)} kcal per 100 g is outside the plausible range (0-900). ` +
        'Nothing edible exceeds 900 — that is pure oil — so this is almost always a kilojoule panel recorded as kilocalories (divide by 4.184).'
    );
  }
}

export async function addSavedFood(db: Database, food: NewSavedFood): Promise<SavedFoodRow> {
  assertPlausibleSavedFoodEnergy(food.kcal_per_100g, food.name);

  await db.runAsync(
    `INSERT INTO saved_food
       (id, name, barcode, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, default_grams, use_count, last_used, confidence)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
    [
      food.id,
      food.name,
      food.barcode ?? null,
      food.kcal_per_100g,
      food.protein_per_100g,
      food.carbs_per_100g,
      food.fat_per_100g,
      food.default_grams,
      food.confidence ?? null,
    ]
  );
  const row = await getSavedFood(db, food.id);
  if (!row) throw new Error(`addSavedFood: failed to read back saved_food ${food.id}`);
  return row;
}

export async function getSavedFood(db: Database, id: string): Promise<SavedFoodRow | null> {
  return db.getFirstAsync<SavedFoodRow>('SELECT * FROM saved_food WHERE id = ?', [id]);
}

export async function updateSavedFood(
  db: Database,
  id: string,
  patch: Partial<Omit<NewSavedFood, 'id'>>
): Promise<SavedFoodRow> {
  const existing = await getSavedFood(db, id);
  if (!existing) throw new Error(`updateSavedFood: no saved_food with id ${id}`);

  const merged: SavedFoodRow = {
    ...existing,
    ...patch,
    barcode: patch.barcode !== undefined ? patch.barcode : existing.barcode,
  };

  // Same rail as addSavedFood, against the MERGED value (the patch may not
  // touch kcal_per_100g at all, in which case the stored one is what
  // survives and is what needs checking).
  assertPlausibleSavedFoodEnergy(merged.kcal_per_100g, merged.name);

  await db.runAsync(
    `UPDATE saved_food SET
       name = ?, barcode = ?, kcal_per_100g = ?, protein_per_100g = ?, carbs_per_100g = ?, fat_per_100g = ?, default_grams = ?
     WHERE id = ?`,
    [
      merged.name,
      merged.barcode,
      merged.kcal_per_100g,
      merged.protein_per_100g,
      merged.carbs_per_100g,
      merged.fat_per_100g,
      merged.default_grams,
      id,
    ]
  );

  const row = await getSavedFood(db, id);
  if (!row) throw new Error(`updateSavedFood: failed to read back saved_food ${id}`);
  return row;
}

export async function deleteSavedFood(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM saved_food WHERE id = ?', [id]);
}

export async function searchSavedFood(db: Database, query: string): Promise<SavedFoodRow[]> {
  return db.getAllAsync<SavedFoodRow>(
    'SELECT * FROM saved_food WHERE name LIKE ? ORDER BY use_count DESC, last_used DESC',
    [`%${query}%`]
  );
}

/** Bump use_count and last_used — call whenever a saved_food is logged. */
export async function incrementUse(db: Database, id: string, usedAtMs: number = Date.now()): Promise<void> {
  await db.runAsync('UPDATE saved_food SET use_count = use_count + 1, last_used = ? WHERE id = ?', [usedAtMs, id]);
}
