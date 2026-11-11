// ═══════════════════════════════════════════════════════════════════════
// WORKOUT ACTIONS — thin, testable orchestration over workoutRepo/
// workoutExerciseRepo (mirrors src/lib/potActions.ts / foodEntryActions.ts's
// pattern: keep ID generation, set-index bookkeeping, and "what does
// tapping this button actually do" out of screen components).
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import type { WorkoutSessionRow, WorkoutSetRow, ExerciseRow, ExerciseCategory, ExerciseEquipment, SetType } from '../../db/types';
import * as workoutRepo from '../../db/repositories/workoutRepo';
import * as workoutExerciseRepo from '../../db/repositories/workoutExerciseRepo';
import { generateId } from '../ids';

export async function startNewSession(
  db: Database,
  date: string,
  startedAt: number = Date.now()
): Promise<WorkoutSessionRow> {
  return workoutRepo.startSession(db, { id: generateId('session'), date, started_at: startedAt });
}

export type LogSetInput = {
  sessionId: string;
  exerciseId: string;
  weightKg: number;
  reps: number;
  rpe?: number | null;
  isWarmup?: boolean;
  /** Schema v7. Defaults to 'straight' — see SetType (src/db/types.ts). */
  setType?: SetType;
  loggedAt?: number;
};

/**
 * Logs one set, computing `set_index` as "how many sets of this exercise
 * already exist in this session" — the caller never has to track a
 * counter itself.
 */
export async function logSet(db: Database, input: LogSetInput): Promise<WorkoutSetRow> {
  if (input.reps <= 0) throw new Error('logSet: reps must be > 0 — a set with no reps was never performed');
  if (input.weightKg < 0) throw new Error('logSet: weightKg must be >= 0');

  const existing = await workoutRepo.getSetsForSession(db, input.sessionId);
  const setIndex = existing.filter((s) => s.exercise_id === input.exerciseId).length;

  return workoutRepo.addSet(db, {
    id: generateId('set'),
    session_id: input.sessionId,
    exercise_id: input.exerciseId,
    set_index: setIndex,
    weight_kg: input.weightKg,
    reps: input.reps,
    rpe: input.rpe ?? null,
    is_warmup: input.isWarmup ?? false,
    set_type: input.setType ?? 'straight',
    logged_at: input.loggedAt ?? Date.now(),
  });
}

export async function addCustomExercise(
  db: Database,
  name: string,
  category?: ExerciseCategory | null,
  equipment?: ExerciseEquipment | null
): Promise<ExerciseRow> {
  return workoutExerciseRepo.addCustomExercise(db, { id: generateId('exercise'), name, category, equipment });
}

// ─── Active-session logger ──────────────────────────────────────────────

import * as workoutSessionRepo from '../../db/repositories/workoutSessionRepo';
import type { WorkoutSetSegmentRow } from '../../db/types';
import { shapePreviousSets, type PreviousSet } from './previousSets';
import { fieldsForKind, type SetKind } from './setKind';

/**
 * "Start workout". Reuses today's untouched session (no sets, no exercises,
 * no title) rather than creating another, so a stray tap never leaves an
 * empty row in the history.
 */
export async function startOrReuseSession(db: Database, date: string, now: number = Date.now()): Promise<WorkoutSessionRow> {
  const untouched = await workoutSessionRepo.findUntouchedSession(db, date);
  if (untouched) return untouched;
  return startNewSession(db, date, now);
}

export type SlotSet = { row: WorkoutSetRow; segments: WorkoutSetSegmentRow[] };

export type SlotData = {
  exercise: ExerciseRow;
  note: string | null;
  /** Schema v13 superset group (adjacent slots sharing a value are one superset), or null. */
  group: number | null;
  sets: SlotSet[];
  /** Last time's sets for this exercise, shaped for the Previous column. */
  previous: PreviousSet[];
};

export type SessionView = { session: WorkoutSessionRow; slots: SlotData[] };

/** Everything the session screen renders, in one read: slots in order, each with its sets, drop segments and previous-session numbers. */
export async function loadSessionView(db: Database, sessionId: string): Promise<SessionView | null> {
  const session = await workoutRepo.getSession(db, sessionId);
  if (!session) return null;
  const slots = await workoutSessionRepo.ensureSlots(db, sessionId);
  const [sets, segments] = await Promise.all([
    workoutRepo.getSetsForSession(db, sessionId),
    workoutRepo.getSegmentsForSession(db, sessionId),
  ]);
  const segmentsBySet = new Map<string, WorkoutSetSegmentRow[]>();
  for (const seg of segments) {
    const bucket = segmentsBySet.get(seg.workout_set_id) ?? [];
    bucket.push(seg);
    segmentsBySet.set(seg.workout_set_id, bucket);
  }
  const out: SlotData[] = [];
  for (const slot of slots) {
    const exercise = await workoutExerciseRepo.getExercise(db, slot.exercise_id);
    if (!exercise) continue;
    const mine = sets
      .filter((s) => s.exercise_id === slot.exercise_id)
      .sort((a, b) => a.set_index - b.set_index || a.logged_at - b.logged_at);
    const previousRows = await workoutSessionRepo.getPreviousSets(db, slot.exercise_id, sessionId, session.started_at);
    out.push({
      exercise,
      note: slot.note,
      group: slot.superset_group,
      sets: mine.map((row) => ({ row, segments: segmentsBySet.get(row.id) ?? [] })),
      previous: shapePreviousSets(previousRows),
    });
  }
  return { session, slots: out };
}

/** Log one extra drop segment after a set's own top weight/reps. */
export async function logSegment(
  db: Database,
  setId: string,
  weightKg: number,
  reps: number
): Promise<WorkoutSetSegmentRow> {
  if (reps <= 0) throw new Error('logSegment: reps must be > 0');
  if (weightKg < 0) throw new Error('logSegment: weightKg must be >= 0');
  const existing = await workoutRepo.getSegmentsForSet(db, setId);
  return workoutRepo.addSetSegment(db, {
    id: generateId('segment'),
    workout_set_id: setId,
    segment_index: existing.length + 1,
    weight_kg: weightKg,
    reps,
  });
}

/** Change a set's kind (normal / warm-up / drop / failure) without touching its numbers. */
export async function changeSetKind(db: Database, setId: string, kind: SetKind): Promise<void> {
  const f = fieldsForKind(kind);
  await workoutRepo.updateSet(db, setId, { is_warmup: f.is_warmup, set_type: f.set_type });
}
