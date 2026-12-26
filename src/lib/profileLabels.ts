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
  /** The line under the label in a chooser. */
  detail: string;
}[] = [
  { value: 'sedentary', label: 'Sedentary', detail: 'Desk job, little exercise' },
  { value: 'lightly_active', label: 'Lightly active', detail: 'Exercise 1 to 3 days a week' },
  { value: 'moderately_active', label: 'Moderately active', detail: 'Exercise 3 to 5 days a week' },
  { value: 'very_active', label: 'Very active', detail: 'Exercise 6 or 7 days a week, or a physical job' },
];

function labelFor<T extends string>(options: { value: T; label: string }[], value: T): string {
  return options.find((o) => o.value === value)?.label ?? String(value);
}

/** "cut" → "Lose weight". */
export function goalLabel(goal: UserProfile['goal']): string {
  return labelFor(GOAL_OPTIONS, goal);
}

/** "moderately_active" → "Moderately active". */
export function activityLabel(activity: UserProfile['activity_seed']): string {
  return labelFor(ACTIVITY_OPTIONS, activity);
}

/** "male" → "Male". */
export function sexLabel(sex: UserProfile['sex']): string {
  return labelFor(SEX_OPTIONS, sex);
}
