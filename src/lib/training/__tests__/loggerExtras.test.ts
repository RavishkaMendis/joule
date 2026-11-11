import { canLinkWithNext, linkWithNext, nextGroupId, normalizeSupersetGroups, supersetLayout, unlinkSlot } from '../supersets';
import { columnsFor, duplicateName, formatPerformance, formatSeconds, parseExerciseType, parseSecondaryMuscles, serializeSecondaryMuscles } from '../exerciseType';
import { combineDateAndTime, formatClock, initialDuration, minutesOfDay, relativeDayLabel, shiftClock, shiftDuration, storedDurationMinutes } from '../sessionTime';
import { hasTypedText, parseDrafts, sanitizeDrafts, serializeDrafts, type DraftMap } from '../draftPersistence';
import { computeWeeklyMuscleSets, weeklyWindowStart } from '../weeklyMuscleSets';
import { buildMonthGrid, shiftMonth } from '../trainingCalendar';
import { computeRepRecords, type Performance } from '../records';
import { buildRows } from '../sessionRows';
import { decideExerciseRemoval } from '../exerciseRules';
import type { WeekSet } from '../weekSummary';

describe('supersets', () => {
  it('a run of one is not a superset, and a repeated number after a gap is a different superset', () => {
    expect(normalizeSupersetGroups([1, null, 2])).toEqual([null, null, null]);
    expect(normalizeSupersetGroups([1, 1, null, 1, 1])).toEqual([1, 1, null, 2, 2]);
    expect(normalizeSupersetGroups([null, 3, 3, 3])).toEqual([null, 3, 3, 3]);
  });
  it('links with the next slot, joins an existing group and merges two', () => {
    expect(linkWithNext([null, null, null], 0)).toEqual([1, 1, null]);
    expect(linkWithNext([1, 1, null], 1)).toEqual([1, 1, 1]); // joins the existing group
    expect(linkWithNext([1, 1, 1], 1)).toEqual([1, 1, 1]);
    expect(linkWithNext([1, 1, null], 2)).toEqual([1, 1, null]); // last slot: no-op
    expect(linkWithNext([1, 1, 2, 2], 1)).toEqual([1, 1, 1, 1]);
    expect(linkWithNext([null, 4, 4], 0)).toEqual([4, 4, 4]);
  });
  it('unlinking the end of a pair dissolves it; unlinking the middle of three splits into singles', () => {
    expect(unlinkSlot([1, 1, null], 0)).toEqual([null, null, null]);
    expect(unlinkSlot([1, 1, 1], 1)).toEqual([null, null, null]);
    expect(unlinkSlot([1, 1, 1, 1], 3)).toEqual([1, 1, 1, null]);
  });
  it('lays groups out with letters and A1/A2 labels', () => {
    const l = supersetLayout([null, 5, 5, 5, null, 9, 9]);
    expect(l.map((x) => x.role)).toEqual(['none', 'first', 'middle', 'last', 'none', 'first', 'last']);
    expect(l.map((x) => x.label)).toEqual([null, 'A1', 'A2', 'A3', null, 'B1', 'B2']);
  });
  it('knows when linking is possible', () => {
    expect(canLinkWithNext([null, null], 0)).toBe(true);
    expect(canLinkWithNext([null, null], 1)).toBe(false);
    expect(canLinkWithNext([2, 2], 0)).toBe(false);
    expect(nextGroupId([null, 3, null])).toBe(4);
  });
});

describe('exercise types', () => {
  it('falls back to weight & reps for anything unknown', () => {
    expect(parseExerciseType('duration')).toBe('duration');
    expect(parseExerciseType('nonsense')).toBe('weight_reps');
    expect(parseExerciseType(null)).toBe('weight_reps');
  });
  it('shapes the columns', () => {
    expect(columnsFor('weight_reps')).toEqual({ showWeight: true, weightLabel: 'KG', repsLabel: 'REPS' });
    expect(columnsFor('bodyweight_reps').showWeight).toBe(false);
    expect(columnsFor('weighted_bodyweight').weightLabel).toBe('+KG');
    expect(columnsFor('duration').repsLabel).toBe('SEC');
  });
  it('formats a performance per type', () => {
    expect(formatPerformance('weight_reps', 100, 8)).toBe('100 × 8');
    expect(formatPerformance('weight_reps', 0, 12)).toBe('BW × 12');
    expect(formatPerformance('bodyweight_reps', 0, 15)).toBe('15 reps');
    expect(formatPerformance('weighted_bodyweight', 10, 8)).toBe('+10 × 8');
    expect(formatPerformance('weighted_bodyweight', 0, 8)).toBe('BW × 8');
    expect(formatPerformance('duration', 0, 45)).toBe('45 s');
    expect(formatSeconds(90)).toBe('1:30');
    expect(formatSeconds(600)).toBe('10:00');
  });
  it('previous labels follow the type', () => {
    const rows = buildRows([], [{ kind: 'normal', weightKg: 0, reps: 40, segments: [] }], [{ key: 'a', kind: 'normal', kgText: '', repsText: '', placeholderKg: 0, placeholderReps: 40 }], 'duration');
    expect(rows[0].type === 'set' && rows[0].previousText).toBe('40 s');
  });
  it('round-trips secondary muscles and finds a free duplicate name', () => {
    expect(serializeSecondaryMuscles(['Arms', 'arms', ' shoulders '])).toBe('arms,shoulders');
    expect(serializeSecondaryMuscles([])).toBeNull();
    expect(parseSecondaryMuscles('arms, Shoulders')).toEqual(['arms', 'shoulders']);
    expect(parseSecondaryMuscles(null)).toEqual([]);
    expect(duplicateName('Bench Press', ['Bench Press'])).toBe('Bench Press (copy)');
    expect(duplicateName('Bench Press', ['Bench Press', 'bench press (copy)'])).toBe('Bench Press (copy 2)');
  });
  it('a saved routine counts as use, so a custom exercise in one is hidden, not deleted', () => {
    expect(decideExerciseRemoval(true, { sets: 0, programSlots: 0, sessionSlots: 0, routineSlots: 2 }).action).toBe('hide');
    expect(decideExerciseRemoval(true, { sets: 0, programSlots: 0, sessionSlots: 0 }).action).toBe('delete');
  });
});

describe('session time', () => {
  it('combines a date and a clock time and reads it back', () => {
    const t = combineDateAndTime('2026-11-03', 18 * 60 + 30);
    expect(minutesOfDay(t)).toBe(18 * 60 + 30);
    expect(new Date(t).getDate()).toBe(3);
    expect(formatClock(18 * 60 + 5)).toBe('18:05');
    expect(shiftClock(10, -60)).toBe(0);
    expect(shiftClock(1430, 60)).toBe(1439);
  });
  it('a duration never goes below the minimum and starts from 60 when unset', () => {
    expect(shiftDuration(null, 5)).toBe(65);
    expect(shiftDuration(10, -15)).toBe(1);
    expect(shiftDuration(1430, 60)).toBe(1440);
  });
  it('stored duration is end minus start, or null', () => {
    expect(storedDurationMinutes(0, 45 * 60000)).toBe(45);
    expect(storedDurationMinutes(1000, null)).toBeNull();
    expect(storedDurationMinutes(1000, 1000)).toBeNull();
  });
  it('the initial duration prefers what was stored, then a live finish, and never invents one for a past workout', () => {
    const start = combineDateAndTime('2026-11-03', 600);
    expect(initialDuration({ startedAt: start, endedAtStored: start + 50 * 60000, finishTapAt: start + 99 * 60000 })).toBe(50);
    expect(initialDuration({ startedAt: start, endedAtStored: null, finishTapAt: start + 62 * 60000 })).toBe(62);
    expect(initialDuration({ startedAt: start, endedAtStored: null, finishTapAt: start + 5 * 86400000, lastLoggedAt: start + 6 * 86400000 })).toBeNull();
    expect(initialDuration({ startedAt: start, endedAtStored: null, lastLoggedAt: start + 40 * 60000 })).toBe(40);
  });
  it('labels today and yesterday', () => {
    const f = (d: string) => `fmt:${d}`;
    expect(relativeDayLabel('2026-11-11', '2026-11-11', f)).toBe('Today');
    expect(relativeDayLabel('2026-11-10', '2026-11-11', f)).toBe('Yesterday');
    expect(relativeDayLabel('2026-11-01', '2026-11-11', f)).toBe('fmt:2026-11-01');
    expect(relativeDayLabel('2026-12-31', '2027-01-01', f)).toBe('Yesterday');
  });
});

describe('draft persistence', () => {
  const row = { key: 'k1', kind: 'normal' as const, kgText: '80', repsText: '', placeholderKg: 75, placeholderReps: 8 };
  it('stores nothing until something has been typed', () => {
    expect(serializeDrafts({ a: [{ ...row, kgText: '' }] })).toBeNull();
    expect(hasTypedText({ a: [row] })).toBe(true);
  });
  it('round-trips, including drop-segment drafts', () => {
    const map: DraftMap = { a: [row, { ...row, key: 'k2', kind: 'drop', parentSetId: 'set1' }], b: [] };
    expect(parseDrafts(serializeDrafts(map))).toEqual(map);
  });
  it('degrades to no drafts on junk and skips malformed rows', () => {
    expect(parseDrafts(null)).toEqual({});
    expect(parseDrafts('{not json')).toEqual({});
    expect(parseDrafts('[1,2]')).toEqual({});
    expect(parseDrafts(JSON.stringify({ a: [{ key: 1 }, row, null], b: 'x' }))).toEqual({ a: [row] });
    expect(parseDrafts(JSON.stringify({ a: [{ ...row, kind: 'weird' }] })).a[0].kind).toBe('normal');
  });
  it('drops drafts for removed exercises and for segments whose set is gone', () => {
    const map: DraftMap = { a: [row, { ...row, key: 'k2', parentSetId: 'gone' }, { ...row, key: 'k3', parentSetId: 'here' }], removed: [row] };
    const out = sanitizeDrafts(map, new Map([['a', new Set(['here'])]]));
    expect(Object.keys(out)).toEqual(['a']);
    expect(out.a.map((r) => r.key)).toEqual(['k1', 'k3']);
  });
});

describe('weekly muscle sets', () => {
  const set = (date: string, category: WeekSet['category'], extra: Partial<WeekSet> = {}): WeekSet => ({
    sessionId: date + (category ?? ''),
    date,
    category,
    isWarmup: false,
    segmentCount: 0,
    ...extra,
  });
  // 2026-11-11 is a Wednesday; its week starts Monday 2026-11-09.
  it('gives 8 Monday-start weeks, oldest first, empty weeks as zeros', () => {
    const g = computeWeeklyMuscleSets([], '2026-11-11');
    expect(g.weeks).toHaveLength(8);
    expect(g.weeks[7].weekStart).toBe('2026-11-09');
    expect(g.weeks[0].weekStart).toBe('2026-09-21');
    expect(g.weeks.every((w) => w.total === 0)).toBe(true);
    expect(g.max).toBe(1);
    expect(weeklyWindowStart('2026-11-11')).toBe('2026-09-21');
  });
  it('counts working sets and drop segments, skips warm-ups, and ignores weeks outside the window', () => {
    const g = computeWeeklyMuscleSets(
      [
        set('2026-11-10', 'chest'),
        set('2026-11-10', 'chest', { segmentCount: 2 }),
        set('2026-11-10', 'chest', { isWarmup: true }),
        set('2026-11-02', 'back'),
        set('2026-11-04', null),
        set('2026-09-01', 'legs'),
      ],
      '2026-11-11'
    );
    expect(g.weeks[7].byCategory.chest).toBe(4);
    expect(g.weeks[7].total).toBe(4);
    expect(g.weeks[6].byCategory.back).toBe(1);
    expect(g.weeks[6].total).toBe(2); // the uncategorised set still counts toward the week's total
    expect(g.weeks.reduce((a, w) => a + w.byCategory.legs, 0)).toBe(0);
    expect(g.max).toBe(4);
  });
});

describe('training calendar', () => {
  it('lays out November 2026 Monday-first and marks trained days and today', () => {
    const g = buildMonthGrid(2026, 10, new Set(['2026-11-03', '2026-11-10', '2026-10-31']), '2026-11-11');
    expect(g.title).toBe('November 2026');
    expect(g.weeks.every((w) => w.length === 7)).toBe(true);
    // 1 Nov 2026 is a Sunday: six padding cells before it.
    expect(g.weeks[0].filter((c) => c.date === null)).toHaveLength(6);
    expect(g.weeks[0][6].date).toBe('2026-11-01');
    expect(g.trainedDays).toBe(2);
    const cells = g.weeks.flat();
    expect(cells.find((c) => c.date === '2026-11-11')?.isToday).toBe(true);
    expect(cells.find((c) => c.date === '2026-11-12')?.isFuture).toBe(true);
    expect(cells.find((c) => c.date === '2026-11-03')?.trained).toBe(true);
  });
  it('shifts months across a year boundary', () => {
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
  });
});

describe('best weight at a rep count', () => {
  const perf = (sessionId: string, weightKg: number, reps: number, startedAt: number, isWarmup = false): Performance => ({
    sessionId,
    date: `2026-10-0${startedAt}`,
    sessionStartedAt: startedAt,
    weightKg,
    reps,
    isWarmup,
  });
  it('reads "at least N reps": a heavier set with more reps also answers the lower counts', () => {
    const r = computeRepRecords([perf('a', 100, 8, 1), perf('b', 120, 3, 2), perf('c', 140, 1, 3)]);
    const by = Object.fromEntries(r.map((x) => [x.reps, x]));
    expect(by[1].weightKg).toBe(140);
    expect(by[3].weightKg).toBe(120);
    expect(by[5].weightKg).toBe(100);
    expect(by[8].weightKg).toBe(100);
    expect(by[8].actualReps).toBe(8);
    expect(by[10]).toBeUndefined();
    expect(by[3].sessionId).toBe('b');
  });
  it('ignores warm-ups and bodyweight, and a tie goes to the earlier session', () => {
    const r = computeRepRecords([perf('a', 200, 5, 1, true), perf('b', 100, 5, 3), perf('c', 100, 5, 2), perf('d', 0, 20, 4)]);
    expect(r.find((x) => x.reps === 5)?.sessionId).toBe('c');
    expect(r.find((x) => x.reps === 5)?.weightKg).toBe(100);
    expect(r.find((x) => x.reps === 10)).toBeUndefined();
  });
  it('is empty when nothing weighted was lifted', () => {
    expect(computeRepRecords([])).toEqual([]);
    expect(computeRepRecords([perf('a', 0, 12, 1)])).toEqual([]);
  });
});
