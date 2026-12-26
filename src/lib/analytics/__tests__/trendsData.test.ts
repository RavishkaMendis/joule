import { buildTrendsData, resetTrendsCacheForTesting, warmTrendsCache, type TrendsInput } from '../trendsData';
import { computeTDEE } from '../../../engine/tdee';
import type { UserProfile } from '../../../engine/types';
import { addDaysISO } from '../../../engine/date';
import { ENGINE_HISTORY_WINDOW_DAYS, filterIntakeForEngine, toDayIntake, toWeightLog } from '../../engineInput';
import { pickCutoffDates } from '../../trendsChartMath';
import { seriesSummary } from '../../../components/charts/chartSummary';

const TODAY = '2026-12-26';
const PROFILE: UserProfile = {
  height_cm: 178,
  birth_year: 1995,
  sex: 'male',
  goal: 'cut',
  rate_kg_per_week: -0.4,
  activity_seed: 'lightly_active',
  protein_override: null,
  units: 'metric',
};

const day = (ago: number) => addDaysISO(TODAY, -ago);
const food = (ago: number, kcal = 2500, is_complete = 1) => ({
  date: day(ago),
  kcal,
  protein_g: kcal / 16,
  carbs_g: kcal / 10,
  fat_g: kcal / 40,
  is_complete,
});
const weigh = (ago: number, kg: number) => ({ date: day(ago), weight_kg: kg, confounder: null });

function input(over: Partial<TrendsInput> = {}): TrendsInput {
  return {
    today: TODAY,
    range: '12w',
    intakeRows: [],
    weightRows: [],
    profile: PROFILE,
    targetKcal: 2200,
    proteinTargetG: 160,
    foodEntries: [],
    externalRows: [],
    ...over,
  };
}

/** `length` days ending today, deterministic wobble so it is not a flat line. */
function history(length: number) {
  const agos = Array.from({ length }, (_, i) => length - 1 - i);
  return {
    intakeRows: agos.map((a) => food(a, 2400 + ((a * 37) % 200))),
    weightRows: agos.map((a) => weigh(a, 80 + a * 0.02 + ((a * 13) % 7) / 10)),
  };
}

beforeEach(resetTrendsCacheForTesting);

describe('the window starts when the person did', () => {
  test('45 days in, the window is 45 days, not 61 or 84', () => {
    const d = buildTrendsData(input(history(45)));
    expect(d.windowStart).toBe(day(44));
    expect(d.windowDays).toBe(45);
    expect(d.loggedDays).toBe(45);
  });

  test('day one reads 1 of 1', () => {
    const d = buildTrendsData(input({ intakeRows: [food(0, 500)] }));
    expect([d.loggedDays, d.windowDays]).toEqual([1, 1]);
  });

  test('a morning with nothing logged yet is not a missed day', () => {
    const d = buildTrendsData(input({ intakeRows: [food(2), food(1)] }));
    expect([d.loggedDays, d.windowDays]).toEqual([2, 2]);
    expect(d.windowEnd).toBe(day(1));
  });

  test('no data at all', () => {
    const d = buildTrendsData(input());
    expect(d.hasAnyData).toBe(false);
    expect(d.latestTdee).toBeNull();
    expect(d.weeklyRollup).toEqual([]);
  });

  test('a 4-week range is at most 28 days', () => {
    expect(buildTrendsData(input({ ...history(200), range: '4w' })).windowDays).toBe(28);
    expect(buildTrendsData(input({ ...history(200), range: 'all' })).windowDays).toBe(200);
  });
});

describe('unfinished days stay out of averages and lines', () => {
  // Today and a part-logged day are tiny; every complete day is 2500.
  const rows = [food(9), food(8), food(7), food(6), food(5, 300, 0), food(4), food(3), food(2), food(1), food(0, 200)];
  const d = buildTrendsData(input({ intakeRows: rows, weightRows: [weigh(9, 80), weigh(0, 80)] }));

  test('energy balance has no point for them', () => {
    const at = (date: string) => d.energyBalanceSeries.find((p) => p.date === date)!;
    expect(at(TODAY).intakeKcal).toBeNull();
    expect(at(day(5)).intakeKcal).toBeNull();
    expect(at(day(4)).intakeKcal).toBe(2500);
  });

  test('weekly, weekday and protein averages ignore them', () => {
    for (const row of d.weeklyRollup) {
      if (row.avgIntakeKcal !== null) expect(row.avgIntakeKcal).toBe(2500);
    }
    for (const p of d.dayOfWeekPattern) if (p.avgKcal !== null) expect(p.avgKcal).toBe(2500);
    expect(d.proteinConsistency.loggedDays).toBe(8);
    expect(d.proteinConsistency.avgProteinG).toBeCloseTo(2500 / 16);
  });

  test('but they still count as logged, drawn as unfinished', () => {
    expect(d.loggedDays).toBe(10);
    expect(d.adherenceSeries.find((a) => a.date === TODAY)).toMatchObject({ loggedKcal: 200, isComplete: false });
    expect(d.weeklyRollup.reduce((n, r) => n + r.daysLogged, 0)).toBe(10);
  });

  test('a day whose entries were all deleted is a gap', () => {
    const emptied = { date: day(1), kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, is_complete: 1 };
    const out = buildTrendsData(input({ intakeRows: [food(2), emptied] }));
    expect(out.loggedDays).toBe(1);
  });
});

describe('weight', () => {
  test('a week with no weigh-in shows no weight change', () => {
    const d = buildTrendsData(input({ intakeRows: [food(20), food(10), food(1)], weightRows: [weigh(30, 81), weigh(0, 80)] }));
    expect(d.weeklyRollup.every((r) => r.weightChangeKg === null)).toBe(true);
  });

  test('a last weigh-in older than the range is still known', () => {
    const d = buildTrendsData(input({ range: '4w', intakeRows: [food(1)], weightRows: [weigh(60, 82)] }));
    expect(d.weightSeries).toEqual([]);
    expect(d.latestTrendKg).toBe(82);
    expect(d.latestWeighIn).toBe(day(60));
  });
});

describe('daily burn', () => {
  /** What Today (useEngine) computes, evaluated independently and uncached. */
  function asToday(cutoff: string, rows: ReturnType<typeof history>) {
    const from = addDaysISO(cutoff, -ENGINE_HISTORY_WINDOW_DAYS);
    const inside = (r: { date: string }) => r.date >= from && r.date <= cutoff;
    return computeTDEE(
      filterIntakeForEngine(rows.intakeRows.map(toDayIntake), TODAY).filter(inside),
      rows.weightRows.map(toWeightLog).filter(inside),
      PROFILE
    );
  }

  test('the headline and every chart point equal an uncached computeTDEE, cached or not', () => {
    const rows = history(200);
    const first = buildTrendsData(input({ ...rows, range: 'all' }));
    const again = buildTrendsData(input({ ...rows, range: 'all' }));
    expect(again).toEqual(first);
    expect(first.latestTdee).toEqual(asToday(TODAY, rows));
    for (const p of first.tdeeSeries) {
      const r = asToday(p.date, rows);
      expect([p.tdee, p.confidenceLow, p.confidenceHigh]).toEqual([r.tdee, r.confidenceLow, r.confidenceHigh]);
    }
  });

  test('recent weeks read the same whatever the range', () => {
    const rows = history(400);
    const short = buildTrendsData(input({ ...rows, range: '4w' }));
    const all = buildTrendsData(input({ ...rows, range: 'all' }));
    expect(short.weeklyRollup.at(-2)).toEqual(all.weeklyRollup.at(-2));
    expect(all.weeklyRollup).toHaveLength(12);
  });

  test('cutoffs keep the first day and today, and stay bounded', () => {
    for (const total of [0, 1, 20, 21, 85, 730]) {
      const dates = pickCutoffDates(day(total), TODAY);
      expect([dates[0], dates.at(-1)]).toEqual([day(total), TODAY]);
      expect(dates.length).toBeLessThan(35);
    }
  });

  test('most of yesterday\'s cutoffs are reused tomorrow', () => {
    const before = new Set(pickCutoffDates(day(200), day(1)));
    const reused = pickCutoffDates(day(200), TODAY).filter((d) => before.has(d));
    expect(reused.length).toBeGreaterThan(pickCutoffDates(day(200), TODAY).length - 4);
  });

  test('warming the cache changes no number', async () => {
    const rows = input({ ...history(150), range: 'all' });
    const direct = buildTrendsData(rows);
    resetTrendsCacheForTesting();
    let pauses = 0;
    await warmTrendsCache(rows, async () => void pauses++);
    expect(pauses).toBeGreaterThan(10);
    expect(buildTrendsData(rows)).toEqual(direct);
  });
});

describe('impossible stored details', () => {
  test('no daily burn rather than a nonsense one, as on Today', () => {
    const d = buildTrendsData(input({ ...history(30), profile: { ...PROFILE, height_cm: 5.9 } }));
    expect(d.detailsProblem).not.toBeNull();
    expect(d.latestTdee).toBeNull();
    expect(d.tdeeSeries).toEqual([]);
    expect(d.loggedDays).toBe(30);
  });
});

describe('screen-reader summaries', () => {
  test('one sentence, formatted dates, never ISO', () => {
    const text = seriesSummary('Weight trend', [{ date: day(10), value: 82 }, { date: TODAY, value: 80.44 }], 'kg', 1);
    expect(text).toBe('Weight trend: from 82.0 kg on 16 Dec to 80.4 kg on 26 Dec.');
    expect(seriesSummary('Daily burn', [], 'kcal')).toBe('Daily burn: nothing to show yet.');
  });
});
