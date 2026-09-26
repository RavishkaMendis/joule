import * as weightRepo from '../weightRepo';
import { freshDb } from './testHelpers';
import type { Database } from '../../database';
import { runKalmanFilter } from '../../../engine/kalman';

describe('weightRepo', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('upserts by date: one reading per day', async () => {
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80.5 });
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80.9 });

    const row = await weightRepo.getByDate(db, '2026-08-01');
    expect(row?.weight_kg).toBe(80.9);

    const all = await weightRepo.getAll(db);
    expect(all).toHaveLength(1);
  });

  it('defaults source to manual and confounder to null', async () => {
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80 });
    const row = await weightRepo.getByDate(db, '2026-08-01');
    expect(row?.source).toBe('manual');
    expect(row?.confounder).toBeNull();
  });

  it('reads a date range inclusive and ascending', async () => {
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80 });
    await weightRepo.upsertWeight(db, { date: '2026-08-03', weight_kg: 79.5 });
    await weightRepo.upsertWeight(db, { date: '2026-08-02', weight_kg: 79.8 });
    await weightRepo.upsertWeight(db, { date: '2026-08-10', weight_kg: 78 });

    const range = await weightRepo.getRange(db, '2026-08-01', '2026-08-03');
    expect(range.map((r) => r.date)).toEqual(['2026-08-01', '2026-08-02', '2026-08-03']);
  });

  it('deletes a reading', async () => {
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80 });
    await weightRepo.deleteWeight(db, '2026-08-01');
    expect(await weightRepo.getByDate(db, '2026-08-01')).toBeNull();
  });

  it('sets and clears a confounder', async () => {
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80 });
    await weightRepo.setConfounder(db, '2026-08-01', 'alcohol');
    expect((await weightRepo.getByDate(db, '2026-08-01'))?.confounder).toBe('alcohol');

    await weightRepo.clearConfounder(db, '2026-08-01');
    expect((await weightRepo.getByDate(db, '2026-08-01'))?.confounder).toBeNull();
  });

  // ⚠️ This test exists because WeightHistoryScreen TELLS THE USER, in its
  // delete confirmation, that "the trend will carry on without it — a
  // missing day is just a missing day to the engine, never a zero". That
  // is a factual claim made to a person about to delete their own data,
  // and until now nothing verified it. If the engine ever started imputing
  // a removed reading as 0 kg, the smoothed line would collapse toward
  // zero on that day and the copy would be a lie — in the one place a lie
  // costs the user real data.
  it('deleting a reading leaves the trend treating that day as MISSING, never as 0 kg', async () => {
    for (const [date, kg] of [
      ['2026-08-01', 80.0],
      ['2026-08-02', 80.1],
      ['2026-08-03', 80.2],
      ['2026-08-04', 80.1],
      ['2026-08-05', 80.0],
    ] as const) {
      await weightRepo.upsertWeight(db, { date, weight_kg: kg });
    }

    await weightRepo.deleteWeight(db, '2026-08-03');

    const remaining = await weightRepo.getAll(db);
    expect(remaining.map((r) => r.date)).not.toContain('2026-08-03');

    const { series } = runKalmanFilter(remaining);
    const deletedDay = series.find((d) => d.date === '2026-08-03');
    // The day is still ON the axis (the filter runs a prediction step for
    // it rather than skipping it) — that is the correct behaviour, and the
    // distinction this test is really about.
    expect(deletedDay).toBeDefined();
    // The point: its smoothed value is carried by its neighbours, nowhere
    // near the 0 kg an imputed zero would drag it toward.
    expect(deletedDay!.smoothedWeightKg).toBeGreaterThan(78);
    expect(deletedDay!.smoothedWeightKg).toBeLessThan(82);
  });

  it('editing a 3-week-old reading updates it in place (PRD §10)', async () => {
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80, confounder: 'travel' });
    // three weeks later, correct the value
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80.2, confounder: null });

    const row = await weightRepo.getByDate(db, '2026-08-01');
    expect(row?.weight_kg).toBe(80.2);
    expect(row?.confounder).toBeNull();
  });
});
