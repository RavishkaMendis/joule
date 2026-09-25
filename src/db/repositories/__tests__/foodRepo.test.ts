import * as foodRepo from '../foodRepo';
import { freshDb } from './testHelpers';
import type { Database } from '../../database';

describe('foodRepo — food_entry CRUD', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('adds and reads back an entry', async () => {
    const row = await foodRepo.addEntry(db, {
      id: 'e1',
      date: '2026-08-01',
      logged_at: 1000,
      name: 'Chicken breast',
      grams: 150,
      kcal: 250,
      protein_g: 45,
      carbs_g: 0,
      fat_g: 6,
      source: 'manual',
      confidence: 'exact',
    });
    expect(row.name).toBe('Chicken breast');
    expect(await foodRepo.getEntry(db, 'e1')).toEqual(row);
  });

  it('lists entries for a date ordered by logged_at', async () => {
    await foodRepo.addEntry(db, {
      id: 'e2',
      date: '2026-08-01',
      logged_at: 2000,
      name: 'second',
      grams: 1,
      kcal: 1,
      protein_g: 1,
      carbs_g: 1,
      fat_g: 1,
      source: 'manual',
      confidence: 'exact',
    });
    await foodRepo.addEntry(db, {
      id: 'e1',
      date: '2026-08-01',
      logged_at: 1000,
      name: 'first',
      grams: 1,
      kcal: 1,
      protein_g: 1,
      carbs_g: 1,
      fat_g: 1,
      source: 'manual',
      confidence: 'exact',
    });

    const entries = await foodRepo.getEntriesForDate(db, '2026-08-01');
    expect(entries.map((e) => e.name)).toEqual(['first', 'second']);
  });

  it('deleteEntry on a nonexistent id is a no-op, not an error', async () => {
    await expect(foodRepo.deleteEntry(db, 'nope')).resolves.toBeUndefined();
  });
});

describe('foodRepo — saved_food CRUD + usage ranking', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('CRUDs a saved food', async () => {
    const food = await foodRepo.addSavedFood(db, {
      id: 'sf1',
      name: 'Rice, cooked',
      kcal_per_100g: 130,
      protein_per_100g: 2.7,
      carbs_per_100g: 28,
      fat_per_100g: 0.3,
      default_grams: 200,
    });
    expect(food.use_count).toBe(0);
    expect(food.last_used).toBeNull();

    const updated = await foodRepo.updateSavedFood(db, 'sf1', { default_grams: 250 });
    expect(updated.default_grams).toBe(250);

    await foodRepo.deleteSavedFood(db, 'sf1');
    expect(await foodRepo.getSavedFood(db, 'sf1')).toBeNull();
  });

  it('incrementUse bumps use_count and last_used', async () => {
    await foodRepo.addSavedFood(db, {
      id: 'sf1',
      name: 'Rice',
      kcal_per_100g: 130,
      protein_per_100g: 2.7,
      carbs_per_100g: 28,
      fat_per_100g: 0.3,
      default_grams: 200,
    });

    await foodRepo.incrementUse(db, 'sf1', 5000);
    const row = await foodRepo.getSavedFood(db, 'sf1');
    expect(row?.use_count).toBe(1);
    expect(row?.last_used).toBe(5000);

    await foodRepo.incrementUse(db, 'sf1', 6000);
    const row2 = await foodRepo.getSavedFood(db, 'sf1');
    expect(row2?.use_count).toBe(2);
    expect(row2?.last_used).toBe(6000);
  });

  // This used to assert foodRepo.getQuickAddCandidates, which is gone with
  // the Today screen's quick-add chip row. The ranking it tested
  // (use_count desc, then most-recently-used, never-used last) is the same
  // ORDER BY searchSavedFood carries, so the coverage moved here rather
  // than being deleted with the query — the saved-foods list on the Foods
  // tab is what still depends on this ordering every day.
  it('searchSavedFood ranks by use_count desc, then last_used desc, with never-used last', async () => {
    const base = {
      kcal_per_100g: 100,
      protein_per_100g: 1,
      carbs_per_100g: 1,
      fat_per_100g: 1,
      default_grams: 100,
    };
    await foodRepo.addSavedFood(db, { id: 'never', name: 'Tofu, never used', ...base });
    await foodRepo.addSavedFood(db, { id: 'low', name: 'Tofu, rare', ...base });
    await foodRepo.addSavedFood(db, { id: 'high-older', name: 'Tofu, often, older', ...base });
    await foodRepo.addSavedFood(db, { id: 'high-newer', name: 'Tofu, often, newer', ...base });

    // 'low': used once
    await foodRepo.incrementUse(db, 'low', 1000);
    // 'high-older': used 5 times, most recent at t=2000
    for (let i = 0; i < 5; i++) await foodRepo.incrementUse(db, 'high-older', 2000);
    // 'high-newer': used 5 times, most recent at t=9000 (tiebreak winner over high-older)
    for (let i = 0; i < 5; i++) await foodRepo.incrementUse(db, 'high-newer', 9000);

    const rows = await foodRepo.searchSavedFood(db, 'Tofu');
    // 'never' has use_count 0 and last_used NULL — its place at the end is
    // what a NULL under DESC actually does in SQLite, asserted rather than
    // assumed.
    expect(rows.map((r) => r.id)).toEqual(['high-newer', 'high-older', 'low', 'never']);
  });

  it('searchSavedFood matches by substring, case handled by caller (LIKE is case-insensitive for ASCII in SQLite)', async () => {
    await foodRepo.addSavedFood(db, {
      id: 'sf1',
      name: 'Greek yoghurt',
      kcal_per_100g: 60,
      protein_per_100g: 10,
      carbs_per_100g: 4,
      fat_per_100g: 0.5,
      default_grams: 150,
    });
    const results = await foodRepo.searchSavedFood(db, 'yoghurt');
    expect(results).toHaveLength(1);
    expect(results[0].id).toBe('sf1');
  });
});

// PRD §6's energy rail at the one point every saved_food row passes
// through. A saved food is not one log — it is a persistent rate scaled
// into every future entry made from it, so a wrong kcal_per_100g here is
// multiplied by every serving anyone ever logs, permanently.
describe('foodRepo — saved_food energy rail (PRD §6)', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
  });

  const validSavedFood = {
    id: 'sf-rail',
    name: 'Basmati rice, raw',
    kcal_per_100g: 356,
    protein_per_100g: 8,
    carbs_per_100g: 78,
    fat_per_100g: 1,
    default_grams: 100,
  };

  it('accepts a normal food', async () => {
    const row = await foodRepo.addSavedFood(db, validSavedFood);
    expect(row.kcal_per_100g).toBe(356);
  });

  it('refuses a kJ panel recorded as kcal, and says so', async () => {
    // 1490 kJ per 100 g of raw basmati — the Australian panel figure.
    await expect(foodRepo.addSavedFood(db, { ...validSavedFood, kcal_per_100g: 1490 })).rejects.toThrow(
      /plausible range/
    );
    // Nothing was written.
    expect(await foodRepo.getSavedFood(db, 'sf-rail')).toBeNull();
  });

  it('accepts the ceiling and refuses just above it — pure oil is 884, nothing is 901', async () => {
    await expect(foodRepo.addSavedFood(db, { ...validSavedFood, id: 'oil', kcal_per_100g: 884 })).resolves.toBeTruthy();
    await expect(foodRepo.addSavedFood(db, { ...validSavedFood, id: 'oil2', kcal_per_100g: 901 })).rejects.toThrow();
  });

  it('accepts 0 — a zero-calorie saved food is legitimate (diet drinks, water)', async () => {
    const row = await foodRepo.addSavedFood(db, { ...validSavedFood, id: 'zero', name: 'Diet lemonade', kcal_per_100g: 0 });
    expect(row.kcal_per_100g).toBe(0);
  });

  it('refuses an update that would leave an implausible value stored, even when the patch does not touch it', async () => {
    await foodRepo.addSavedFood(db, validSavedFood);
    // Renaming is fine.
    await expect(foodRepo.updateSavedFood(db, 'sf-rail', { name: 'Basmati rice' })).resolves.toBeTruthy();
    // The patch doesn't mention kcal_per_100g, so the STORED value is what
    // the merged row carries — which is why the rail checks the merged
    // value and not the patch.
    await expect(foodRepo.updateSavedFood(db, 'sf-rail', { name: 'x', kcal_per_100g: 4000 })).rejects.toThrow(
      /plausible range/
    );
    expect((await foodRepo.getSavedFood(db, 'sf-rail'))?.kcal_per_100g).toBe(356);
  });
});
