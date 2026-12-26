import {
  explainTargetChange,
  adherenceLabel,
  weekLabelFromDaysOfData,
  daysUntilCheckIn,
  checkInCountdownLabel,
  checkInTargets,
  checkInDataNote,
  CHECK_IN_DUE_MS,
} from '../checkInLogic';
import { computeTargets } from '../../engine/targets';
import type { TDEEResult } from '../../engine/types';
import { makeProfile } from '../../engine/__tests__/testFixtures';

function makeTDEEResult(overrides: Partial<TDEEResult> = {}): TDEEResult {
  return {
    tdee: 2500,
    confidenceLow: 2400,
    confidenceHigh: 2600,
    trendKgPerWeek: -0.42,
    smoothedWeightKg: 80,
    dataQuality: 'stable',
    daysOfData: 42,
    loggedDaysInWindow: 36,
    ...overrides,
  };
}

describe('explainTargetChange', () => {
  test('first check-in (no previous data) explains the seed/first measured target', () => {
    const newTdee = makeTDEEResult({ tdee: 2510 });
    const profile = makeProfile({ rate_kg_per_week: 0.5 });
    const newTargets = computeTargets(newTdee, profile);

    const sentence = explainTargetChange({
      previousTdee: null,
      newTdee,
      previousTargetKcal: null,
      newTargets,
      goalRateKgPerWeek: 0.5,
    });

    expect(sentence).toMatch(/first measured target/i);
    expect(sentence).toContain('2,510');
  });

  test('seeding data quality explains the estimate is not yet measured', () => {
    const newTdee = makeTDEEResult({ dataQuality: 'seeding', daysOfData: 3 });
    const profile = makeProfile();
    const newTargets = computeTargets(newTdee, profile);

    const sentence = explainTargetChange({
      previousTdee: null,
      newTdee,
      previousTargetKcal: null,
      newTargets,
      goalRateKgPerWeek: 0.5,
    });

    expect(sentence).toMatch(/still learning/i);
  });

  test('rail reason (deficit cap) is surfaced plainly, not hidden behind a generic sentence', () => {
    const newTdee = makeTDEEResult({ tdee: 2500 });
    const profile = makeProfile({ rate_kg_per_week: 1.5 }); // aggressive, trips the 25% deficit cap
    const newTargets = computeTargets(newTdee, profile);
    expect(newTargets.railReason).not.toBeNull();

    const sentence = explainTargetChange({
      previousTdee: makeTDEEResult({ tdee: 2490 }),
      newTdee,
      previousTargetKcal: 2100,
      newTargets,
      goalRateKgPerWeek: 1.5,
    });

    expect(sentence).toMatch(/limited to/i);
  });

  test('TDEE moved meaningfully: explanation cites the TDEE change, not a generic string', () => {
    const previousTdee = makeTDEEResult({ tdee: 2470, trendKgPerWeek: -0.42 });
    const newTdee = makeTDEEResult({ tdee: 2510, trendKgPerWeek: -0.42 }); // trend unchanged, TDEE rose 40
    const profile = makeProfile({ rate_kg_per_week: 0.5 });
    const previousTargets = computeTargets(previousTdee, profile);
    const newTargets = computeTargets(newTdee, profile);

    const sentence = explainTargetChange({
      previousTdee,
      newTdee,
      previousTargetKcal: previousTargets.targetKcal,
      newTargets,
      goalRateKgPerWeek: 0.5,
    });

    expect(sentence).toMatch(/daily burn/i);
    expect(sentence).toMatch(/rose/i);
    expect(sentence).not.toMatch(/target has been updated/i);
  });

  test('target essentially unchanged: says so neutrally', () => {
    const previousTdee = makeTDEEResult({ tdee: 2500, trendKgPerWeek: -0.42 });
    const newTdee = makeTDEEResult({ tdee: 2500.2, trendKgPerWeek: -0.42 });
    const profile = makeProfile({ rate_kg_per_week: 0.5 });
    const previousTargets = computeTargets(previousTdee, profile);
    const newTargets = computeTargets(newTdee, profile);

    const sentence = explainTargetChange({
      previousTdee,
      newTdee,
      previousTargetKcal: previousTargets.targetKcal,
      newTargets,
      goalRateKgPerWeek: 0.5,
    });

    expect(sentence).toMatch(/steady/i);
  });

  test('trend diverging from goal rate is cited when TDEE itself barely moved', () => {
    // TDEE nearly flat, but measured trend has drifted well below the goal
    // rate (losing faster than the goal) — the dominant driver should be
    // the trend/rate mismatch, not a TDEE claim.
    const previousTdee = makeTDEEResult({ tdee: 2500, trendKgPerWeek: -0.5 });
    const newTdee = makeTDEEResult({ tdee: 2500, trendKgPerWeek: -0.1 });
    const profile = makeProfile({ rate_kg_per_week: 0.5 });
    const previousTargets = computeTargets(previousTdee, profile);
    const newTargets = computeTargets(newTdee, profile);

    const sentence = explainTargetChange({
      previousTdee,
      newTdee,
      previousTargetKcal: previousTargets.targetKcal,
      newTargets,
      goalRateKgPerWeek: 0.5,
    });

    expect(sentence).toMatch(/trend/i);
  });
});

describe('adherenceLabel', () => {
  test('renders neutrally, never as a streak or failure framing', () => {
    const label = adherenceLabel(4, 7);
    expect(label).toBe('Logged 4/7 days');
    expect(label).not.toMatch(/miss|fail|broke|streak/i);
  });
});

describe('weekLabelFromDaysOfData', () => {
  test('day 1-7 is Week 1, day 8-14 is Week 2, etc.', () => {
    expect(weekLabelFromDaysOfData(1)).toBe('Week 1');
    expect(weekLabelFromDaysOfData(7)).toBe('Week 1');
    expect(weekLabelFromDaysOfData(8)).toBe('Week 2');
    expect(weekLabelFromDaysOfData(42)).toBe('Week 6');
  });
});

describe('daysUntilCheckIn', () => {
  // Fixed instants, never Date.now() — this is the same discipline the
  // engine's calibration tests apply to Math.random(): a boundary test
  // against the wall clock flakes, and a flaky boundary test gets deleted.
  const ACCEPTED_AT = 1_700_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;

  test('the day it is accepted, the full window remains', () => {
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT)).toBe(7);
    expect(CHECK_IN_DUE_MS).toBe(7 * DAY);
  });

  test('rounds a partial day UP, so it never says "0 days" before it is due', () => {
    // 6.5 days elapsed -> half a day left -> still "1 day", not "0".
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + 6.5 * DAY)).toBe(1);
    // Exactly 6 days elapsed -> exactly 1 day left.
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + 6 * DAY)).toBe(1);
    // A hair under: 6 days + 1ms elapsed -> still rounds to 1.
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + 6 * DAY + 1)).toBe(1);
  });

  test('the exact due instant and anything past it have no countdown', () => {
    // At the boundary the banner takes over; a countdown to a moment that
    // has already arrived is nonsense.
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + 7 * DAY)).toBeNull();
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + 7 * DAY + 1)).toBeNull();
    expect(daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + 400 * DAY)).toBeNull();
  });

  test('never having checked in yields no countdown, not a fabricated one', () => {
    // The failure this prevents: rendering "Target updates in 7 days" to a
    // brand-new user whose check-in is actually due right now.
    expect(daysUntilCheckIn(null, ACCEPTED_AT)).toBeNull();
    expect(daysUntilCheckIn(null, ACCEPTED_AT + 999 * DAY)).toBeNull();
  });

  test('is monotonic: each day that passes is one fewer', () => {
    const counts = [0, 1, 2, 3, 4, 5, 6].map((d) => daysUntilCheckIn(ACCEPTED_AT, ACCEPTED_AT + d * DAY));
    expect(counts).toEqual([7, 6, 5, 4, 3, 2, 1]);
  });
});

describe('checkInCountdownLabel', () => {
  test('singularises the last day', () => {
    expect(checkInCountdownLabel(1)).toBe('Target updates tomorrow');
    expect(checkInCountdownLabel(2)).toBe('Target updates in 2 days');
    expect(checkInCountdownLabel(7)).toBe('Target updates in 7 days');
  });

  test('nothing to announce renders nothing', () => {
    expect(checkInCountdownLabel(null)).toBeNull();
  });

  test('counts down to a recalculation, never to a deadline', () => {
    // CLAUDE.md: any pressure to log dishonestly to protect a number
    // poisons the engine's input. "X days left" is a deadline; this is a
    // note about when the engine next reconsiders.
    for (const days of [1, 2, 7]) {
      const label = checkInCountdownLabel(days) as string;
      expect(label).toMatch(/updates/i);
      expect(label).not.toMatch(/left|remaining|due in|hurry|don't miss|last chance/i);
    }
  });
});

describe('a changed goal or weekly rate is named as the reason', () => {
  test('a gain target accepted as a cut by an old build is corrected, and the sentence says why', () => {
    const tdee = makeTDEEResult({ tdee: 2769 });
    const profile = makeProfile({ goal: 'gain', rate_kg_per_week: -0.4 });
    const newTargets = computeTargets(tdee, profile);
    expect(newTargets.targetKcal).toBeGreaterThan(2769);

    const sentence = explainTargetChange({
      previousTdee: tdee,
      newTdee: tdee,
      previousTargetKcal: 2329,
      newTargets,
      goalRateKgPerWeek: -0.4,
      previousGoalRateKgPerWeek: 0.4,
    });

    expect(sentence).toContain('rose 880 kcal');
    expect(sentence).toContain('gaining 0.40 kg a week');
  });
});

describe('checkInTargets', () => {
  const thin = makeTDEEResult({ tdee: 2200, smoothedWeightKg: 52 });

  test('underweight with a lose-weight goal is offered maintenance, not a cut', () => {
    const plan = checkInTargets(thin, makeProfile({ height_cm: 178, goal: 'cut', rate_kg_per_week: 0.5 }));
    expect(plan.underweightHold).toBe(true);
    expect(plan.targets.targetKcal).toBeCloseTo(2200, 5);
  });

  test('otherwise it is the ordinary computation', () => {
    const profile = makeProfile({ height_cm: 178, goal: 'cut', rate_kg_per_week: 0.5 });
    const plan = checkInTargets(makeTDEEResult({ smoothedWeightKg: 80 }), profile);
    expect(plan.underweightHold).toBe(false);
    expect(plan.targets).toEqual(computeTargets(makeTDEEResult({ smoothedWeightKg: 80 }), profile));
  });
});

describe('checkInDataNote', () => {
  test('says nothing for an ordinary week', () => {
    expect(checkInDataNote({ loggedDaysInLast7: 5, lastWeighInISO: '2026-03-10', todayISO: '2026-03-12' })).toBeNull();
  });

  test('flags a skipped week and an old weigh-in, without an ISO date', () => {
    const note = checkInDataNote({ loggedDaysInLast7: 0, lastWeighInISO: '2026-02-01', todayISO: '2026-03-12' });
    expect(note).toMatch(/no food was logged/i);
    expect(note).toMatch(/last weigh-in was .*1 Feb/);
    expect(note).not.toContain('2026-02-01');
  });
});
