// ═══════════════════════════════════════════════════════════════════════
// TRENDS CHART MATH — pure helpers extracted from useTrendsData.ts.
//
// Deliberately imports nothing that transitively pulls in
// expo-sqlite/react-native (useTrendsData.ts itself imports ../lib/db,
// which imports expo-sqlite, which isn't resolvable under this Jest
// config — see task brief: "RN components don't render under this Jest
// config without extra setup"). Splitting the pure day-offset math out
// here is what makes it plain-Node-testable at all.
// ═══════════════════════════════════════════════════════════════════════

import { buildDailyAxis, dayOffset } from '../engine/date';

/** Cap on how many TDEE re-evaluations useTrendsData runs for the historical TDEE line. */
export const MAX_TDEE_CHART_POINTS = 20;

/** Evenly-spaced day indices (0-based offsets from the window start) to re-evaluate the TDEE history at, capped at maxPoints. */
export function pickChartDayOffsets(totalDays: number, maxPoints: number): number[] {
  if (totalDays < 0) return [];
  if (totalDays <= maxPoints) return Array.from({ length: totalDays + 1 }, (_, i) => i);
  const offsets: number[] = [];
  for (let i = 0; i <= maxPoints; i++) {
    offsets.push(Math.round((i * totalDays) / maxPoints));
  }
  return Array.from(new Set(offsets));
}

/** How far back the daily-burn history is sampled finely, and how often. */
const RECENT_CUTOFF_DAYS = 84;
const RECENT_CUTOFF_STEP = 4;
const OLDER_CUTOFF_POINTS = 8;

/**
 * Days at which to evaluate the daily-burn history, from the first weigh-in to
 * today. The grid is fixed to the CALENDAR, not to today, so that (1) yesterday's
 * points are still valid (and cached) tomorrow and (2) the recent 12 weeks read
 * the same whichever chart range is chosen. Older history is sampled sparsely.
 * Always includes the first day and today.
 */
export function pickCutoffDates(firstDate: string, today: string): string[] {
  const total = dayOffset(firstDate, today);
  if (total < 0) return [];
  if (total <= MAX_TDEE_CHART_POINTS) return buildDailyAxis(firstDate, today);

  const recentFrom = Math.max(0, total - RECENT_CUTOFF_DAYS);
  const olderStep =
    RECENT_CUTOFF_STEP * Math.max(1, Math.ceil(recentFrom / OLDER_CUTOFF_POINTS / RECENT_CUTOFF_STEP));
  const dates = buildDailyAxis(firstDate, today).filter((date, i) => {
    if (i === 0 || i === total) return true;
    const step = i < recentFrom ? olderStep : RECENT_CUTOFF_STEP;
    return dayOffset('2000-01-01', date) % step === 0;
  });
  return dates;
}
