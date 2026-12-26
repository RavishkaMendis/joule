// ═══════════════════════════════════════════════════════════════════════
// mealTemplateRepo — CRUD on `meal_template` + `template_item` (schema v8).
//
// Mirrors foodRepo's saved_food pattern deliberately: a template is a
// named, reusable batch of per-100g snapshots, ranked by use_count/
// last_used exactly like the quick-add candidates query. See schema.ts's
// v8 header for why each `template_item` snapshots its own macros rather
// than referencing a saved_food row.
//
// Nothing here writes to food_entry/day_intake — that only happens once
// the caller turns a template's items into PendingEntry[] (see
// mealTemplateActions.ts) and the shared ConfirmSheet confirms them,
// exactly like every other input path.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import type { MealTemplateRow, TemplateItemRow } from '../types';
import { inTransaction } from '../../lib/transaction';

export type NewTemplateItem = {
  id: string;
  name: string;
  grams: number;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  confidence?: TemplateItemRow['confidence'];
  source?: TemplateItemRow['source'];
};

/** Creates a template and its items together — a template is never meaningfully "empty". */
export async function createTemplate(
  db: Database,
  args: { id: string; name: string; items: NewTemplateItem[] },
  createdAt: number = Date.now()
): Promise<MealTemplateRow> {
  // One transaction: a failure part-way must not leave a meal with half its items.
  await inTransaction(db, async () => {
    await db.runAsync(
      'INSERT INTO meal_template (id, name, created_at, use_count, last_used) VALUES (?, ?, ?, 0, NULL)',
      [args.id, args.name, createdAt]
    );

    for (let i = 0; i < args.items.length; i++) {
      const item = args.items[i];
      await db.runAsync(
        `INSERT INTO template_item
           (id, meal_template_id, order_index, name, grams, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, confidence, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          args.id,
          i,
          item.name,
          item.grams,
          item.kcal_per_100g,
          item.protein_per_100g,
          item.carbs_per_100g,
          item.fat_per_100g,
          item.confidence ?? null,
          item.source ?? null,
        ]
      );
    }
  });

  const row = await getTemplate(db, args.id);
  if (!row) throw new Error(`createTemplate: failed to read back meal_template ${args.id}`);
  return row;
}

export async function getTemplate(db: Database, id: string): Promise<MealTemplateRow | null> {
  return db.getFirstAsync<MealTemplateRow>('SELECT * FROM meal_template WHERE id = ?', [id]);
}

/** A template's items in save order — the order a "log this template" action should apply them in. */
export async function getTemplateItems(db: Database, mealTemplateId: string): Promise<TemplateItemRow[]> {
  return db.getAllAsync<TemplateItemRow>(
    'SELECT * FROM template_item WHERE meal_template_id = ? ORDER BY order_index ASC',
    [mealTemplateId]
  );
}

/**
 * Frequency-ranked templates for the picker (task: "template picker UI").
 * Ranked by use_count desc, then most-recently-used first — matches
 * idx_meal_template_frequency.
 */
export async function listTemplates(db: Database, limit = 50): Promise<MealTemplateRow[]> {
  return db.getAllAsync<MealTemplateRow>(
    'SELECT * FROM meal_template ORDER BY use_count DESC, last_used DESC LIMIT ?',
    [limit]
  );
}

/** Bump use_count/last_used — call whenever a template's items are logged. */
export async function recordUse(db: Database, id: string, usedAtMs: number = Date.now()): Promise<void> {
  await db.runAsync('UPDATE meal_template SET use_count = use_count + 1, last_used = ? WHERE id = ?', [usedAtMs, id]);
}

/** ON DELETE CASCADE removes every template_item row for this template in the same statement. */
export async function deleteTemplate(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM meal_template WHERE id = ?', [id]);
}

/**
 * Renames a template and swaps its whole item list in one transaction —
 * "edit this saved meal" is one coherent save, not N independent patches, so
 * a failure halfway cannot leave a renamed template with half its old items.
 *
 * Items are replaced rather than diffed: a template's items are a small
 * ordered snapshot list that nothing else references (`food_entry` carries no
 * `template_item` id), so delete-and-reinsert is both the simplest and the
 * only form that keeps `order_index` dense. `use_count`/`last_used`/
 * `created_at` are untouched — an edit is not a use.
 */
export async function replaceTemplate(
  db: Database,
  id: string,
  args: { name: string; items: NewTemplateItem[] }
): Promise<MealTemplateRow> {
  await inTransaction(db, async () => {
    await db.runAsync('UPDATE meal_template SET name = ? WHERE id = ?', [args.name, id]);
    await db.runAsync('DELETE FROM template_item WHERE meal_template_id = ?', [id]);
    for (let i = 0; i < args.items.length; i++) {
      const item = args.items[i];
      await db.runAsync(
        `INSERT INTO template_item
           (id, meal_template_id, order_index, name, grams, kcal_per_100g, protein_per_100g, carbs_per_100g, fat_per_100g, confidence, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          id,
          i,
          item.name,
          item.grams,
          item.kcal_per_100g,
          item.protein_per_100g,
          item.carbs_per_100g,
          item.fat_per_100g,
          item.confidence ?? null,
          item.source ?? null,
        ]
      );
    }
  });

  const row = await getTemplate(db, id);
  if (!row) throw new Error(`replaceTemplate: no meal_template ${id}`);
  return row;
}
