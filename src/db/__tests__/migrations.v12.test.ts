// ═══════════════════════════════════════════════════════════════════════
// Schema v12 — workout logger overhaul. The claims worth proving: it is
// additive (a populated pre-v12 database upgrades with every session and set
// intact), the new column defaults make the whole seeded library visible,
// and the program tables are still there, untouched.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations, MIGRATIONS } from '../migrations';
import { SCHEMA_V12_SQL } from '../schema';
import { createTestDatabase } from './testDb';
import * as workoutRepo from '../repositories/workoutRepo';
import * as workoutSessionRepo from '../repositories/workoutSessionRepo';
import * as exerciseRepo from '../repositories/workoutExerciseRepo';

// v12's SQL depends only on the v4 training tables, so it is exercised on the
// v9 schema, renumbered 10, which keeps this test independent of whatever
// other migrations sit between 9 and 12.
const PRE = MIGRATIONS.filter((m) => m.version <= 9);
const WITH_V12 = [...PRE, { version: 10, name: 'v12 under test', sql: SCHEMA_V12_SQL }];

describe('schema v12', () => {
  it('is registered as version 12', () => {
    expect(MIGRATIONS.find((m) => m.version === 12)?.sql).toBe(SCHEMA_V12_SQL);
  });

  it('upgrades a populated database without touching sessions or sets, and old sessions get slots on demand', async () => {
    const db = createTestDatabase();
    await runMigrations(db, PRE);
    await workoutRepo.startSession(db, { id: 's1', date: '2026-10-01', started_at: 1, program_day_id: 'seed_day_hit_chest' });
    await workoutRepo.addSet(db, { id: 'a', session_id: 's1', exercise_id: 'seed_bench_press', set_index: 0, weight_kg: 100, reps: 5, logged_at: 5 });
    await workoutRepo.addSet(db, { id: 'b', session_id: 's1', exercise_id: 'seed_back_squat', set_index: 0, weight_kg: 120, reps: 5, logged_at: 9 });

    await runMigrations(db, WITH_V12);

    expect(await workoutRepo.getSetsForSession(db, 's1')).toHaveLength(2);
    expect((await workoutRepo.getSession(db, 's1'))?.program_day_id).toBe('seed_day_hit_chest');
    expect(await workoutSessionRepo.listSlots(db, 's1')).toHaveLength(0);
    expect((await workoutSessionRepo.ensureSlots(db, 's1')).map((s) => s.exercise_id)).toEqual(['seed_bench_press', 'seed_back_squat']);
  });

  it('keeps the whole seeded library visible and leaves the program tables in place', async () => {
    const db = createTestDatabase();
    await runMigrations(db, WITH_V12);
    const all = await exerciseRepo.listExercises(db);
    expect((await exerciseRepo.searchExercises(db, '')).length).toBe(all.length);
    expect(all.every((e) => e.is_archived === 0)).toBe(true);
    const tables = (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((t) => t.name);
    for (const t of ['program', 'program_day', 'program_exercise', 'program_substitution', 'workout_session_exercise']) {
      expect(tables).toContain(t);
    }
  });
});
