// ═══════════════════════════════════════════════════════════════════════
// WEEKLY CHECK-IN LOGIC — PRD §9.3.
//
// Pure, Node-testable helpers backing WeeklyCheckInScreen. Two things live
// here deliberately:
//
//   1. `explainTargetChange` — PRD §9.3's hard requirement: "Always explain
//      why the number moved, in one sentence." This generates a REAL
//      sentence from the previous/new TDEEResult and TargetResult, not a
//      canned string — it looks at which of TDEE, trend, or rate changed
//      and picks the dominant driver.
//   2. `logsAdherenceLabel` — renders "6/7 days" neutrally (PRD §10: a
//      missed day is data-neutral, never framed as failure).
//
// This module is app-layer (imports engine types, not engine internals),
// so it lives in src/lib, not src/engine — it has no business being
// import-walled the way the engine itself is.
// ═══════════════════════════════════════════════════════════════════════

import type { TDEEResult } from '../engine/types';
import { computeTargets, type TargetResult } from '../engine/targets';
import type { UserProfile } from '../engine/types';
import { expectedWeeklyChangeKg } from './goalRate';
import { isUnderweight } from './profileLimits';
import { formatKcal, formatNumber, formatSigned } from './format';
import { formatDate } from './localDate';
import { addDaysISO } from '../engine/date';

export type CheckInComparison = {
  previousTdee: TDEEResult | null;
  newTdee: TDEEResult;
  previousTargetKcal: number | null;
  newTargets: TargetResult;
  /** Signed weekly rate from the profile, engine convention: positive = losing (goalRate.ts). */
  goalRateKgPerWeek: number;
  /** The signed rate recorded at the last check-in, when there was one. */
  previousGoalRateKgPerWeek?: number | null;
};

/**
 * The target a check-in may offer. Underweight with a "lose weight" goal gets
 * a maintenance target instead: Joule won't set a weight-loss one.
 */
export function checkInTargets(tdee: TDEEResult, profile: UserProfile): { targets: TargetResult; underweightHold: boolean } {
  const underweightHold = profile.goal === 'cut' && isUnderweight(tdee.smoothedWeightKg, profile.height_cm);
  const basis: UserProfile = underweightHold ? { ...profile, goal: 'maintain', rate_kg_per_week: 0 } : profile;
  return { targets: computeTargets(tdee, basis), underweightHold };
}

/** A visible warning when this week's data is too thin to say much about this week. */
export function checkInDataNote(input: { loggedDaysInLast7: number; lastWeighInISO: string | null; todayISO: string }): string | null {
  const notes: string[] = [];
  if (input.loggedDaysInLast7 === 0) notes.push('No food was logged in the last 7 days, so this is based on earlier weeks.');
  if (input.lastWeighInISO !== null && input.lastWeighInISO < addDaysISO(input.todayISO, -7)) {
    notes.push(`Your last weigh-in was ${formatDate(input.lastWeighInISO)}. Weigh in again for a better number.`);
  }
  return notes.length > 0 ? notes.join(' ') : null;
}

const TDEE_NOISE_FLOOR_KCAL = 15;
const TREND_NOISE_FLOOR_KG_PER_WEEK = 0.03;

/**
 * One sentence saying why the target moved (PRD §9.3), computed from the real
 * before/after numbers. Order: a safety limit, still learning, first target,
 * no change, a changed goal or rate, daily burn, weight trend.
 */
export function explainTargetChange(cmp: CheckInComparison): string {
  const { previousTdee, newTdee, previousTargetKcal, newTargets, goalRateKgPerWeek, previousGoalRateKgPerWeek } = cmp;
  const newKcal = formatKcal(newTargets.targetKcal);

  const railReason = newTargets.railReason;
  if (railReason) {
    if (railReason.rail === 'deficit_cap') {
      return `Your weekly rate would mean eating more than ${Math.round(
        railReason.maxDeficitFraction * 100
      )}% below your daily burn, so the target is limited to ${formatKcal(railReason.cappedKcal)} instead of ${formatKcal(
        railReason.requestedKcal
      )}.`;
    }
    return `Your target would go below the safe minimum of ${formatKcal(railReason.floorKcal)}, so it is held at ${formatKcal(
      railReason.cappedKcal
    )}.`;
  }

  if (newTdee.dataQuality === 'seeding') {
    return `Joule is still learning your daily burn, so this target comes from your height, weight, age and activity.`;
  }

  if (previousTdee === null || previousTargetKcal === null) {
    return `This is your first measured target: you burn about ${formatKcal(newTdee.tdee)} a day, so your target is ${newKcal}.`;
  }

  const tdeeDelta = newTdee.tdee - previousTdee.tdee;
  const targetDelta = newTargets.targetKcal - previousTargetKcal;

  if (Math.abs(targetDelta) < 1) {
    return `Your daily burn and weight trend held steady, so the target stays at ${newKcal}.`;
  }

  const direction = targetDelta > 0 ? 'rose' : 'fell';
  const magnitude = formatKcal(Math.abs(targetDelta));

  // A lower signed rate (less loss, or more gain) means more food.
  const rateDelta = previousGoalRateKgPerWeek == null ? 0 : previousGoalRateKgPerWeek - goalRateKgPerWeek;
  if (Math.abs(rateDelta) > 0.001 && Math.sign(rateDelta) === Math.sign(targetDelta)) {
    const aim =
      goalRateKgPerWeek === 0
        ? 'maintaining your weight'
        : `${goalRateKgPerWeek > 0 ? 'losing' : 'gaining'} ${formatNumber(Math.abs(goalRateKgPerWeek), 2)} kg a week`;
    return `The target ${direction} ${magnitude} to match your goal of ${aim}.`;
  }

  // Change in the measured trend since the last check-in (kg/week), and the
  // same thing in kcal/day so it can be compared with the burn change.
  const trendChange = newTdee.trendKgPerWeek - previousTdee.trendKgPerWeek;
  const trendChangeKcal = (trendChange * 7700) / 7;

  if (
    Math.abs(tdeeDelta) >= TDEE_NOISE_FLOOR_KCAL &&
    Math.abs(tdeeDelta) >= Math.abs(trendChangeKcal) &&
    Math.sign(tdeeDelta) === Math.sign(targetDelta)
  ) {
    return `Your daily burn came out ${formatKcal(Math.abs(tdeeDelta))} ${
      tdeeDelta > 0 ? 'higher' : 'lower'
    } than at your last check-in, so the target ${direction} ${magnitude}.`;
  }

  if (Math.abs(trendChange) >= TREND_NOISE_FLOOR_KG_PER_WEEK) {
    const aim = expectedWeeklyChangeKg(goalRateKgPerWeek > 0 ? 'cut' : goalRateKgPerWeek < 0 ? 'gain' : 'maintain', goalRateKgPerWeek);
    return `The target ${direction} ${magnitude} because your weight trend moved ${
      trendChange > 0 ? 'up' : 'down'
    } (now ${formatSigned(newTdee.trendKgPerWeek, 2)} kg a week, aiming for ${formatSigned(aim, 2)}).`;
  }

  return `The target ${direction} ${magnitude} from small changes in your daily burn and weight trend.`;
}

/** Neutral "N/7 days logged" label — never framed as a streak or a failure (PRD §10). */
export function adherenceLabel(loggedDays: number, totalDays: number): string {
  return `Logged ${loggedDays}/${totalDays} days`;
}

/** Week label used for the stored target snapshot, e.g. "Week 6". Derived from days of data. */
export function weekLabelFromDaysOfData(daysOfData: number): string {
  const week = Math.max(1, Math.ceil(daysOfData / 7));
  return `Week ${week}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A check-in is "due" once ~7 days have passed since the last accepted
 * snapshot (or immediately, if there has never been one). This is ONLY a
 * UI nudge to open WeeklyCheckInScreen — it never auto-accepts anything
 * itself (PRD §14 open question, deliberately left unresolved per the task
 * brief: no auto-accept-after-N-days behaviour exists anywhere in this
 * codebase).
 *
 * Moved here from TodayScreen so `daysUntilCheckIn` below and the banner's
 * own gate are literally the same number rather than two constants that
 * happen to agree — the countdown saying "updates in 1 day" while the
 * banner said "not yet" is exactly the kind of drift that erodes trust in
 * a number the user is asked to act on.
 */
export const CHECK_IN_DUE_MS = 7 * DAY_MS;

/**
 * Whole days remaining until the next check-in, or `null` when there is no
 * countdown to show.
 *
 * `null` covers two different situations that must both render as NOTHING
 * rather than as a number:
 *
 *   - `acceptedAt === null` — there has never been a check-in. There is no
 *     date to count down to, and "in 7 days" would be a fabricated one; the
 *     check-in is simply due now, which the banner already says.
 *   - Already due — a countdown to a moment that has passed is nonsense,
 *     and the banner is on screen doing the same job.
 *
 * Rounds UP, so a partial day is still "1 day" rather than "0 days": the
 * check-in genuinely has not arrived yet, and telling a user it updates in
 * zero days while nothing updates is worse than a slightly generous
 * estimate.
 */
export function daysUntilCheckIn(acceptedAt: number | null, now: number): number | null {
  if (acceptedAt === null) return null;
  const remainingMs = acceptedAt + CHECK_IN_DUE_MS - now;
  if (remainingMs <= 0) return null;
  return Math.ceil(remainingMs / DAY_MS);
}

/**
 * Copy for the countdown, or `null` when there is nothing to say.
 *
 * ⚠️ Wording is load-bearing. This counts down to a RECALCULATION, never
 * to a deadline: "Target updates in 4 days" is information about when the
 * engine reconsiders. "You have 4 days left" is a deadline, and per
 * CLAUDE.md any pressure to log dishonestly to protect a number poisons
 * the engine's input — which is the whole reason this stays descriptive.
 */
export function checkInCountdownLabel(daysRemaining: number | null): string | null {
  if (daysRemaining === null) return null;
  if (daysRemaining === 1) return 'Target updates tomorrow';
  return `Target updates in ${daysRemaining} days`;
}
