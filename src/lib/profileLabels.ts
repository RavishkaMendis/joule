// ═══════════════════════════════════════════════════════════════════════
// profileLabels — the human labels for the values stored in
// `user_profile`, in ONE place.
//
// These used to live as private constants inside OnboardingScreen, which
// was fine while onboarding was the only screen that showed them. It no
// longer is: ProfileScreen edits the same fields, and profileActions has
// to render "Goal: Lose weight → Gain weight" in the sentence explaining
// why a target moved. Three copies of the same label list is three
// chances for the app to describe one stored value two different ways,
// and the value it would describe wrongly is the one the user is
// comparing against their own memory of what they tapped.
//
// The `shortLabel` on activity is not decoration: the full label carries
// its own explanation ("Moderately active (3-5 days/wk)"), which reads
// well in a chooser and terribly inside a sentence. Both forms are
// declared together so they cannot drift apart.
//
// `labelFor` never returns `undefined` for an unrecognised value. These
// read from a TEXT column that a restored backup or a hand-edited export
// could in principle carry anything in; a row that says `undefined` on
// screen is worse than one that echoes the raw value it cannot name.
// ═══════════════════════════════════════════════════════════════════════

import type { UserProfile } from '../engine/types';

export const SEX_OPTIONS: { value: UserProfile['sex']; label: string }[] = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
];

export const GOAL_OPTIONS: { value: UserProfile['goal']; label: string }[] = [
  { value: 'cut', label: 'Lose weight' },
  { value: 'maintain', label: 'Maintain' },
  { value: 'gain', label: 'Gain weight' },
];

export const ACTIVITY_OPTIONS: {
  value: UserProfile['activity_seed'];
  label: string;
  shortLabel: string;
}[] = [
  { value: 'sedentary', label: 'Sedentary (desk job, little exercise)', shortLabel: 'Sedentary' },
  { value: 'lightly_active', label: 'Lightly active (1-3 days/wk)', shortLabel: 'Lightly active' },
  { value: 'moderately_active', label: 'Moderately active (3-5 days/wk)', shortLabel: 'Moderately active' },
  { value: 'very_active', label: 'Very active (6-7 days/wk, physical job)', shortLabel: 'Very active' },
];

function labelFor<T extends string>(options: { value: T; label: string }[], value: T): string {
  return options.find((o) => o.value === value)?.label ?? String(value);
}

/** "cut" → "Lose weight". */
export function goalLabel(goal: UserProfile['goal']): string {
  return labelFor(GOAL_OPTIONS, goal);
}

/** "moderately_active" → "Moderately active" — the short form, for use inside a sentence. */
export function activityLabel(activity: UserProfile['activity_seed']): string {
  const found = ACTIVITY_OPTIONS.find((o) => o.value === activity);
  return found ? found.shortLabel : String(activity);
}

/** "male" → "Male". */
export function sexLabel(sex: UserProfile['sex']): string {
  return labelFor(SEX_OPTIONS, sex);
}
