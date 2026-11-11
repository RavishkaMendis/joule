import { fieldsForKind, kindBadge, kindOfSet, nextKind } from '../setKind';
import { previousForRow, seedDraftsFromPrevious, shapePreviousSets } from '../previousSets';
import { computeExerciseRecords, detectSessionPRs, type Performance } from '../records';
import { dropPlaceholder, parseNum, previousLabel, resolveDraftNumbers } from '../draftRows';
import { buildRows, type DraftRow } from '../sessionRows';
import { defaultSessionTitle, formatSessionDate, sessionDisplayTitle } from '../sessionTitle';
import { decideExerciseRemoval, validateExerciseName } from '../exerciseRules';
import { computeWeekSummary, weekStartISO } from '../weekSummary';
import { durationMinutes, finishDecision, formatDuration, prLabel } from '../finishSummary';
import { computeVolume } from '../volume';
import type { WorkoutSetRow, WorkoutSetSegmentRow } from '../../../db/types';

describe('setKind', () => {
  it('cycles normal -> warm-up -> drop -> failure -> normal', () => {
    expect(nextKind('normal')).toBe('warmup');
    expect(nextKind('warmup')).toBe('drop');
    expect(nextKind('drop')).toBe('failure');
    expect(nextKind('failure')).toBe('normal');
  });
  it('round-trips through the columns', () => {
    for (const k of ['normal', 'warmup', 'drop', 'failure'] as const) {
      expect(kindOfSet(fieldsForKind(k))).toBe(k);
    }
  });
  it('a warm-up flag wins over set_type, and older myo-rep/partials read as normal', () => {
    expect(kindOfSet({ is_warmup: 1, set_type: 'drop' })).toBe('warmup');
    expect(kindOfSet({ is_warmup: 0, set_type: 'myo_rep' })).toBe('normal');
  });
  it('warm-ups do not consume a set number', () => {
    expect(kindBadge('warmup', 0)).toBe('W');
    expect(kindBadge('normal', 1)).toBe('1');
  });
});

const prevRows = [
  { weight_kg: 40, reps: 10, is_warmup: 1, set_type: 'straight', set_index: 0, logged_at: 1 },
  { weight_kg: 100, reps: 8, is_warmup: 0, set_type: 'drop', set_index: 1, logged_at: 2, segments: [{ weight_kg: 80, reps: 6, segment_index: 1 }] },
  { weight_kg: 100, reps: 7, is_warmup: 0, set_type: 'straight', set_index: 2, logged_at: 3 },
];

describe('previous sets', () => {
  const prev = shapePreviousSets(prevRows);
  it('matches by class and ordinal, so skipping a warm-up does not shift working sets', () => {
    expect(previousForRow(prev, 'normal', 0)?.weightKg).toBe(100);
    expect(previousForRow(prev, 'normal', 1)?.reps).toBe(7);
    expect(previousForRow(prev, 'warmup', 0)?.weightKg).toBe(40);
    expect(previousForRow(prev, 'normal', 2)).toBeNull();
    expect(previousForRow(prev, 'failure', 0)?.reps).toBe(8); // failure shares the working class
  });
  it('labels drops and bodyweight', () => {
    expect(previousLabel(prev[1])).toBe('100 × 8 +1');
    expect(previousLabel({ kind: 'normal', weightKg: 0, reps: 12, segments: [] })).toBe('BW × 12');
    expect(previousLabel(null)).toBeNull();
  });
  it('seeds placeholder rows from last time, or one empty row when there is none', () => {
    const seeds = seedDraftsFromPrevious(prev);
    expect(seeds).toHaveLength(3);
    expect(seeds[0]).toEqual({ kind: 'warmup', placeholderKg: 40, placeholderReps: 10 });
    expect(seedDraftsFromPrevious([])).toEqual([{ kind: 'normal', placeholderKg: null, placeholderReps: null }]);
  });
});

describe('draft numbers', () => {
  it('typed text wins, placeholders fill blanks', () => {
    expect(resolveDraftNumbers({ kgText: '82,5', repsText: '', placeholderKg: 80, placeholderReps: 8 })).toEqual({ weightKg: 82.5, reps: 8 });
    expect(resolveDraftNumbers({ kgText: '', repsText: '', placeholderKg: 80, placeholderReps: 8 })).toEqual({ weightKg: 80, reps: 8 });
  });
  it('refuses a set with no reps; blank weight with reps is bodyweight', () => {
    expect(resolveDraftNumbers({ kgText: '80', repsText: '', placeholderKg: null, placeholderReps: null })).toBeNull();
    expect(resolveDraftNumbers({ kgText: '', repsText: '12', placeholderKg: null, placeholderReps: null })).toEqual({ weightKg: 0, reps: 12 });
    expect(resolveDraftNumbers({ kgText: '80', repsText: '0', placeholderKg: null, placeholderReps: null })).toBeNull();
    expect(resolveDraftNumbers({ kgText: '80', repsText: '7.5', placeholderKg: null, placeholderReps: null })).toBeNull();
  });
  it('blank text is never an implicit 0', () => {
    expect(parseNum('  ')).toBeNull();
    expect(parseNum('abc')).toBeNull();
  });
  it('drop placeholder never guesses reps', () => {
    expect(dropPlaceholder(100, null)).toEqual({ kg: 80, reps: null });
    expect(dropPlaceholder(100, { weightKg: 70, reps: 9 })).toEqual({ kg: 70, reps: 9 });
    expect(dropPlaceholder(0, null)).toEqual({ kg: null, reps: null });
  });
});

function perf(sessionId: string, t: number, w: number, r: number, warm = false): Performance {
  return { sessionId, date: `2026-01-${String(t).padStart(2, '0')}`, sessionStartedAt: t, weightKg: w, reps: r, isWarmup: warm };
}

describe('records and PR detection', () => {
  it('excludes warm-ups from every record', () => {
    const rec = computeExerciseRecords([perf('a', 1, 200, 5, true), perf('a', 1, 100, 5)]);
    expect(rec.heaviest?.weightKg).toBe(100);
    expect(rec.bestSessionVolume?.value).toBe(500);
    expect(rec.repsAtWeight.map((r) => r.weightKg)).toEqual([100]);
    expect(rec.bestE1rm?.weightKg).toBe(100);
  });

  it('records: heaviest ties go to more reps; reps per weight; low-confidence e1RM ignored', () => {
    const rec = computeExerciseRecords([perf('a', 1, 100, 3), perf('a', 1, 100, 5), perf('a', 1, 40, 25)]);
    expect(rec.heaviest).toMatchObject({ weightKg: 100, reps: 5 });
    expect(rec.repsAtWeight.find((r) => r.weightKg === 40)?.reps).toBe(25);
    expect(rec.bestE1rm?.weightKg).toBe(100); // 40x25 would be ~73 anyway, but is excluded as low confidence
  });

  it('no PR the first time an exercise is ever logged', () => {
    expect(detectSessionPRs([perf('a', 1, 100, 5)], 'a')).toEqual([]);
  });

  it('detects weight, reps-at-weight, e1RM and volume PRs against earlier sessions only', () => {
    const history = [perf('a', 1, 100, 5), perf('a', 1, 100, 5), perf('b', 2, 105, 5), perf('b', 2, 100, 7)];
    const prs = detectSessionPRs(history, 'b');
    const kinds = prs.map((p) => p.kind).sort();
    expect(kinds).toEqual(['e1rm', 'reps', 'volume', 'weight']);
    expect(prs.find((p) => p.kind === 'weight')).toMatchObject({ value: 105, previous: 100 });
    expect(prs.find((p) => p.kind === 'reps')).toMatchObject({ weightKg: 100, value: 7, previous: 5 });
  });

  it('a session is compared with what existed then, not with the future', () => {
    const history = [perf('a', 1, 100, 5), perf('b', 2, 120, 5)];
    expect(detectSessionPRs(history, 'a')).toEqual([]);
    expect(detectSessionPRs(history, 'b').map((p) => p.kind)).toContain('weight');
  });

  it('a warm-up heavier than any working set is never a PR', () => {
    const history = [perf('a', 1, 100, 5), perf('b', 2, 150, 3, true), perf('b', 2, 90, 5)];
    expect(detectSessionPRs(history, 'b')).toEqual([]);
  });

  it('a new weight with no earlier performance is not a reps record', () => {
    const history = [perf('a', 1, 100, 5), perf('b', 2, 60, 20)];
    expect(detectSessionPRs(history, 'b').some((p) => p.kind === 'reps')).toBe(false);
  });

  it('drop segments count as lifts: reps record from a drop, but never the heaviest', () => {
    const history = [perf('a', 1, 80, 8), perf('b', 2, 100, 5), perf('b', 2, 80, 12)]; // 80x12 is a drop segment of the 100 set
    const prs = detectSessionPRs(history, 'b');
    expect(prs.find((p) => p.kind === 'reps')).toMatchObject({ weightKg: 80, value: 12 });
    expect(prs.find((p) => p.kind === 'volume')?.value).toBe(100 * 5 + 80 * 12);
  });

  it('bodyweight work: reps record without a weight record', () => {
    const history = [perf('a', 1, 0, 10), perf('b', 2, 0, 12)];
    const prs = detectSessionPRs(history, 'b');
    expect(prs.map((p) => p.kind)).toEqual(['reps']);
  });

  it('PR labels are plain', () => {
    expect(prLabel({ kind: 'weight', value: 105, previous: 100 })).toBe('Heaviest weight · 105 kg');
    expect(prLabel({ kind: 'reps', weightKg: 100, value: 7, previous: 5 })).toBe('Most reps at 100 kg · 7');
  });
});

describe('volume with kinds', () => {
  it('counts failure and drop (with segments) but not warm-ups', () => {
    expect(
      computeVolume([
        { weight_kg: 100, reps: 5, is_warmup: 0 },
        { weight_kg: 100, reps: 4, is_warmup: 0, segments: [{ weight_kg: 80, reps: 6 }] },
        { weight_kg: 60, reps: 10, is_warmup: 1 },
      ])
    ).toBe(500 + 400 + 480);
  });
});

function setRow(id: string, w: number, r: number, over: Partial<WorkoutSetRow> = {}): WorkoutSetRow {
  return { id, session_id: 's', exercise_id: 'e', set_index: 0, weight_kg: w, reps: r, rpe: null, is_warmup: 0, logged_at: 1, set_type: 'straight', ...over };
}
const seg = (id: string, parent: string, i: number, w: number, r: number): WorkoutSetSegmentRow => ({ id, workout_set_id: parent, segment_index: i, weight_kg: w, reps: r });

describe('buildRows', () => {
  const previous = shapePreviousSets(prevRows);
  it('numbers working sets from 1, warm-ups are W, previous matches by class', () => {
    const rows = buildRows([{ row: setRow('w', 40, 10, { is_warmup: 1 }), segments: [] }, { row: setRow('a', 100, 8), segments: [] }], previous, []);
    expect(rows.map((r) => (r.type === 'set' ? r.badge : r.type))).toEqual(['W', '1']);
    expect((rows[1] as { previousText: string }).previousText).toBe('100 × 8 +1');
  });
  it('drafts follow logged sets, are not completed, and carry placeholders', () => {
    const d: DraftRow = { key: 'k', kind: 'normal', kgText: '', repsText: '', placeholderKg: 100, placeholderReps: 7 };
    const rows = buildRows([{ row: setRow('a', 100, 8), segments: [] }], previous, [d]);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ type: 'set', completed: false, badge: '2', previousText: '100 × 7' });
  });
  it('a drop set shows its segments then an add-drop affordance; a pending draft replaces it', () => {
    const logged = [{ row: setRow('a', 100, 8, { set_type: 'drop' }), segments: [seg('g1', 'a', 1, 80, 6)] }];
    const rows = buildRows(logged, previous, []);
    expect(rows.map((r) => r.type)).toEqual(['set', 'segment', 'addDrop']);
    expect(rows[2]).toMatchObject({ type: 'addDrop', weightAboveKg: 80 });
    const pending: DraftRow = { key: 'p', kind: 'drop', kgText: '', repsText: '', placeholderKg: 65, placeholderReps: null, parentSetId: 'a' };
    expect(buildRows(logged, previous, [pending]).map((r) => r.type)).toEqual(['set', 'segment', 'segment']);
  });
});

describe('titles and dates', () => {
  it('formats readable dates', () => {
    expect(formatSessionDate('2026-10-22')).toBe('Thu 22 Oct');
    expect(formatSessionDate('garbage')).toBe('garbage');
  });
  it('keeps the owner title, derives otherwise', () => {
    expect(sessionDisplayTitle('7/10', { chest: 9 }, 0)).toBe('7/10');
    expect(sessionDisplayTitle('  ', { chest: 9, arms: 6 }, 0)).toBe('Chest & Arms');
    expect(defaultSessionTitle({ chest: 4, back: 4, legs: 4 }, 0)).toBe('Full body');
    expect(defaultSessionTitle({}, new Date(2026, 0, 1, 18).getTime())).toBe('Evening workout');
  });
});

describe('exercise rules', () => {
  const none = { sets: 0, programSlots: 0, sessionSlots: 0 };
  it('delete when unused, hide when it has history, nothing for built-ins', () => {
    expect(decideExerciseRemoval(true, none).action).toBe('delete');
    const hide = decideExerciseRemoval(true, { sets: 3, programSlots: 0, sessionSlots: 1 });
    expect(hide.action).toBe('hide');
    expect(hide.action === 'hide' && hide.reason).toContain('3 logged sets');
    expect(decideExerciseRemoval(false, none).action).toBe('none');
    expect(decideExerciseRemoval(true, { sets: 0, programSlots: 0, sessionSlots: 1 }).action).toBe('hide');
  });
  it('validates names', () => {
    expect(validateExerciseName('  ', []).ok).toBe(false);
    expect(validateExerciseName('bench press', ['Bench Press']).ok).toBe(false);
    expect(validateExerciseName('  Cable   Fly ', [])).toEqual({ ok: true, name: 'Cable Fly' });
  });
});

describe('week summary and finish', () => {
  it('weeks start on Monday', () => {
    expect(weekStartISO('2026-10-22')).toBe('2026-10-19');
    expect(weekStartISO('2026-10-18')).toBe('2026-10-12');
  });
  it('counts working sets by muscle, drop segments included, warm-ups excluded, old weeks out', () => {
    const w = computeWeekSummary(
      [
        { sessionId: 'a', date: '2026-10-20', category: 'chest', isWarmup: false, segmentCount: 2 },
        { sessionId: 'a', date: '2026-10-20', category: 'chest', isWarmup: true, segmentCount: 0 },
        { sessionId: 'b', date: '2026-10-21', category: 'back', isWarmup: false, segmentCount: 0 },
        { sessionId: 'c', date: '2026-10-10', category: 'legs', isWarmup: false, segmentCount: 0 },
      ],
      '2026-10-22'
    );
    expect(w.sessions).toBe(2);
    expect(w.setsByCategory).toEqual([
      { category: 'chest', sets: 3 },
      { category: 'back', sets: 1 },
    ]);
  });
  it('finishing with nothing completed discards; duration is never negative', () => {
    expect(finishDecision(0)).toBe('discard');
    expect(finishDecision(1)).toBe('summarise');
    expect(durationMinutes(10_000, 0)).toBe(0);
    expect(formatDuration(75)).toBe('1 h 15 min');
  });
});
