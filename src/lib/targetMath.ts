// ═══════════════════════════════════════════════════════════════════════
// TARGET MATH — "calories anchor, carbs absorb" (PRD §5), as arithmetic.
//
// The problem this module exists to close: the hand-set-targets screen
// used to offer FOUR independent number fields — calories, protein,
// carbs, fat — with nothing tying them to each other. A user could set
// 2,000 kcal and 400 g of protein and the app would save both, and then
// spend the rest of the day showing a macro breakdown that added up to
// 3,600 kcal against a 2,000 kcal target. Every screen downstream
// (StatusBlock's remaining figure, the macro bars, the weekly check-in's
// "why did this move") inherited that incoherence, and none of them could
// even detect it, because each number was individually valid.
//
// The app's own measured target never had this problem because
// `computeTargets` (src/engine/targets.ts) has always allocated in a
// fixed order: protein from body weight, then the fat floor, then carbs
// as whatever energy is left. That is the science — a protein target is a
// requirement per kilogram of lean mass and a fat target is a hormonal
// floor, whereas carbohydrate is the one macro with no independent
// requirement and therefore the only one that can freely absorb a change
// in calories.
//
// So this module is the same order of operations, extracted as pure
// functions so the screen and the engine cannot disagree about it — see
// the seeded agreement test in __tests__/targetMath.test.ts, which pins
// `deriveCarbsG` against `computeTargets`' own output.
//
//   carbs_g = (kcal − 4·protein_g − 9·fat_g) / 4, floored at 0
//
// ── THE OVER-FUNDED CASE, AND WHY IT IS NOT AN ERROR ───────────────────
//
// If protein and fat alone cost more than the calorie target, the
// remainder above is negative. There is no carbohydrate figure that
// reconciles it, so carbs floor at 0 and the macros then genuinely do sum
// to more than the target — the one case where the user's own numbers
// remain internally inconsistent.
//
// `computeTargets` resolves the same situation by shrinking FAT (it owns
// all four numbers and may rebalance them — see the `kcalAfterFatFloor <
// 0` branch there). This module must NOT copy that. The screen is
// editing numbers the owner typed, and silently moving one of them to
// make the arithmetic work is exactly the behaviour the app spends the
// rest of its time avoiding. Instead the shortfall is measured here, and
// the screen states it plainly and OFFERS a correction the user has to
// tap. Offering, never applying.
//
// ⚠️ Do not later "fix" the two into agreement by making `computeTargets`
// use `deriveCarbsG`'s floor, or this module use `computeTargets`' fat
// shrink. They differ on purpose: one is the app's recommendation, the
// other is the owner's decision.
// ═══════════════════════════════════════════════════════════════════════

import { KCAL_PER_G_CARB, KCAL_PER_G_FAT, KCAL_PER_G_PROTEIN } from '../engine/atwater';

/**
 * kcal left for carbohydrate once protein and fat are funded. **Negative**
 * when protein + fat alone exceed `kcal` — callers that want a carb figure
 * want `deriveCarbsG` instead; this exists so the size of the shortfall is
 * available for copy ("protein and fat alone come to 2,240 kcal").
 *
 * Non-finite or negative inputs are clamped to a funded (0) result rather
 * than propagating NaN into the UI: this is called on every keystroke,
 * against fields the user is mid-way through typing into.
 */
export function remainingKcalForCarbs(kcal: number, proteinG: number, fatG: number): number {
  if (!Number.isFinite(kcal) || !Number.isFinite(proteinG) || !Number.isFinite(fatG)) return 0;
  return kcal - proteinG * KCAL_PER_G_PROTEIN - fatG * KCAL_PER_G_FAT;
}

/**
 * The derived carbohydrate target: whatever energy the calorie anchor has
 * left after protein and fat, floored at 0. This is the single derivation
 * the targets screen renders as a read-only figure, so changing calories
 * moves carbs — and only carbs — exactly as the owner asked.
 */
export function deriveCarbsG(kcal: number, proteinG: number, fatG: number): number {
  const remaining = remainingKcalForCarbs(kcal, proteinG, fatG);
  return remaining <= 0 ? 0 : remaining / KCAL_PER_G_CARB;
}

/** True when protein and fat alone cost more than the calorie target, so carbs floor at 0 and the macros sum to more than kcal. */
export function isOverFunded(kcal: number, proteinG: number, fatG: number): boolean {
  return remainingKcalForCarbs(kcal, proteinG, fatG) < 0;
}

/** How many kcal protein + fat overshoot the target by. 0 when not over-funded — never negative. */
export function overFundedKcal(kcal: number, proteinG: number, fatG: number): number {
  const remaining = remainingKcalForCarbs(kcal, proteinG, fatG);
  return remaining < 0 ? -remaining : 0;
}

/**
 * The fat figure that would leave exactly 0 kcal for carbohydrate — one of
 * the two one-tap corrections offered for an over-funded target ("lower fat
 * to 46 g"). Floor at 0 so a target that over-funds on protein ALONE
 * (no amount of fat reduction can fix it) yields 0 rather than a negative,
 * letting the caller detect that case by comparing the result to the
 * current fat value.
 */
export function fatGToFit(kcal: number, proteinG: number): number {
  const kcalForFat = kcal - proteinG * KCAL_PER_G_PROTEIN;
  return kcalForFat <= 0 ? 0 : kcalForFat / KCAL_PER_G_FAT;
}

/**
 * The calorie target that would exactly fund the current macros — the
 * other offered correction ("raise calories to 2,240"). NOTE this is
 * exact-funding, not "funding plus a carb allowance": it is the smallest
 * calorie figure that makes the user's protein and fat targets coherent,
 * which is the honest minimum to state. The user can always raise it
 * further by typing.
 */
export function kcalToFit(proteinG: number, fatG: number): number {
  if (!Number.isFinite(proteinG) || !Number.isFinite(fatG)) return 0;
  return proteinG * KCAL_PER_G_PROTEIN + fatG * KCAL_PER_G_FAT;
}
