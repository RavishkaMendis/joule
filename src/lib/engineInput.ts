// ═══════════════════════════════════════════════════════════════════════
// engineInput — the app-level integrity filter between `day_intake` rows
// and `computeTDEE`.
//
// The engine's contract (src/engine/types.ts, src/engine/tdee.ts) is
// correct as written: it trusts `is_complete` completely, and CLAUDE.md's
// "missing data is never imputed" rule is enforced inside the engine for
// any day that genuinely has no row. The defect this module fixes lives
// one layer up — the app can hand the engine a row whose `is_complete`
// flag is technically `true` but which does NOT represent a completed
// observation. Two concrete ways that happens, both traced to
// `intakeRepo.recomputeDay`'s documented behaviour:
//
//   Rule 1 — IN PROGRESS. `recomputeDay` defaults a day's `is_complete`
//   to 1 the first time it is touched (see intakeRepo.ts). The instant
//   the user logs breakfast, TODAY becomes a "complete" day at whatever
//   partial total has been logged so far — and today sits at the highest
//   possible recency weight in the whole regression window (half-life 14
//   days, PRD §4.2). Measured on a 45-day synthetic 2500 kcal/day series:
//   this alone reads TDEE 114 kcal low, every single day, until logging
//   is finished for the night. That is larger than the engine's entire
//   accuracy budget.
//
//   Rule 2 — EMPTY ROLLUP. If every food_entry row for an already-
//   completed day is later deleted (e.g. a mis-logged meal removed),
//   `recomputeDay` writes kcal/protein/carbs/fat all to 0 while leaving
//   `is_complete = 1` — a genuine *measured* zero-calorie day, which is
//   exactly the "one phantom zero-calorie day corrupts an entire window"
//   failure CLAUDE.md calls out by name. Measured effect: TDEE reads 135
//   kcal low.
//
// A day with NO day_intake row at all is already excluded correctly by
// the engine (measured delta: 0 — see useEngine.ts's callers). Both rules
// below exist purely to make the two defective cases behave like that
// already-correct baseline: "no real observation yet" should read as
// "no observation", not as "a measured value of whatever's been logged
// so far" or "a measured zero".
//
// This module does NOT go in src/engine/** on purpose (see task brief):
// the engine's contract already correctly trusts is_complete, and
// perturbing it here would also perturb src/engine/__tests__/
// calibration.test.ts, the project's accuracy/calibration acceptance
// gate, which must stay untouched. The bug is in what the app hands the
// engine, not in what the engine does with what it's handed — so the fix
// belongs at the app/engine seam, alongside useEngine.ts.
// ═══════════════════════════════════════════════════════════════════════

import type { DayIntake, UserProfile, WeightLog } from '../engine/types';
import { signedRateForGoal } from './goalRate';
import { birthYearProblem, heightProblem, weightProblem } from './profileLimits';

/**
 * ── The row → engine mappers ───────────────────────────────────────────
 *
 * These three functions existed as byte-identical private copies in
 * useEngine.ts, useTrendsData.ts and WeeklyCheckInScreen.tsx. They are
 * small, which is exactly why the duplication was dangerous: `toDayIntake`
 * is where a NULL column becomes the 0 the engine reads, so a copy that
 * quietly stopped handling a column — or that used `!` instead of `?? 0` —
 * would hand `computeTDEE` a differently-shaped series than the screen
 * next door, and nothing would look wrong. Same reasoning as
 * ENGINE_HISTORY_WINDOW_DAYS above: the number is only the same
 * everywhere if what feeds it is.
 *
 * The `?? 0` on all four intake columns is deliberate and is NOT the
 * "imputing missing data" CLAUDE.md forbids: `day_intake` is a rollup, and
 * a rollup row that exists but has NULL macros is a day whose macros are
 * genuinely zero-or-unrecorded. The thing that must never be imputed is a
 * whole MISSING day, which is handled upstream — an absent row is an
 * absent `DayIntake`, and `filterIntakeForEngine` drops the empty ones.
 */
export function toDayIntake(row: {
  date: string;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  is_complete: number;
}): DayIntake {
  return {
    date: row.date,
    kcal: row.kcal ?? 0,
    protein_g: row.protein_g ?? 0,
    carbs_g: row.carbs_g ?? 0,
    fat_g: row.fat_g ?? 0,
    is_complete: row.is_complete !== 0,
  };
}

export function toWeightLog(row: {
  date: string;
  weight_kg: number;
  confounder: WeightLog['confounder'];
}): WeightLog {
  return { date: row.date, weight_kg: row.weight_kg, confounder: row.confounder };
}

/**
 * The casts here are unchecked on purpose — the columns are TEXT (see
 * schema.ts) and the app-wide convention is that `UserProfileRow`'s
 * strings hold one of the engine's union members. A value outside those
 * unions is not silently repaired: `computeTDEE` falls back through
 * coldstart.ts's own lookups, which is the behaviour every screen already
 * depends on.
 */
export function toUserProfile(row: {
  height_cm: number;
  birth_year: number;
  sex: string;
  goal: string;
  rate_kg_per_week: number;
  activity_seed: string;
  protein_override: number | null;
  units: string;
}): UserProfile {
  return {
    height_cm: row.height_cm,
    birth_year: row.birth_year,
    sex: row.sex as UserProfile['sex'],
    goal: row.goal as UserProfile['goal'],
    // Signed on READ too, so rows saved by old builds (a gain stored as a
    // positive number) and restored backups are right with no migration.
    rate_kg_per_week: signedRateForGoal(row.goal as UserProfile['goal'], row.rate_kg_per_week),
    activity_seed: row.activity_seed as UserProfile['activity_seed'],
    protein_override: row.protein_override,
    units: row.units as UserProfile['units'],
  };
}

/**
 * Why a stored profile (or its latest weigh-in) cannot be used, or null when
 * it can. A height of 5.9 (feet) or a birth year of 96 saved by an old build
 * produced a burn of −13,615 kcal; screens show this sentence instead.
 */
export function storedDetailsProblem(profile: UserProfile, latestWeightKg: number | null = null): string | null {
  return (
    heightProblem(String(profile.height_cm)) ??
    birthYearProblem(String(profile.birth_year)) ??
    (latestWeightKg === null ? null : weightProblem(String(latestWeightKg)))
  );
}

/**
 * How much intake/weight history to pull for a `computeTDEE` call.
 *
 * Declared once because it is a number that silently changes the ANSWER,
 * not just the query: two screens loading different windows would compute
 * two different TDEEs from the same log and both be internally consistent,
 * with nothing on screen to reveal the disagreement. `computeTDEE` is
 * deterministic over what it is handed, so "the same number everywhere"
 * is only true if "the same window everywhere" is.
 *
 * Generous but bounded — the Kalman filter's 14-day half-life means
 * anything past ~4 months contributes nothing measurable anyway.
 */
export const ENGINE_HISTORY_WINDOW_DAYS = 120;

/**
 * Filters a `DayIntake[]` before it reaches `computeTDEE`, dropping rows
 * that misrepresent completeness (see module header for the two rules).
 * Weight readings are never touched by this function — only the intake
 * series changes; a filtered-out date's weight_log entry (if any) must
 * still reach the Kalman filter unchanged, per CLAUDE.md's
 * "Missing data is never imputed" section: partial/absent intake drops
 * out of the intake window, the weight reading still counts.
 *
 * `today` is taken as an explicit parameter — this function never reads
 * a clock itself — so it stays pure and trivially testable.
 *
 * @param intake Raw DayIntake rows, however they were assembled (a DB
 *   query result mapped to DayIntake, a slice of a longer history, etc).
 * @param today  The caller's notion of "today", ISO yyyy-mm-dd, local.
 */
export function filterIntakeForEngine(intake: DayIntake[], today: string): DayIntake[] {
  return intake.filter((day) => {
    // Rule 1 — in progress: today's rollup is never a completed
    // observation, no matter what is_complete says. Only ever filters
    // the row whose date equals `today`; every other date is untouched,
    // including a HISTORICAL cutoff that happens to render as "today"
    // from an earlier point in time — callers that re-run computeTDEE at
    // past cutoffs (e.g. useTrendsData's chart) pass the real, current
    // `today` here, so a genuinely past day is never affected by this
    // rule even when it's the last day in a truncated slice.
    if (day.date === today) return false;

    // Rule 2 — empty rollup: all four numeric columns at zero is what
    // `recomputeDay` writes when a day has zero food_entry rows (either
    // never logged, or logged-then-fully-deleted). That is the absence
    // of intake data, not a measured zero-calorie day — nobody eats
    // exactly 0 kcal, 0g protein, 0g carbs, and 0g fat and marks the day
    // complete.
    if (day.kcal === 0 && day.protein_g === 0 && day.carbs_g === 0 && day.fat_g === 0) return false;

    return true;
  });
}
