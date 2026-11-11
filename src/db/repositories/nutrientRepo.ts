// ═══════════════════════════════════════════════════════════════════════
// nutrientRepo — micronutrient side table `food_nutrient` (schema v10).
//
// Amounts are PER 100 g of the food, in each nutrient's own unit
// (src/lib/nutrients.ts), so a later grams edit rescales with no rewrite.
// A missing row is UNKNOWN, never zero — see schema.ts's v10 header and the
// honesty rule at the top of nutrients.ts. Nothing in this file ever writes
// a 0 on a nutrient's behalf.
//
// Deleting a food_entry or saved_food removes its rows via ON DELETE
// CASCADE (PRAGMA foreign_keys = ON, set per connection in migrations.ts),
// so foodRepo's delete functions need no knowledge of this table.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import { NUTRIENT_IDS, isNutrientId, type MicrosPer100g, type MicrosSource, type NutrientId } from '../../lib/nutrients';

/** Row shape of `food_nutrient` (exactly one of the two owner columns is non-null). */
export type FoodNutrientRow = {
  food_entry_id: string | null;
  saved_food_id: string | null;
  nutrient_id: string;
  amount_per_100g: number;
  source: MicrosSource;
};

/** A food's stored micros plus where they came from. `source` is the LEAST trusted source among its rows. */
export type StoredMicros = { micros: MicrosPer100g; source: MicrosSource };

const TRUST_ORDER: Record<MicrosSource, number> = { label: 0, database: 1, estimate: 2 };

function leastTrusted(sources: MicrosSource[]): MicrosSource {
  return sources.reduce((worst, s) => (TRUST_ORDER[s] > TRUST_ORDER[worst] ? s : worst), sources[0]);
}

/** Only finite, non-negative amounts for known nutrient ids are ever written. */
function cleanRows(micros: MicrosPer100g): [NutrientId, number][] {
  const out: [NutrientId, number][] = [];
  for (const id of NUTRIENT_IDS) {
    const v = micros[id];
    if (v === undefined || !Number.isFinite(v) || v < 0) continue;
    out.push([id, v]);
  }
  return out;
}

async function replaceFor(
  db: Database,
  column: 'food_entry_id' | 'saved_food_id',
  ownerId: string,
  micros: MicrosPer100g | undefined,
  source: MicrosSource
): Promise<void> {
  await db.runAsync(`DELETE FROM food_nutrient WHERE ${column} = ?`, [ownerId]);
  if (!micros) return;
  for (const [id, amount] of cleanRows(micros)) {
    await db.runAsync(
      `INSERT INTO food_nutrient (${column}, nutrient_id, amount_per_100g, source) VALUES (?, ?, ?, ?)`,
      [ownerId, id, amount, source]
    );
  }
}

/**
 * Replaces a logged entry's micros. Pass `undefined`/empty to clear — an
 * entry with no stored micros is simply "unknown", which is the correct
 * state for every manual entry and every pre-v10 row. Call inside the same
 * transaction as the food_entry insert.
 */
export async function setForEntry(
  db: Database,
  entryId: string,
  micros: MicrosPer100g | undefined,
  source: MicrosSource = 'label'
): Promise<void> {
  await replaceFor(db, 'food_entry_id', entryId, micros, source);
}

/** Replaces a saved food's micros (see `setForEntry`). */
export async function setForSavedFood(
  db: Database,
  savedFoodId: string,
  micros: MicrosPer100g | undefined,
  source: MicrosSource = 'label'
): Promise<void> {
  await replaceFor(db, 'saved_food_id', savedFoodId, micros, source);
}

function toStored(rows: Pick<FoodNutrientRow, 'nutrient_id' | 'amount_per_100g' | 'source'>[]): StoredMicros | null {
  const micros: MicrosPer100g = {};
  const sources: MicrosSource[] = [];
  for (const r of rows) {
    if (!isNutrientId(r.nutrient_id)) continue; // registry may have shrunk; ignore, never crash
    micros[r.nutrient_id] = r.amount_per_100g;
    sources.push(r.source);
  }
  return sources.length === 0 ? null : { micros, source: leastTrusted(sources) };
}

export async function getForEntry(db: Database, entryId: string): Promise<StoredMicros | null> {
  const rows = await db.getAllAsync<FoodNutrientRow>('SELECT * FROM food_nutrient WHERE food_entry_id = ?', [entryId]);
  return toStored(rows);
}

export async function getForSavedFood(db: Database, savedFoodId: string): Promise<StoredMicros | null> {
  const rows = await db.getAllAsync<FoodNutrientRow>('SELECT * FROM food_nutrient WHERE saved_food_id = ?', [savedFoodId]);
  return toStored(rows);
}

/** Every micro row belonging to a day's food entries (for the nutrient report). */
export async function getRowsForDate(db: Database, date: string): Promise<FoodNutrientRow[]> {
  return db.getAllAsync<FoodNutrientRow>(
    `SELECT n.* FROM food_nutrient n
       JOIN food_entry e ON e.id = n.food_entry_id
      WHERE e.date = ?`,
    [date]
  );
}
