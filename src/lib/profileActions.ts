// ═══════════════════════════════════════════════════════════════════════
// profileActions — the writes to `user_profile` that happen OUTSIDE
// onboarding, plus the arithmetic the profile screen needs to tell the
// truth about what an edit does.
//
// Mirrors the shape of the other action modules (potActions,
// foodEntryActions, mealTemplateActions): the repository owns the SQL, and
// this layer owns "what a user action actually means".
//
// ── WHY `updateProfile` EXISTS AT ALL ──────────────────────────────────
//
// `profileRepo.upsertProfile` takes EVERY column and writes all of them
// (`ON CONFLICT ... DO UPDATE SET` on each field). So a caller that wants
// to change one column has exactly two options, and only one of them is
// safe:
//
//   upsertProfile(db, { ...partial })   // blanks every column it omits
//   read → spread → write               // correct
//
// The first is not a type error — `ProfileInput` requires every field, so
// TypeScript would demand the full object, but a hand-built object literal
// satisfies that requirement while still carrying defaulted values for
// fields the caller never meant to touch. That is how `completeOnboarding`
// came to wipe `protein_override` and `units` on every re-run (see its own
// comment), and it is the same shape of bug `updateProfile` exists to make
// impossible: the read-modify-write lives in ONE place, tested, rather
// than being re-derived at each call site.
//
// The single deliberate exception is `completeOnboarding` itself, which is
// the row's CREATOR: `updateProfile` throws when no row exists, and "make
// a row exist" is the whole job there. It does its own read-then-carry-over
// for the same two columns.
//
// ── WHY THE RETARGET PREVIEW LIVES HERE AND NOT IN THE SCREEN ──────────
//
// ProfileScreen offers "update my target now" after an edit, and to offer
// it honestly it has to state the resulting number BEFORE writing it. That
// means running the same `computeTDEE → computeTargets` pair the weekly
// check-in runs, over the same window, with the edited profile. Running it
// in the screen would make the preview a second, independently-written
// copy of the engine's input assembly — and a preview that disagreed with
// what the check-in would have produced is worse than no preview, because
// it is a number the owner would act on. So it lives here, beside the
// other things that must agree with the engine.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { UserProfileRow } from '../db/types';
import * as profileRepo from '../db/repositories/profileRepo';
import * as intakeRepo from '../db/repositories/intakeRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import type { TDEEResult, UserProfile } from '../engine/types';
import { computeTDEE } from '../engine/tdee';
import type { TargetResult } from '../engine/targets';
import { addDaysISO } from '../engine/date';
import { getEffectiveTargets } from './targetsStore';
import { checkInTargets, explainTargetChange } from './checkInLogic';
import { UNDERWEIGHT_CUT_MESSAGE } from './profileLimits';
import { activityLabel, goalLabel, sexLabel } from './profileLabels';
import { rateSize, signedRateForGoal } from './goalRate';
import { formatNumber } from './format';
import {
  ENGINE_HISTORY_WINDOW_DAYS,
  filterIntakeForEngine,
  toDayIntake,
  toUserProfile,
  toWeightLog,
} from './engineInput';

/** Every column of `user_profile` except the row id. */
export type ProfilePatch = Partial<Omit<UserProfileRow, 'id'>>;

/**
 * Applies `patch` to the stored profile, leaving every column it does not
 * name exactly as it was.
 *
 * This is the ONLY correct way to change part of a profile — see the
 * module header for what the alternative does. Throws when there is no
 * profile at all rather than inserting one: a synthesised profile would
 * have to invent a height, a birth year and a goal, and inventing those is
 * precisely what this app refuses to do everywhere else.
 */
export async function updateProfile(db: Database, patch: ProfilePatch): Promise<UserProfileRow> {
  const current = await profileRepo.getProfile(db);
  if (!current) {
    throw new Error("There's no saved profile yet, so there's nothing to update.");
  }

  return profileRepo.upsertProfile(db, { ...current, ...patch });
}

/**
 * Sets (or clears, with `null`) `user_profile.protein_override` — the
 * column `computeTargets` reads as an override of its own g/kg protein
 * derivation (PRD §5).
 *
 * Every other column is preserved because the row is read first and the
 * whole thing written back. `proteinG` is rounded, since this is a gram
 * figure the user is quoting from a screen that displays whole grams.
 */
export async function setProteinOverride(db: Database, proteinG: number | null): Promise<UserProfileRow> {
  return updateProfile(db, {
    protein_override: proteinG === null ? null : Math.round(proteinG),
  });
}

/**
 * The human-readable list of what a profile edit actually changed, e.g.
 * `["Goal: Lose weight → Gain weight", "Activity level: Sedentary →
 * Moderately active"]`. Empty when nothing that reaches the engine moved.
 *
 * Pure and label-driven rather than a diff of raw values: "sedentary →
 * moderately_active" is not something to show a person, and the labels
 * come from profileLabels.ts so this sentence and the chooser the user
 * tapped cannot describe the same stored value two different ways.
 *
 * `units` is deliberately absent — it is a display preference, and moving
 * a target because someone switched to pounds would be a bug, not a
 * change.
 */
export function describeProfileChanges(from: UserProfile, to: UserProfile): string[] {
  const changes: string[] = [];

  if (from.goal !== to.goal) {
    changes.push(`Goal: ${goalLabel(from.goal)} → ${goalLabel(to.goal)}`);
  }
  if (to.goal !== 'maintain' && rateSize(from.rate_kg_per_week) !== rateSize(to.rate_kg_per_week)) {
    changes.push(`Weekly change: ${rateSize(from.rate_kg_per_week)} → ${rateSize(to.rate_kg_per_week)} kg`);
  }
  if (from.activity_seed !== to.activity_seed) {
    changes.push(
      `Activity level: ${activityLabel(from.activity_seed)} → ${activityLabel(to.activity_seed)}`
    );
  }
  if (from.height_cm !== to.height_cm) {
    changes.push(`Height: ${from.height_cm} → ${to.height_cm} cm`);
  }
  if (from.birth_year !== to.birth_year) {
    changes.push(`Birth year: ${from.birth_year} → ${to.birth_year}`);
  }
  if (from.sex !== to.sex) {
    changes.push(`Sex: ${sexLabel(from.sex)} → ${sexLabel(to.sex)}`);
  }

  return changes;
}

/**
 * One sentence explaining why the target would move — PRD §9.3's rule
 * ("always explain why the number moved"), applied to the one surface
 * other than the check-in that can move it.
 *
 * The safety-rail branch is DELEGATED to `explainTargetChange` rather than
 * paraphrased, so the cap the owner reads here is described in exactly the
 * words the check-in would have used. That is safe because that function
 * returns on `railReason` before it reads any of its comparison fields —
 * the nulls passed below are never touched. See checkInLogic.ts.
 *
 * The remaining branches name the EDIT as the cause, because here the edit
 * genuinely is the cause: the measured expenditure is the same number it
 * was a moment ago, and saying otherwise would be a lie the user could
 * catch by not touching anything and looking again.
 */
export function explainProfileRetarget(input: {
  tdee: TDEEResult;
  targets: TargetResult;
  /** The calorie figure currently in effect, or null when there is none yet. */
  previousKcal: number | null;
  goalRateKgPerWeek: number;
  changes: string[];
}): string {
  const { tdee, targets, previousKcal, goalRateKgPerWeek, changes } = input;

  if (targets.railReason) {
    return explainTargetChange({
      previousTdee: null,
      newTdee: tdee,
      previousTargetKcal: null,
      newTargets: targets,
      goalRateKgPerWeek,
    });
  }

  const newKcal = formatNumber(targets.targetKcal);
  const whatChanged = changes.length > 0 ? `${changes.join('. ')}.` : 'Your details.';

  if (previousKcal === null) {
    return `${whatChanged} This sets your first target: ${newKcal} kcal.`;
  }

  const delta = Math.round(targets.targetKcal - previousKcal);
  if (Math.abs(delta) < 1) {
    return `${whatChanged} The target works out the same: ${newKcal} kcal.`;
  }

  return `${whatChanged} The target moves ${delta > 0 ? 'up' : 'down'} ${formatNumber(Math.abs(delta))} kcal, to ${newKcal} kcal.`;
}

export type ProfileRetargetPreview = {
  /** The estimate the new target would be built on — the same result the next weekly check-in would compute. */
  tdee: TDEEResult;
  targets: TargetResult;
  /** The calorie figure in effect right now, before any of this — the override when one is set, otherwise the accepted snapshot. */
  previousKcal: number | null;
  /** `targets.targetKcal - previousKcal`, or null when there is no previous target. */
  deltaKcal: number | null;
  changes: string[];
  /**
   * True when the owner has hand-set targets (targetOverrideStore.ts). The
   * new snapshot is still written — it is the honest measured number — but
   * it is NOT the number the app will use, and the screen has to say so
   * rather than let the owner believe a tap just changed their target.
   */
  overrideActive: boolean;
  /** False with no weigh-in in the window: the numbers would rest on a made-up weight, so don't offer them. */
  hasWeighIn: boolean;
  explanation: string;
};

/**
 * What the target WOULD be if the edited profile were applied now, without
 * writing anything. Reads history, runs the engine with `updatedProfile`,
 * and reports the result plus one sentence of reasoning.
 *
 * Note this is `computeTargets` on a freshly-computed `computeTDEE` rather
 * than a re-derivation from the accepted snapshot's stored TDEE: a profile
 * edit changes the cold-start seed and the activity factor, so the honest
 * answer has to come from a real recompute over the same window every
 * other screen uses.
 */
export async function previewProfileRetarget(
  db: Database,
  edited: UserProfile,
  todayISO: string,
  /** The profile before the edit, when it has already been saved (so a new weigh-in is included). */
  before?: UserProfile
): Promise<ProfileRetargetPreview> {
  const updatedProfile: UserProfile = { ...edited, rate_kg_per_week: signedRateForGoal(edited.goal, edited.rate_kg_per_week) };
  const startDate = addDaysISO(todayISO, -ENGINE_HISTORY_WINDOW_DAYS);

  const [intakeRows, weightRows, stored, effective] = await Promise.all([
    intakeRepo.getRange(db, startDate, todayISO),
    weightRepo.getRange(db, startDate, todayISO),
    profileRepo.getProfile(db),
    // `getEffectiveTargets` — not `getAcceptedTargets` — because the
    // number this preview is compared against has to be the number
    // actually in effect. With an override set, the accepted snapshot is
    // superseded, and measuring "moves up 120 kcal" against a figure the
    // owner is not using would be arithmetic dressed up as information.
    getEffectiveTargets(db),
  ]);

  const intake = intakeRows.map(toDayIntake);
  const weights = weightRows.map(toWeightLog);

  const tdee = computeTDEE(filterIntakeForEngine(intake, todayISO), weights, updatedProfile);
  // The same rule the check-in applies: no weight-loss target below a healthy weight.
  const { targets, underweightHold } = checkInTargets(tdee, updatedProfile);

  const from = before ?? (stored ? toUserProfile(stored) : null);
  const changes = from ? describeProfileChanges(from, updatedProfile) : [];
  const previousKcal = effective.targets?.targetKcal ?? null;
  const overrideActive = effective.manual;

  const explanation = explainProfileRetarget({
    tdee,
    targets,
    previousKcal,
    goalRateKgPerWeek: updatedProfile.rate_kg_per_week,
    changes,
  });

  return {
    tdee,
    targets,
    previousKcal,
    deltaKcal: previousKcal === null ? null : targets.targetKcal - previousKcal,
    changes,
    overrideActive,
    hasWeighIn: weights.length > 0,
    // Appended rather than folded into `explainProfileRetarget`, which
    // answers "what changed and by how much" and has no business knowing
    // about the override layer. This sentence is the one that stops the
    // owner believing a tap changed their target when a number they set
    // by hand is still in charge of what Today displays.
    explanation: [
      underweightHold ? `${UNDERWEIGHT_CUT_MESSAGE} This target is for staying where you are.` : explanation,
      updatedProfile.protein_override === null
        ? null
        : `Protein stays at the ${formatNumber(updatedProfile.protein_override)} g you set.`,
      overrideActive
        ? "You're using your own numbers in Daily targets, so this target won't take effect until you switch back there."
        : null,
    ]
      .filter(Boolean)
      .join(' '),
  };
}

