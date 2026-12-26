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
import { suggestedEndAt } from './sessionTime';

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
  /** Fixed id for the set. The logger derives it from the row being ticked, so a second tick of the same row can't add a second set. */
  id?: string;
};

/** Ticks still being written, by set id. */
const HOUR = 60 * 60 * 1000;
const pendingSets = new Map<string, Promise<WorkoutSetRow>>();

/**
 * Logs one set, computing `set_index` as "how many sets of this exercise
 * already exist in this session" — the caller never has to track a
 * counter itself.
 */
export function logSet(db: Database, input: LogSetInput): Promise<WorkoutSetRow> {
  const id = input.id;
  if (!id) return writeSet(db, input);
  const running = pendingSets.get(id);
  if (running) return running;
  const write = writeSet(db, input).finally(() => pendingSets.delete(id));
  pendingSets.set(id, write);
  return write;
}

async function writeSet(db: Database, input: LogSetInput): Promise<WorkoutSetRow> {
  if (input.reps <= 0) throw new Error('logSet: reps must be > 0 — a set with no reps was never performed');
  if (input.weightKg < 0) throw new Error('logSet: weightKg must be >= 0');

  if (input.id) {
    const already = await workoutRepo.getSet(db, input.id);
    if (already) return already;
  }
  const existing = await workoutRepo.getSetsForSession(db, input.sessionId);
  // One past the highest, not the count: deleting a middle set must not reuse an index.
  const setIndex = existing.filter((s) => s.exercise_id === input.exerciseId).reduce((n, s) => Math.max(n, s.set_index + 1), 0);

  return workoutRepo.addSet(db, {
    id: input.id ?? generateId('set'),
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
  // Restart the clock: a stray tap this morning must not make tonight's workout 10 hours long.
  if (untouched) return workoutRepo.updateSession(db, untouched.id, { started_at: now });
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
  reps: number,
  id: string = generateId('segment')
): Promise<WorkoutSetSegmentRow> {
  if (reps <= 0) throw new Error('logSegment: reps must be > 0');
  if (weightKg < 0) throw new Error('logSegment: weightKg must be >= 0');
  const existing = await workoutRepo.getSegmentsForSet(db, setId);
  const already = existing.find((s) => s.id === id);
  if (already) return already;
  return workoutRepo.addSetSegment(db, {
    id,
    workout_set_id: setId,
    segment_index: existing.reduce((n, s) => Math.max(n, s.segment_index), 0) + 1,
    weight_kg: weightKg,
    reps,
  });
}

/** Change a set's kind (normal / warm-up / drop / failure) without touching its numbers. */
export async function changeSetKind(db: Database, setId: string, kind: SetKind): Promise<void> {
  const f = fieldsForKind(kind);
  await workoutRepo.updateSet(db, setId, { is_warmup: f.is_warmup, set_type: f.set_type });
}

// ─── finishing, resuming, undoing ───────────────────────────────────────

/**
 * Record when a workout ended. `ended_at === started_at` means "finished,
 * duration unknown". Finishing again only moves the end if sets were added
 * to a workout that is still today's, so an edited duration is kept.
 */
export async function finishSession(db: Database, sessionId: string, now: number = Date.now()): Promise<void> {
  const session = await workoutRepo.getSession(db, sessionId);
  if (!session) return;
  const times = (await workoutRepo.getSetsForSession(db, sessionId)).map((s) => s.logged_at);
  const lastSetAt = times.length > 0 ? Math.max(...times) : null;
  if (session.ended_at !== null) {
    const addedSince = lastSetAt !== null && lastSetAt > session.ended_at && now - session.started_at < 12 * HOUR;
    if (!addedSince) return;
  }
  const end = suggestedEndAt({
    startedAt: session.started_at,
    now,
    firstSetAt: times.length > 0 ? Math.min(...times) : null,
    lastSetAt,
  });
  await workoutRepo.updateSession(db, sessionId, { ended_at: end ?? session.started_at });
}

/** Delete one set (with its drops). Returns a function that puts it back. */
export async function removeSetWithUndo(db: Database, setId: string): Promise<() => Promise<void>> {
  const set = await workoutRepo.getSet(db, setId);
  if (!set) return async () => {};
  const segments = await workoutRepo.getSegmentsForSet(db, setId);
  await workoutRepo.deleteSet(db, setId);
  let restored = false;
  return async () => {
    if (restored) return;
    restored = true;
    await workoutRepo.addSet(db, { ...set, is_warmup: set.is_warmup === 1, set_type: set.set_type ?? 'straight' });
    for (const segment of segments) await workoutRepo.addSetSegment(db, segment);
  };
}

/** Delete one drop segment. Returns a function that puts it back. */
export async function removeSegmentWithUndo(db: Database, setId: string, segmentId: string): Promise<() => Promise<void>> {
  const segment = (await workoutRepo.getSegmentsForSet(db, setId)).find((s) => s.id === segmentId);
  if (!segment) return async () => {};
  await workoutRepo.deleteSetSegment(db, segmentId);
  let restored = false;
  return async () => {
    if (restored) return;
    restored = true;
    await workoutRepo.addSetSegment(db, segment);
  };
}
