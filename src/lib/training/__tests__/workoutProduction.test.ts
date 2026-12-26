import { freshDb } from '../../../db/repositories/__tests__/testHelpers';
import * as workoutRepo from '../../../db/repositories/workoutRepo';
import * as sessionRepo from '../../../db/repositories/workoutSessionRepo';
import * as routineRepo from '../../../db/repositories/routineRepo';
import * as actions from '../workoutActions';
import { initialDuration, storedDurationMinutes, suggestedEndAt } from '../sessionTime';
import { parseEdit } from '../draftRows';
import { prLabel } from '../finishSummary';
import { computeExerciseProgression } from '../progression';
import type { Database } from '../../../db/database';

const BENCH = 'seed_bench_press';
const SQUAT = 'seed_back_squat';
const HOUR = 3_600_000;
const MIN = 60_000;
const NOW = new Date(2026, 9, 20, 18, 0).getTime();

async function session(db: Database, id: string, startedAt: number) {
  await workoutRepo.startSession(db, { id, date: '2026-10-20', started_at: startedAt });
}
const set = (db: Database, sessionId: string, loggedAt: number, id?: string) =>
  actions.logSet(db, { sessionId, exerciseId: BENCH, weightKg: 60, reps: 8, loggedAt, id });

describe('ticking a set twice', () => {
  it('logs one set, whether the second tick arrives during or after the first', async () => {
    const db = await freshDb();
    await session(db, 's', NOW);
    await Promise.all([set(db, 's', NOW, 'set-d1'), set(db, 's', NOW, 'set-d1')]);
    await set(db, 's', NOW, 'set-d1');
    expect(await workoutRepo.getSetsForSession(db, 's')).toHaveLength(1);
  });

  it('logs one drop segment', async () => {
    const db = await freshDb();
    await session(db, 's', NOW);
    const parent = await set(db, 's', NOW);
    await actions.logSegment(db, parent.id, 40, 6, 'segment-d1');
    await actions.logSegment(db, parent.id, 40, 6, 'segment-d1');
    expect(await workoutRepo.getSegmentsForSet(db, parent.id)).toHaveLength(1);
  });

  it('never reuses a set number after a middle set is deleted', async () => {
    const db = await freshDb();
    await session(db, 's', NOW);
    await set(db, 's', NOW);
    const middle = await set(db, 's', NOW);
    await set(db, 's', NOW);
    await workoutRepo.deleteSet(db, middle.id);
    expect((await set(db, 's', NOW)).set_index).toBe(3);
  });
});

describe('unfinished workouts', () => {
  it('finds one with exercises or sets, and not a finished, empty or old one', async () => {
    const db = await freshDb();
    await session(db, 'empty', NOW - HOUR);
    expect(await sessionRepo.findUnfinishedSession(db, NOW)).toBeNull();

    // Pre-ended_at history: never flagged, even after a set is edited today.
    await session(db, 'old', NOW - 30 * 24 * HOUR);
    await set(db, 'old', NOW - MIN);
    expect(await sessionRepo.findUnfinishedSession(db, NOW)).toBeNull();

    await session(db, 'live', NOW - HOUR);
    await sessionRepo.addSlot(db, 'live', BENCH);
    expect(await sessionRepo.findUnfinishedSession(db, NOW)).toMatchObject({ id: 'live', set_count: 0 });
    await set(db, 'live', NOW - MIN);
    expect(await sessionRepo.findUnfinishedSession(db, NOW)).toMatchObject({ id: 'live', set_count: 1 });

    await actions.finishSession(db, 'live', NOW);
    expect(await sessionRepo.findUnfinishedSession(db, NOW)).toBeNull();
  });

  it('forgets one left alone for more than a day', async () => {
    const db = await freshDb();
    await session(db, 's', NOW - 26 * HOUR);
    await set(db, 's', NOW - 25 * HOUR);
    expect(await sessionRepo.findUnfinishedSession(db, NOW)).toBeNull();
  });

  it('restarts the clock when an untouched workout is reused', async () => {
    const db = await freshDb();
    const first = await actions.startOrReuseSession(db, '2026-10-20', NOW - 10 * HOUR);
    const again = await actions.startOrReuseSession(db, '2026-10-20', NOW);
    expect(again.id).toBe(first.id);
    expect(again.started_at).toBe(NOW);
  });
});

describe('when a workout ended', () => {
  const start = NOW - 14 * HOUR;

  it('uses the last set, not the Finish tap, for a workout left running', () => {
    expect(suggestedEndAt({ startedAt: start, now: NOW, firstSetAt: start + 5 * MIN, lastSetAt: start + 50 * MIN })).toBe(start + 50 * MIN);
  });

  it('is now when Finish follows the last set', () => {
    expect(suggestedEndAt({ startedAt: NOW - HOUR, now: NOW, firstSetAt: NOW - 50 * MIN, lastSetAt: NOW - 5 * MIN })).toBe(NOW);
  });

  it('is unknown for a workout written up hours later', () => {
    expect(suggestedEndAt({ startedAt: NOW - 8 * HOUR, now: NOW, firstSetAt: NOW - 2 * MIN, lastSetAt: NOW })).toBeNull();
  });

  it('stores "finished, duration unknown" without inventing one', async () => {
    const db = await freshDb();
    await session(db, 's', NOW - 30 * HOUR);
    await set(db, 's', NOW);
    await actions.finishSession(db, 's', NOW);
    const s = (await workoutRepo.getSession(db, 's'))!;
    expect(s.ended_at).toBe(s.started_at);
    expect(storedDurationMinutes(s.started_at, s.ended_at)).toBeNull();
    expect(initialDuration({ startedAt: s.started_at, endedAtStored: s.ended_at, lastLoggedAt: s.started_at + HOUR })).toBeNull();
  });

  it('keeps an edited duration when Finish is tapped again with nothing new', async () => {
    const db = await freshDb();
    await session(db, 's', NOW - HOUR);
    await set(db, 's', NOW - 40 * MIN);
    await workoutRepo.updateSession(db, 's', { ended_at: NOW - 30 * MIN });
    await actions.finishSession(db, 's', NOW);
    expect((await workoutRepo.getSession(db, 's'))!.ended_at).toBe(NOW - 30 * MIN);
  });
});

describe('undo', () => {
  it('brings a deleted set back with its drops and its records', async () => {
    const db = await freshDb();
    await session(db, 's', NOW);
    const s = await set(db, 's', NOW);
    await actions.logSegment(db, s.id, 40, 6);
    const undo = await actions.removeSetWithUndo(db, s.id);
    expect(await sessionRepo.getExercisePerformances(db, BENCH)).toHaveLength(0);
    await undo();
    await undo();
    expect(await sessionRepo.getExercisePerformances(db, BENCH)).toHaveLength(2);
  });

  it('brings a deleted routine back, and saves an edited one in the new order', async () => {
    const db = await freshDb();
    await session(db, 's', NOW);
    await sessionRepo.addSlot(db, 's', BENCH);
    await sessionRepo.addSlot(db, 's', SQUAT);
    await sessionRepo.linkWithNext(db, 's', BENCH);
    const r = (await routineRepo.saveRoutineFromSession(db, 's', 'Push'))!;

    const before = await routineRepo.listRoutines(db);
    const undo = await routineRepo.deleteRoutineWithUndo(db, r.id);
    expect(await routineRepo.listRoutines(db)).toHaveLength(0);
    await undo();
    expect(await routineRepo.listRoutines(db)).toEqual(before);

    await routineRepo.updateRoutine(db, r.id, 'Legs', [
      { exercise_id: SQUAT, superset_group: 1 },
      { exercise_id: 'seed_barbell_row', superset_group: null },
      { exercise_id: BENCH, superset_group: 1 },
    ]);
    const [edited] = await routineRepo.listRoutines(db);
    expect(edited.name).toBe('Legs');
    expect(edited.exercises.map((e) => e.exercise_id)).toEqual([SQUAT, 'seed_barbell_row', BENCH]);
    // The superset was broken apart by the new order.
    expect(edited.exercises.map((e) => e.superset_group)).toEqual([null, null, null]);
  });
});

describe('typed corrections and labels', () => {
  it('accepts a comma decimal and refuses nonsense', () => {
    expect(parseEdit('82,5', '8')).toEqual({ weightKg: 82.5, reps: 8 });
    expect(parseEdit('82', '0')).toBeNull();
    expect(parseEdit('', '8')).toBeNull();
    expect(parseEdit('', '8', 'weighted_bodyweight')).toEqual({ weightKg: 0, reps: 8 });
  });

  it('never says "at 0 kg"', () => {
    expect(prLabel({ kind: 'reps', weightKg: 0, value: 12, previous: 10 }, 'bodyweight_reps')).toBe('Most reps · 12');
    expect(prLabel({ kind: 'reps', weightKg: 0, value: 90, previous: 60 }, 'duration')).toBe('Longest time · 1:30');
  });

  it('orders two workouts on one day by time, not by id', () => {
    const row = (session_id: string, weight_kg: number, logged_at: number) => ({ session_id, date: '2026-10-20', weight_kg, reps: 5, logged_at });
    const p = computeExerciseProgression([row('b', 100, 1), row('a', 110, 2)]);
    expect(p.history.map((h) => h.weightKg)).toEqual([100, 110]);
  });
});
