// ═══════════════════════════════════════════════════════════════════════
// routineRepo — the owner's saved workouts (schema v13).
//
// A routine is a name plus an ordered list of exercises (with their superset
// grouping). It holds NO sets, weights or reps: starting one creates an
// ordinary session whose slots are the routine's exercises, and last time's
// numbers arrive as the usual greyed placeholders, so a routine can never put
// a number into the log that was not ticked today.
//
// Why not the v7 program tables: see schema.ts's v13 header. Training tables
// only; nothing here is read by src/engine.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import type { RoutineExerciseRow, RoutineRow, WorkoutSessionRow } from '../types';
import { generateId } from '../../lib/ids';
import { ensureSlots } from './workoutSessionRepo';
import { normalizeSupersetGroups } from '../../lib/training/supersets';

export type RoutineSummary = RoutineRow & {
  exercises: { exercise_id: string; name: string; position: number; superset_group: number | null }[];
};

/** Save the exercises of a session (in order, with supersets) as a routine. Returns null when the session has no exercises. */
export async function saveRoutineFromSession(
  db: Database,
  sessionId: string,
  name: string,
  now: number = Date.now()
): Promise<RoutineRow | null> {
  const slots = await ensureSlots(db, sessionId);
  if (slots.length === 0) return null;
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error('saveRoutineFromSession: a routine needs a name');
  const id = generateId('routine');
  await db.runAsync('INSERT INTO routine (id, name, created_at, last_used_at) VALUES (?, ?, ?, NULL)', [id, trimmed, now]);
  for (let i = 0; i < slots.length; i++) {
    await db.runAsync(
      'INSERT INTO routine_exercise (id, routine_id, exercise_id, position, superset_group) VALUES (?, ?, ?, ?, ?)',
      [generateId('rex'), id, slots[i].exercise_id, i, slots[i].superset_group]
    );
  }
  return getRoutine(db, id);
}

export async function getRoutine(db: Database, id: string): Promise<RoutineRow | null> {
  return db.getFirstAsync<RoutineRow>('SELECT * FROM routine WHERE id = ?', [id]);
}

/** Most recently used first, then newest. Each carries its exercises in order. */
export async function listRoutines(db: Database): Promise<RoutineSummary[]> {
  const routines = await db.getAllAsync<RoutineRow>(
    'SELECT * FROM routine ORDER BY COALESCE(last_used_at, created_at) DESC, created_at DESC'
  );
  if (routines.length === 0) return [];
  const rows = await db.getAllAsync<{ routine_id: string; exercise_id: string; name: string; position: number; superset_group: number | null }>(
    `SELECT re.routine_id AS routine_id, re.exercise_id AS exercise_id, e.name AS name, re.position AS position, re.superset_group AS superset_group
     FROM routine_exercise re JOIN exercise e ON e.id = re.exercise_id
     ORDER BY re.routine_id, re.position`
  );
  return routines.map((r) => ({
    ...r,
    exercises: rows
      .filter((x) => x.routine_id === r.id)
      .map((x) => ({ exercise_id: x.exercise_id, name: x.name, position: x.position, superset_group: x.superset_group })),
  }));
}

export async function listRoutineExercises(db: Database, routineId: string): Promise<RoutineExerciseRow[]> {
  return db.getAllAsync<RoutineExerciseRow>('SELECT * FROM routine_exercise WHERE routine_id = ? ORDER BY position ASC', [routineId]);
}

export async function renameRoutine(db: Database, id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error('renameRoutine: a routine needs a name');
  await db.runAsync('UPDATE routine SET name = ? WHERE id = ?', [trimmed, id]);
}

/** Deleting a routine never touches workouts that were started from it. */
export async function deleteRoutine(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM routine WHERE id = ?', [id]);
}

/**
 * Start a session from a routine: the routine's name as the title, its
 * exercises as slots in order (supersets intact), no sets. Stamps
 * `last_used_at` so the routine floats to the top.
 */
export async function startSessionFromRoutine(
  db: Database,
  routineId: string,
  date: string,
  startedAt: number
): Promise<WorkoutSessionRow> {
  const routine = await getRoutine(db, routineId);
  if (!routine) throw new Error(`startSessionFromRoutine: no routine ${routineId}`);
  const exercises = await listRoutineExercises(db, routineId);
  const id = generateId('session');
  await db.runAsync(
    'INSERT INTO workout_session (id, date, name, started_at, notes, program_day_id) VALUES (?, ?, ?, ?, NULL, NULL)',
    [id, date, routine.name, startedAt]
  );
  for (let i = 0; i < exercises.length; i++) {
    await db.runAsync(
      'INSERT INTO workout_session_exercise (id, session_id, exercise_id, position, note, superset_group) VALUES (?, ?, ?, ?, NULL, ?)',
      [generateId('slot'), id, exercises[i].exercise_id, i, exercises[i].superset_group]
    );
  }
  await db.runAsync('UPDATE routine SET last_used_at = ? WHERE id = ?', [startedAt, routineId]);
  const row = await db.getFirstAsync<WorkoutSessionRow>('SELECT * FROM workout_session WHERE id = ?', [id]);
  if (!row) throw new Error('startSessionFromRoutine: failed to read back the new session');
  return row;
}

export type RoutineExerciseInput = { exercise_id: string; superset_group: number | null };

/** Rewrite a routine's name and exercise list (order = array order). */
export async function updateRoutine(db: Database, id: string, name: string, exercises: RoutineExerciseInput[]): Promise<void> {
  if (exercises.length === 0) throw new Error('updateRoutine: a routine needs an exercise');
  await renameRoutine(db, id, name);
  const groups = normalizeSupersetGroups(exercises.map((e) => e.superset_group));
  await db.runAsync('DELETE FROM routine_exercise WHERE routine_id = ?', [id]);
  for (let i = 0; i < exercises.length; i++) {
    await db.runAsync(
      'INSERT INTO routine_exercise (id, routine_id, exercise_id, position, superset_group) VALUES (?, ?, ?, ?, ?)',
      [generateId('rex'), id, exercises[i].exercise_id, i, groups[i]]
    );
  }
}

/** Delete a routine, returning a function that puts it back exactly. */
export async function deleteRoutineWithUndo(db: Database, id: string): Promise<() => Promise<void>> {
  const routine = await getRoutine(db, id);
  if (!routine) return async () => {};
  const exercises = await listRoutineExercises(db, id);
  await deleteRoutine(db, id);
  let restored = false;
  return async () => {
    if (restored) return;
    restored = true;
    await db.runAsync('INSERT INTO routine (id, name, created_at, last_used_at) VALUES (?, ?, ?, ?)', [
      routine.id,
      routine.name,
      routine.created_at,
      routine.last_used_at,
    ]);
    for (const e of exercises) {
      await db.runAsync(
        'INSERT INTO routine_exercise (id, routine_id, exercise_id, position, superset_group) VALUES (?, ?, ?, ?, ?)',
        [e.id, e.routine_id, e.exercise_id, e.position, e.superset_group]
      );
    }
  };
}
