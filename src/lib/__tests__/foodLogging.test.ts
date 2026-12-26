import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as nutrientRepo from '../../db/repositories/nutrientRepo';
import * as weightRepo from '../../db/repositories/weightRepo';
import {
  deleteFoodEntry,
  editFoodEntry,
  exactFormNumber,
  logManualEntry,
  logQuickAdd,
  type FormPrefill,
} from '../foodEntryActions';
import { saveEntryToMyFoods } from '../savedFoodActions';
import { deleteWeighIn, surprisingJumpFrom } from '../weightEntryActions';
import { subscribeToast, type Toast } from '../toast';

const DATE = '2026-08-01';
const at = (hour: number) => new Date(2026, 7, 1, hour).getTime();
const ENTRY = { date: DATE, name: 'Toast', grams: 80, kcal: 200, protein_g: 7, carbs_g: 36, fat_g: 3 };

function lastToast(): Toast {
  let toast: Toast | null = null;
  subscribeToast((t) => (toast = t))();
  return toast as unknown as Toast;
}

describe('every logging path gets a meal', () => {
  it('defaults typed and one-tap foods by time of day', async () => {
    const db = await freshDb();
    const { entry, savedFood } = await logManualEntry(db, { ...ENTRY, saveToMyFoods: true }, at(8));
    expect(entry.meal_type).toBe('breakfast');
    expect((await logQuickAdd(db, savedFood!, DATE, at(19))).meal_type).toBe('dinner');
  });

  it('moving one item of a meal moves the whole meal', async () => {
    const db = await freshDb();
    for (const id of ['a', 'b']) {
      await foodRepo.addEntry(db, {
        ...ENTRY,
        id,
        logged_at: 1,
        source: 'meal_photo',
        confidence: 'low',
        meal_type: 'lunch',
        meal_group_id: 'g',
      });
    }
    await editFoodEntry(db, 'a', { mealType: 'snack', mealGroupId: 'g' });
    expect((await foodRepo.getEntriesByGroup(db, 'g')).map((e) => e.meal_type)).toEqual(['snack', 'snack']);
  });
});

describe('the food form keeps exact figures', () => {
  const shown = { grams: '133.3', kcal: '250.6', protein_g: '10.1', carbs_g: '30', fat_g: '8' };
  const prefill: FormPrefill = {
    fields: shown,
    exact: { grams: 133.333, kcal: 250.55, protein_g: 10.07, carbs_g: 30.02, fat_g: 7.96 },
  };

  it('saving untouched fields changes nothing', () => {
    expect(exactFormNumber('kcal', shown, prefill)).toBe(250.55);
    expect(exactFormNumber('grams', shown, prefill)).toBe(133.333);
  });

  it('takes a typed value as typed, decimal comma included', () => {
    expect(exactFormNumber('kcal', { ...shown, kcal: '260,5' }, prefill)).toBe(260.5);
  });

  it('a blank field is not zero', () => {
    expect(exactFormNumber('grams', { ...shown, grams: '' }, prefill)).toBeNaN();
  });
});

describe('delete then Undo', () => {
  it('brings a food back under the same id', async () => {
    const db = await freshDb();
    const { entry } = await logManualEntry(db, ENTRY, at(8));
    await deleteFoodEntry(db, entry.id);
    expect(await foodRepo.getEntry(db, entry.id)).toBeNull();
    expect(lastToast().actionLabel).toBe('Undo');
    await lastToast().onAction!();
    expect(await foodRepo.getEntry(db, entry.id)).toEqual(entry);
  });

  it('brings a weigh-in back with its tag and source', async () => {
    const db = await freshDb();
    const row = { date: DATE, weight_kg: 82.4, confounder: 'travel' as const, source: 'zepp' };
    await weightRepo.upsertWeight(db, row);
    await deleteWeighIn(db, (await weightRepo.getByDate(db, DATE))!);
    expect(await weightRepo.getByDate(db, DATE)).toBeNull();
    await lastToast().onAction!();
    expect(await weightRepo.getByDate(db, DATE)).toMatchObject(row);
  });
});

describe('a surprising weigh-in', () => {
  it('is one more than 5 kg from the past week, not from months ago', async () => {
    const db = await freshDb();
    await weightRepo.upsertWeight(db, { date: '2026-07-29', weight_kg: 82 });
    expect((await surprisingJumpFrom(db, DATE, 72))?.weight_kg).toBe(82);
    expect(await surprisingJumpFrom(db, DATE, 81)).toBeNull();
    expect(await surprisingJumpFrom(db, '2026-11-01', 72)).toBeNull();
  });
});

describe('Save to Saved foods', () => {
  it('carries vitamins and minerals into the saved food', async () => {
    const db = await freshDb();
    const { entry } = await logManualEntry(db, { ...ENTRY, microsPer100g: { fiber: 6 } }, at(8));
    const { food } = await saveEntryToMyFoods(db, entry);
    expect((await nutrientRepo.getForSavedFood(db, food.id))?.micros).toEqual({ fiber: 6 });
  });
});
