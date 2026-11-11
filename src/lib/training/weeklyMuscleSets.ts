// ═══════════════════════════════════════════════════════════════════════
// weeklyMuscleSets — working sets per muscle group for each of the last N
// weeks (Monday-start), oldest first. Same counting rules as weekSummary:
// warm-ups excluded, a drop segment counts as one more set of its parent's
// group. A week with no training is a row of zeros, shown as a quiet cell —
// a missed week is neutral data.
// ═══════════════════════════════════════════════════════════════════════

import type { ExerciseCategory } from '../../db/types';
import { addDaysISO } from '../../engine/date';
import { weekStartISO, type WeekSet } from './weekSummary';

export const MUSCLE_ORDER: ExerciseCategory[] = ['chest', 'back', 'shoulders', 'arms', 'legs', 'core'];

export type WeeklyMuscleRow = {
  /** ISO Monday of the week. */
  weekStart: string;
  byCategory: Record<ExerciseCategory, number>;
  /** Every working set that week, including ones with no muscle group. */
  total: number;
};

export type WeeklyMuscleGrid = {
  weeks: WeeklyMuscleRow[];
  /** Largest single cell, for scaling intensity. At least 1. */
  max: number;
};

function emptyCounts(): Record<ExerciseCategory, number> {
  return { chest: 0, back: 0, shoulders: 0, arms: 0, legs: 0, core: 0 };
}

/** The earliest date `computeWeeklyMuscleSets` can read, for the query's lower bound. */
export function weeklyWindowStart(todayISO: string, weekCount = 8): string {
  return addDaysISO(weekStartISO(todayISO), -7 * (weekCount - 1));
}

export function computeWeeklyMuscleSets(sets: WeekSet[], todayISO: string, weekCount = 8): WeeklyMuscleGrid {
  const thisWeek = weekStartISO(todayISO);
  const starts: string[] = [];
  for (let i = weekCount - 1; i >= 0; i--) starts.push(addDaysISO(thisWeek, -7 * i));
  const rows = new Map<string, WeeklyMuscleRow>(starts.map((w) => [w, { weekStart: w, byCategory: emptyCounts(), total: 0 }]));
  for (const s of sets) {
    if (s.isWarmup || s.date > todayISO) continue;
    const row = rows.get(weekStartISO(s.date));
    if (!row) continue;
    const n = 1 + s.segmentCount;
    row.total += n;
    if (s.category) row.byCategory[s.category] += n;
  }
  const weeks = starts.map((w) => rows.get(w)!);
  let max = 1;
  for (const w of weeks) for (const c of MUSCLE_ORDER) if (w.byCategory[c] > max) max = w.byCategory[c];
  return { weeks, max };
}
