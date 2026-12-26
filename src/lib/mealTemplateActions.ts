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
import { validateFoodBasis } from './savedFoodActions';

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
  if (items.length === 0) throw new Error('saveEntriesAsTemplate: nothing here has a weight');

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
 * Frequency-ranked templates for the picker — the same "most-used-first,
 * recency tiebreak" shape as `foodRepo.searchSavedFood`.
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

// ─── Editing a saved meal ─────────────────────────────────────────────────

/** One item as the editor holds it. `id` is the stored item's id, or `null` for an item added in this edit. Macros are per 100 g, as stored. */
export type TemplateItemDraft = {
  id: string | null;
  name: string;
  grams: number;
  kcal_per_100g: number;
  protein_per_100g: number;
  carbs_per_100g: number;
  fat_per_100g: number;
  confidence: TemplateItemRow['confidence'];
  source: TemplateItemRow['source'];
};

export function draftFromTemplateItem(item: TemplateItemRow): TemplateItemDraft {
  return {
    id: item.id,
    name: item.name,
    grams: item.grams,
    kcal_per_100g: item.kcal_per_100g,
    protein_per_100g: item.protein_per_100g,
    carbs_per_100g: item.carbs_per_100g,
    fat_per_100g: item.fat_per_100g,
    confidence: item.confidence,
    source: item.source,
  };
}

/** Totals for the grams the template logs by default — what the editor shows under the list. */
export function templateTotals(items: Pick<TemplateItemDraft, 'grams' | 'kcal_per_100g' | 'protein_per_100g' | 'carbs_per_100g' | 'fat_per_100g'>[]) {
  return items.reduce(
    (acc, i) => {
      const f = i.grams / 100;
      return {
        kcal: acc.kcal + i.kcal_per_100g * f,
        protein_g: acc.protein_g + i.protein_per_100g * f,
        carbs_g: acc.carbs_g + i.carbs_per_100g * f,
        fat_g: acc.fat_g + i.fat_per_100g * f,
      };
    },
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  );
}

/** First problem with a template edit as a plain sentence, or null. A saved meal with no items is not a meal — delete it instead. */
export function validateTemplateDraft(name: string, items: TemplateItemDraft[]): string | null {
  if (name.trim().length === 0) return 'Give the meal a name.';
  if (items.length === 0) return 'A meal needs at least one item. To remove it, delete the meal.';
  for (const item of items) {
    const problem = validateFoodBasis({ ...item });
    if (problem) return `${item.name.trim() || 'An item'}: ${problem}`;
  }
  return null;
}

/**
 * Saves an edited meal: new name, new item list.
 *
 * ⚠️ Writes `meal_template`/`template_item` only. Entries already logged from
 * this template are independent snapshots (they carry no template id), so
 * editing a meal changes what the NEXT log of it will be and leaves every past
 * day exactly as it was eaten — the TDEE engine reads those days. Pinned in
 * mealTemplateActions.test.ts.
 */
export async function updateTemplate(
  db: Database,
  mealTemplateId: string,
  name: string,
  items: TemplateItemDraft[]
): Promise<MealTemplateRow> {
  const problem = validateTemplateDraft(name, items);
  if (problem) throw new Error(problem);

  return mealTemplateRepo.replaceTemplate(db, mealTemplateId, {
    name: name.trim(),
    items: items.map((i) => ({
      id: i.id ?? generateId('titem'),
      name: i.name.trim(),
      grams: i.grams,
      kcal_per_100g: i.kcal_per_100g,
      protein_per_100g: i.protein_per_100g,
      carbs_per_100g: i.carbs_per_100g,
      fat_per_100g: i.fat_per_100g,
      confidence: i.confidence,
      source: i.source,
    })),
  });
}

/** A template and its items together — the editor's one read. `null` when it has been deleted since the list was drawn. */
export async function getTemplateForEdit(
  db: Database,
  mealTemplateId: string
): Promise<{ template: MealTemplateRow; items: TemplateItemRow[] } | null> {
  const template = await mealTemplateRepo.getTemplate(db, mealTemplateId);
  if (!template) return null;
  return { template, items: await mealTemplateRepo.getTemplateItems(db, mealTemplateId) };
}

export type TemplateSummary = { template: MealTemplateRow; itemCount: number; totals: ReturnType<typeof templateTotals> };

/** Every saved meal with its item count and default-grams totals — the Meals tab's one read. Ranked like `listTemplates`. */
export async function listTemplateSummaries(db: Database, limit = 200): Promise<TemplateSummary[]> {
  const templates = await mealTemplateRepo.listTemplates(db, limit);
  const out: TemplateSummary[] = [];
  for (const template of templates) {
    const items = await mealTemplateRepo.getTemplateItems(db, template.id);
    out.push({ template, itemCount: items.length, totals: templateTotals(items) });
  }
  return out;
}
