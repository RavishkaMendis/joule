// ═══════════════════════════════════════════════════════════════════════
// MEAL TEMPLATE ACTIONS — thin, testable orchestration over
// mealTemplateRepo, following the exact shape of foodEntryActions.ts's
// saved_food equivalents (`pendingEntryFromSavedFood`/`recordSavedFoodUse`).
//
// R1 (competitive gap: MacroFactor/Cronometer both ship "save this meal,
// log it again in one tap"). Building a template's items into
// `PendingEntry[]` and handing them to the existing, unmodified
// `ConfirmSheet` gives "explode and edit before saving" for free — the
// sheet is already always-editable and per-row removable, so there is
// nothing template-specific to build there.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { FoodEntryRow, MealTemplateRow, TemplateItemRow } from '../db/types';
import * as mealTemplateRepo from '../db/repositories/mealTemplateRepo';
import type { NewTemplateItem } from '../db/repositories/mealTemplateRepo';
import { generateId } from './ids';
import { scaleFromPer100g, type PendingEntry } from './pendingEntry';

/**
 * Saves a set of already-logged entries (typically one meal-photo/manual
 * group, PRD's "collapse to one row" concept) as a reusable template.
 * Each item's per-100g figures are derived from its OWN logged grams/
 * macros — the same "snapshot now, independent of any later edit"
 * convention `logManualEntry`'s `saveToMyFoods` branch already uses for
 * `saved_food`. Entries with `grams <= 0` are skipped (nothing to derive
 * a per-100g rate from) rather than throwing — a template built from a
 * mostly-valid group should still save the rest.
 */
export async function saveEntriesAsTemplate(
  db: Database,
  name: string,
  entries: FoodEntryRow[],
  createdAt: number = Date.now()
): Promise<MealTemplateRow> {
  const items: NewTemplateItem[] = entries
    .filter((e) => e.grams > 0)
    .map((e) => {
      const scale = 100 / e.grams;
      return {
        id: generateId('titem'),
        name: e.name,
        grams: e.grams,
        kcal_per_100g: e.kcal * scale,
        protein_per_100g: e.protein_g * scale,
        carbs_per_100g: e.carbs_g * scale,
        fat_per_100g: e.fat_g * scale,
        confidence: e.confidence,
        source: e.source,
      };
    });

  return mealTemplateRepo.createTemplate(db, { id: generateId('template'), name, items }, createdAt);
}

/**
 * Builds one `PendingEntry` from a template item — mirrors
 * `pendingEntryFromSavedFood` exactly: `per100g` carries the item's real
 * per-100g snapshot so the shared ConfirmSheet can rescale grams live via
 * `scaleFromPer100g`, and `source` is always `'manual'` regardless of the
 * item's original (reference-only) source, for the same reason
 * `logQuickAdd`/`pendingEntryFromSavedFood` do: this is a manually-curated
 * template being manually re-selected, not a fresh AI/barcode read.
 * `confidence` carries over unchanged (PRD §10 — a template built from a
 * low-confidence photo estimate must not be laundered into `exact`).
 */
export function pendingEntryFromTemplateItem(item: TemplateItemRow): PendingEntry {
  const per100g = {
    kcal: item.kcal_per_100g,
    protein_g: item.protein_per_100g,
    carbs_g: item.carbs_per_100g,
    fat_g: item.fat_per_100g,
  };

  return {
    name: item.name,
    grams: item.grams,
    ...scaleFromPer100g(per100g, item.grams),
    confidence: item.confidence ?? 'high',
    source: 'manual',
    per100g,
  };
}

/** Every item of one template, in save order, as a ready-to-confirm `PendingEntry[]`. */
export async function pendingEntriesFromTemplate(db: Database, mealTemplateId: string): Promise<PendingEntry[]> {
  const items = await mealTemplateRepo.getTemplateItems(db, mealTemplateId);
  return items.map(pendingEntryFromTemplateItem);
}

/**
 * Frequency-ranked templates for the picker — same "most-used-first,
 * recency tiebreak" shape as `foodRepo.getQuickAddCandidates`.
 */
export async function listTemplates(db: Database, limit = 50): Promise<MealTemplateRow[]> {
  return mealTemplateRepo.listTemplates(db, limit);
}

/**
 * Bumps a template's `use_count`/`last_used` once the shared `ConfirmSheet`
 * has logged its items — called explicitly from the picker's confirm
 * handler, same two-step pattern `recordSavedFoodUse` uses (ConfirmSheet
 * has no notion that a given `PendingEntry[]` came from a template).
 */
export async function recordTemplateUse(db: Database, mealTemplateId: string, usedAt: number = Date.now()): Promise<void> {
  await mealTemplateRepo.recordUse(db, mealTemplateId, usedAt);
}

export async function deleteTemplate(db: Database, mealTemplateId: string): Promise<void> {
  await mealTemplateRepo.deleteTemplate(db, mealTemplateId);
}
