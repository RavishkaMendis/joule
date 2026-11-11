import { addDaysISO } from '../../../engine/date';
import * as foodRepo from '../../../db/repositories/foodRepo';
import * as intakeRepo from '../../../db/repositories/intakeRepo';
import * as weightRepo from '../../../db/repositories/weightRepo';
import * as profileRepo from '../../../db/repositories/profileRepo';
import * as workoutRepo from '../../../db/repositories/workoutRepo';
import * as nutrientRepo from '../../../db/repositories/nutrientRepo';
import * as photoRepo from '../../../db/repositories/progressPhotoRepo';
import { getAcceptedTargets, resetTargetsStoreForTesting } from '../../targetsStore';
import { resetTargetOverrideForTesting, setTargetOverride } from '../../targetOverrideStore';
import { aggregateMicroRows, loadCoachDigest, loadCoachDigestInput } from '../digestLoader';
import { MAX_DIGEST_CHARS } from '../digest';
import { coachDb, TODAY } from './coachFixtures';

beforeEach(() => {
  resetTargetsStoreForTesting();
  resetTargetOverrideForTesting();
});

async function seed() {
  const db = await coachDb();
  await profileRepo.upsertProfile(db, {
    height_cm: 178,
    birth_year: 1997,
    sex: 'male',
    goal: 'cut',
    rate_kg_per_week: -0.5,
    activity_seed: 'moderately_active',
    protein_override: null,
    units: 'metric',
  });

  // 10 logged days, a few with micros; days 2 and 5 left empty on purpose.
  for (let i = 1; i <= 10; i++) {
    if (i === 2 || i === 5) continue;
    const date = addDaysISO(TODAY, -i);
    const id = `fe-${i}`;
    await foodRepo.addEntry(db, {
      id, date, logged_at: i, name: 'Chicken and rice', grams: 400, kcal: 2200, protein_g: 170, carbs_g: 230, fat_g: 60, source: 'manual', confidence: 'high',
    });
    await intakeRepo.recomputeDay(db, date);
    if (i <= 4) await nutrientRepo.setForEntry(db, id, { fiber: 2, sodium: 300 }, 'database');
  }
  for (let i = 0; i < 20; i++) await weightRepo.upsertWeight(db, { date: addDaysISO(TODAY, -i), weight_kg: 83 - i * -0.03 });

  const ex = await db.getFirstAsync<{ id: string; name: string }>("SELECT id, name FROM exercise WHERE category = 'chest' LIMIT 1");
  if (!ex) throw new Error('no seeded exercise');
  for (let s = 0; s < 3; s++) {
    const date = addDaysISO(TODAY, -s * 3 - 1);
    await workoutRepo.startSession(db, { id: `ws-${s}`, date, started_at: Date.parse(`${date}T10:00:00Z`) });
    await workoutRepo.addSet(db, { id: `set-${s}`, session_id: `ws-${s}`, exercise_id: ex.id, set_index: 0, weight_kg: 80, reps: 8, logged_at: s + 1 });
  }
  return { db, exerciseName: ex.name };
}

describe('loadCoachDigest (real database)', () => {
  it('builds every section from the real tables', async () => {
    const { db, exerciseName } = await seed();
    const digest = await loadCoachDigest(db, TODAY);
    for (const section of ['PROFILE', 'ENGINE', 'TARGETS', 'INTAKE', 'WEIGHT', 'TRAINING', 'MICRONUTRIENTS', 'DATA GAPS']) {
      expect(digest).toContain(section);
    }
    expect(digest).toContain('29 y, male, 178 cm');
    expect(digest).toContain('8 complete days, 0 partial, 6 not logged');
    expect(digest).toContain(exerciseName);
    expect(digest.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS);
  });

  it('reports micronutrient coverage honestly: entries without data are unknown, not zero', async () => {
    const { db } = await seed();
    const digest = await loadCoachDigest(db, TODAY);
    // The 7-day window holds 5 logged days (days 1, 3, 4, 6, 7 back); micros exist on days 1, 3 and 4 only.
    expect(digest).toMatch(/Coverage: 3 of 7 days have any data; 3 of 5 logged entries/);
    expect(digest).toMatch(/Fibre 8\.00 g/); // 2 g/100g × 400 g, averaged over the days WITH data
  });

  it('with no data at all: a digest that says so, without throwing', async () => {
    const db = await coachDb();
    const digest = await loadCoachDigest(db, TODAY);
    expect(digest).toContain('No profile on file yet');
    expect(digest).toContain('No targets set yet');
    expect(digest).toContain('0 complete days');
    expect(digest).toContain('No training logged');
    expect(digest).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('reports a manual override as manual and leaves both target layers exactly as they were', async () => {
    const { db } = await seed();
    await setTargetOverride(db, { targetKcal: 2000, proteinG: 190, fatG: 60, carbsG: 180 });
    const before = await getAcceptedTargets(db);
    const input = await loadCoachDigestInput(db, TODAY);
    expect(input.targetsAreManual).toBe(true);
    expect(input.effectiveTargets).toEqual({ kcal: 2000, proteinG: 190, fatG: 60, carbsG: 180 });
    expect(await getAcceptedTargets(db)).toEqual(before);
  });

  it('does not write the log, weights or workouts', async () => {
    const { db } = await seed();
    const tables = ['day_intake', 'weight_log', 'food_entry', 'workout_session', 'workout_set', 'food_nutrient', 'user_profile'];
    const snapshot = async () => Promise.all(tables.map((t) => db.getAllAsync(`SELECT * FROM ${t}`)));
    const before = await snapshot();
    await loadCoachDigest(db, TODAY);
    expect(await snapshot()).toEqual(before);
  });

  it('includes the photo count but never reads a photo file', async () => {
    const { db } = await seed();
    await photoRepo.insertPhoto(db, { id: 'p1', file_path: 'progress-photos/p1.jpg', taken_at: Date.parse('2026-10-01T12:00:00'), note: 'private note' });
    const digest = await loadCoachDigest(db, TODAY);
    expect(digest).toContain('1 progress photo stored');
    expect(digest).not.toContain('private note');
  });
});

describe('aggregateMicroRows', () => {
  it('sums only entries that had a value, and counts coverage per day', () => {
    const agg = aggregateMicroRows([
      { date: '2026-11-01', entry_id: 'a', grams: 200, nutrient_id: 'iron', amount_per_100g: 2 },
      { date: '2026-11-01', entry_id: 'a', grams: 200, nutrient_id: 'zinc', amount_per_100g: 1 },
      { date: '2026-11-01', entry_id: 'b', grams: 100, nutrient_id: null, amount_per_100g: null },
      { date: '2026-11-01', entry_id: 'c', grams: 50, nutrient_id: 'iron', amount_per_100g: 4 },
    ]);
    expect(agg.days).toEqual([{ date: '2026-11-01', amounts: { iron: 6, zinc: 2 }, entriesWithData: 2, entriesTotal: 3 }]);
  });

  it('ignores unknown nutrient ids and invalid numbers instead of crashing or counting zero', () => {
    const agg = aggregateMicroRows([
      { date: '2026-11-01', entry_id: 'a', grams: 100, nutrient_id: 'unobtainium', amount_per_100g: 5 },
      { date: '2026-11-01', entry_id: 'b', grams: Number.NaN, nutrient_id: 'iron', amount_per_100g: 5 },
    ]);
    expect(agg.days[0]).toMatchObject({ amounts: {}, entriesWithData: 0, entriesTotal: 2 });
  });
});
