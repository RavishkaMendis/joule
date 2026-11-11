import { createTestDatabase } from '../../db/__tests__/testDb';
import { runMigrations } from '../../db/migrations';
import * as foodRepo from '../../db/repositories/foodRepo';
import {
  basisFromTexts,
  deleteSavedFoodById,
  saveEntryToMyFoods,
  textsFromBasis,
  updateSavedFoodDetails,
  validateFoodBasis,
} from '../savedFoodActions';
import { renameMealGroup, groupDisplayLabel } from '../mealGroupActions';
import { groupEntriesByMeal } from '../mealGrouping';

async function freshDb() {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

async function logEntry(db: Awaited<ReturnType<typeof freshDb>>, over: Partial<Parameters<typeof foodRepo.addEntry>[1]> = {}) {
  return foodRepo.addEntry(db, {
    id: `e_${Math.random()}`,
    date: '2026-11-01',
    logged_at: 1,
    name: 'Greek yoghurt',
    grams: 200,
    kcal: 180,
    protein_g: 20,
    carbs_g: 8,
    fat_g: 7,
    source: 'barcode',
    confidence: 'high',
    ...over,
  });
}

describe('save after recording', () => {
  test('a logged entry becomes a saved food with per-100g derived from its own grams, confidence carried over', async () => {
    const db = await freshDb();
    const entry = await logEntry(db, { confidence: 'low' });

    const { food, created } = await saveEntryToMyFoods(db, entry);

    expect(created).toBe(true);
    expect(food.kcal_per_100g).toBeCloseTo(90);
    expect(food.protein_per_100g).toBeCloseTo(10);
    expect(food.default_grams).toBe(200);
    expect(food.confidence).toBe('low'); // not laundered to exact
  });

  test('saving the same food twice does not duplicate it', async () => {
    const db = await freshDb();
    const entry = await logEntry(db);
    await saveEntryToMyFoods(db, entry);

    const again = await saveEntryToMyFoods(db, { ...entry, name: ' greek YOGHURT ' });

    expect(again.created).toBe(false);
    expect(await foodRepo.searchSavedFood(db, '')).toHaveLength(1);
  });

  test('an entry with no weight cannot be saved (no rate to derive) — it throws, it does not store NaN', async () => {
    const db = await freshDb();
    const entry = await logEntry(db, { grams: 0 });
    await expect(saveEntryToMyFoods(db, entry)).rejects.toThrow(/no weight/i);
    expect(await foodRepo.searchSavedFood(db, '')).toHaveLength(0);
  });
});

describe('editing a saved food', () => {
  test('edits the library row and leaves past entries exactly as they were logged', async () => {
    const db = await freshDb();
    const entry = await logEntry(db);
    const { food } = await saveEntryToMyFoods(db, entry);
    const before = await foodRepo.getEntry(db, entry.id);
    const dayBefore = await db.getFirstAsync('SELECT * FROM day_intake WHERE date = ?', [entry.date]);

    const updated = await updateSavedFoodDetails(db, food.id, {
      name: 'Greek yoghurt (full fat)',
      default_grams: 150,
      kcal_per_100g: 120,
      protein_per_100g: 9,
      carbs_per_100g: 4,
      fat_per_100g: 9,
    });

    expect(updated.name).toBe('Greek yoghurt (full fat)');
    expect(updated.kcal_per_100g).toBe(120);
    expect(await foodRepo.getEntry(db, entry.id)).toEqual(before); // history untouched
    expect(await db.getFirstAsync('SELECT * FROM day_intake WHERE date = ?', [entry.date])).toEqual(dayBefore);
  });

  test('refuses an implausible or incoherent edit instead of storing it', async () => {
    const db = await freshDb();
    const { food } = await saveEntryToMyFoods(db, await logEntry(db));
    const ok = { name: 'x', default_grams: 100, kcal_per_100g: 100, protein_per_100g: 5, carbs_per_100g: 5, fat_per_100g: 5 };

    await expect(updateSavedFoodDetails(db, food.id, { ...ok, kcal_per_100g: 1500 })).rejects.toThrow(/kJ/);
    await expect(updateSavedFoodDetails(db, food.id, { ...ok, name: '  ' })).rejects.toThrow(/name/i);
    await expect(updateSavedFoodDetails(db, food.id, { ...ok, default_grams: 0 })).rejects.toThrow(/grams/i);
    await expect(updateSavedFoodDetails(db, food.id, { ...ok, protein_per_100g: 90, carbs_per_100g: 90 })).rejects.toThrow(/100 g/);
    expect((await foodRepo.getSavedFood(db, food.id))?.kcal_per_100g).toBeCloseTo(90);
  });

  test('deleting a saved food leaves logged entries alone', async () => {
    const db = await freshDb();
    const entry = await logEntry(db);
    const { food } = await saveEntryToMyFoods(db, entry);

    await deleteSavedFoodById(db, food.id);

    expect(await foodRepo.getSavedFood(db, food.id)).toBeNull();
    expect(await foodRepo.getEntry(db, entry.id)).not.toBeNull();
  });

  test('blank text parses to NaN (never 0) and is refused with a sentence', () => {
    const t = { ...textsFromBasis({ name: 'a', grams: 100, kcal_per_100g: 50, protein_per_100g: 1, carbs_per_100g: 1, fat_per_100g: 1 }), kcal: '' };
    expect(Number.isNaN(basisFromTexts(t).kcal_per_100g)).toBe(true);
    expect(validateFoodBasis(basisFromTexts(t))).toMatch(/number/i);
  });
});

describe('naming a meal group', () => {
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      ({ id: `m${i}`, meal_group_id: 'g', meal_name: 'French Fries', name: i === 0 ? 'French fries' : `Item ${i}` }) as never
    );

  test('a ten-item meal named after one item reads as "+ 9 more"; a distinct name passes through', () => {
    const entries = mk(10).map((e: object) => ({ ...e, kcal: 1, protein_g: 0, carbs_g: 0, fat_g: 0 })) as never[];
    const [group] = groupEntriesByMeal(entries);
    expect(groupDisplayLabel(group)).toBe('French Fries + 9 more');
    expect(groupDisplayLabel({ ...group, displayName: 'Pub dinner' })).toBe('Pub dinner');
  });

  test('rename writes the new meal_name to every member and refuses a blank one', async () => {
    const db = await freshDb();
    const a = await logEntry(db, { meal_group_id: 'g1', meal_name: 'French Fries', name: 'French fries' });
    const b = await logEntry(db, { meal_group_id: 'g1', meal_name: 'French Fries', name: 'Burger' });

    await renameMealGroup(db, [a, b], '  Pub dinner ');

    expect((await foodRepo.getEntry(db, a.id))?.meal_name).toBe('Pub dinner');
    expect((await foodRepo.getEntry(db, b.id))?.meal_name).toBe('Pub dinner');
    await expect(renameMealGroup(db, [a], '   ')).rejects.toThrow();
  });
});
