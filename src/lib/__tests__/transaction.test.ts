// ═══════════════════════════════════════════════════════════════════════
// inTransaction — the test that would have caught the partial-save bug.
//
// The defect (owner-visible, found by a whole-codebase audit):
// ConfirmSheet's confirm loop wrote its rows one at a time with no
// transaction and no `catch`. A five-item meal photo failing on item 3
// left items 1-2 permanently in `food_entry`, with the sheet still open
// and nothing said — so the user either tapped Log again and duplicated
// them, or backed out believing nothing had saved.
//
// Deliberately exercised against the REAL schema and the REAL
// `foodRepo.addEntry`, not a toy table: the thing being asserted is that
// a half-written meal can't reach `day_intake`, and `foodRepo.addEntry`
// is what triggers `intakeRepo.recomputeDay`. A fake would prove nothing
// about the path that actually broke.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations } from '../../db/migrations';
import { createTestDatabase } from '../../db/__tests__/testDb';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as intakeRepo from '../../db/repositories/intakeRepo';
import type { Database } from '../../db/database';
import { inTransaction } from '../transaction';

async function freshDb(): Promise<Database> {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

/** A minimal well-formed entry; only the name and id need to vary per row. */
function entry(id: string, name: string, date = '2026-08-01') {
  return {
    id,
    date,
    logged_at: 1000,
    name,
    grams: 100,
    kcal: 200,
    protein_g: 10,
    carbs_g: 20,
    fat_g: 5,
    source: 'manual' as const,
    confidence: 'exact' as const,
  };
}

async function countEntries(db: Database, date = '2026-08-01'): Promise<number> {
  const day = await intakeRepo.getDay(db, date);
  return day?.kcal ?? 0;
}

describe('inTransaction', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('commits every write when the work resolves', async () => {
    await inTransaction(db, async () => {
      await foodRepo.addEntry(db, entry('e1', 'Oats'));
      await foodRepo.addEntry(db, entry('e2', 'Banana'));
    });

    // 200 + 200, rolled up by recomputeDay on each addEntry.
    expect(await countEntries(db)).toBe(400);
  });

  it('returns the work callback’s value', async () => {
    const result = await inTransaction(db, async () => 'done');
    expect(result).toBe('done');
  });

  it('rolls the whole meal back when a later row fails', async () => {
    await expect(
      inTransaction(db, async () => {
        await foodRepo.addEntry(db, entry('e1', 'Oats'));
        await foodRepo.addEntry(db, entry('e2', 'Banana'));
        // The kind of failure a real capture could hit: a duplicate
        // primary key. Thrown by SQLite, not by a hand-rolled `throw`,
        // so this also proves the rollback happens on a genuine engine
        // error rather than only on an artificial one.
        await foodRepo.addEntry(db, entry('e1', 'Oats (duplicate id)'));
      })
    ).rejects.toThrow();

    // Nothing landed — not the two that "succeeded", and not a stale
    // day_intake rollup representing them. This is the assertion the
    // real bug failed: before the fix, this was 400 and the day read as
    // a complete, fully-logged 400 kcal day.
    expect(await countEntries(db)).toBe(0);
    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM food_entry');
    expect(rows).toHaveLength(0);
  });

  it('leaves the connection usable after a rollback', async () => {
    await expect(
      inTransaction(db, async () => {
        await foodRepo.addEntry(db, entry('e1', 'Oats'));
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');

    // A failed transaction must not leave the database stuck inside one —
    // a later write has to work normally, and be committed on its own.
    await inTransaction(db, async () => {
      await foodRepo.addEntry(db, entry('e9', 'Rice'));
    });
    expect(await countEntries(db)).toBe(200);
  });

  it('rethrows the original error, never the rollback’s', async () => {
    // A rollback that itself fails (dropped connection, closed database)
    // must not replace the error that actually explains what went wrong.
    const failingRollback: Database = {
      ...db,
      execAsync: async (source: string) => {
        if (source.trim().toUpperCase() === 'ROLLBACK') {
          throw new Error('rollback failed: database is closed');
        }
        return db.execAsync(source);
      },
    };

    await expect(
      inTransaction(failingRollback, async () => {
        throw new Error('the real problem');
      })
    ).rejects.toThrow('the real problem');
  });

  it('rolls back rather than committing when the work rejects before any write', async () => {
    await expect(
      inTransaction(db, async () => {
        throw new Error('nothing attempted');
      })
    ).rejects.toThrow('nothing attempted');

    const rows = await db.getAllAsync<{ id: string }>('SELECT id FROM food_entry');
    expect(rows).toHaveLength(0);
  });
});

describe('overlapping transactions on the shared connection', () => {
  const day = (date: string, kcal: number) => (db: Database) => async () => {
    await db.runAsync('INSERT INTO day_intake (date, kcal) VALUES (?, ?)', [date, kcal]);
    await new Promise((r) => setTimeout(r, 5));
    await db.runAsync('UPDATE day_intake SET protein_g = 1 WHERE date = ?', [date]);
  };

  test('two saves started together both land', async () => {
    const db = await freshDb();
    await Promise.all([inTransaction(db, day('2026-01-01', 1)(db)), inTransaction(db, day('2026-01-02', 2)(db))]);
    expect(await db.getAllAsync('SELECT date, kcal, protein_g FROM day_intake ORDER BY date')).toEqual([
      expect.objectContaining({ date: '2026-01-01', kcal: 1, protein_g: 1 }),
      expect.objectContaining({ date: '2026-01-02', kcal: 2, protein_g: 1 }),
    ]);
  });

  test('one failing neither blocks nor undoes the next', async () => {
    const db = await freshDb();
    const bad = inTransaction(db, async () => {
      await db.runAsync("INSERT INTO day_intake (date, kcal) VALUES ('2026-01-01', 1)");
      throw new Error('boom');
    });
    const good = inTransaction(db, day('2026-01-02', 2)(db));
    await expect(bad).rejects.toThrow('boom');
    await good;
    expect(await db.getAllAsync('SELECT date FROM day_intake')).toEqual([{ date: '2026-01-02' }]);
  });
});
