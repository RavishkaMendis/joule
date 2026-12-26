// ═══════════════════════════════════════════════════════════════════════
// profileLimits — what counts as a believable human number.
//
// Without these, height "5.9" (feet) and birth year "96" were accepted and
// produced a daily burn of −13,615 kcal. Limits are wide on purpose: they
// exist to catch wrong units and typos, never to argue with someone's body.
// Shared by onboarding, Your details, weigh-in, CSV import and restore.
// ═══════════════════════════════════════════════════════════════════════

import { normaliseNumberText } from './numericInput';

export const HEIGHT_CM = { min: 120, max: 230 } as const;
export const WEIGHT_KG = { min: 30, max: 350 } as const;
export const RATE_KG_PER_WEEK = { min: 0.05, max: 1.5 } as const;
export const MEALS_PER_DAY = { min: 1, max: 12 } as const;
/** Joule sets calorie targets; it is for adults. */
export const MIN_AGE_YEARS = 18;
export const MAX_AGE_YEARS = 100;
/** WHO underweight threshold. Below it, Joule will not set a weight-loss target. */
export const UNDERWEIGHT_BMI = 18.5;

/** null = fine; otherwise a sentence to show under the field. */
export type Problem = string | null;

const parse = (text: string): number => Number(normaliseNumberText(text));

export function heightProblem(text: string): Problem {
  if (!text.trim()) return 'Enter your height in centimetres.';
  const v = parse(text);
  if (!Number.isFinite(v)) return 'Use numbers only, like 178.';
  if (v > 0 && v < 9) return 'That looks like feet or metres. Enter centimetres, like 178.';
  if (v < HEIGHT_CM.min || v > HEIGHT_CM.max) return `Enter a height between ${HEIGHT_CM.min} and ${HEIGHT_CM.max} cm.`;
  return null;
}

export function birthYearProblem(text: string, now: Date = new Date()): Problem {
  if (!text.trim()) return 'Enter the year you were born.';
  const v = parse(text);
  const year = now.getFullYear();
  if (!Number.isInteger(v) || v < 1000 || v > 9999) return 'Enter all four digits, like 1995.';
  if (v > year || year - v > MAX_AGE_YEARS) return 'Check the year you were born.';
  // Year-only birthdays: someone turning 18 this year may still be 17.
  if (year - v < MIN_AGE_YEARS) return 'Joule is for adults 18 and over.';
  return null;
}

export function weightProblem(text: string): Problem {
  if (!text.trim()) return 'Enter a weight in kilograms.';
  const v = parse(text);
  if (!Number.isFinite(v)) return 'Use numbers only, like 82.4.';
  if (v < WEIGHT_KG.min || v > WEIGHT_KG.max) return `Enter a weight between ${WEIGHT_KG.min} and ${WEIGHT_KG.max} kg.`;
  return null;
}

/** `rate` is a positive size; direction comes from the goal (goalRate.ts). */
export function rateProblem(text: string): Problem {
  if (!text.trim()) return 'Enter how much per week, like 0.5.';
  const v = parse(text);
  if (!Number.isFinite(v)) return 'Use numbers only, like 0.5.';
  if (v < RATE_KG_PER_WEEK.min || v > RATE_KG_PER_WEEK.max) {
    return `Enter between ${RATE_KG_PER_WEEK.min} and ${RATE_KG_PER_WEEK.max} kg per week.`;
  }
  return null;
}

export const isPlausibleWeightKg = (v: number): boolean => Number.isFinite(v) && v >= WEIGHT_KG.min && v <= WEIGHT_KG.max;

export function bmi(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return weightKg / (m * m);
}

/** True when a weight-loss goal should be refused, kindly. */
export function isUnderweight(weightKg: number, heightCm: number): boolean {
  if (!isPlausibleWeightKg(weightKg) || heightCm < HEIGHT_CM.min || heightCm > HEIGHT_CM.max) return false;
  return bmi(weightKg, heightCm) < UNDERWEIGHT_BMI;
}

export const UNDERWEIGHT_CUT_MESSAGE =
  'At your height and weight, losing more isn\u2019t something Joule will set a target for. You can choose Maintain or Gain. If you\u2019re worried about your weight, a GP is a good person to talk to.';
