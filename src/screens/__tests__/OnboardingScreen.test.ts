// ═══════════════════════════════════════════════════════════════════════
// OnboardingScreen — step-gating tests.
//
// This repo has no React Native Testing Library dependency (every
// existing test operates at the logic/data layer — see
// src/lib/__tests__/*), so this exercises `validateOnboardingStep`, the
// pure function OnboardingScreen.tsx uses to decide whether `next`/
// `handleFinish` may proceed, directly.
//
// The bug being closed: height/weight/rate/birth-year/meals-per-day used
// to fall back to `Number(x) || <placeholder>` at save time (170cm,
// 70kg, 1995, 0 kg/wk, 3 meals) — a blank field was therefore
// indistinguishable from a deliberately-entered placeholder, and those
// numbers feed Mifflin-St Jeor (PRD §4.3), the cold-start TDEE, and now
// the provisional target seeded at onboarding (onboardingActions.ts).
// A wrong height/weight here poisons every downstream estimate with no
// visible sign anything is wrong.
// ═══════════════════════════════════════════════════════════════════════

import { validateOnboardingStep } from '../OnboardingScreen';

const BASE_VALUES = {
  heightCm: '178',
  birthYear: '1990',
  currentWeightKg: '82.4',
  goal: 'cut' as const,
  rateKgPerWeek: '0.5',
};

describe('validateOnboardingStep', () => {
  it('blocks the height step (height) when blank', () => {
    const result = validateOnboardingStep('height', { ...BASE_VALUES, heightCm: '' });
    expect(result.blocked).toBe(true);
    expect(result.message).toMatch(/height/i);
  });

  it('blocks the height step (height) when whitespace-only', () => {
    expect(validateOnboardingStep('height', { ...BASE_VALUES, heightCm: '   ' }).blocked).toBe(true);
  });

  it('allows the height step through with a valid height, including a comma decimal', () => {
    expect(validateOnboardingStep('height', { ...BASE_VALUES, heightCm: '178' }).blocked).toBe(false);
    expect(validateOnboardingStep('height', { ...BASE_VALUES, heightCm: '178,5' }).blocked).toBe(false);
  });

  it('blocks the birthYear step (birth year) when blank', () => {
    const result = validateOnboardingStep('birthYear', { ...BASE_VALUES, birthYear: '' });
    expect(result.blocked).toBe(true);
    expect(result.message).toMatch(/born/i);
  });

  it('blocks the weight step (current weight) when blank', () => {
    const result = validateOnboardingStep('weight', { ...BASE_VALUES, currentWeightKg: '' });
    expect(result.blocked).toBe(true);
    expect(result.message).toMatch(/weight/i);
  });

  it('blocks the rate step (target rate) when blank and goal is cut', () => {
    const result = validateOnboardingStep('rate', { ...BASE_VALUES, goal: 'cut', rateKgPerWeek: '' });
    expect(result.blocked).toBe(true);
    expect(result.message).toMatch(/per week/i);
  });

  it('blocks the rate step (target rate) when blank and goal is gain', () => {
    expect(validateOnboardingStep('rate', { ...BASE_VALUES, goal: 'gain', rateKgPerWeek: '' }).blocked).toBe(true);
  });

  it('never blocks the rate step when goal is maintain, even with a blank rate field — 0 is the legitimate, fixed rate', () => {
    const result = validateOnboardingStep('rate', { ...BASE_VALUES, goal: 'maintain', rateKgPerWeek: '' });
    expect(result.blocked).toBe(false);
    expect(result.message).toBeNull();
  });

  it('blocks a rate of 0 for a non-maintain goal — Maintain is how you ask for no change', () => {
    expect(validateOnboardingStep('rate', { ...BASE_VALUES, goal: 'cut', rateKgPerWeek: '0' }).blocked).toBe(true);
  });

  it('never blocks a step with no typed answer', () => {
    for (const step of ['sex', 'activity', 'ready'] as const) {
      expect(validateOnboardingStep(step, BASE_VALUES).blocked).toBe(false);
    }
  });

  it('refuses impossible values: feet for height, a two-digit year, under 18', () => {
    expect(validateOnboardingStep('height', { ...BASE_VALUES, heightCm: '5.9' }).message).toMatch(/centimetres/);
    expect(validateOnboardingStep('birthYear', { ...BASE_VALUES, birthYear: '96' }).message).toMatch(/four digits/);
    const lastYearChild = String(new Date().getFullYear() - 16);
    expect(validateOnboardingStep('birthYear', { ...BASE_VALUES, birthYear: lastYearChild }).message).toMatch(/18 and over/);
    expect(validateOnboardingStep('weight', { ...BASE_VALUES, currentWeightKg: '8' }).blocked).toBe(true);
    expect(validateOnboardingStep('rate', { ...BASE_VALUES, rateKgPerWeek: '5' }).blocked).toBe(true);
  });

  it('refuses a weight-loss goal when underweight, and allows Maintain or Gain', () => {
    const thin = { ...BASE_VALUES, heightCm: '178', currentWeightKg: '52' };
    expect(validateOnboardingStep('goal', thin).message).toMatch(/Maintain or Gain/);
    expect(validateOnboardingStep('goal', { ...thin, goal: 'maintain' }).blocked).toBe(false);
    expect(validateOnboardingStep('goal', { ...thin, goal: 'gain' }).blocked).toBe(false);
  });

  it('rejects non-numeric text the same way as blank ("abc" is not a height)', () => {
    expect(validateOnboardingStep('height', { ...BASE_VALUES, heightCm: 'abc' }).blocked).toBe(true);
  });

  it('never silently substitutes the old fallback placeholders (170cm / 70kg / 1995) for blank input — it blocks instead', () => {
    // This is the regression test for the actual data-integrity bug: the
    // old code was `Number(heightCm) || 170`, so a blank height produced
    // a *valid-looking* 170 with no way to tell it apart from a real
    // measurement. validateOnboardingStep must report `blocked: true` for
    // every one of the fields that used to have a silent fallback,
    // whenever that field is blank — it must never report `blocked: false`
    // for blank input just because a placeholder value would have been
    // available.
    const blankEverything = {
      heightCm: '',
      birthYear: '',
      currentWeightKg: '',
      goal: 'cut' as const,
      rateKgPerWeek: '',
    };
    for (const step of ['height', 'birthYear', 'weight', 'rate'] as const) {
      expect(validateOnboardingStep(step, blankEverything).blocked).toBe(true);
    }
  });
});
