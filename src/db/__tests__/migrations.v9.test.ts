// ═══════════════════════════════════════════════════════════════════════
// SCHEMA V9 MIGRATION — serving photo nudge: food_entry.photo_scale.
//
// This is the smallest migration in the app's history: one nullable REAL
// column, no new table, no new index. It is the v6 `tare_g` migration
// again, one column over, and the tests below are deliberately shaped the
// same way — a real device upgrade from v8 to v9 (not just a fresh
// install), an OLD backup snapshot whose food_entry rows have no
// `photo_scale` key at all restoring cleanly, and a snapshot that carries
// the new column restoring it VERBATIM.
//
// ⚠️ That verbatim part is the whole reason this file exists. `photo_scale`
// is bookkeeping about a `grams` value that was ALREADY scaled before the
// row was written (see schema.ts's v9 header). A restore that "helpfully"
// re-applied the factor would double the serving — the same class of bug as
// re-applying a tare. `expect(entry.grams).toBe(375)` below is there to pin
// that a restored row's grams are taken as stored, never re-derived from
// photo_scale.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations, MIGRATIONS, LATEST_SCHEMA_VERSION } from '../migrations';
import { createTestDatabase } from './testDb';
import { restoreFromSnapshot } from '../../lib/backup/restore';
import type { BackupSnapshot } from '../../lib/backup/snapshot';

const UP_TO_V8 = MIGRATIONS.filter((m) => m.version <= 8);

describe('schema v9 migration — additive, non-destructive column addition', () => {
  it('adds food_entry.photo_scale as nullable', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    const columns = await db.getAllAsync<{ name: string; notnull: number }>('PRAGMA table_info(food_entry)');
    const photoScale = columns.find((c) => c.name === 'photo_scale');
    expect(photoScale).toBeDefined();
    // Nullable, and it must not be a generated column — a generated one
    // would be re-derived from other columns on read, exactly the
    // double-application hazard this column is documented not to have.
    expect(photoScale?.notnull).toBe(0);
  });

  it('adds exactly one column and no table — same tables as v8', async () => {
    const db = createTestDatabase();
    // Build a v8 database and a v9 database and compare. This is a stronger
    // claim than a hard-coded table list would be: it proves the v9 step
    // moved NOTHING about the table set, which is the property that matters
    // for a column-only migration.
    await runMigrations(db, UP_TO_V8);
    const v8Tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    );

    const db2 = createTestDatabase();
    await runMigrations(db2, MIGRATIONS.filter((m) => m.version <= 9)); // later migrations add their own tables
    const v9Tables = await db2.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    );

    expect(v9Tables.map((t) => t.name)).toEqual(v8Tables.map((t) => t.name));

    // And the v9 column is the ONLY difference in food_entry's shape, so a
    // stray extra column added by this migration would show up here.
    const v8Cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(food_entry)');
    const v9Cols = await db2.getAllAsync<{ name: string }>('PRAGMA table_info(food_entry)');
    const added = v9Cols.map((c) => c.name).filter((n) => !v8Cols.some((c) => c.name === n));
    expect(added).toEqual(['photo_scale']);
  });

  it('a v8 database with real pre-v9 rows upgrades to v9 with data intact and photo_scale NULL', async () => {
    const db = createTestDatabase();

    // Simulate a device that has only ever run migrations 1-8.
    await runMigrations(db, UP_TO_V8);
    let version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(version?.user_version).toBe(8);

    // Real v8-shaped insert: food_entry has no photo_scale column yet.
    await db.runAsync(
      `INSERT INTO food_entry (id, date, logged_at, name, grams, kcal, protein_g, carbs_g, fat_g, source, confidence, pot_id, raw_input)
       VALUES ('pre-v9-1', '2026-08-01', 1000, 'Chicken & rice', 300, 450, 30, 45, 9, 'pot', 'high', 'pot1', NULL)`
    );

    await runMigrations(db, MIGRATIONS);
    version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(version?.user_version).toBe(LATEST_SCHEMA_VERSION);

    const row = await db.getFirstAsync<{ photo_scale: number | null; name: string; grams: number }>(
      'SELECT * FROM food_entry WHERE id = ?',
      ['pre-v9-1']
    );
    expect(row?.name).toBe('Chicken & rice');
    expect(row?.grams).toBe(300);
    // NULL is the "plain weighed serving" state schema.ts documents for
    // every pre-v9 row — not an error, and not 1.
    expect(row?.photo_scale).toBeNull();
  });

  it('running the v9 migration twice (idempotent re-run) does not error and does not duplicate the column', async () => {
    const db = createTestDatabase();
    await runMigrations(db, UP_TO_V8);
    await runMigrations(db, MIGRATIONS);
    // A second ADD COLUMN of the same name is a hard SQLite error, so this
    // assertion is what proves the version guard (not luck) is protecting
    // the re-run.
    await expect(runMigrations(db, MIGRATIONS)).resolves.toBeUndefined();

    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(food_entry)');
    expect(columns.filter((c) => c.name === 'photo_scale')).toHaveLength(1);
  });

  it('a pre-v9 backup snapshot (food_entry rows with no photo_scale key) restores cleanly against a v9 database', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    // Shape a snapshot exactly as a pre-v9 app version's exportFullJson
    // would have produced it: food_entry rows without a `photo_scale` field.
    // Cast through `unknown` since this deliberately does NOT satisfy the
    // current (post-v9) types — that mismatch IS the scenario being tested.
    const legacySnapshot = {
      exported_at: '2026-01-01T00:00:00.000Z',
      schema_version: 8,
      backup_format_version: 1,
      day_intake: [],
      weight_log: [],
      external_estimate: [],
      food_entry: [
        {
          id: 'legacy-entry-1',
          date: '2026-01-01',
          logged_at: 1000,
          name: 'Chicken & rice',
          grams: 300,
          kcal: 450,
          protein_g: 30,
          carbs_g: 45,
          fat_g: 9,
          source: 'pot',
          confidence: 'high',
          pot_id: 'legacy-pot-1',
          raw_input: null,
          meal_type: null,
          meal_group_id: null,
          meal_name: null,
          tare_g: 250,
        },
      ],
      saved_food: [],
      pot: [],
      pot_container: [],
      exercise: [],
      workout_session: [],
      workout_set: [],
      workout_set_segment: [],
      program: [],
      program_day: [],
      program_exercise: [],
      program_substitution: [],
      supplement: [],
      supplement_log: [],
      user_profile: [],
      meal_template: [],
      template_item: [],
      app_target_snapshot: null,
      app_household_prefs: null,
      app_checkin_history: null,
    } as unknown as BackupSnapshot;

    await expect(restoreFromSnapshot(db, legacySnapshot)).resolves.toBeDefined();

    const entry = await db.getFirstAsync<{ photo_scale: number | null; grams: number; tare_g: number | null }>(
      'SELECT * FROM food_entry WHERE id = ?',
      ['legacy-entry-1']
    );
    expect(entry?.photo_scale).toBeNull();
    // The rest of the row is untouched by the missing key.
    expect(entry?.grams).toBe(300);
    expect(entry?.tare_g).toBe(250);
  });

  it('a snapshot WITH photo_scale restores it verbatim and does NOT re-derive grams from it', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    const snapshot = {
      exported_at: '2026-01-01T00:00:00.000Z',
      schema_version: LATEST_SCHEMA_VERSION,
      backup_format_version: 1,
      day_intake: [],
      weight_log: [],
      external_estimate: [],
      food_entry: [
        {
          id: 'entry-1',
          date: '2026-01-01',
          logged_at: 1000,
          name: 'Chicken & rice',
          // 300 g weighed × 1.25 photo scale = 375 g, already applied when
          // this row was written. The restore must take these grams as
          // stored.
          grams: 375,
          kcal: 562.5,
          protein_g: 37.5,
          carbs_g: 56.25,
          fat_g: 11.25,
          source: 'pot',
          confidence: 'high',
          pot_id: 'pot-1',
          raw_input: null,
          meal_type: null,
          meal_group_id: null,
          meal_name: null,
          tare_g: 250,
          photo_scale: 1.25,
        },
      ],
      saved_food: [],
      pot: [],
      pot_container: [],
      exercise: [],
      workout_session: [],
      workout_set: [],
      workout_set_segment: [],
      program: [],
      program_day: [],
      program_exercise: [],
      program_substitution: [],
      supplement: [],
      supplement_log: [],
      user_profile: [],
      meal_template: [],
      template_item: [],
      app_target_snapshot: null,
      app_household_prefs: null,
      app_checkin_history: null,
    } as unknown as BackupSnapshot;

    await restoreFromSnapshot(db, snapshot);

    const entry = await db.getFirstAsync<{ photo_scale: number; grams: number; tare_g: number }>(
      'SELECT * FROM food_entry WHERE id = ?',
      ['entry-1']
    );
    expect(entry?.photo_scale).toBe(1.25);
    // ⚠️ The load-bearing assertion: 375, not 375 × 1.25. A restore that
    // re-applied the factor would write 468.75 and silently overstate the
    // serving.
    expect(entry?.grams).toBe(375);
    expect(entry?.tare_g).toBe(250);
  });

  it('a snapshot carrying photo_scale: null restores as NULL, not NaN or 0', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    const snapshot = {
      exported_at: '2026-01-01T00:00:00.000Z',
      schema_version: LATEST_SCHEMA_VERSION,
      backup_format_version: 1,
      day_intake: [],
      weight_log: [],
      external_estimate: [],
      food_entry: [
        {
          id: 'entry-null',
          date: '2026-01-02',
          logged_at: 1000,
          name: 'Plain weighed serving',
          grams: 200,
          kcal: 300,
          protein_g: 20,
          carbs_g: 30,
          fat_g: 6,
          source: 'pot',
          confidence: 'high',
          pot_id: 'pot-1',
          raw_input: null,
          meal_type: null,
          meal_group_id: null,
          meal_name: null,
          tare_g: null,
          photo_scale: null,
        },
      ],
      saved_food: [],
      pot: [],
      pot_container: [],
      exercise: [],
      workout_session: [],
      workout_set: [],
      workout_set_segment: [],
      program: [],
      program_day: [],
      program_exercise: [],
      program_substitution: [],
      supplement: [],
      supplement_log: [],
      user_profile: [],
      meal_template: [],
      template_item: [],
      app_target_snapshot: null,
      app_household_prefs: null,
      app_checkin_history: null,
    } as unknown as BackupSnapshot;

    await restoreFromSnapshot(db, snapshot);

    const entry = await db.getFirstAsync<{ photo_scale: number | null }>(
      'SELECT * FROM food_entry WHERE id = ?',
      ['entry-null']
    );
    expect(entry?.photo_scale).toBeNull();
  });
});
