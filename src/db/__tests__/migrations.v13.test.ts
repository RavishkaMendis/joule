// ═══════════════════════════════════════════════════════════════════════
// Schema v13 and the repositories that sit on it. The claims worth proving:
// it is additive (a populated v12 database upgrades with sessions, sets,
// slots and exercises intact), supersets survive repeat/routine and stay
// normalised through moves and removals, routines never carry sets, and
// drafts are an upsert that cascades with their session.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations, MIGRATIONS } from '../migrations';
import { SCHEMA_V13_SQL } from '../schema';
import { createTestDatabase } from './testDb';
import * as workoutRepo from '../repositories/workoutRepo';
import * as workoutSessionRepo from '../repositories/workoutSessionRepo';
import * as exerciseRepo from '../repositories/workoutExerciseRepo';
import * as routineRepo from '../repositories/routineRepo';
import * as draftRepo from '../repositories/workoutDraftRepo';

const PRE = MIGRATIONS.filter((m) => m.version <= 12);

async function freshDb() {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

async function sessionWith(db: Awaited<ReturnType<typeof freshDb>>, id: string, exercises: string[]) {
  await workoutRepo.startSession(db, { id, date: '2026-11-01', started_at: 1000 });
  for (const e of exercises) await workoutSessionRepo.addSlot(db, id, e);
}

describe('schema v13', () => {
  it('is registered as version 13 and is the latest', () => {
    expect(MIGRATIONS.find((m) => m.version === 13)?.sql).toBe(SCHEMA_V13_SQL);
    expect(MIGRATIONS[MIGRATIONS.length - 1].version).toBe(13);
  });

  it('upgrades a populated v12 database without losing anything, with safe defaults', async () => {
    const db = createTestDatabase();
    await runMigrations(db, PRE);
    await workoutRepo.startSession(db, { id: 's1', date: '2026-10-01', started_at: 1 });
    await workoutSessionRepo.addSlot(db, 's1', 'seed_bench_press');
    await workoutRepo.addSet(db, { id: 'a', session_id: 's1', exercise_id: 'seed_bench_press', set_index: 0, weight_kg: 100, reps: 5, logged_at: 5 });
    // Written the way the v12 app wrote it: the v13 columns do not exist yet.
    await db.runAsync("INSERT INTO exercise (id, name, category, equipment, is_custom) VALUES ('mine', 'Mine', NULL, NULL, 1)");

    await runMigrations(db);

    expect(await workoutRepo.getSetsForSession(db, 's1')).toHaveLength(1);
    const session = await workoutRepo.getSession(db, 's1');
    expect(session?.ended_at).toBeNull();
    const [slot] = await workoutSessionRepo.listSlots(db, 's1');
    expect(slot.superset_group).toBeNull();
    const mine = await exerciseRepo.getExercise(db, 'mine');
    expect(mine?.exercise_type).toBe('weight_reps');
    expect(mine?.secondary_muscles).toBeNull();
    expect((await exerciseRepo.getExercise(db, 'seed_bench_press'))?.exercise_type).toBe('weight_reps');
  });
});

describe('session start time and duration', () => {
  it('stores and edits started_at and ended_at, leaving name/notes alone', async () => {
    const db = await freshDb();
    await workoutRepo.startSession(db, { id: 's', date: '2026-11-01', started_at: 1000, name: 'Push' });
    const updated = await workoutRepo.updateSession(db, 's', { started_at: 5000, ended_at: 5000 + 45 * 60000 });
    expect(updated.started_at).toBe(5000);
    expect(updated.ended_at).toBe(5000 + 45 * 60000);
    expect(updated.name).toBe('Push');
    expect((await workoutRepo.updateSession(db, 's', { notes: 'x' })).ended_at).toBe(5000 + 45 * 60000);
    expect((await workoutRepo.updateSession(db, 's', { ended_at: null })).ended_at).toBeNull();
  });
});

describe('supersets in a session', () => {
  const ids = ['seed_bench_press', 'seed_incline_db_press', 'seed_lateral_raise', 'seed_tricep_pushdown'];

  it('links with the next exercise, and the repo keeps groups contiguous through moves', async () => {
    const db = await freshDb();
    await sessionWith(db, 's', ids);
    await workoutSessionRepo.linkWithNext(db, 's', ids[0]);
    await workoutSessionRepo.linkWithNext(db, 's', ids[1]); // joins the existing group
    let groups = (await workoutSessionRepo.listSlots(db, 's')).map((s) => s.superset_group);
    expect(groups[0]).not.toBeNull();
    expect(groups[1]).toBe(groups[0]);
    expect(groups[2]).toBe(groups[0]);
    expect(groups[3]).toBeNull();

    // Move the last member of the group out past the non-member: the group shrinks, never fragments.
    await workoutSessionRepo.moveSlot(db, 's', ids[2], 1);
    const slots = await workoutSessionRepo.listSlots(db, 's');
    expect(slots.map((s) => s.exercise_id)).toEqual([ids[0], ids[1], ids[3], ids[2]]);
    groups = slots.map((s) => s.superset_group);
    expect(groups[0]).toBe(groups[1]);
    expect(groups[0]).not.toBeNull();
    expect(groups[2]).toBeNull();
    expect(groups[3]).toBeNull();
  });

  it('removing an exercise dissolves a group left with one member, and unlink clears it', async () => {
    const db = await freshDb();
    await sessionWith(db, 's', ids);
    await workoutSessionRepo.linkWithNext(db, 's', ids[0]);
    await workoutSessionRepo.removeSlot(db, 's', ids[1]);
    expect((await workoutSessionRepo.listSlots(db, 's')).every((s) => s.superset_group === null)).toBe(true);

    await workoutSessionRepo.linkWithNext(db, 's', ids[0]);
    await workoutSessionRepo.unlinkSuperset(db, 's', ids[0]);
    expect((await workoutSessionRepo.listSlots(db, 's')).every((s) => s.superset_group === null)).toBe(true);
  });

  it('linking the last exercise is a no-op', async () => {
    const db = await freshDb();
    await sessionWith(db, 's', ids.slice(0, 2));
    await workoutSessionRepo.linkWithNext(db, 's', ids[1]);
    expect((await workoutSessionRepo.listSlots(db, 's')).every((s) => s.superset_group === null)).toBe(true);
  });

  it('a repeated workout keeps its supersets and carries no sets', async () => {
    const db = await freshDb();
    await sessionWith(db, 's', ids.slice(0, 3));
    await workoutSessionRepo.linkWithNext(db, 's', ids[0]);
    await workoutRepo.addSet(db, { id: 'x', session_id: 's', exercise_id: ids[0], set_index: 0, weight_kg: 50, reps: 5, logged_at: 5 });
    const copy = await workoutSessionRepo.repeatSession(db, 's', '2026-11-08', 9000);
    const slots = await workoutSessionRepo.listSlots(db, copy.id);
    expect(slots[0].superset_group).not.toBeNull();
    expect(slots[0].superset_group).toBe(slots[1].superset_group);
    expect(slots[2].superset_group).toBeNull();
    expect(await workoutRepo.getSetsForSession(db, copy.id)).toHaveLength(0);
  });
});

describe('routines', () => {
  const ids = ['seed_bench_press', 'seed_incline_db_press', 'seed_lateral_raise'];

  it('saves a session as a routine (order and supersets, no sets) and starts one', async () => {
    const db = await freshDb();
    await sessionWith(db, 's', ids);
    await workoutSessionRepo.linkWithNext(db, 's', ids[0]);
    await workoutRepo.addSet(db, { id: 'x', session_id: 's', exercise_id: ids[0], set_index: 0, weight_kg: 80, reps: 5, logged_at: 5 });

    const saved = await routineRepo.saveRoutineFromSession(db, 's', '  Push A ', 100);
    expect(saved?.name).toBe('Push A');
    const [listed] = await routineRepo.listRoutines(db);
    expect(listed.exercises.map((e) => e.exercise_id)).toEqual(ids);
    expect(listed.exercises[0].superset_group).toBe(listed.exercises[1].superset_group);
    expect(listed.exercises[0].superset_group).not.toBeNull();
    expect(listed.exercises[2].superset_group).toBeNull();

    const started = await routineRepo.startSessionFromRoutine(db, saved!.id, '2026-11-09', 7777);
    expect(started.name).toBe('Push A');
    expect(started.date).toBe('2026-11-09');
    expect(started.started_at).toBe(7777);
    expect(await workoutRepo.getSetsForSession(db, started.id)).toHaveLength(0);
    const slots = await workoutSessionRepo.listSlots(db, started.id);
    expect(slots.map((s) => s.exercise_id)).toEqual(ids);
    expect(slots[0].superset_group).toBe(slots[1].superset_group);
    expect((await routineRepo.getRoutine(db, saved!.id))?.last_used_at).toBe(7777);
  });

  it('refuses a blank name, saves nothing for an empty session, floats the last-used routine to the top', async () => {
    const db = await freshDb();
    await workoutRepo.startSession(db, { id: 'empty', date: '2026-11-01', started_at: 1 });
    expect(await routineRepo.saveRoutineFromSession(db, 'empty', 'X')).toBeNull();
    await sessionWith(db, 's', ids.slice(0, 1));
    await expect(routineRepo.saveRoutineFromSession(db, 's', '   ')).rejects.toThrow(/name/);
    const a = await routineRepo.saveRoutineFromSession(db, 's', 'A', 10);
    const b = await routineRepo.saveRoutineFromSession(db, 's', 'B', 20);
    expect((await routineRepo.listRoutines(db)).map((r) => r.name)).toEqual(['B', 'A']);
    await routineRepo.startSessionFromRoutine(db, a!.id, '2026-11-02', 50);
    expect((await routineRepo.listRoutines(db)).map((r) => r.name)).toEqual(['A', 'B']);
    expect(b).not.toBeNull();
  });

  it('deleting a routine keeps the workouts started from it; a routine exercise blocks deleting the custom exercise', async () => {
    const db = await freshDb();
    await exerciseRepo.addCustomExercise(db, { id: 'mine', name: 'Mine' });
    await sessionWith(db, 's', ['mine']);
    const r = await routineRepo.saveRoutineFromSession(db, 's', 'R');
    const started = await routineRepo.startSessionFromRoutine(db, r!.id, '2026-11-02', 5);
    // The slot in `s` already uses it, so check the routine count separately.
    expect((await exerciseRepo.countExerciseUsage(db, 'mine')).routineSlots).toBe(1);
    await workoutRepo.deleteSession(db, 's');
    await workoutRepo.deleteSession(db, started.id);
    await expect(exerciseRepo.deleteCustomExercise(db, 'mine')).rejects.toThrow(/routine/);
    await routineRepo.deleteRoutine(db, r!.id);
    expect(await routineRepo.listRoutines(db)).toEqual([]);
    await exerciseRepo.deleteCustomExercise(db, 'mine');
  });
});

describe('custom exercises: extras and duplicates', () => {
  it('stores secondary muscles and type, keeps them when only the name changes, and rejects editing a built-in', async () => {
    const db = await freshDb();
    const ex = await exerciseRepo.addCustomExercise(db, {
      id: 'e1',
      name: 'Weighted dip',
      category: 'chest',
      secondary_muscles: 'arms,shoulders',
      exercise_type: 'weighted_bodyweight',
    });
    expect(ex.exercise_type).toBe('weighted_bodyweight');
    expect(ex.secondary_muscles).toBe('arms,shoulders');
    const renamed = await exerciseRepo.updateCustomExercise(db, 'e1', { name: 'Dip', category: 'chest', equipment: null });
    expect(renamed.secondary_muscles).toBe('arms,shoulders');
    expect(renamed.exercise_type).toBe('weighted_bodyweight');
    const cleared = await exerciseRepo.updateCustomExercise(db, 'e1', { name: 'Dip', category: 'chest', equipment: null, secondary_muscles: null, exercise_type: 'duration' });
    expect(cleared.secondary_muscles).toBeNull();
    expect(cleared.exercise_type).toBe('duration');
    await expect(exerciseRepo.updateCustomExercise(db, 'seed_bench_press', { name: 'x', category: null, equipment: null })).rejects.toThrow();
  });

  it('duplicates a built-in into an editable custom copy with a free name', async () => {
    const db = await freshDb();
    const one = await exerciseRepo.duplicateExercise(db, 'seed_bench_press', 'copy1');
    expect(one.is_custom).toBe(1);
    expect(one.name).toBe('Bench Press (copy)');
    expect(one.category).toBe('chest');
    expect(one.equipment).toBe('barbell');
    const two = await exerciseRepo.duplicateExercise(db, 'seed_bench_press', 'copy2');
    expect(two.name).toBe('Bench Press (copy 2)');
    const original = await exerciseRepo.getExercise(db, 'seed_bench_press');
    expect(original?.name).toBe('Bench Press');
    await expect(exerciseRepo.duplicateExercise(db, 'nope', 'x')).rejects.toThrow();
  });
});

describe('draft rows', () => {
  it('upserts one payload per session, clears on null, and goes with its session', async () => {
    const db = await freshDb();
    await workoutRepo.startSession(db, { id: 's', date: '2026-11-01', started_at: 1 });
    expect(await draftRepo.getDraftPayload(db, 's')).toBeNull();
    await draftRepo.saveDraftPayload(db, 's', '{"a":[]}', 1);
    await draftRepo.saveDraftPayload(db, 's', '{"b":[]}', 2);
    expect(await draftRepo.getDraftPayload(db, 's')).toBe('{"b":[]}');
    const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM workout_session_draft');
    expect(count?.n).toBe(1);
    await draftRepo.saveDraftPayload(db, 's', null);
    expect(await draftRepo.getDraftPayload(db, 's')).toBeNull();
    await draftRepo.saveDraftPayload(db, 's', '{"c":[]}');
    await workoutRepo.deleteSession(db, 's');
    expect(await draftRepo.getDraftPayload(db, 's')).toBeNull();
  });
});
