import { freshDb } from './testHelpers';
import * as exerciseRepo from '../workoutExerciseRepo';
import * as workoutRepo from '../workoutRepo';
import * as sessionRepo from '../workoutSessionRepo';
import * as actions from '../../../lib/training/workoutActions';
import { shapePreviousSets, previousForRow } from '../../../lib/training/previousSets';
import { detectSessionPRs } from '../../../lib/training/records';
import { computeExerciseRecords } from '../../../lib/training/records';
import { decideExerciseRemoval } from '../../../lib/training/exerciseRules';
import type { Database } from '../../database';

const BENCH = 'seed_bench_press';
const SQUAT = 'seed_back_squat';
const ROW = 'seed_barbell_row';

async function session(db: Database, id: string, date: string, startedAt: number, name: string | null = null) {
  await workoutRepo.startSession(db, { id, date, started_at: startedAt, name });
}
async function addSet(db: Database, sessionId: string, exerciseId: string, idx: number, w: number, r: number, over: { warm?: boolean; type?: 'drop' | 'failure' | 'straight'; at?: number } = {}) {
  return workoutRepo.addSet(db, {
    id: `${sessionId}-${exerciseId}-${idx}`,
    session_id: sessionId,
    exercise_id: exerciseId,
    set_index: idx,
    weight_kg: w,
    reps: r,
    is_warmup: over.warm,
    set_type: over.type,
    logged_at: over.at ?? 1000 + idx,
  });
}

describe('exercise slots', () => {
  it('addSlot appends in order, is idempotent, and exists before any set', async () => {
    const db = await freshDb();
    await session(db, 's1', '2026-10-20', 1);
    await sessionRepo.addSlot(db, 's1', BENCH);
    await sessionRepo.addSlot(db, 's1', SQUAT);
    await sessionRepo.addSlot(db, 's1', BENCH);
    const slots = await sessionRepo.listSlots(db, 's1');
    expect(slots.map((s) => s.exercise_id)).toEqual([BENCH, SQUAT]);
    expect(slots.map((s) => s.position)).toEqual([0, 1]);
  });

  it('ensureSlots gives a pre-v12 session (sets, no slots) its exercises in first-logged order, once', async () => {
    const db = await freshDb();
    await session(db, 's1', '2026-10-20', 1);
    await addSet(db, 's1', SQUAT, 0, 100, 5, { at: 10 });
    await addSet(db, 's1', BENCH, 0, 60, 8, { at: 20 });
    await addSet(db, 's1', SQUAT, 1, 100, 5, { at: 30 });
    expect((await sessionRepo.ensureSlots(db, 's1')).map((s) => s.exercise_id)).toEqual([SQUAT, BENCH]);
    expect((await sessionRepo.ensureSlots(db, 's1')).length).toBe(2);
  });

  it('a session started from a program (program_day_id set) still loads like any other', async () => {
    const db = await freshDb();
    await workoutRepo.startSession(db, { id: 'p1', date: '2026-10-20', started_at: 1, program_day_id: 'seed_day_hit_chest' });
    await addSet(db, 'p1', BENCH, 0, 80, 6);
    const view = await actions.loadSessionView(db, 'p1');
    expect(view?.slots.map((s) => s.exercise.id)).toEqual([BENCH]);
    expect(view?.slots[0].sets).toHaveLength(1);
  });

  it('moveSlot swaps neighbours and ignores the ends; removeSlot deletes its sets and closes the gap', async () => {
    const db = await freshDb();
    await session(db, 's1', '2026-10-20', 1);
    for (const e of [BENCH, SQUAT, ROW]) await sessionRepo.addSlot(db, 's1', e);
    await sessionRepo.moveSlot(db, 's1', ROW, -1);
    expect((await sessionRepo.listSlots(db, 's1')).map((s) => s.exercise_id)).toEqual([BENCH, ROW, SQUAT]);
    await sessionRepo.moveSlot(db, 's1', BENCH, -1);
    expect((await sessionRepo.listSlots(db, 's1')).map((s) => s.exercise_id)).toEqual([BENCH, ROW, SQUAT]);

    await addSet(db, 's1', ROW, 0, 70, 8);
    await sessionRepo.removeSlot(db, 's1', ROW);
    expect(await workoutRepo.getSetsForSession(db, 's1')).toHaveLength(0);
    expect((await sessionRepo.listSlots(db, 's1')).map((s) => s.position)).toEqual([0, 1]);
  });

  it('notes are per exercise per session and blank clears them', async () => {
    const db = await freshDb();
    await session(db, 's1', '2026-10-20', 1);
    await sessionRepo.addSlot(db, 's1', BENCH);
    await sessionRepo.setSlotNote(db, 's1', BENCH, '  seat on 4 ');
    expect((await sessionRepo.listSlots(db, 's1'))[0].note).toBe('seat on 4');
    await sessionRepo.setSlotNote(db, 's1', BENCH, ' ');
    expect((await sessionRepo.listSlots(db, 's1'))[0].note).toBeNull();
  });

  it('deleting a session takes its slots with it', async () => {
    const db = await freshDb();
    await session(db, 's1', '2026-10-20', 1);
    await sessionRepo.addSlot(db, 's1', BENCH);
    await workoutRepo.deleteSession(db, 's1');
    expect(await sessionRepo.listSlots(db, 's1')).toHaveLength(0);
  });
});

describe('previous sets', () => {
  it('reads the most recent EARLIER session, with drop segments, and ignores later ones', async () => {
    const db = await freshDb();
    await session(db, 'old', '2026-10-01', 100);
    await session(db, 'mid', '2026-10-08', 200);
    await session(db, 'now', '2026-10-15', 300);
    await session(db, 'later', '2026-10-22', 400);
    await addSet(db, 'old', BENCH, 0, 50, 10);
    const dropSet = await addSet(db, 'mid', BENCH, 0, 100, 8, { type: 'drop' });
    await workoutRepo.addSetSegment(db, { id: 'g1', workout_set_id: dropSet.id, segment_index: 1, weight_kg: 80, reps: 6 });
    await addSet(db, 'later', BENCH, 0, 200, 1);

    const prev = shapePreviousSets(await sessionRepo.getPreviousSets(db, BENCH, 'now', 300));
    expect(prev).toHaveLength(1);
    expect(prev[0]).toMatchObject({ kind: 'drop', weightKg: 100, reps: 8, segments: [{ weightKg: 80, reps: 6 }] });
    expect(previousForRow(prev, 'normal', 0)?.weightKg).toBe(100);
    expect(await sessionRepo.getPreviousSets(db, ROW, 'now', 300)).toEqual([]);
  });
});

describe('repeat workout', () => {
  it('copies title and exercises in order with NO sets, and previous becomes the source session', async () => {
    const db = await freshDb();
    await session(db, 'src', '2026-10-01', 100, 'Push');
    await addSet(db, 'src', SQUAT, 0, 100, 5, { at: 10 });
    await addSet(db, 'src', BENCH, 0, 60, 8, { at: 20 });
    const copy = await sessionRepo.repeatSession(db, 'src', '2026-10-08', 500);
    expect(copy.name).toBe('Push');
    expect((await sessionRepo.listSlots(db, copy.id)).map((s) => s.exercise_id)).toEqual([SQUAT, BENCH]);
    expect(await workoutRepo.getSetsForSession(db, copy.id)).toHaveLength(0);
    const view = await actions.loadSessionView(db, copy.id);
    expect(view?.slots[0].previous[0]).toMatchObject({ weightKg: 100, reps: 5 });
    expect(view?.slots[0].sets).toHaveLength(0);
  });
});

describe('empty sessions', () => {
  it('startOrReuseSession reuses an untouched session instead of piling up empties', async () => {
    const db = await freshDb();
    const a = await actions.startOrReuseSession(db, '2026-10-20', 1);
    const b = await actions.startOrReuseSession(db, '2026-10-20', 2);
    expect(b.id).toBe(a.id);
    await sessionRepo.addSlot(db, a.id, BENCH);
    const c = await actions.startOrReuseSession(db, '2026-10-20', 3);
    expect(c.id).not.toBe(a.id);
  });
  it('a titled empty session is not "untouched" and an old empty one can be deleted by the owner', async () => {
    const db = await freshDb();
    await session(db, 'e', '2026-10-20', 1, '7/10');
    expect(await sessionRepo.findUntouchedSession(db, '2026-10-20')).toBeNull();
    expect(await sessionRepo.countSetsInSession(db, 'e')).toBe(0);
    await workoutRepo.deleteSession(db, 'e');
    expect(await workoutRepo.getSession(db, 'e')).toBeNull();
  });
});

describe('performances, records and PRs from SQL', () => {
  it('includes drop segments, flags warm-ups, and detects a PR against earlier sessions', async () => {
    const db = await freshDb();
    await session(db, 'a', '2026-10-01', 100);
    await session(db, 'b', '2026-10-08', 200);
    await addSet(db, 'a', BENCH, 0, 100, 5);
    await addSet(db, 'b', BENCH, 0, 140, 3, { warm: true });
    const top = await addSet(db, 'b', BENCH, 1, 100, 6, { type: 'drop' });
    await workoutRepo.addSetSegment(db, { id: 'g', workout_set_id: top.id, segment_index: 1, weight_kg: 80, reps: 10 });

    const perfs = await sessionRepo.getExercisePerformances(db, BENCH);
    expect(perfs).toHaveLength(4);
    expect(perfs.filter((p) => p.isWarmup)).toHaveLength(1);
    expect(computeExerciseRecords(perfs).heaviest?.weightKg).toBe(100);
    const kinds = detectSessionPRs(perfs, 'b').map((p) => p.kind);
    expect(kinds).toContain('reps');
    expect(kinds).not.toContain('weight');
  });

  it('logSegment appends numbered segments and rejects a repless drop', async () => {
    const db = await freshDb();
    await session(db, 'a', '2026-10-01', 100);
    const s = await actions.logSet(db, { sessionId: 'a', exerciseId: BENCH, weightKg: 100, reps: 5, setType: 'drop' });
    const g1 = await actions.logSegment(db, s.id, 80, 6);
    const g2 = await actions.logSegment(db, s.id, 60, 8);
    expect([g1.segment_index, g2.segment_index]).toEqual([1, 2]);
    await expect(actions.logSegment(db, s.id, 40, 0)).rejects.toThrow();
  });

  it('changeSetKind writes the right columns and failure round-trips', async () => {
    const db = await freshDb();
    await session(db, 'a', '2026-10-01', 100);
    const s = await actions.logSet(db, { sessionId: 'a', exerciseId: BENCH, weightKg: 100, reps: 5 });
    await actions.changeSetKind(db, s.id, 'failure');
    expect(await workoutRepo.getSet(db, s.id)).toMatchObject({ is_warmup: 0, set_type: 'failure' });
    await actions.changeSetKind(db, s.id, 'warmup');
    expect(await workoutRepo.getSet(db, s.id)).toMatchObject({ is_warmup: 1, set_type: 'straight' });
  });
});

describe('custom exercises: edit, hide, delete', () => {
  it('unused custom exercise: edit then delete', async () => {
    const db = await freshDb();
    await exerciseRepo.addCustomExercise(db, { id: 'x', name: 'Sled Push' });
    const edited = await exerciseRepo.updateCustomExercise(db, 'x', { name: 'Sled Drag', category: 'legs', equipment: 'machine' });
    expect(edited).toMatchObject({ name: 'Sled Drag', category: 'legs', equipment: 'machine', is_archived: 0 });
    expect(decideExerciseRemoval(true, await exerciseRepo.countExerciseUsage(db, 'x')).action).toBe('delete');
    await exerciseRepo.deleteCustomExercise(db, 'x');
    expect(await exerciseRepo.getExercise(db, 'x')).toBeNull();
  });

  it('an exercise with history cannot be deleted (FK would throw) but can be hidden; history survives', async () => {
    const db = await freshDb();
    await exerciseRepo.addCustomExercise(db, { id: 'x', name: 'Sled Push' });
    await session(db, 'a', '2026-10-01', 100);
    await addSet(db, 'a', 'x', 0, 100, 10);
    const usage = await exerciseRepo.countExerciseUsage(db, 'x');
    expect(usage.sets).toBe(1);
    expect(decideExerciseRemoval(true, usage).action).toBe('hide');
    await expect(exerciseRepo.deleteCustomExercise(db, 'x')).rejects.toThrow(/still referenced/);

    await exerciseRepo.setExerciseArchived(db, 'x', true);
    expect((await exerciseRepo.searchExercises(db, 'Sled')).map((e) => e.id)).not.toContain('x');
    expect((await exerciseRepo.listArchivedExercises(db)).map((e) => e.id)).toEqual(['x']);
    expect((await exerciseRepo.listExercises(db)).map((e) => e.id)).toContain('x'); // history screens can still name it
    expect(await workoutRepo.getSetsForExercise(db, 'x')).toHaveLength(1);

    await exerciseRepo.setExerciseArchived(db, 'x', false);
    expect((await exerciseRepo.searchExercises(db, 'Sled')).map((e) => e.id)).toContain('x');
  });

  it('an exercise sitting in a session with no sets yet also counts as used', async () => {
    const db = await freshDb();
    await exerciseRepo.addCustomExercise(db, { id: 'x', name: 'Sled Push' });
    await session(db, 'a', '2026-10-01', 100);
    await sessionRepo.addSlot(db, 'a', 'x');
    expect((await exerciseRepo.countExerciseUsage(db, 'x')).sessionSlots).toBe(1);
    await expect(exerciseRepo.deleteCustomExercise(db, 'x')).rejects.toThrow();
  });

  it('built-in exercises can be neither edited nor hidden', async () => {
    const db = await freshDb();
    await expect(exerciseRepo.updateCustomExercise(db, BENCH, { name: 'x', category: null, equipment: null })).rejects.toThrow();
    await expect(exerciseRepo.setExerciseArchived(db, BENCH, true)).rejects.toThrow();
  });

  it('duplicate-name check ignores the exercise being edited and hidden ones are not considered', async () => {
    const db = await freshDb();
    await exerciseRepo.addCustomExercise(db, { id: 'x', name: 'Sled Push' });
    expect(await exerciseRepo.listVisibleExerciseNames(db, 'x')).not.toContain('Sled Push');
    expect(await exerciseRepo.listVisibleExerciseNames(db)).toContain('Sled Push');
  });
});

describe('week read model', () => {
  it('joins muscle group and counts segments', async () => {
    const db = await freshDb();
    await session(db, 'a', '2026-10-20', 100);
    const s = await addSet(db, 'a', BENCH, 0, 100, 5, { type: 'drop' });
    await workoutRepo.addSetSegment(db, { id: 'g', workout_set_id: s.id, segment_index: 1, weight_kg: 80, reps: 6 });
    const rows = await sessionRepo.getWeekSets(db, '2026-10-19');
    expect(rows).toEqual([{ sessionId: 'a', date: '2026-10-20', category: 'chest', isWarmup: false, segmentCount: 1 }]);
    const cats = await sessionRepo.getSetsByCategoryForSessions(db, ['a']);
    expect(cats).toEqual({ a: { chest: 1 } });
  });
});
