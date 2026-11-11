// ═══════════════════════════════════════════════════════════════════════
// SCHEMA V8 MIGRATION — meal templates: meal_template / template_item
// (per-100g snapshot, mirrors saved_food — never fed to the TDEE engine
// directly, only via the shared ConfirmSheet).
//
// Mirrors migrations.v7.test.ts's structure: simulates a real device
// upgrade from v7 to v8 (not just a fresh install), proves the migration
// is additive/non-destructive, and proves an OLD backup snapshot (pre-v8
// shape: no meal_template/template_item keys at all) restores cleanly
// through the existing restoreFromSnapshot without this feature's
// migration touching src/lib/backup/snapshot.ts at all.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations, MIGRATIONS, LATEST_SCHEMA_VERSION } from '../migrations';
import { createTestDatabase } from './testDb';
import * as mealTemplateRepo from '../repositories/mealTemplateRepo';
import { restoreFromSnapshot } from '../../lib/backup/restore';
import type { BackupSnapshot } from '../../lib/backup/snapshot';

const UP_TO_V7 = MIGRATIONS.filter((m) => m.version <= 7);

describe('schema v8 migration — additive, non-destructive upgrade', () => {
  it('creates the meal_template and template_item tables with their indices', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    );
    const names = tables.map((t) => t.name);
    expect(names).toContain('meal_template');
    expect(names).toContain('template_item');

    const indexes = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index'");
    const indexNames = indexes.map((i) => i.name);
    expect(indexNames).toContain('idx_meal_template_frequency');
    expect(indexNames).toContain('idx_template_item_template');
  });

  it('does not add or drop any other table — same tables as v7 plus meal_template/template_item', async () => {
    const db = createTestDatabase();
    await runMigrations(db, MIGRATIONS.filter((m) => m.version <= 8)); // later migrations add their own tables
    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
    );
    expect(tables.map((t) => t.name).sort()).toEqual(
      [
        'day_intake',
        'exercise',
        'external_estimate',
        'food_entry',
        'meal_template',
        'pot',
        'pot_container',
        'program',
        'program_day',
        'program_exercise',
        'program_substitution',
        'saved_food',
        'supplement',
        'supplement_log',
        'template_item',
        'user_profile',
        'weight_log',
        'workout_session',
        'workout_set',
        'workout_set_segment',
      ].sort()
    );
  });

  it('meal_template.use_count defaults to 0 and last_used to NULL on create', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    const template = await mealTemplateRepo.createTemplate(db, {
      id: 'template1',
      name: 'Chicken and rice',
      items: [
        {
          id: 'titem1',
          name: 'Chicken breast',
          grams: 200,
          kcal_per_100g: 165,
          protein_per_100g: 31,
          carbs_per_100g: 0,
          fat_per_100g: 3.6,
        },
      ],
    });
    expect(template.use_count).toBe(0);
    expect(template.last_used).toBeNull();
  });

  it('deleting a meal_template cascades to its template_item rows', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    await mealTemplateRepo.createTemplate(db, {
      id: 'template1',
      name: 'Chicken and rice',
      items: [
        { id: 'titem1', name: 'Chicken breast', grams: 200, kcal_per_100g: 165, protein_per_100g: 31, carbs_per_100g: 0, fat_per_100g: 3.6 },
        { id: 'titem2', name: 'Rice', grams: 150, kcal_per_100g: 130, protein_per_100g: 2.7, carbs_per_100g: 28, fat_per_100g: 0.3 },
      ],
    });

    await mealTemplateRepo.deleteTemplate(db, 'template1');

    expect(await mealTemplateRepo.getTemplate(db, 'template1')).toBeNull();
    expect(await mealTemplateRepo.getTemplateItems(db, 'template1')).toEqual([]);
  });

  it('a v7 database with a real pre-v8 shape upgrades to v8 with data intact', async () => {
    const db = createTestDatabase();

    // Simulate a device that has only ever run migrations 1-7.
    await runMigrations(db, UP_TO_V7);
    let version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(version?.user_version).toBe(7);

    await db.runAsync(`INSERT INTO weight_log (date, weight_kg, source) VALUES ('2026-08-01', 80, 'manual')`);

    await runMigrations(db, MIGRATIONS);
    version = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
    expect(version?.user_version).toBe(LATEST_SCHEMA_VERSION);

    const weight = await db.getFirstAsync<{ weight_kg: number }>(
      'SELECT weight_kg FROM weight_log WHERE date = ?',
      ['2026-08-01']
    );
    expect(weight?.weight_kg).toBe(80);

    // The new tables exist and are empty — nothing pre-seeds a template.
    expect(await mealTemplateRepo.listTemplates(db)).toEqual([]);
  });

  it('running the v8 migration twice (idempotent re-run) does not error and does not duplicate the tables', async () => {
    const db = createTestDatabase();
    await runMigrations(db, UP_TO_V7);
    await runMigrations(db, MIGRATIONS);
    await expect(runMigrations(db, MIGRATIONS)).resolves.toBeUndefined();

    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meal_template'"
    );
    expect(tables).toHaveLength(1);
  });

  it('a pre-v8 backup snapshot (no meal_template/template_item keys) restores cleanly against a v8 database', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    // Shape a snapshot exactly as a pre-v8 app version's exportFullJson
    // would have produced it: no `meal_template`/`template_item` keys on
    // the object at all. Cast through `unknown` since this deliberately
    // does NOT satisfy the current (post-v8) types — that mismatch IS the
    // scenario being tested.
    const legacySnapshot = {
      exported_at: '2026-01-01T00:00:00.000Z',
      schema_version: 7,
      backup_format_version: 1,
      day_intake: [],
      weight_log: [{ date: '2026-01-01', weight_kg: 79.5, confounder: null, source: 'manual' }],
      external_estimate: [],
      food_entry: [],
      saved_food: [],
      pot: [],
      pot_container: [],
      exercise: [],
      workout_session: [],
      workout_set: [],
      program: [],
      program_day: [],
      program_exercise: [],
      program_substitution: [],
      supplement: [],
      supplement_log: [],
      user_profile: [],
      app_target_snapshot: null,
      app_household_prefs: null,
      app_checkin_history: null,
    } as unknown as BackupSnapshot;

    const result = await restoreFromSnapshot(db, legacySnapshot);
    expect(result).toBeDefined();

    const weight = await db.getFirstAsync<{ weight_kg: number }>(
      'SELECT weight_kg FROM weight_log WHERE date = ?',
      ['2026-01-01']
    );
    expect(weight?.weight_kg).toBe(79.5);

    // No meal_template/template_item keys at all in the legacy snapshot ->
    // both tables restore to empty (hard replace-all, same contract as
    // program/workout_session on an old-format snapshot in
    // migrations.v7.test.ts).
    expect(await mealTemplateRepo.listTemplates(db)).toHaveLength(0);
  });

  it('a snapshot WITH meal_template/template_item rows restores them intact', async () => {
    const db = createTestDatabase();
    await runMigrations(db);

    const snapshot = {
      exported_at: '2026-01-01T00:00:00.000Z',
      schema_version: LATEST_SCHEMA_VERSION,
      backup_format_version: 1,
      day_intake: [],
      weight_log: [],
      external_estimate: [],
      food_entry: [],
      saved_food: [],
      pot: [],
      pot_container: [],
      exercise: [],
      workout_session: [],
      workout_set: [],
      program: [],
      program_day: [],
      program_exercise: [],
      program_substitution: [],
      supplement: [],
      user_profile: [],
      meal_template: [{ id: 'template1', name: 'Chicken and rice', created_at: 500, use_count: 3, last_used: 900 }],
      template_item: [
        {
          id: 'titem1',
          meal_template_id: 'template1',
          order_index: 0,
          name: 'Chicken breast',
          grams: 200,
          kcal_per_100g: 165,
          protein_per_100g: 31,
          carbs_per_100g: 0,
          fat_per_100g: 3.6,
          confidence: 'high',
          source: 'manual',
        },
      ],
      app_target_snapshot: null,
      app_household_prefs: null,
      app_checkin_history: null,
    } as unknown as BackupSnapshot;

    await restoreFromSnapshot(db, snapshot);

    const template = await mealTemplateRepo.getTemplate(db, 'template1');
    expect(template).toEqual({ id: 'template1', name: 'Chicken and rice', created_at: 500, use_count: 3, last_used: 900 });

    const items = await mealTemplateRepo.getTemplateItems(db, 'template1');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: 'Chicken breast', confidence: 'high' });
  });
});
