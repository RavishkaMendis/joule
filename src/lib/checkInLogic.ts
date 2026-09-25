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
import type { TargetResult } from '../engine/targets';

export type CheckInComparison = {
  previousTdee: TDEEResult | null;
  newTdee: TDEEResult;
  previousTargetKcal: number | null;
  newTargets: TargetResult;
  /** Desired weekly rate from the profile, positive = loss magnitude (see targets.ts). */
  goalRateKgPerWeek: number;
};

const TDEE_NOISE_FLOOR_KCAL = 15;
const TREND_NOISE_FLOOR_KG_PER_WEEK = 0.03;

/**
 * Generate a one-sentence, data-grounded explanation of why the target
 * moved (PRD §9.3). Picks the dominant driver among:
 *  - TDEE estimate itself moved (measured expenditure changed)
 *  - Weight trend diverged from the goal rate (adherence/behaviour signal)
 *  - A safety rail clamped the requested number
 *  - Nothing meaningfully changed (target held essentially flat)
 *
 * Never a generic "Your target has been updated" placeholder — every
 * branch below is computed from the actual before/after numbers passed in.
 */
export function explainTargetChange(cmp: CheckInComparison): string {
  const { previousTdee, newTdee, previousTargetKcal, newTargets, goalRateKgPerWeek } = cmp;

  const railReason = newTargets.railReason;
  if (railReason) {
    if (railReason.rail === 'deficit_cap') {
      return `Your goal rate would need a deficit deeper than ${Math.round(
        railReason.maxDeficitFraction * 100
      )}% of TDEE, so the target is capped at ${Math.round(railReason.cappedKcal)} kcal rather than the ${Math.round(
        railReason.requestedKcal
      )} kcal your rate implies.`;
    }
    return `Your requested rate would drop below the ${Math.round(
      railReason.floorKcal
    )} kcal safety floor, so the target is held at ${Math.round(railReason.cappedKcal)} kcal instead.`;
  }

  if (newTdee.dataQuality === 'seeding') {
    return `Still estimating from your onboarding details — not enough logged days yet to measure TDEE directly, so the target is based on the seed estimate.`;
  }

  if (previousTdee === null || previousTargetKcal === null) {
    return `First measured target: TDEE is ${Math.round(newTdee.tdee)} kcal (±${Math.round(
      (newTdee.confidenceHigh - newTdee.confidenceLow) / 2
    )}), so your target is set to ${Math.round(newTargets.targetKcal)} kcal for your goal rate.`;
  }

  const tdeeDelta = newTdee.tdee - previousTdee.tdee;
  // Change in the measured trend week-over-week (kg/week). This is the
  // signal that actually explains a target move driven by "you lost
  // faster/slower than expected" — NOT trend-vs-goal-rate, which doesn't
  // tell you what changed since last week.
  const trendChangeKgPerWeek = newTdee.trendKgPerWeek - previousTdee.trendKgPerWeek;
  const targetDelta = newTargets.targetKcal - previousTargetKcal;

  if (Math.abs(targetDelta) < 1) {
    return `TDEE and your weight trend both held steady this week, so the target stays at ${Math.round(
      newTargets.targetKcal
    )} kcal.`;
  }

  const direction = targetDelta > 0 ? 'rose' : 'fell';
  const magnitude = Math.round(Math.abs(targetDelta));

  // kcal-equivalent of the trend CHANGE, so it's directly comparable in
  // magnitude to tdeeDelta (both in kcal/day) when picking the dominant driver.
  const trendChangeKcalEquivalent = (trendChangeKgPerWeek * 7700) / 7;

  if (Math.abs(tdeeDelta) >= TDEE_NOISE_FLOOR_KCAL && Math.abs(tdeeDelta) >= Math.abs(trendChangeKcalEquivalent)) {
    const tdeeDirection = tdeeDelta > 0 ? 'rose' : 'fell';
    return `TDEE ${tdeeDirection} ${Math.round(Math.abs(tdeeDelta))} kcal because your measured expenditure ${
      tdeeDelta > 0 ? 'came in higher' : 'came in lower'
    } than last week's estimate, so the target ${direction} ${magnitude} kcal.`;
  }

  if (Math.abs(trendChangeKgPerWeek) >= TREND_NOISE_FLOOR_KG_PER_WEEK) {
    // trendKgPerWeek convention: negative = losing. A trend that became
    // LESS negative (moved toward/above zero) means weight loss slowed —
    // "flattened". A trend that became MORE negative means loss sped up.
    const trendDescription =
      trendChangeKgPerWeek > 0 ? 'your weight trend flattened' : 'your weight trend picked up pace';
    return `The target ${direction} ${magnitude} kcal because ${trendDescription} while intake ${
      Math.abs(tdeeDelta) < TDEE_NOISE_FLOOR_KCAL ? 'held roughly steady' : 'also shifted'
    } (trend now ${Math.abs(newTdee.trendKgPerWeek).toFixed(2)} kg/wk vs. a ${goalRateKgPerWeek.toFixed(
      2
    )} kg/wk goal).`;
  }

  return `The target ${direction} ${magnitude} kcal from small movements in both the measured TDEE and weight trend — nothing large enough to call out on its own.`;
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
