import { buildDayNutrients,
  splitByData, formatCoverage, formatNutrientAmount, nutrientSexFromProfile } from '../nutrientReport';
import type { FoodNutrientRow } from '../../db/repositories/nutrientRepo';

const row = (entry: string, nutrient: string, amount: number, source: FoodNutrientRow['source'] = 'label'): FoodNutrientRow => ({
  food_entry_id: entry,
  saved_food_id: null,
  nutrient_id: nutrient,
  amount_per_100g: amount,
  source,
});

const line = (lines: ReturnType<typeof buildDayNutrients>, id: string) => lines.find((l) => l.def.id === id)!;

describe('buildDayNutrients', () => {
  const entries = [
    { id: 'a', grams: 200 },
    { id: 'b', grams: 50 },
    { id: 'c', grams: 100 },
  ];

  it('scales per-100g amounts by each entry’s grams and sums them', () => {
    const lines = buildDayNutrients(entries, [row('a', 'iron', 2), row('b', 'iron', 4)], 'male');
    expect(line(lines, 'iron').total).toBeCloseTo(2 * 2 + 4 * 0.5, 10); // 6 mg
  });

  it('reports coverage: only entries with a value contribute, and the total is flagged partial', () => {
    const lines = buildDayNutrients(entries, [row('a', 'iron', 2), row('b', 'iron', 4)], 'male');
    const iron = line(lines, 'iron');
    expect(iron.contributing).toBe(2);
    expect(iron.totalEntries).toBe(3);
    expect(iron.partial).toBe(true);
  });

  it('an unlogged nutrient is null (unknown), never 0, and has no fraction', () => {
    const lines = buildDayNutrients(entries, [row('a', 'iron', 2)], 'male');
    const zinc = line(lines, 'zinc');
    expect(zinc.total).toBeNull();
    expect(zinc.contributing).toBe(0);
    expect(zinc.fraction).toBeNull();
  });

  it('an explicit 0 is a real value: it counts as contributing and totals 0', () => {
    const sodium = line(buildDayNutrients(entries, [row('a', 'sodium', 0)], 'male'), 'sodium');
    expect(sodium.total).toBe(0);
    expect(sodium.contributing).toBe(1);
  });

  it('not partial once every entry contributed', () => {
    const all = entries.map((e) => row(e.id, 'calcium', 100));
    expect(line(buildDayNutrients(entries, all, 'female'), 'calcium').partial).toBe(false);
  });

  it('counts how many contributing entries are estimates', () => {
    const lines = buildDayNutrients(
      entries,
      [row('a', 'iron', 2, 'estimate'), row('b', 'iron', 2, 'label'), row('c', 'iron', 2, 'database')],
      'male'
    );
    expect(line(lines, 'iron').estimated).toBe(1);
  });

  it('picks the reference for the profile’s sex, and gives none when sex is unknown or no NRV exists', () => {
    const rows = [row('a', 'iron', 4), row('a', 'sugars', 10)];
    expect(line(buildDayNutrients(entries, rows, 'male'), 'iron').reference).toBe(8);
    expect(line(buildDayNutrients(entries, rows, 'female'), 'iron').reference).toBe(18);
    expect(line(buildDayNutrients(entries, rows, null), 'iron').reference).toBeNull();
    expect(line(buildDayNutrients(entries, rows, 'male'), 'sugars').reference).toBeNull();
    expect(line(buildDayNutrients(entries, rows, 'male'), 'sugars').fraction).toBeNull();
  });

  it('computes the fraction of the reference without capping it', () => {
    const iron = line(buildDayNutrients(entries, [row('a', 'iron', 8)], 'male'), 'iron'); // 16 mg vs 8
    expect(iron.fraction).toBeCloseTo(2, 10);
  });

  it('ignores rows for entries not in the day, unknown nutrient ids, saved-food rows and bad amounts', () => {
    const rows: FoodNutrientRow[] = [
      row('ghost', 'iron', 99),
      row('a', 'selenium', 5),
      { ...row('a', 'iron', 3), food_entry_id: null, saved_food_id: 's1' },
      row('a', 'zinc', -4),
      row('a', 'calcium', NaN),
    ];
    const lines = buildDayNutrients(entries, rows, 'male');
    expect(lines.every((l) => l.total === null)).toBe(true);
  });

  it('returns one line per registry nutrient even for an empty day', () => {
    const lines = buildDayNutrients([], [], null);
    expect(lines).toHaveLength(16);
    expect(lines.every((l) => l.total === null && l.totalEntries === 0)).toBe(true);
  });
});

describe('formatting', () => {
  it('formats coverage', () => {
    expect(formatCoverage(5, 8)).toBe('5 of 8 entries');
    expect(formatCoverage(1, 1)).toBe('1 of 1 entry');
    expect(formatCoverage(0, 0)).toBe('No entries logged');
  });
  it('formats amounts in the nutrient unit at a sensible precision', () => {
    expect(formatNutrientAmount(2000, 'mg')).toBe('2,000 mg');
    expect(formatNutrientAmount(0.25, 'µg')).toBe('0.25 µg');
    expect(formatNutrientAmount(12.34, 'g')).toBe('12.3 g');
    expect(formatNutrientAmount(324.4, 'mg')).toBe('324 mg');
  });
  it('maps profile sex', () => {
    expect(nutrientSexFromProfile('female')).toBe('female');
    expect(nutrientSexFromProfile('other')).toBeNull();
    expect(nutrientSexFromProfile(undefined)).toBeNull();
  });
});

describe('splitByData', () => {
  it('separates nutrients nothing had a value for', () => {
    const lines = buildDayNutrients([{ id: 'a', grams: 100 }], [], 'male');
    const { known, missing } = splitByData(lines);
    expect(known).toHaveLength(0);
    expect(missing).toEqual(lines.map((l) => l.def.label));
  });
});
