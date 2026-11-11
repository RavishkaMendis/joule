// ═══════════════════════════════════════════════════════════════════════
// workoutExerciseRepo — CRUD on `exercise` (schema v4).
//
// The seeded library (22 compound + accessory movements, is_custom = 0)
// ships via the migration itself (src/db/schema.ts's SCHEMA_V4_SQL), not
// here — this repo only reads it back and lets the user add their own
// (is_custom = 1). There is no delete/update for seeded rows: the library
// is a fixed reference set, not user data. Custom rows can be renamed and,
// while nothing references them, deleted — see the block at the bottom of
// this file for why both of those are guarded in SQL rather than by a
// caller-side check.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import type { ExerciseRow, ExerciseCategory, ExerciseEquipment, ExerciseType } from '../types';
import { duplicateName } from '../../lib/training/exerciseType';

export type NewExercise = {
  id: string;
  name: string;
  category?: ExerciseCategory | null;
  equipment?: ExerciseEquipment | null;
  /** Comma-separated secondary muscle tags (see lib/training/exerciseType.ts). */
  secondary_muscles?: string | null;
  exercise_type?: ExerciseType;
};

/** Every exercise (seeded + custom), grouped for display by category then name. */
export async function listExercises(db: Database): Promise<ExerciseRow[]> {
  return db.getAllAsync<ExerciseRow>(
    'SELECT * FROM exercise ORDER BY category IS NULL, category ASC, name ASC'
  );
}

export async function getExercise(db: Database, id: string): Promise<ExerciseRow | null> {
  return db.getFirstAsync<ExerciseRow>('SELECT * FROM exercise WHERE id = ?', [id]);
}

/** Case-insensitive substring search over exercise name, for the exercise picker's search box. */
export async function searchExercises(db: Database, query: string): Promise<ExerciseRow[]> {
  // Hidden (archived) exercises are left out of the picker; `listExercises`
  // still returns everything so history screens can name a hidden exercise.
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return db.getAllAsync<ExerciseRow>(
      'SELECT * FROM exercise WHERE is_archived = 0 ORDER BY category IS NULL, category ASC, name ASC'
    );
  }
  return db.getAllAsync<ExerciseRow>(
    'SELECT * FROM exercise WHERE name LIKE ? AND is_archived = 0 ORDER BY is_custom ASC, name ASC',
    [`%${trimmed}%`]
  );
}

/** Hidden exercises, so the picker can offer to bring one back. */
export async function listArchivedExercises(db: Database): Promise<ExerciseRow[]> {
  return db.getAllAsync<ExerciseRow>('SELECT * FROM exercise WHERE is_archived = 1 ORDER BY name ASC');
}

/**
 * Add a user-defined exercise (is_custom = 1) — the picker offers this
 * when a search comes up empty, per the "science-based lifting" ask that
 * the library not be a hard wall around what the user can log.
 */
export async function addCustomExercise(db: Database, exercise: NewExercise): Promise<ExerciseRow> {
  await db.runAsync(
    `INSERT INTO exercise (id, name, category, equipment, is_custom, secondary_muscles, exercise_type) VALUES (?, ?, ?, ?, 1, ?, ?)`,
    [
      exercise.id,
      exercise.name,
      exercise.category ?? null,
      exercise.equipment ?? null,
      exercise.secondary_muscles ?? null,
      exercise.exercise_type ?? 'weight_reps',
    ]
  );
  const row = await getExercise(db, exercise.id);
  if (!row) throw new Error(`addCustomExercise: failed to read back exercise ${exercise.id}`);
  return row;
}

// ═══════════════════════════════════════════════════════════════════════
// Editing and deleting CUSTOM exercises (the owner: the preset programs are
// "the only usable function", but the exercises in them could not be
// changed, and an exercise added by mistake could never be removed).
//
// ⚠️ `AND is_custom = 1` is in the SQL, not in a caller-side `if`. The rule
// is "a seeded exercise is shared reference data and is never edited", and
// the only way to make that a guarantee rather than a convention is to put
// it where it cannot be forgotten — the statement itself. A seeded row
// simply does not match, so `changes` is 0 and the caller finds out.
//
// ⚠️ And a delete MUST check usage first. `PRAGMA foreign_keys = ON`
// (src/db/migrations.ts:120) means `workout_set.exercise_id` and
// `program_exercise.exercise_id` both hold real foreign keys, so deleting
// an exercise that has ever been logged does not quietly orphan history —
// it THROWS. `countExerciseUsage` is therefore not a nicety that improves
// the copy; it is the difference between a refusal and a crash.
// ═══════════════════════════════════════════════════════════════════════

export type ExerciseUsage = {
  /** Logged sets attributed to this exercise. Non-zero means deleting it would destroy training history. */
  sets: number;
  /** Program slots pointing at it. Non-zero means deleting it would break a saved program. */
  programSlots: number;
  /** Workout sessions that hold it as an exercise slot (schema v12), even with no sets logged yet. */
  sessionSlots: number;
  /** Saved routines (schema v13) that include it. Same foreign-key reasoning as the others. */
  routineSlots: number;
};

/** How many rows point at this exercise, so a delete can be refused with a reason instead of throwing an FK error. */
export async function countExerciseUsage(db: Database, exerciseId: string): Promise<ExerciseUsage> {
  const sets = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM workout_set WHERE exercise_id = ?',
    [exerciseId]
  );
  const slots = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM program_exercise WHERE exercise_id = ?',
    [exerciseId]
  );
  const sessionSlots = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM workout_session_exercise WHERE exercise_id = ?',
    [exerciseId]
  );
  const routineSlots = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM routine_exercise WHERE exercise_id = ?',
    [exerciseId]
  );
  return { sets: sets?.n ?? 0, programSlots: slots?.n ?? 0, sessionSlots: sessionSlots?.n ?? 0, routineSlots: routineSlots?.n ?? 0 };
}

/**
 * Rename a custom exercise. Safe at any time: `workout_set` stores
 * `exercise_id`, never the name, so every logged set follows the rename and
 * no history is touched.
 *
 * Throws if the id is seeded or absent — see the note above on why that is
 * a throw rather than a silent no-op: the caller asked for something that
 * must never happen, and swallowing it would leave the UI reporting a
 * success that did not occur.
 */
export async function renameCustomExercise(db: Database, id: string, name: string): Promise<void> {
  const result = await db.runAsync(
    'UPDATE exercise SET name = ? WHERE id = ? AND is_custom = 1',
    [name, id]
  );
  if (result.changes !== 1) {
    throw new Error(
      `renameCustomExercise: no custom exercise ${id} to rename — it is seeded (reference data) or does not exist.`
    );
  }
}

/**
 * Delete a custom exercise — **only** when nothing references it.
 *
 * Refuses rather than cascading, deliberately. This app's standing promise
 * is that everything stays editable forever and history is never
 * destroyed; a cascade here would silently delete logged sets to tidy up a
 * name the user has gone off, which is the opposite trade. An exercise that
 * has been used stays, and the screen says why.
 */
export async function deleteCustomExercise(db: Database, id: string): Promise<void> {
  // The three refusals are checked in this order so each one reports the
  // reason that is actually true. Checking usage first would refuse a
  // SEEDED exercise for being "referenced by 400 logged sets", which is
  // both true and beside the point — the reason it cannot be deleted is
  // that it is not the user's row to delete.
  const row = await getExercise(db, id);
  if (!row) {
    throw new Error(`deleteCustomExercise: no exercise ${id}.`);
  }
  if (row.is_custom !== 1) {
    throw new Error(
      `deleteCustomExercise: ${id} is a seeded library exercise — shared reference data, never deleted.`
    );
  }

  const usage = await countExerciseUsage(db, id);
  if (usage.sets > 0 || usage.programSlots > 0 || usage.sessionSlots > 0 || usage.routineSlots > 0) {
    throw new Error(
      `deleteCustomExercise: ${id} is still referenced by ${usage.sets} logged set(s), ` +
        `${usage.programSlots} program slot(s), ${usage.sessionSlots} workout slot(s) and ${usage.routineSlots} routine slot(s). ` +
        `Hide it instead (setExerciseArchived) — deleting it would take that history with it.`
    );
  }

  // Still guarded in SQL as well as above. The check above produces the
  // MESSAGE; this clause is the invariant, and it stays in the statement so
  // there is no version of this function that can delete a seeded row.
  const result = await db.runAsync('DELETE FROM exercise WHERE id = ? AND is_custom = 1', [id]);
  if (result.changes !== 1) {
    throw new Error(`deleteCustomExercise: no custom exercise ${id} to delete.`);
  }
}

/**
 * Edit a custom exercise's name, muscle group and equipment together.
 * Same `AND is_custom = 1` guard and throw-on-miss contract as
 * `renameCustomExercise`: a seeded row simply does not match.
 */
export async function updateCustomExercise(
  db: Database,
  id: string,
  patch: {
    name: string;
    category: ExerciseCategory | null;
    equipment: ExerciseEquipment | null;
    secondary_muscles?: string | null;
    exercise_type?: ExerciseType;
  }
): Promise<ExerciseRow> {
  const existing = await getExercise(db, id);
  const result = await db.runAsync(
    'UPDATE exercise SET name = ?, category = ?, equipment = ?, secondary_muscles = ?, exercise_type = ? WHERE id = ? AND is_custom = 1',
    [
      patch.name,
      patch.category,
      patch.equipment,
      patch.secondary_muscles !== undefined ? patch.secondary_muscles : existing?.secondary_muscles ?? null,
      patch.exercise_type ?? existing?.exercise_type ?? 'weight_reps',
      id,
    ]
  );
  if (result.changes !== 1) {
    throw new Error(`updateCustomExercise: no custom exercise ${id} to update — it is seeded (reference data) or does not exist.`);
  }
  const row = await getExercise(db, id);
  if (!row) throw new Error(`updateCustomExercise: failed to read back exercise ${id}`);
  return row;
}

/**
 * Hide (1) or restore (0) a custom exercise. History is untouched: every set
 * still points at the row, which still resolves by id. Custom only, guarded
 * in the statement for the same reason as the edit/delete above.
 */
export async function setExerciseArchived(db: Database, id: string, archived: boolean): Promise<void> {
  const result = await db.runAsync('UPDATE exercise SET is_archived = ? WHERE id = ? AND is_custom = 1', [
    archived ? 1 : 0,
    id,
  ]);
  if (result.changes !== 1) {
    throw new Error(`setExerciseArchived: no custom exercise ${id} — it is seeded (never hidden) or does not exist.`);
  }
}

/** Names of every non-hidden exercise except `exceptId`, for the duplicate-name check. */
export async function listVisibleExerciseNames(db: Database, exceptId?: string): Promise<string[]> {
  const rows = await db.getAllAsync<{ name: string }>(
    'SELECT name FROM exercise WHERE is_archived = 0 AND id != ?',
    [exceptId ?? '']
  );
  return rows.map((r) => r.name);
}

/**
 * Copy any exercise (built-in or custom) into a new CUSTOM one the owner can
 * edit: same muscle, equipment, secondary muscles and type, a free
 * "(copy)" name. This is how a built-in gets changed without touching shared
 * reference data.
 */
export async function duplicateExercise(db: Database, sourceId: string, newId: string): Promise<ExerciseRow> {
  const source = await getExercise(db, sourceId);
  if (!source) throw new Error(`duplicateExercise: no exercise ${sourceId}`);
  const names = await db.getAllAsync<{ name: string }>('SELECT name FROM exercise');
  return addCustomExercise(db, {
    id: newId,
    name: duplicateName(
      source.name,
      names.map((n) => n.name)
    ),
    category: source.category,
    equipment: source.equipment,
    secondary_muscles: source.secondary_muscles,
    exercise_type: source.exercise_type,
  });
}
