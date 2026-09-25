// ═══════════════════════════════════════════════════════════════════════
// The `is_complete` flag, end to end through the real database.
//
// `intakeRepo.setComplete` was the only writer of `is_complete = 0` and
// had zero callers outside tests, while `recomputeDay` defaults a day to
// complete the moment it is first touched. So a day where someone logged
// breakfast and stopped was a permanently-marked-complete 400 kcal
// observation at the highest recency weight in the 14-day half-life
// window. DayCompletenessNote gives the owner the correction; this is the
// test that the correction does what PRD §4.4 says it does.
//
// Both halves are asserted, because both halves are the point:
//   1. the flagged day leaves the INTAKE series, and
//   2. its WEIGHT reading still counts.
//
// Half of one without the other is the bug: excluding the weight too
// would throw away a real measurement (CLAUDE.md: "Missing data is never
// imputed" — partial logs drop out of the intake series, their weight
// reading still counts), and keeping the intake is the original defect.
//
// Deliberately driven through the real schema, the real repos, and the
// real `filterIntakeForEngine` → `computeTDEE` seam that useEngine uses
// (see useEngine.ts) — a unit test of `setComplete`'s UPDATE statement
// would prove nothing about what the engine ends up seeing. No PRNG is
// needed: the series is exact (no noise), so every assertion below is an
// equality, not a tolerance that could flake.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations } from '../../db/migrations';
import { createTestDatabase } from '../../db/__tests__/testDb';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as weightRepo from '../../db/repositories/weightRepo';
import * as intakeRepo from '../../db/repositories/intakeRepo';
import type { Database } from '../../db/database';
import { addDaysISO } from '../../engine/date';
import { filterIntakeForEngine } from '../engineInput';
import { computeTDEE } from '../../engine/tdee';
import type { DayIntake, TDEEResult, UserProfile, WeightLog } from '../../engine/types';

/** Well after the series, so engineInput's Rule 1 ("today is never a completed observation") can never apply to any day under test — that rule is not what's being measured here. */
const TODAY = '2026-09-05';
const SERIES_START = '2026-08-01';
const SERIES_DAYS = 35;
/** The last day of the series — the day someone logs breakfast, gets distracted, and closes the app. */
const PARTIAL_DAY = addDaysISO(SERIES_START, SERIES_DAYS - 1);

const PROFILE: UserProfile = {
  height_cm: 178,
  birth_year: 1991,
  sex: 'male',
  goal: 'cut',
  rate_kg_per_week: -0.5,
  activity_seed: 'lightly_active',
  protein_override: null,
  units: 'metric',
};

/** A day's worth of food as one entry; only the date and kcal vary. */
function meal(id: string, date: string, kcal: number) {
  return {
    id,
    date,
    logged_at: 1000,
    name: 'Test meal',
    grams: 100,
    kcal,
    protein_g: Math.round((kcal * 0.3) / 4),
    carbs_g: Math.round((kcal * 0.4) / 4),
    fat_g: Math.round((kcal * 0.3) / 9),
    source: 'manual' as const,
    confidence: 'exact' as const,
  };
}

type SeedOptions = {
  /** Skip the partial day's food_entry row entirely — the counterfactual "that day was never logged" database. */
  omitPartialDayEntry?: boolean;
  /** Skip the partial day's weight_log row — used to prove that reading is genuinely part of the weight series. */
  omitPartialDayWeight?: boolean;
};

/**
 * Builds a database with a 35-day, noise-free history whose true trend is
 * exactly -0.1 kg/day, and returns it.
 */
async function seedDb(options: SeedOptions = {}): Promise<Database> {
  const db = createTestDatabase();
  await runMigrations(db);

  for (let i = 0; i < SERIES_DAYS; i += 1) {
    const date = addDaysISO(SERIES_START, i);
    const isPartialDay = date === PARTIAL_DAY;

    if (!(isPartialDay && options.omitPartialDayWeight)) {
      // 80.0 kg falling 0.1 kg/day.
      await weightRepo.upsertWeight(db, { date, weight_kg: 80 - 0.1 * i });
    }

    if (isPartialDay) {
      if (!options.omitPartialDayEntry) {
        // Breakfast and nothing else — 400 of the usual 2500 kcal.
        await foodRepo.addEntry(db, meal(`partial-${date}`, date, 400));
      }
      continue;
    }

    await foodRepo.addEntry(db, meal(`e-${date}`, date, 2500));
  }

  return db;
}

/**
 * Mirrors useEngine's own assembly (intakeRepo.getRange → DayIntake[],
 * weightRepo.getRange → WeightLog[], then filterIntakeForEngine →
 * computeTDEE) so the assertion is about the number the Today screen
 * would actually show, not about a shortcut only this test takes.
 */
async function runEngine(db: Database): Promise<TDEEResult> {
  const [intakeRows, weightRows] = await Promise.all([
    intakeRepo.getRange(db, '2000-01-01', '2100-01-01'),
    weightRepo.getRange(db, '2000-01-01', '2100-01-01'),
  ]);

  const intake: DayIntake[] = intakeRows.map((r) => ({
    date: r.date,
    kcal: r.kcal ?? 0,
    protein_g: r.protein_g ?? 0,
    carbs_g: r.carbs_g ?? 0,
    fat_g: r.fat_g ?? 0,
    is_complete: r.is_complete !== 0,
  }));
  const weights: WeightLog[] = weightRows.map((w) => ({
    date: w.date,
    weight_kg: w.weight_kg,
    confounder: w.confounder,
  }));

  return computeTDEE(filterIntakeForEngine(intake, TODAY), weights, PROFILE);
}

describe('day completeness — the flag the engine reads', () => {
  it('logs a partly-logged day as COMPLETE by default, which is the hole this closes', async () => {
    const db = await seedDb();

    // Not asserted as correct behaviour — asserted so the defect's
    // precondition is pinned. If recomputeDay's first-touch default ever
    // changes, this test should fail and make someone look here.
    const day = await intakeRepo.getDay(db, PARTIAL_DAY);
    expect(day?.is_complete).toBe(1);
    expect(day?.kcal).toBe(400);

    const result = await runEngine(db);
    // The 400 kcal day is inside the window, dragging the mean down.
    expect(result.loggedDaysInWindow).toBe(SERIES_DAYS);
  });

  it('drops the flagged day from the intake series, exactly as if it had never been logged', async () => {
    const db = await seedDb();
    const counterfactual = await seedDb({ omitPartialDayEntry: true });

    await intakeRepo.setComplete(db, PARTIAL_DAY, false);

    const flagged = await runEngine(db);
    const neverLogged = await runEngine(counterfactual);

    expect(flagged.loggedDaysInWindow).toBe(SERIES_DAYS - 1);
    // The strong form of "dropped from the series": the engine's output is
    // identical to a history in which that day's intake row does not exist
    // at all. Not merely "moved in the right direction" — indistinguishable.
    expect(flagged.tdee).toBeCloseTo(neverLogged.tdee, 6);
    expect(flagged.smoothedWeightKg).toBeCloseTo(neverLogged.smoothedWeightKg, 6);
    expect(flagged.trendKgPerWeek).toBeCloseTo(neverLogged.trendKgPerWeek, 6);
    expect(flagged.daysOfData).toBe(neverLogged.daysOfData);
  });

  it('still counts the flagged day’s WEIGHT reading — the other half, and the one that must not regress', async () => {
    const db = await seedDb();
    await intakeRepo.setComplete(db, PARTIAL_DAY, false);

    // Same intake (the day is flagged in both), same flag — the only
    // difference is whether that day's weight reading exists.
    const withReading = await runEngine(db);
    const withoutReadingCounterfactual = await seedDb({ omitPartialDayWeight: true });
    await intakeRepo.setComplete(withoutReadingCounterfactual, PARTIAL_DAY, false);
    const withoutReading = await runEngine(withoutReadingCounterfactual);

    // The weight series genuinely differs, so the reading is demonstrably
    // not being discarded along with the intake.
    expect(withReading.daysOfData).toBe(SERIES_DAYS);
    expect(withoutReading.daysOfData).toBe(SERIES_DAYS - 1);
    expect(withReading.trendKgPerWeek).not.toBeCloseTo(withoutReading.trendKgPerWeek, 6);

    // And it differs in the direction that proves the reading was used:
    // with the reading present, the filter's estimate for that day is
    // anchored to the real measurement; without it, the filter can only
    // predict forward from the day before.
    const trueLastWeight = 80 - 0.1 * (SERIES_DAYS - 1);
    expect(Math.abs(withReading.smoothedWeightKg - trueLastWeight)).toBeLessThan(
      Math.abs(withoutReading.smoothedWeightKg - trueLastWeight)
    );

    // The intake half is unaffected by the weight half — the two are
    // independent, which is the whole shape of the fix.
    expect(withReading.loggedDaysInWindow).toBe(SERIES_DAYS - 1);
    expect(withoutReading.loggedDaysInWindow).toBe(SERIES_DAYS - 1);
  });

  it('is reversible — re-marking the day complete puts it straight back in the series', async () => {
    const db = await seedDb();

    await intakeRepo.setComplete(db, PARTIAL_DAY, false);
    expect((await runEngine(db)).loggedDaysInWindow).toBe(SERIES_DAYS - 1);

    await intakeRepo.setComplete(db, PARTIAL_DAY, true);
    expect((await runEngine(db)).loggedDaysInWindow).toBe(SERIES_DAYS);
  });

  it('survives a later recompute — logging more food does not silently un-flag the day', async () => {
    const db = await seedDb();
    await intakeRepo.setComplete(db, PARTIAL_DAY, false);

    // The user comes back and adds the rest of the day. recomputeDay must
    // preserve the flag (intakeRepo's header states this explicitly); if it
    // ever stopped, the next food entry would quietly re-include a day the
    // owner had already told Joule to ignore.
    await foodRepo.addEntry(db, meal(`late-${PARTIAL_DAY}`, PARTIAL_DAY, 1800));

    const day = await intakeRepo.getDay(db, PARTIAL_DAY);
    expect(day?.is_complete).toBe(0);
    expect(day?.kcal).toBe(2200);
    expect((await runEngine(db)).loggedDaysInWindow).toBe(SERIES_DAYS - 1);
  });

  it('marks a day partial even when it has no row yet, rather than no-op’ing', async () => {
    const db = await seedDb();
    const untouched = addDaysISO(SERIES_START, -30); // a date nothing has ever touched

    expect(await intakeRepo.getDay(db, untouched)).toBeNull();
    await intakeRepo.setComplete(db, untouched, false);

    const day = await intakeRepo.getDay(db, untouched);
    expect(day).not.toBeNull();
    expect(day?.is_complete).toBe(0);
    // All-zero and excluded — engineInput's empty-rollup rule already
    // covers the numbers; the flag is what stops it being read as a
    // measured zero if entries are added later.
    expect((await runEngine(db)).loggedDaysInWindow).toBe(SERIES_DAYS);
  });
});
