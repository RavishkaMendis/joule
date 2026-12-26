// Seams between features: entries with no weight, undo after a change, and
// supplements logged as food.
import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as supplementRepo from '../../db/repositories/supplementRepo';
import * as weightRepo from '../../db/repositories/weightRepo';
import * as profileRepo from '../../db/repositories/profileRepo';
import { pendingEntriesForMealOnDate } from '../foodEntryActions';
import { createSupplement, logDoseAndFood, toggleDose } from '../supplements/supplementActions';
import { saveEntriesAsTemplate } from '../mealTemplateActions';
import { deleteWeighIn } from '../weightEntryActions';
import { previewProfileRetarget } from '../profileActions';
import { subscribeToast, type Toast } from '../toast';
import { resetTargetsStoreForTesting } from '../targetsStore';
import { resetTargetOverrideForTesting } from '../targetOverrideStore';
import type { UserProfile } from '../../engine/types';

jest.mock('../notifications/reminderActions', () => ({
  reconcileAfterWeightLogged: async () => {},
  syncWeighInReminder: async () => {},
}));

const DATE = '2026-08-01';

async function withSupplement() {
  const db = await freshDb();
  const supplement = await createSupplement(db, {
    name: 'Protein shake',
    dose: '1',
    schedule: { type: 'daily' },
    kcal: 120,
    protein_g: 24,
  });
  await logDoseAndFood(db, supplement, DATE);
  return { db, supplement };
}

test('repeating a meal with a weightless entry can still be logged', async () => {
  const { db } = await withSupplement();
  const [entry] = await foodRepo.getEntriesForDate(db, DATE);
  const [pending] = await pendingEntriesForMealOnDate(db, DATE, entry.meal_type!);
  expect(pending).toMatchObject({ grams: 0, kcal: 120, noWeight: true });
  expect(pending.per100g).toBeUndefined();
});

test('a saved meal is never created empty', async () => {
  const { db } = await withSupplement();
  await expect(saveEntriesAsTemplate(db, 'Shake', await foodRepo.getEntriesForDate(db, DATE))).rejects.toThrow();
});

test('unticking and re-ticking a dose does not add it to the food log twice', async () => {
  const { db, supplement } = await withSupplement();
  await toggleDose(db, supplement.id, DATE);
  await toggleDose(db, supplement.id, DATE);
  expect(await supplementRepo.getIdsInFoodLog(db, DATE)).toEqual(new Set([supplement.id]));
  await logDoseAndFood(db, supplement, DATE);
  expect(await foodRepo.getEntriesForDate(db, DATE)).toHaveLength(1);
});

test('undoing a deleted weigh-in never replaces a newer one', async () => {
  let toast: Toast | null = null;
  const unsubscribe = subscribeToast((t) => (toast = t ?? toast));
  const db = await freshDb();
  await weightRepo.upsertWeight(db, { date: DATE, weight_kg: 82 });
  await deleteWeighIn(db, (await weightRepo.getByDate(db, DATE))!);
  const undo = toast!.onAction!;
  await weightRepo.upsertWeight(db, { date: DATE, weight_kg: 81 });
  await undo();
  unsubscribe();
  expect((await weightRepo.getByDate(db, DATE))!.weight_kg).toBe(81);
});

describe('a new target offered from Your details', () => {
  const profile: UserProfile = {
    height_cm: 180,
    birth_year: 1995,
    sex: 'male',
    goal: 'cut',
    rate_kg_per_week: 0.5,
    activity_seed: 'sedentary',
    protein_override: null,
    units: 'metric',
  };
  async function preview(weightKg: number | null) {
    resetTargetsStoreForTesting();
    resetTargetOverrideForTesting();
    const db = await freshDb();
    await profileRepo.upsertProfile(db, profile);
    if (weightKg !== null) await weightRepo.upsertWeight(db, { date: DATE, weight_kg: weightKg });
    return previewProfileRetarget(db, profile, DATE);
  }

  test('says when there is no weigh-in to base it on', async () => {
    expect((await preview(null)).hasWeighIn).toBe(false);
  });

  test('never offers a weight-loss target to someone underweight', async () => {
    const low = await preview(55);
    expect(low.targets.targetKcal).toBeCloseTo(low.tdee.tdee);
  });
});
