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
import { saveAcceptedTargets, type StoredTargets } from './targetsStore';
import { clearTargetOverride, getTargetOverride, type TargetOverride } from './targetOverrideStore';
import { recordCheckIn } from './checkInHistory';

export type OverrideChoice = 'use_measured' | 'keep_manual';

export type AcceptCheckInArgs = {
  newTargets: TargetResult;
  tdee: TDEEResult;
  goalRateKgPerWeek: number;
  weekLabel: string | null;
  /** Required exactly when an override is live; ignored otherwise. */
  overrideChoice?: OverrideChoice;
};

export async function acceptCheckIn(db: Database, args: AcceptCheckInArgs): Promise<StoredTargets> {
  const override = await getTargetOverride(db);
  if (override && !args.overrideChoice) {
    throw new Error('A manual target is live: say whether to use the measured target or keep the manual one.');
  }

  if (override && args.overrideChoice === 'use_measured') {
    await clearTargetOverride(db);
  }
  const saved = await saveAcceptedTargets(db, args.newTargets, { weekLabel: args.weekLabel });
  await recordCheckIn(db, args.tdee, args.goalRateKgPerWeek);
  return saved;
}

/** The two button labels, stated with the real numbers before the tap. */
export function overrideChoiceLabels(override: Pick<TargetOverride, 'targetKcal'>, measured: Pick<TargetResult, 'targetKcal'>) {
  const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
  return {
    useMeasured: `Use ${fmt(measured.targetKcal)} kcal (replaces your manual numbers)`,
    keepManual: `Keep my manual ${fmt(override.targetKcal)} kcal`,
  };
}
