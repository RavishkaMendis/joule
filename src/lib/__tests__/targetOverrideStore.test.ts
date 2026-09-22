import { createTestDatabase } from '../../db/__tests__/testDb';
import { runMigrations } from '../../db/migrations';
import { clearTargetOverride, getTargetOverride, resetTargetOverrideForTesting, setTargetOverride } from '../targetOverrideStore';
import { getEffectiveTargets, resetTargetsStoreForTesting, saveAcceptedTargets } from '../targetsStore';

async function freshDb() {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

const ACCEPTED = { targetKcal: 2410, proteinG: 165, fatG: 62, carbsG: 245, railReason: null };

describe('targetOverrideStore', () => {
  beforeEach(() => {
    resetTargetOverrideForTesting();
    resetTargetsStoreForTesting();
  });

  test('there is no override until one is set — the accepted snapshot is what is live', async () => {
    const db = await freshDb();
    expect(await getTargetOverride(db)).toBeNull();
  });

  test('a set override reads back exactly as written', async () => {
    const db = await freshDb();

    await setTargetOverride(db, { targetKcal: 2200, proteinG: 200, fatG: 60, carbsG: 200 }, 1234);

    expect(await getTargetOverride(db)).toEqual({
      targetKcal: 2200,
      proteinG: 200,
      fatG: 60,
      carbsG: 200,
      updatedAt: 1234,
    });
  });

  test('setting twice replaces rather than accumulating — it is a singleton', async () => {
    const db = await freshDb();

    await setTargetOverride(db, { targetKcal: 2200, proteinG: 200, fatG: 60, carbsG: 200 }, 1);
    await setTargetOverride(db, { targetKcal: 2500, proteinG: 180, fatG: 70, carbsG: 260 }, 2);

    const override = await getTargetOverride(db);
    expect(override?.targetKcal).toBe(2500);
    expect(override?.updatedAt).toBe(2);
    const rows = await db.getAllAsync('SELECT * FROM app_target_override');
    expect(rows).toHaveLength(1);
  });

  test('clearing removes the override entirely', async () => {
    const db = await freshDb();

    await setTargetOverride(db, { targetKcal: 2200, proteinG: 200, fatG: 60, carbsG: 200 });
    await clearTargetOverride(db);

    expect(await getTargetOverride(db)).toBeNull();
  });

  test('clearing when nothing is set is a no-op, not an error', async () => {
    const db = await freshDb();
    await expect(clearTargetOverride(db)).resolves.toBeUndefined();
  });
});

describe('getEffectiveTargets', () => {
  beforeEach(() => {
    resetTargetOverrideForTesting();
    resetTargetsStoreForTesting();
  });

  test('with no override it returns the accepted snapshot, unmarked', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, ACCEPTED, { weekLabel: 'Week 6' });

    const effective = await getEffectiveTargets(db);

    expect(effective.manual).toBe(false);
    expect(effective.targets?.targetKcal).toBe(2410);
    expect(effective.targets?.weekLabel).toBe('Week 6');
  });

  test('with an override it returns the hand-set numbers and says so', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, ACCEPTED, { weekLabel: 'Week 6' });
    await setTargetOverride(db, { targetKcal: 2200, proteinG: 200, fatG: 60, carbsG: 200 }, 999);

    const effective = await getEffectiveTargets(db);

    expect(effective.manual).toBe(true);
    expect(effective.targets?.targetKcal).toBe(2200);
    expect(effective.targets?.proteinG).toBe(200);
    // A hand-set number was never through computeTargets, so there is no
    // rail clamp to explain.
    expect(effective.targets?.railReason).toBeNull();
  });

  test('an override does NOT reset the check-in clock — acceptedAt still means "when a check-in was accepted"', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, ACCEPTED, { acceptedAt: 1_000_000 });

    await setTargetOverride(db, { targetKcal: 2200, proteinG: 200, fatG: 60, carbsG: 200 }, 9_999_999);

    const effective = await getEffectiveTargets(db);
    expect(effective.targets?.acceptedAt).toBe(1_000_000);
  });

  test('clearing the override hands the live target straight back to the accepted snapshot', async () => {
    const db = await freshDb();
    await saveAcceptedTargets(db, ACCEPTED, { weekLabel: 'Week 6' });
    await setTargetOverride(db, { targetKcal: 2200, proteinG: 200, fatG: 60, carbsG: 200 });

    await clearTargetOverride(db);
    const effective = await getEffectiveTargets(db);

    expect(effective.manual).toBe(false);
    expect(effective.targets?.targetKcal).toBe(2410);
  });

  test('no snapshot and no override means no targets at all', async () => {
    const db = await freshDb();
    const effective = await getEffectiveTargets(db);
    expect(effective).toEqual({ targets: null, manual: false });
  });

  test('an override on a fresh install with no snapshot is still the live target', async () => {
    const db = await freshDb();
    await setTargetOverride(db, { targetKcal: 2000, proteinG: 150, fatG: 55, carbsG: 190 }, 555);

    const effective = await getEffectiveTargets(db);

    expect(effective.manual).toBe(true);
    expect(effective.targets?.targetKcal).toBe(2000);
    expect(effective.targets?.acceptedAt).toBe(555);
  });
});