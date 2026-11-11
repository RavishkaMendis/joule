// ═══════════════════════════════════════════════════════════════════════
// Micronutrients through the save paths: manual/OFF entry -> food_entry,
// "save to my foods" -> saved_food, quick-add and the shared-sheet replay
// carrying them back. The rule under test everywhere: micros that were never
// supplied stay UNKNOWN (no rows) — nothing in these paths invents a zero.
// ═══════════════════════════════════════════════════════════════════════

import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as nutrientRepo from '../../db/repositories/nutrientRepo';
import { logManualEntry, logQuickAdd, loadPendingEntryFromSavedFood, pendingEntriesForMealOnDate } from '../foodEntryActions';
import { atwaterInputForRow } from '../../components/ConfirmSheet';
import { checkAtwaterConsistency } from '../atwaterCheck';
import type { PendingEntry } from '../pendingEntry';

const base = { date: '2026-11-10', name: 'Oats', grams: 100, kcal: 380, protein_g: 12, carbs_g: 62, fat_g: 7 };

describe('logManualEntry', () => {
  it('stores micros against the entry with their source', async () => {
    const db = await freshDb();
    const { entry } = await logManualEntry(db, { ...base, microsPer100g: { iron: 4.2, fiber: 10 }, microsSource: 'label' });
    expect(await nutrientRepo.getForEntry(db, entry.id)).toEqual({ micros: { iron: 4.2, fiber: 10 }, source: 'label' });
  });

  it('stores nothing at all when no micros were supplied (unknown, not zero)', async () => {
    const db = await freshDb();
    const { entry } = await logManualEntry(db, base);
    expect(await nutrientRepo.getForEntry(db, entry.id)).toBeNull();
    expect((await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) c FROM food_nutrient'))!.c).toBe(0);
  });

  it('saving to My Foods carries the micros onto the saved food, and quick-adding it carries them back', async () => {
    const db = await freshDb();
    const { savedFood } = await logManualEntry(db, {
      ...base,
      saveToMyFoods: true,
      microsPer100g: { calcium: 50 },
      microsSource: 'estimate',
    });
    expect(await nutrientRepo.getForSavedFood(db, savedFood!.id)).toEqual({ micros: { calcium: 50 }, source: 'estimate' });

    const quick = await logQuickAdd(db, savedFood!, '2026-11-11');
    expect(await nutrientRepo.getForEntry(db, quick.id)).toEqual({ micros: { calcium: 50 }, source: 'estimate' });
  });

  it('quick-adding a saved food with no micros writes no rows', async () => {
    const db = await freshDb();
    const saved = await foodRepo.addSavedFood(db, {
      id: 's1', name: 'Plain', kcal_per_100g: 100, protein_per_100g: 1, carbs_per_100g: 1, fat_per_100g: 1, default_grams: 100,
    });
    const quick = await logQuickAdd(db, saved, '2026-11-11');
    expect(await nutrientRepo.getForEntry(db, quick.id)).toBeNull();
  });
});

describe('loadPendingEntryFromSavedFood', () => {
  it('puts the saved food’s micros and their source on the PendingEntry', async () => {
    const db = await freshDb();
    const saved = await foodRepo.addSavedFood(db, {
      id: 's1', name: 'Milk', kcal_per_100g: 60, protein_per_100g: 3, carbs_per_100g: 5, fat_per_100g: 3, default_grams: 250,
    });
    await nutrientRepo.setForSavedFood(db, 's1', { calcium: 120, vitamin_b12: 0.4 }, 'database');
    const pending = await loadPendingEntryFromSavedFood(db, saved);
    expect(pending.microsPer100g).toEqual({ calcium: 120, vitamin_b12: 0.4 });
    expect(pending.microsSource).toBe('database');
  });

  it('leaves micros off when the saved food has none', async () => {
    const db = await freshDb();
    const saved = await foodRepo.addSavedFood(db, {
      id: 's1', name: 'Milk', kcal_per_100g: 60, protein_per_100g: 3, carbs_per_100g: 5, fat_per_100g: 3, default_grams: 250,
    });
    const pending = await loadPendingEntryFromSavedFood(db, saved);
    expect(pending.microsPer100g).toBeUndefined();
  });
});

describe('repeating yesterday’s meal keeps its micros', () => {
  it('replays per-100g micros onto the PendingEntry', async () => {
    const db = await freshDb();
    const { entry } = await logManualEntry(db, { ...base, date: '2026-11-09', microsPer100g: { iron: 3 }, microsSource: 'label' });
    await db.runAsync("UPDATE food_entry SET meal_type = 'breakfast' WHERE id = ?", [entry.id]);
    const [pending] = await pendingEntriesForMealOnDate(db, '2026-11-09', 'breakfast');
    expect(pending.microsPer100g).toEqual({ iron: 3 });
    expect(pending.microsSource).toBe('label');
  });
});

describe('atwaterInputForRow (the sheet’s cross-check input)', () => {
  const row: PendingEntry = {
    name: 'Drink', grams: 200, kcal: 130, protein_g: 0, carbs_g: 0, fat_g: 0, confidence: 'medium', source: 'barcode',
    energyBasis: { alcohol_g: 4, unknownMacros: ['protein_g', 'carbs_g', 'fat_g'] },
  };

  it('treats macros the source never supplied as unknown, so a bare energy figure is not checked as 0P/0C/0F', () => {
    expect(checkAtwaterConsistency(atwaterInputForRow(row)).status).toBe('unknown');
  });

  it('scales per-100g alcohol/polyols/fibre to the row’s current grams', () => {
    const input = atwaterInputForRow({ ...row, energyBasis: { alcohol_g: 4, fiber_g: 2 } });
    expect(input.alcohol_g).toBeCloseTo(8, 10);
    expect(input.fiber_g).toBeCloseTo(4, 10);
    expect(input.polyols_g).toBeUndefined();
  });

  it('a macro the user typed is no longer unknown once removed from the list', () => {
    const typed = { ...row, carbs_g: 30, energyBasis: { alcohol_g: 4, unknownMacros: ['protein_g' as const, 'fat_g' as const] } };
    const input = atwaterInputForRow(typed);
    expect(input.carbs_g).toBe(30);
    expect(input.protein_g).toBeNull();
  });

  it('a row with no energyBasis behaves exactly as before: all four figures, no extras', () => {
    const plain: PendingEntry = { name: 'x', grams: 100, kcal: 64, protein_g: 0, carbs_g: 67, fat_g: 0, confidence: 'exact', source: 'barcode' };
    expect(atwaterInputForRow(plain)).toEqual({
      kcal: 64, protein_g: 0, carbs_g: 67, fat_g: 0, alcohol_g: undefined, polyols_g: undefined, fiber_g: undefined,
    });
    expect(checkAtwaterConsistency(atwaterInputForRow(plain)).status).toBe('mismatch');
  });

  it('a zero or blank grams edit never produces NaN extras', () => {
    const input = atwaterInputForRow({ ...row, grams: NaN, energyBasis: { alcohol_g: 4 } });
    expect(input.alcohol_g).toBe(0);
  });
});
