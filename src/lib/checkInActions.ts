// ═══════════════════════════════════════════════════════════════════════
// CHECK-IN ACTIONS — accepting a weekly check-in's measured target.
//
// ⚠️ The bug this exists for (owner: "when a new target is accepted for
// calories it doesn't change the daily calories in the dashboard"): with a
// hand-set override live, Accept wrote the snapshot and the override kept
// winning, exactly as designed — but nothing at the moment of tapping said
// so, so it read as a broken app. The invariant is unchanged (a check-in
// never silently clears an override); the CHOICE moves to the tap.
//
// So with an override live there is no plain "Accept": the caller must say
// which number it wants in effect, and `acceptCheckIn` refuses to guess.
//
//   'use_measured' — clears the override, then accepts. The measured number
//                    is now what Today shows.
//   'keep_manual'  — leaves the override alone, still records the check-in.
//                    The measured number stays on record without taking over.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { TDEEResult } from '../engine/types';
import type { TargetResult } from '../engine/targets';
import { getAcceptedTargets, saveAcceptedTargets, type StoredTargets } from './targetsStore';
import { clearTargetOverride, getTargetOverride, type TargetOverride } from './targetOverrideStore';
import { getLastCheckIn, recordCheckIn } from './checkInHistory';
import { computeTargets } from '../engine/targets';
import * as profileRepo from '../db/repositories/profileRepo';
import { updateProfile } from './profileActions';
import { toUserProfile } from './engineInput';
import { signedRateForGoal } from './goalRate';
import { formatKcal, formatNumber } from './format';
import { inTransaction } from './transaction';

export type OverrideChoice = 'use_measured' | 'keep_manual';

export type AcceptCheckInArgs = {
  newTargets: TargetResult;
  tdee: TDEEResult;
  goalRateKgPerWeek: number;
  weekLabel: string | null;
  /** Required exactly when an override is live; ignored otherwise. */
  overrideChoice?: OverrideChoice;
};

/**
 * Creates the tables before a transaction opens: each store remembers that it
 * made its table, so a rollback must not be able to take the table away.
 */
async function ensureTables(db: Database): Promise<void> {
  await getAcceptedTargets(db);
  await getTargetOverride(db);
  await getLastCheckIn(db);
}

/** Clears the override (if asked), saves the target and records the check-in: all or nothing. */
export async function acceptCheckIn(db: Database, args: AcceptCheckInArgs): Promise<StoredTargets> {
  await ensureTables(db);
  const override = await getTargetOverride(db);
  if (override && !args.overrideChoice) {
    throw new Error('A manual target is live: say whether to use the measured target or keep the manual one.');
  }

  return inTransaction(db, async () => {
    if (override && args.overrideChoice === 'use_measured') {
      await clearTargetOverride(db);
    }
    const saved = await saveAcceptedTargets(db, args.newTargets, { weekLabel: args.weekLabel });
    await recordCheckIn(db, args.tdee, args.goalRateKgPerWeek);
    return saved;
  });
}

/**
 * "Keep": re-saves the existing accepted target as reviewed. Throws when there
 * is none, because saving the new one under this name would accept it.
 * The measured burn is still recorded: the target didn't change, the
 * measurement happened.
 */
export async function keepCurrentTargets(
  db: Database,
  args: Pick<AcceptCheckInArgs, 'tdee' | 'goalRateKgPerWeek' | 'weekLabel'>
): Promise<void> {
  await ensureTables(db);
  const current = await getAcceptedTargets(db);
  if (!current) throw new Error('There is no current target to keep.');
  const { targetKcal, proteinG, fatG, carbsG, railReason } = current;

  await inTransaction(db, async () => {
    await saveAcceptedTargets(db, { targetKcal, proteinG, fatG, carbsG, railReason }, { weekLabel: args.weekLabel });
    await recordCheckIn(db, args.tdee, args.goalRateKgPerWeek);
  });
}

/** "Change weekly rate": saves the rate (signed by the goal) and the target it gives. */
export async function adjustCheckInRate(
  db: Database,
  args: { rateSizeKg: number; tdee: TDEEResult; weekLabel: string | null }
): Promise<void> {
  await ensureTables(db);
  await inTransaction(db, async () => {
    const row = await profileRepo.getProfile(db);
    if (!row) throw new Error('There is no saved profile to change.');
    const profile = toUserProfile(row);
    const rate = signedRateForGoal(profile.goal, args.rateSizeKg);
    await updateProfile(db, { rate_kg_per_week: rate });
    await saveAcceptedTargets(db, computeTargets(args.tdee, { ...profile, rate_kg_per_week: rate }), {
      weekLabel: args.weekLabel,
    });
    await recordCheckIn(db, args.tdee, rate);
  });
}

/** The two button labels when the owner's own numbers are live. Short enough to fit a button. */
export function overrideChoiceLabels(override: Pick<TargetOverride, 'targetKcal'>, measured: Pick<TargetResult, 'targetKcal'>) {
  return {
    useMeasured: `Use the new ${formatKcal(measured.targetKcal)}`,
    keepManual: `Keep my own ${formatNumber(override.targetKcal)} kcal`,
  };
}
