// ═══════════════════════════════════════════════════════════════════════
// Everything the Trends screen shows, built from raw rows. Pure (no db, no
// clock), so it can be tested; useTrendsData loads the rows and calls this.
//
// Rules that hold for every panel:
//   - A window starts at the first day with any data, never before the person
//     started using the app.
//   - Averages and lines use COMPLETE days only: today (still being eaten) and
//     days tagged not fully logged are left out. Both still count as "logged".
//   - The daily burn is computed over the same history window Today uses
//     (ENGINE_HISTORY_WINDOW_DAYS), so the two screens show the same number.
// ═══════════════════════════════════════════════════════════════════════

import { computeTDEE } from '../../engine/tdee';
import { runKalmanFilter } from '../../engine/kalman';
import type { DayIntake, TDEEResult, UserProfile, WeightLog } from '../../engine/types';
import { addDaysISO, buildDailyAxis } from '../../engine/date';
import {
  ENGINE_HISTORY_WINDOW_DAYS,
  filterIntakeForEngine,
  storedDetailsProblem,
  toDayIntake,
  toWeightLog,
} from '../engineInput';
import { buildAdherenceSeries, type AdherenceDay } from '../adherenceSeries';
import { pickCutoffDates } from '../trendsChartMath';
import {
  buildEnergyBalanceSeries,
  interpolateExpenditure,
  type EnergyBalancePoint,
  type ExpenditureEstimate,
} from './energyBalance';
import { buildWeeklyRollup, type WeeklyRollupRow } from './weeklyRollup';
import { buildDayOfWeekPattern, type DayOfWeekPoint } from './dayOfWeekPattern';
import { summarizeProteinConsistency, type ProteinConsistencySummary } from './proteinConsistency';
import { summarizeSourceBreakdown, type SourceBreakdownEntry, type SourceBreakdownSummary } from './sourceBreakdown';
import { computeStrapBias, type StrapBiasResult } from './strapBias';

export type TrendsRange = '4w' | '12w' | 'all';

export const TRENDS_RANGE_OPTIONS: readonly { value: TrendsRange; label: string }[] = [
  { value: '4w', label: '4 weeks' },
  { value: '12w', label: '12 weeks' },
  { value: 'all', label: 'All' },
];

const RANGE_DAYS: Record<TrendsRange, number | null> = { '4w': 28, '12w': 84, all: null };

/** The weekly table never grows past this many weeks, whatever the range. */
const MAX_TABLE_WEEKS = 12;
/** The watch comparison looks at this many recent days, whatever the range. */
const STRAP_WINDOW_DAYS = 60;

export type WeightChartPoint = { date: string; rawKg: number | null; smoothedKg: number };

export type TDEEChartPoint = {
  date: string;
  tdee: number;
  confidenceLow: number;
  confidenceHigh: number;
  dataQuality: TDEEResult['dataQuality'];
};

/** A watch's daily figure. Reference only: never given to computeTDEE. */
export type ZeppChartPoint = { date: string; tdee_est: number | null };

export type TrendsInput = {
  today: string;
  range: TrendsRange;
  intakeRows: Parameters<typeof toDayIntake>[0][];
  weightRows: Parameters<typeof toWeightLog>[0][];
  profile: UserProfile;
  targetKcal: number | null;
  proteinTargetG: number | null;
  foodEntries: (SourceBreakdownEntry & { date: string })[];
  externalRows: ZeppChartPoint[];
};

export type TrendsSnapshot = {
  hasAnyData: boolean;
  /** First and last day of the window; null with no data at all. */
  windowStart: string | null;
  windowEnd: string | null;
  windowDays: number;
  /** Days in the window with any food logged (today counts once something is in). */
  loggedDays: number;
  weightSeries: WeightChartPoint[];
  /** The newest trend weight, even if the last weigh-in is older than the window. */
  latestTrendKg: number | null;
  latestWeighIn: string | null;
  tdeeSeries: TDEEChartPoint[];
  latestTdee: TDEEResult | null;
  /** Set when the stored details cannot be real; no daily burn is shown then (same as Today). */
  detailsProblem: string | null;
  zeppSeries: ZeppChartPoint[];
  strapBias: StrapBiasResult;
  adherenceSeries: AdherenceDay[];
  energyBalanceSeries: EnergyBalancePoint[];
  weeklyRollup: WeeklyRollupRow[];
  dayOfWeekPattern: DayOfWeekPoint[];
  proteinConsistency: ProteinConsistencySummary;
  sourceBreakdown: SourceBreakdownSummary;
};

// computeTDEE is the slow part (an O(n²) uncertainty routine). The same inputs
// give the same result, so remember them: a refresh where nothing changed, or
// where only today changed, recomputes almost nothing.
const tdeeCache = new Map<string, TDEEResult>();
const TDEE_CACHE_LIMIT = 300;

function cachedTDEE(intake: DayIntake[], weights: WeightLog[], profile: UserProfile): TDEEResult {
  // The year is part of the key because the first estimate uses age.
  const key = JSON.stringify([
    new Date().getUTCFullYear(),
    profile,
    intake.map((d) => [d.date, d.kcal, d.is_complete]),
    weights.map((w) => [w.date, w.weight_kg, w.confounder]),
  ]);
  const hit = tdeeCache.get(key);
  if (hit) return hit;
  const result = computeTDEE(intake, weights, profile);
  if (tdeeCache.size >= TDEE_CACHE_LIMIT) tdeeCache.delete(tdeeCache.keys().next().value as string);
  tdeeCache.set(key, result);
  return result;
}

export function resetTrendsCacheForTesting(): void {
  tdeeCache.clear();
}

/** computeTDEE as Today would have run it on the day `cutoff`. */
function tdeeAsAt(
  cutoff: string,
  engineIntake: DayIntake[],
  weights: WeightLog[],
  profile: UserProfile
): TDEEResult {
  const from = addDaysISO(cutoff, -ENGINE_HISTORY_WINDOW_DAYS);
  const inWindow = (d: { date: string }) => d.date >= from && d.date <= cutoff;
  return cachedTDEE(engineIntake.filter(inWindow), weights.filter(inWindow), profile);
}

/**
 * Do the slow part of `buildTrendsData` one evaluation at a time, yielding in
 * between, so the first open with a long history never freezes the app. After
 * this, buildTrendsData finds everything cached.
 */
export async function warmTrendsCache(
  input: TrendsInput,
  pause: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 0)),
  cancelled: () => boolean = () => false
): Promise<void> {
  const weights = input.weightRows.filter((r) => r.date <= input.today).map(toWeightLog);
  const first = weights.map((w) => w.date).sort()[0];
  if (first === undefined) return;
  const engineIntake = filterIntakeForEngine(input.intakeRows.map(toDayIntake), input.today);
  for (const date of pickCutoffDates(first, input.today)) {
    if (cancelled()) return;
    const before = tdeeCache.size;
    tdeeAsAt(date, engineIntake, weights, input.profile);
    if (tdeeCache.size !== before) await pause();
  }
}

export function buildTrendsData(input: TrendsInput): TrendsSnapshot {
  const { today, range, profile } = input;
  const upToToday = <T extends { date: string }>(rows: T[]) =>
    rows.filter((r) => r.date <= today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const intakeRows = upToToday(input.intakeRows);
  const weights = upToToday(input.weightRows).map(toWeightLog);
  const intake = intakeRows.map(toDayIntake);
  // A rollup row with nothing in it (every entry deleted) is not a logged day.
  const logged = intake.filter((d) => d.kcal !== 0 || d.protein_g !== 0 || d.carbs_g !== 0 || d.fat_g !== 0);
  const engineIntake = filterIntakeForEngine(intake, today);
  const complete = engineIntake.filter((d) => d.is_complete);

  const firstDates = [logged[0]?.date, weights[0]?.date].filter((d): d is string => d !== undefined).sort();
  const firstDate = firstDates[0] ?? null;

  const days = RANGE_DAYS[range];
  const rangeFloor = days === null ? null : addDaysISO(today, -(days - 1));
  const windowStart = firstDate === null ? null : rangeFloor !== null && rangeFloor > firstDate ? rangeFloor : firstDate;

  // Today is part of the window once something is logged; an empty morning is
  // not yet a day that was missed.
  const todayLogged = logged.some((d) => d.date === today);
  const windowEnd =
    windowStart === null ? null : todayLogged || windowStart === today ? today : addDaysISO(today, -1);
  const inWindow = (d: { date: string }) => windowStart !== null && d.date >= windowStart && d.date <= today;

  // ─── Weight ───
  const rawByDate = new Map(weights.map((w) => [w.date, w.weight_kg]));
  const kalman = runKalmanFilter(weights).series;
  const allWeightPoints: WeightChartPoint[] = kalman.map((d) => ({
    date: d.date,
    rawKg: rawByDate.get(d.date) ?? null,
    smoothedKg: d.smoothedWeightKg,
  }));
  const weightSeries = allWeightPoints.filter(inWindow);

  // ─── Daily burn history ───
  let allTdee: TDEEChartPoint[] = [];
  const firstWeight = weights[0]?.date ?? null;
  const detailsProblem = storedDetailsProblem(profile, weights.at(-1)?.weight_kg ?? null);
  if (firstWeight !== null && detailsProblem === null) {
    allTdee = pickCutoffDates(firstWeight, today).map((date) => {
      const r = tdeeAsAt(date, engineIntake, weights, profile);
      return {
        date,
        tdee: r.tdee,
        confidenceLow: r.confidenceLow,
        confidenceHigh: r.confidenceHigh,
        dataQuality: r.dataQuality,
      };
    });
  }
  const tdeeSeries = allTdee.filter(inWindow);
  const latestTdee = firstDate === null || detailsProblem !== null ? null : tdeeAsAt(today, engineIntake, weights, profile);

  const expenditure =
    firstWeight === null || detailsProblem !== null
      ? new Map<string, ExpenditureEstimate>()
      : interpolateExpenditure(
          buildDailyAxis(firstWeight, today),
          new Map(allTdee.map((p) => [p.date, { value: p.tdee, quality: p.dataQuality }]))
        );

  // ─── Watch comparison ───
  const strapFrom = addDaysISO(today, -STRAP_WINDOW_DAYS);
  const external = upToToday(input.externalRows);
  const strapBias = computeStrapBias(
    [...expenditure]
      .filter(([date]) => date >= strapFrom)
      .map(([date, e]) => ({ date, tdee: e.value, dataQuality: e.quality })),
    external.filter((r) => r.date >= strapFrom)
  );

  // ─── Intake panels ───
  const axis = windowStart === null || windowEnd === null ? [] : buildDailyAxis(windowStart, windowEnd);
  const loggedRows = intakeRows.filter((r) => logged.some((d) => d.date === r.date));
  const adherenceSeries =
    windowStart === null || windowEnd === null
      ? []
      : buildAdherenceSeries(
          windowStart,
          windowEnd,
          loggedRows.map((r) => ({
            date: r.date,
            kcal: r.kcal ?? 0,
            // Today is still in progress, so it is drawn like a part-logged day.
            is_complete: r.date !== today && r.is_complete !== 0,
          })),
          input.targetKcal
        );

  const completeKcal = new Map(complete.map((d) => [d.date, d.kcal]));
  const completeDays = axis.map((date) => ({ date, loggedKcal: completeKcal.get(date) ?? null }));

  const energyBalanceSeries = buildEnergyBalanceSeries(axis, completeDays, expenditure);

  // Weekly rows: weight change only from days that have a real weigh-in.
  const weeklyRollup =
    windowStart === null
      ? []
      : buildWeeklyRollup(
          windowStart,
          today,
          completeDays,
          expenditure,
          weightSeries.filter((p) => p.rawKg !== null)
        )
          .map((row) => {
            const inWeek = adherenceSeries.filter((d) => d.date >= row.weekStart && d.date <= row.weekEnd);
            const todayUncounted = windowEnd !== today && row.weekEnd === today && row.daysInWeek > 1;
            return {
              ...row,
              daysLogged: inWeek.filter((d) => d.loggedKcal !== null).length,
              daysInWeek: row.daysInWeek - (todayUncounted ? 1 : 0),
            };
          })
          .slice(-MAX_TABLE_WEEKS);

  const completeProtein = new Map(complete.map((d) => [d.date, d.protein_g]));
  const proteinConsistency = summarizeProteinConsistency(
    axis.map((date) => ({ date, proteinG: completeProtein.get(date) ?? null, isComplete: true })),
    input.proteinTargetG
  );

  return {
    hasAnyData: firstDate !== null,
    windowStart,
    windowEnd,
    windowDays: axis.length,
    loggedDays: adherenceSeries.filter((d) => d.loggedKcal !== null).length,
    weightSeries,
    latestTrendKg: allWeightPoints.at(-1)?.smoothedKg ?? null,
    latestWeighIn: weights.at(-1)?.date ?? null,
    tdeeSeries,
    latestTdee,
    detailsProblem,
    zeppSeries: external.filter(inWindow),
    strapBias,
    adherenceSeries,
    energyBalanceSeries,
    weeklyRollup,
    dayOfWeekPattern: buildDayOfWeekPattern(completeDays),
    proteinConsistency,
    sourceBreakdown: summarizeSourceBreakdown(input.foodEntries.filter(inWindow)),
  };
}
