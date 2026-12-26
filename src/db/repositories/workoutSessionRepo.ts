// ═══════════════════════════════════════════════════════════════════════
// workoutSessionRepo — everything the active-session logger needs beyond
// plain set CRUD (workoutRepo): exercise slots (schema v12), "previous"
// lookups, repeating a workout, and the flat read models behind PRs and the
// weekly summary.
//
// Training tables only. Nothing here touches day_intake/weight_log and none
// of it is read by src/engine (the TDEE engine never sees training data).
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import type { WorkoutSessionExerciseRow, WorkoutSessionRow } from '../types';
import type { Performance } from '../../lib/training/records';
import type { PreviousSetInput } from '../../lib/training/previousSets';
import type { WeekSet } from '../../lib/training/weekSummary';
import { generateId } from '../../lib/ids';
import { canLinkWithNext, linkWithNext as linkGroups, normalizeSupersetGroups, unlinkSlot as unlinkGroups } from '../../lib/training/supersets';

// ─── exercise slots ─────────────────────────────────────────────────────

export async function listSlots(db: Database, sessionId: string): Promise<WorkoutSessionExerciseRow[]> {
  return db.getAllAsync<WorkoutSessionExerciseRow>(
    'SELECT * FROM workout_session_exercise WHERE session_id = ? ORDER BY position ASC',
    [sessionId]
  );
}

/**
 * Make sure every exercise that has sets in this session also has a slot.
 * Sessions logged before v12 have sets but no slots; their exercises are
 * slotted in the order they were first logged, after any existing slots.
 * Idempotent, and a no-op for a session that is already complete.
 */
export async function ensureSlots(db: Database, sessionId: string): Promise<WorkoutSessionExerciseRow[]> {
  const existing = await listSlots(db, sessionId);
  const have = new Set(existing.map((s) => s.exercise_id));
  const firstLogged = await db.getAllAsync<{ exercise_id: string }>(
    `SELECT exercise_id FROM workout_set WHERE session_id = ?
     GROUP BY exercise_id ORDER BY MIN(logged_at) ASC, MIN(set_index) ASC`,
    [sessionId]
  );
  const missing = firstLogged.filter((r) => !have.has(r.exercise_id));
  if (missing.length === 0) return existing;
  let position = existing.length === 0 ? 0 : Math.max(...existing.map((s) => s.position)) + 1;
  for (const m of missing) {
    await db.runAsync(
      'INSERT INTO workout_session_exercise (id, session_id, exercise_id, position, note) VALUES (?, ?, ?, ?, NULL)',
      [generateId('slot'), sessionId, m.exercise_id, position++]
    );
  }
  return listSlots(db, sessionId);
}

/** Append an exercise to the end of a session. Adding one that is already there is a no-op. */
export async function addSlot(db: Database, sessionId: string, exerciseId: string): Promise<void> {
  const slots = await ensureSlots(db, sessionId);
  if (slots.some((s) => s.exercise_id === exerciseId)) return;
  const position = slots.length === 0 ? 0 : Math.max(...slots.map((s) => s.position)) + 1;
  await db.runAsync(
    'INSERT INTO workout_session_exercise (id, session_id, exercise_id, position, note) VALUES (?, ?, ?, ?, NULL)',
    [generateId('slot'), sessionId, exerciseId, position]
  );
}

/** Remove an exercise from a session, INCLUDING every set logged for it in that session (segments cascade). */
export async function removeSlot(db: Database, sessionId: string, exerciseId: string): Promise<void> {
  await db.runAsync('DELETE FROM workout_set WHERE session_id = ? AND exercise_id = ?', [sessionId, exerciseId]);
  await db.runAsync('DELETE FROM workout_session_exercise WHERE session_id = ? AND exercise_id = ?', [sessionId, exerciseId]);
  await compactPositions(db, sessionId);
  await normalizeGroups(db, sessionId);
}

async function compactPositions(db: Database, sessionId: string): Promise<void> {
  const slots = await listSlots(db, sessionId);
  for (let i = 0; i < slots.length; i++) {
    if (slots[i].position !== i) {
      await db.runAsync('UPDATE workout_session_exercise SET position = ? WHERE id = ?', [i, slots[i].id]);
    }
  }
}

/** Move a slot one place up (-1) or down (+1). Moving past either end is a no-op. */
export async function moveSlot(db: Database, sessionId: string, exerciseId: string, direction: -1 | 1): Promise<void> {
  const slots = await ensureSlots(db, sessionId);
  const i = slots.findIndex((s) => s.exercise_id === exerciseId);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= slots.length) return;
  // Positions are 0..n-1 after compaction; swap through a sentinel so the
  // pair never briefly shares a value.
  await db.runAsync('UPDATE workout_session_exercise SET position = ? WHERE id = ?', [-1, slots[i].id]);
  await db.runAsync('UPDATE workout_session_exercise SET position = ? WHERE id = ?', [slots[i].position, slots[j].id]);
  await db.runAsync('UPDATE workout_session_exercise SET position = ? WHERE id = ?', [slots[j].position, slots[i].id]);
  await normalizeGroups(db, sessionId);
}

// ─── supersets ──────────────────────────────────────────────────────────

/** Re-apply the "contiguous, at least two" rule to a session's superset groups (lib/training/supersets.ts). */
export async function normalizeGroups(db: Database, sessionId: string): Promise<void> {
  const slots = await listSlots(db, sessionId);
  const next = normalizeSupersetGroups(slots.map((s) => s.superset_group));
  for (let i = 0; i < slots.length; i++) {
    if (next[i] !== slots[i].superset_group) {
      await db.runAsync('UPDATE workout_session_exercise SET superset_group = ? WHERE id = ?', [next[i], slots[i].id]);
    }
  }
}

async function writeGroups(db: Database, slots: WorkoutSessionExerciseRow[], groups: (number | null)[]): Promise<void> {
  for (let i = 0; i < slots.length; i++) {
    if (groups[i] !== slots[i].superset_group) {
      await db.runAsync('UPDATE workout_session_exercise SET superset_group = ? WHERE id = ?', [groups[i], slots[i].id]);
    }
  }
}

/** Make an exercise and the one after it a superset (joins an existing group). A no-op for the last exercise or when already together. */
export async function linkWithNext(db: Database, sessionId: string, exerciseId: string): Promise<void> {
  const slots = await ensureSlots(db, sessionId);
  const groups = slots.map((s) => s.superset_group);
  const i = slots.findIndex((s) => s.exercise_id === exerciseId);
  if (!canLinkWithNext(groups, i)) return;
  await writeGroups(db, slots, linkGroups(groups, i));
}

/** Take an exercise out of its superset; a group left with one member dissolves. */
export async function unlinkSuperset(db: Database, sessionId: string, exerciseId: string): Promise<void> {
  const slots = await ensureSlots(db, sessionId);
  const i = slots.findIndex((s) => s.exercise_id === exerciseId);
  if (i < 0) return;
  await writeGroups(
    db,
    slots,
    unlinkGroups(
      slots.map((s) => s.superset_group),
      i
    )
  );
}

export async function setSlotNote(db: Database, sessionId: string, exerciseId: string, note: string | null): Promise<void> {
  await ensureSlots(db, sessionId);
  await db.runAsync('UPDATE workout_session_exercise SET note = ? WHERE session_id = ? AND exercise_id = ?', [
    note && note.trim().length > 0 ? note.trim() : null,
    sessionId,
    exerciseId,
  ]);
}

// ─── previous sets ──────────────────────────────────────────────────────

/**
 * The sets (with their drop segments) from the most recent OTHER session
 * that started before `beforeStartedAt` and logged this exercise. Empty when
 * there is no such session.
 */
export async function getPreviousSets(
  db: Database,
  exerciseId: string,
  sessionId: string,
  beforeStartedAt: number
): Promise<PreviousSetInput[]> {
  const prev = await db.getFirstAsync<{ session_id: string }>(
    `SELECT ws.session_id AS session_id
     FROM workout_set ws JOIN workout_session s ON s.id = ws.session_id
     WHERE ws.exercise_id = ? AND s.id != ? AND s.started_at < ?
     ORDER BY s.started_at DESC LIMIT 1`,
    [exerciseId, sessionId, beforeStartedAt]
  );
  if (!prev) return [];
  const sets = await db.getAllAsync<Omit<PreviousSetInput, 'segments'> & { id: string }>(
    `SELECT id, weight_kg, reps, is_warmup, set_type, set_index, logged_at
     FROM workout_set WHERE session_id = ? AND exercise_id = ?`,
    [prev.session_id, exerciseId]
  );
  const segs = await db.getAllAsync<{ workout_set_id: string; weight_kg: number; reps: number; segment_index: number }>(
    `SELECT wss.workout_set_id, wss.weight_kg, wss.reps, wss.segment_index
     FROM workout_set_segment wss JOIN workout_set ws ON ws.id = wss.workout_set_id
     WHERE ws.session_id = ? AND ws.exercise_id = ?`,
    [prev.session_id, exerciseId]
  );
  return sets.map((s) => ({
    weight_kg: s.weight_kg,
    reps: s.reps,
    is_warmup: s.is_warmup,
    set_type: s.set_type,
    set_index: s.set_index,
    logged_at: s.logged_at,
    segments: segs
      .filter((g) => g.workout_set_id === s.id)
      .map((g) => ({ weight_kg: g.weight_kg, reps: g.reps, segment_index: g.segment_index })),
  }));
}

// ─── repeat a workout ───────────────────────────────────────────────────

/**
 * Start a new session from a past one: same title, same exercises in the
 * same order, NO sets. The caller pre-fills placeholders from "previous"
 * (which, for the new session, is the source session itself or a later one),
 * so a repeated workout can never contain a set that was not done today.
 */
export async function repeatSession(
  db: Database,
  sourceSessionId: string,
  date: string,
  startedAt: number
): Promise<WorkoutSessionRow> {
  const source = await db.getFirstAsync<WorkoutSessionRow>('SELECT * FROM workout_session WHERE id = ?', [sourceSessionId]);
  if (!source) throw new Error(`repeatSession: no workout_session ${sourceSessionId}`);
  const slots = await ensureSlots(db, sourceSessionId);
  const id = generateId('session');
  await db.runAsync(
    'INSERT INTO workout_session (id, date, name, started_at, notes, program_day_id) VALUES (?, ?, ?, ?, NULL, NULL)',
    [id, date, source.name, startedAt]
  );
  for (let i = 0; i < slots.length; i++) {
    await db.runAsync(
      'INSERT INTO workout_session_exercise (id, session_id, exercise_id, position, note, superset_group) VALUES (?, ?, ?, ?, NULL, ?)',
      [generateId('slot'), id, slots[i].exercise_id, i, slots[i].superset_group]
    );
  }
  const row = await db.getFirstAsync<WorkoutSessionRow>('SELECT * FROM workout_session WHERE id = ?', [id]);
  if (!row) throw new Error('repeatSession: failed to read back the new session');
  return row;
}

// ─── empty-session handling ─────────────────────────────────────────────

/**
 * An untouched session that can be reused instead of creating another:
 * dated `date`, no sets, no slots, no name, no notes. Stops a stray tap on
 * "Start workout" from leaving a pile of empty rows behind.
 */
export async function findUntouchedSession(db: Database, date: string): Promise<WorkoutSessionRow | null> {
  return db.getFirstAsync<WorkoutSessionRow>(
    `SELECT s.* FROM workout_session s
     WHERE s.date = ? AND s.name IS NULL AND s.notes IS NULL
       AND NOT EXISTS (SELECT 1 FROM workout_set w WHERE w.session_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM workout_session_exercise e WHERE e.session_id = s.id)
     ORDER BY s.started_at DESC LIMIT 1`,
    [date]
  );
}

export type UnfinishedSession = WorkoutSessionRow & { set_count: number };

const DAY = 24 * 60 * 60 * 1000;

/**
 * The workout the owner is in the middle of: not finished (`ended_at` NULL),
 * has something in it, and was touched in the last day. The age limits keep
 * old history (which never had `ended_at`) from asking to be resumed, even
 * after one of its sets is edited.
 */
export async function findUnfinishedSession(db: Database, now: number = Date.now()): Promise<UnfinishedSession | null> {
  return db.getFirstAsync<UnfinishedSession>(
    `SELECT s.*, (SELECT COUNT(*) FROM workout_set w WHERE w.session_id = s.id) AS set_count
     FROM workout_session s
     WHERE s.ended_at IS NULL AND s.started_at > ?
       AND (EXISTS (SELECT 1 FROM workout_set w WHERE w.session_id = s.id)
            OR EXISTS (SELECT 1 FROM workout_session_exercise e WHERE e.session_id = s.id))
       AND MAX(s.started_at, COALESCE((SELECT MAX(w.logged_at) FROM workout_set w WHERE w.session_id = s.id), 0)) > ?
     ORDER BY s.started_at DESC LIMIT 1`,
    [now - 1.5 * DAY, now - DAY]
  );
}

export async function countSetsInSession(db: Database, sessionId: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM workout_set WHERE session_id = ?', [sessionId]);
  return row?.n ?? 0;
}

// ─── flat read models ───────────────────────────────────────────────────

type PerfRow = {
  session_id: string;
  date: string;
  started_at: number;
  weight_kg: number;
  reps: number;
  is_warmup: number;
};

/**
 * Every performance for one exercise: each set's own (weight, reps) plus one
 * per drop segment (flagged with the parent's warm-up state, so a segment can
 * never sneak a warm-up into a record). See lib/training/records.ts.
 */
export async function getExercisePerformances(db: Database, exerciseId: string): Promise<Performance[]> {
  const rows = await db.getAllAsync<PerfRow>(
    `SELECT ws.session_id AS session_id, s.date AS date, s.started_at AS started_at,
            ws.weight_kg AS weight_kg, ws.reps AS reps, ws.is_warmup AS is_warmup
     FROM workout_set ws JOIN workout_session s ON s.id = ws.session_id
     WHERE ws.exercise_id = ?
     UNION ALL
     SELECT ws.session_id, s.date, s.started_at, g.weight_kg, g.reps, ws.is_warmup
     FROM workout_set_segment g
     JOIN workout_set ws ON ws.id = g.workout_set_id
     JOIN workout_session s ON s.id = ws.session_id
     WHERE ws.exercise_id = ?`,
    [exerciseId, exerciseId]
  );
  return rows.map((r) => ({
    sessionId: r.session_id,
    date: r.date,
    sessionStartedAt: r.started_at,
    weightKg: r.weight_kg,
    reps: r.reps,
    isWarmup: r.is_warmup === 1,
  }));
}

/** Sets joined to their exercise's muscle group, for sessions dated on/after `sinceDate` — the weekly summary's input. */
export async function getWeekSets(db: Database, sinceDate: string): Promise<WeekSet[]> {
  const rows = await db.getAllAsync<{
    session_id: string;
    date: string;
    category: WeekSet['category'];
    is_warmup: number;
    segment_count: number;
  }>(
    `SELECT ws.session_id AS session_id, s.date AS date, e.category AS category, ws.is_warmup AS is_warmup,
            (SELECT COUNT(*) FROM workout_set_segment g WHERE g.workout_set_id = ws.id) AS segment_count
     FROM workout_set ws
     JOIN workout_session s ON s.id = ws.session_id
     JOIN exercise e ON e.id = ws.exercise_id
     WHERE s.date >= ?`,
    [sinceDate]
  );
  return rows.map((r) => ({
    sessionId: r.session_id,
    date: r.date,
    category: r.category,
    isWarmup: r.is_warmup === 1,
    segmentCount: r.segment_count,
  }));
}

/** Per session: working-set counts by muscle group, used to derive default titles. Sessions with no sets are absent. */
export async function getSetsByCategoryForSessions(
  db: Database,
  sessionIds: string[]
): Promise<Record<string, Record<string, number>>> {
  if (sessionIds.length === 0) return {};
  const marks = sessionIds.map(() => '?').join(',');
  const rows = await db.getAllAsync<{ session_id: string; category: string | null; n: number }>(
    `SELECT ws.session_id AS session_id, e.category AS category, COUNT(*) AS n
     FROM workout_set ws JOIN exercise e ON e.id = ws.exercise_id
     WHERE ws.is_warmup = 0 AND ws.session_id IN (${marks})
     GROUP BY ws.session_id, e.category`,
    sessionIds
  );
  const out: Record<string, Record<string, number>> = {};
  for (const r of rows) {
    if (!r.category) continue;
    (out[r.session_id] ??= {})[r.category] = r.n;
  }
  return out;
}
