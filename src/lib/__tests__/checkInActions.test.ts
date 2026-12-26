// The owner's report: "when a new target is accepted for calories it doesn't
// change the daily calories in the dashboard". Diagnosis: a manual override
// was live, and a plain Accept leaves it in front by design. The first test
// REPRODUCES that (and passes before and after the fix — it is the proof the
// store layer is not stale); the rest pin the two explicit choices.

import { createTestDatabase } from '../../db/__tests__/testDb';
import { runMigrations } from '../../db/migrations';
import type { TDEEResult } from '../../engine/types';
import { getTargetOverride, resetTargetOverrideForTesting, setTargetOverride } from '../targetOverrideStore';
import { getAcceptedTargets, getEffectiveTargets, resetTargetsStoreForTesting, saveAcceptedTargets } from '../targetsStore';
import { getLastCheckIn, resetCheckInHistoryForTesting } from '../checkInHistory';
import { acceptCheckIn, adjustCheckInRate, keepCurrentTargets, overrideChoiceLabels } from '../checkInActions';
import * as profileRepo from '../../db/repositories/profileRepo';

async function freshDb() {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

const OLD = { targetKcal: 2100, proteinG: 160, fatG: 60, carbsG: 220, railReason: null };
const MEASURED = { targetKcal: 2450, proteinG: 165, fatG: 65, carbsG: 270, railReason: null };
const MANUAL = { targetKcal: 1800, proteinG: 180, fatG: 40, carbsG: 180 };
const TDEE: TDEEResult = {
  tdee: 2700,
  confidenceLow: 2550,
  confidenceHigh: 2850,
  trendKgPerWeek: -0.4,
  smoothedWeightKg: 80,
  dataQuality: 'converging',
  daysOfData: 28,
  loggedDaysInWindow: 24,
};
const ARGS = { newTargets: MEASURED, tdee: TDEE, goalRateKgPerWeek: 0.5, weekLabel: 'Week 4' };

describe('accepting a check-in', () => {
  beforeEach(() => {
    resetTargetOverrideForTesting();
    resetTargetsStoreForTesting();
    resetCheckInHistoryForTesting();
  });

  test('REPRODUCTION: with an override live, writing the snapshot leaves the effective target unchanged', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, OLD);
    await setTargetOverride(db, MANUAL);

    await saveAcceptedTargets(db, MEASURED); // what the old plain "Accept" did

    const eff = await getEffectiveTargets(db);
    expect(eff.manual).toBe(true);
    expect(eff.targets?.targetKcal).toBe(1800); // the dashboard number did not move
  });

  test('no override: accepting changes the effective target immediately (no staleness in the store layer)', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, OLD);

    await acceptCheckIn(db, ARGS);

    const eff = await getEffectiveTargets(db);
    expect(eff.manual).toBe(false);
    expect(eff.targets?.targetKcal).toBe(2450);
    expect((await getLastCheckIn(db))?.tdee.tdee).toBe(2700);
  });

  test('override live and no choice named: refuses rather than silently picking one', async () => {
    const db = await freshDb();
    await setTargetOverride(db, MANUAL);

    await expect(acceptCheckIn(db, ARGS)).rejects.toThrow(/manual target/i);

    expect(await getTargetOverride(db)).not.toBeNull();
    expect(await getLastCheckIn(db)).toBeNull(); // nothing was half-written
  });

  test("'use_measured' replaces the manual numbers: Today now shows the measured target", async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, OLD);
    await setTargetOverride(db, MANUAL);

    await acceptCheckIn(db, { ...ARGS, overrideChoice: 'use_measured' });

    expect(await getTargetOverride(db)).toBeNull();
    const eff = await getEffectiveTargets(db);
    expect(eff.manual).toBe(false);
    expect(eff.targets?.targetKcal).toBe(2450);
  });

  test("'keep_manual' leaves the manual numbers live, records the check-in, and keeps the measured target on record", async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, OLD);
    await setTargetOverride(db, MANUAL);

    await acceptCheckIn(db, { ...ARGS, overrideChoice: 'keep_manual' });

    const eff = await getEffectiveTargets(db);
    expect(eff.manual).toBe(true);
    expect(eff.targets?.targetKcal).toBe(1800);
    expect((await getTargetOverride(db))?.targetKcal).toBe(1800);
    expect(await getLastCheckIn(db)).not.toBeNull(); // the due clock reset — it WAS reviewed
    // ...and the measured number is on record underneath, ready for a hand-back.
    expect((await getAcceptedTargets(db))?.targetKcal).toBe(2450);
  });

  test('the buttons state both real numbers before the tap', () => {
    const labels = overrideChoiceLabels({ targetKcal: 2200 }, { targetKcal: 2450 });
    expect(labels.useMeasured).toBe('Use the new 2,450 kcal');
    expect(labels.keepManual).toBe('Keep my own 2,200 kcal');
  });
});

describe('check-in writes are all or nothing', () => {
  beforeEach(() => {
    resetTargetOverrideForTesting();
    resetTargetsStoreForTesting();
    resetCheckInHistoryForTesting();
  });

  test('a failure recording history leaves the override and the old target in place', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, OLD);
    await setTargetOverride(db, MANUAL);

    const broken = { ...TDEE, tdee: null as unknown as number }; // NOT NULL column
    await expect(acceptCheckIn(db, { ...ARGS, tdee: broken, overrideChoice: 'use_measured' })).rejects.toThrow();

    expect((await getTargetOverride(db))?.targetKcal).toBe(1800);
    expect((await getAcceptedTargets(db))?.targetKcal).toBe(2100);
  });

  test('"Keep" with no current target refuses instead of accepting the new one', async () => {
    const db = await freshDb();
    await expect(keepCurrentTargets(db, ARGS)).rejects.toThrow(/no current target/i);
    expect(await getAcceptedTargets(db)).toBeNull();
    expect(await getLastCheckIn(db)).toBeNull();
  });

  test('"Keep" re-saves the current numbers and records the check-in', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, OLD);
    await keepCurrentTargets(db, ARGS);
    expect((await getAcceptedTargets(db))?.targetKcal).toBe(2100);
    expect(await getLastCheckIn(db)).not.toBeNull();
  });

  test('changing the rate on a gain goal stores it negative and raises the target above the burn', async () => {
    const db = await freshDb();
    await profileRepo.upsertProfile(db, {
      height_cm: 178,
      birth_year: 1990,
      sex: 'male',
      goal: 'gain',
      rate_kg_per_week: 0.4, // as an old build saved it
      activity_seed: 'sedentary',
      protein_override: null,
      units: 'metric',
    });

    await adjustCheckInRate(db, { rateSizeKg: 0.3, tdee: TDEE, weekLabel: 'Week 4' });

    expect((await profileRepo.getProfile(db))?.rate_kg_per_week).toBe(-0.3);
    expect((await getAcceptedTargets(db))?.targetKcal).toBeGreaterThan(TDEE.tdee);
  });
});
