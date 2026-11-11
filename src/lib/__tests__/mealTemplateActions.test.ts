import { createTestDatabase } from '../../db/__tests__/testDb';
import { runMigrations } from '../../db/migrations';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as mealTemplateRepo from '../../db/repositories/mealTemplateRepo';
import {
  deleteTemplate,
  draftFromTemplateItem,
  getTemplateForEdit,
  listTemplateSummaries,
  recordTemplateUse,
  saveEntriesAsTemplate,
  templateTotals,
  updateTemplate,
  validateTemplateDraft,
} from '../mealTemplateActions';

async function freshDb() {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

async function logPair(db: Awaited<ReturnType<typeof freshDb>>) {
  const base = { date: '2026-11-01', logged_at: 1, source: 'manual' as const, confidence: 'high' as const, meal_group_id: 'g1', meal_name: 'Pub dinner' };
  const burger = await foodRepo.addEntry(db, { ...base, id: 'e1', name: 'Burger', grams: 200, kcal: 500, protein_g: 30, carbs_g: 40, fat_g: 25 });
  const fries = await foodRepo.addEntry(db, { ...base, id: 'e2', name: 'Fries', grams: 150, kcal: 450, protein_g: 5, carbs_g: 60, fat_g: 20 });
  return [burger, fries];
}

describe('save a recorded meal, then edit it', () => {
  test('save-after-recording: a logged group becomes a template with per-100g items', async () => {
    const db = await freshDb();
    const entries = await logPair(db);

    const t = await saveEntriesAsTemplate(db, 'Pub dinner', entries);

    const loaded = await getTemplateForEdit(db, t.id);
    expect(loaded?.items).toHaveLength(2);
    expect(loaded?.items[0].kcal_per_100g).toBeCloseTo(250);
    expect(Math.round(templateTotals(loaded!.items).kcal)).toBe(950);
  });

  test('editing name, grams, macros and dropping an item changes the template only — logged entries and day totals stay as eaten', async () => {
    const db = await freshDb();
    const entries = await logPair(db);
    const t = await saveEntriesAsTemplate(db, 'Pub dinner', entries);
    await recordTemplateUse(db, t.id, 5);
    const entriesBefore = await foodRepo.getEntriesForDate(db, '2026-11-01');
    const dayBefore = await db.getFirstAsync('SELECT * FROM day_intake WHERE date = ?', ['2026-11-01']);
    const items = (await getTemplateForEdit(db, t.id))!.items.map(draftFromTemplateItem);

    await updateTemplate(db, t.id, ' Pub dinner (small) ', [{ ...items[0], grams: 100, kcal_per_100g: 240 }]);

    const after = (await getTemplateForEdit(db, t.id))!;
    expect(after.template.name).toBe('Pub dinner (small)');
    expect(after.template.use_count).toBe(1); // an edit is not a use
    expect(after.items).toHaveLength(1);
    expect(after.items[0].grams).toBe(100);
    expect(after.items[0].kcal_per_100g).toBe(240);
    expect(after.items[0].order_index).toBe(0);
    expect(await foodRepo.getEntriesForDate(db, '2026-11-01')).toEqual(entriesBefore);
    expect(await db.getFirstAsync('SELECT * FROM day_intake WHERE date = ?', ['2026-11-01'])).toEqual(dayBefore);
  });

  test('a refused edit writes nothing', async () => {
    const db = await freshDb();
    const t = await saveEntriesAsTemplate(db, 'Pub dinner', await logPair(db));
    const items = (await getTemplateForEdit(db, t.id))!.items.map(draftFromTemplateItem);

    await expect(updateTemplate(db, t.id, 'x', [])).rejects.toThrow(/at least one item/);
    await expect(updateTemplate(db, t.id, '', items)).rejects.toThrow(/name/i);
    await expect(updateTemplate(db, t.id, 'x', [{ ...items[0], kcal_per_100g: 2000 }])).rejects.toThrow(/Burger/);

    const after = (await getTemplateForEdit(db, t.id))!;
    expect(after.template.name).toBe('Pub dinner');
    expect(after.items).toHaveLength(2);
    expect(validateTemplateDraft('ok', items)).toBeNull();
  });

  test('replace is atomic: a failing insert rolls the old items back', async () => {
    const db = await freshDb();
    const t = await saveEntriesAsTemplate(db, 'Pub dinner', await logPair(db));
    const dup = { id: 'same', name: 'a', grams: 1, kcal_per_100g: 1, protein_per_100g: 0, carbs_per_100g: 0, fat_per_100g: 0 };

    await expect(mealTemplateRepo.replaceTemplate(db, t.id, { name: 'broken', items: [dup, dup] })).rejects.toThrow();

    const after = (await getTemplateForEdit(db, t.id))!;
    expect(after.template.name).toBe('Pub dinner');
    expect(after.items).toHaveLength(2);
  });

  test('summaries list every meal with item count and kcal; delete removes it and leaves entries', async () => {
    const db = await freshDb();
    const entries = await logPair(db);
    const t = await saveEntriesAsTemplate(db, 'Pub dinner', entries);

    const [s] = await listTemplateSummaries(db);
    expect(s.itemCount).toBe(2);
    expect(Math.round(s.totals.kcal)).toBe(950);

    await deleteTemplate(db, t.id);
    expect(await listTemplateSummaries(db)).toHaveLength(0);
    expect(await foodRepo.getEntriesForDate(db, '2026-11-01')).toHaveLength(2);
  });
});
