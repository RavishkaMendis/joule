// ═══════════════════════════════════════════════════════════════════════
// goalRate — the only place the SIGN of `rate_kg_per_week` is decided.
//
// The engine's convention (src/engine/targets.ts) is positive = LOSING.
// People are asked "how much would you like to gain per week?" and type a
// positive number. Until 2026-12 nothing converted between the two, so
// "Gain weight 0.4" was stored as +0.4 and produced a 440 kcal DEFICIT —
// the same target as "Lose weight 0.4".
//
// The goal decides the direction, the number is only ever a size. Applied
// both when writing AND when reading a profile (`toUserProfile`), so rows
// saved by the old build, or restored from an old backup, are read
// correctly without a data migration.
// ═══════════════════════════════════════════════════════════════════════

import type { UserProfile } from '../engine/types';

export type Goal = UserProfile['goal'];

/** Engine-convention rate for a goal: cut → +size, gain → −size, maintain → 0. */
export function signedRateForGoal(goal: Goal, rate: number): number {
  if (!Number.isFinite(rate) || goal === 'maintain') return 0;
  const size = Math.abs(rate);
  return goal === 'gain' ? (size === 0 ? 0 : -size) : size;
}

/** What to show in a "kg per week" field — always a positive size. */
export function rateSize(rate: number): number {
  return Number.isFinite(rate) ? Math.abs(rate) : 0;
}

/** The weekly weight change the goal implies, as a person reads it: cut 0.5 → −0.5, gain 0.4 → +0.4. */
export function expectedWeeklyChangeKg(goal: Goal, rate: number): number {
  const signed = signedRateForGoal(goal, rate);
  return signed === 0 ? 0 : -signed;
}
