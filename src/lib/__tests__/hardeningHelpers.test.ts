import { computeTargets } from '../../engine/targets';
import type { TDEEResult, UserProfile } from '../../engine/types';
import { fetchWithTimeout, TimeoutError } from '../fetchWithTimeout';
import { formatGrams, formatKcal, formatLoadKg, formatNumber, formatSigned, formatWeightKg } from '../format';
import { expectedWeeklyChangeKg, rateSize, signedRateForGoal } from '../goalRate';
import { formatDate, relativeDayLabel, toLocalISO } from '../localDate';
import { birthYearProblem, heightProblem, isUnderweight, rateProblem, weightProblem } from '../profileLimits';
import { msUntilNextLocalMidnight } from '../useToday';

describe('goalRate', () => {
  const tdee: TDEEResult = { tdee: 2769, confidenceLow: 2369, confidenceHigh: 3169, trendKgPerWeek: 0, smoothedWeightKg: 82.4, dataQuality: 'stable', daysOfData: 30, loggedDaysInWindow: 28 };
  const profile = (goal: UserProfile['goal'], typed: number): UserProfile => ({
    height_cm: 178, birth_year: 1995, sex: 'male', goal, rate_kg_per_week: signedRateForGoal(goal, typed), activity_seed: 'moderately_active', protein_override: null, units: 'metric',
  });
  test('typing 0.4 for gain is a surplus, for lose a deficit, for maintain neither', () => {
    expect(computeTargets(tdee, profile('gain', 0.4)).targetKcal).toBeCloseTo(2769 + 440, 5);
    expect(computeTargets(tdee, profile('cut', 0.4)).targetKcal).toBeCloseTo(2769 - 440, 5);
    expect(computeTargets(tdee, profile('maintain', 0.4)).targetKcal).toBeCloseTo(2769, 5);
  });
  test('rows already stored with the wrong sign are corrected, and correct ones left alone', () => {
    expect(signedRateForGoal('gain', 0.4)).toBe(-0.4);
    expect(signedRateForGoal('gain', -0.4)).toBe(-0.4);
    expect(signedRateForGoal('cut', -0.5)).toBe(0.5);
    expect(Object.is(signedRateForGoal('gain', 0), 0)).toBe(true);
    expect(rateSize(-0.4)).toBe(0.4);
    expect(expectedWeeklyChangeKg('gain', 0.4)).toBe(0.4);
    expect(expectedWeeklyChangeKg('cut', 0.4)).toBe(-0.4);
  });
});

test('profile limits catch wrong units and typos, not real people', () => {
  expect(heightProblem('5.9')).toMatch(/feet/);
  expect(heightProblem('178')).toBeNull();
  expect(birthYearProblem('96', new Date(2026, 11, 26))).toMatch(/four digits/);
  expect(birthYearProblem('1995', new Date(2026, 11, 26))).toBeNull();
  expect(birthYearProblem('2011', new Date(2026, 11, 26))).toMatch(/18/);
  for (const bad of ['0', '-5', '712', 'abc', '']) expect(weightProblem(bad)).not.toBeNull();
  expect(weightProblem('82,4')).toBeNull();
  expect(rateProblem('-0.5')).not.toBeNull();
  expect(rateProblem('0.5')).toBeNull();
  expect(isUnderweight(45, 178)).toBe(true);
  expect(isUnderweight(82, 178)).toBe(false);
});

test('numbers and dates read the same everywhere', () => {
  expect(formatNumber(32280)).toBe('32,280');
  expect(formatNumber(-0.04, 1)).toBe('0.0');
  expect(formatSigned(-0.36, 2)).toBe('−0.36');
  expect(formatSigned(103)).toBe('+103');
  expect(formatNumber(NaN)).toBe('—');
  expect(formatKcal(1437)).toBe('1,437 kcal');
  expect(formatGrams(170)).toBe('170 g');
  expect(formatWeightKg(80)).toBe('80.0 kg');
  expect(formatLoadKg(32.5)).toBe('32.5 kg');
  expect(formatLoadKg(80)).toBe('80 kg');
  const y = new Date().getFullYear();
  expect(formatDate(`${y}-12-24`)).toMatch(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) 24 Dec$/);
  expect(formatDate('2020-12-24')).toBe('Thu 24 Dec 2020');
  expect(formatDate('2020-12-24', { weekday: false })).toBe('24 Dec 2020');
  expect(relativeDayLabel(toLocalISO(new Date()))).toBe('Today');
  expect(relativeDayLabel('2020-01-05')).toBe('Sun 5 Jan 2020');
});

test('midnight timer lands just after midnight', () => {
  expect(msUntilNextLocalMidnight(new Date(2026, 11, 26, 23, 55, 0))).toBe(5 * 60 * 1000 + 1000);
});

test('a stalled request times out instead of hanging', async () => {
  const never = (() => new Promise(() => undefined)) as unknown as typeof fetch;
  await expect(fetchWithTimeout('https://x.test', undefined, 20, { fetchImpl: never })).rejects.toBeInstanceOf(TimeoutError);
  const stalledBody = (async () => ({ text: () => new Promise(() => undefined) })) as unknown as typeof fetch;
  await expect(fetchWithTimeout('https://x.test', undefined, 20, { fetchImpl: stalledBody, read: (r) => r.text() })).rejects.toBeInstanceOf(TimeoutError);
  const ok = (async () => ({ ok: true })) as unknown as typeof fetch;
  await expect(fetchWithTimeout('https://x.test', undefined, 1000, { fetchImpl: ok })).resolves.toEqual({ ok: true });
});
