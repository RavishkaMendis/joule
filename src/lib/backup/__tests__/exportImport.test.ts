// The shared file restores, the spreadsheet export is one real zip, and a CSV
// import can't double days, take nonsense, or write half a file.

const mockShared: { uri: string; contents: string }[] = [];
jest.mock('expo-sharing', () => ({
  isAvailableAsync: async () => true,
  shareAsync: async (uri: string) => {
    const { File } = jest.requireActual('expo-file-system');
    mockShared.push({ uri, contents: await new File(uri).text() });
  },
}));

import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { freshDb } from '../../../db/repositories/__tests__/testHelpers';
import * as foodRepo from '../../../db/repositories/foodRepo';
import * as weightRepo from '../../../db/repositories/weightRepo';
import {
  importWeightLogCsv,
  importDayIntakeCsv,
  planDayIntakeImport,
  commitImport,
  exportTableCsv,
} from '../../../db/export';
import { exportJsonAndShare, buildCsvZip } from '../../exportActions';
import { parseSnapshot } from '../snapshot';
import { restoreFromSnapshot } from '../restore';
import { toCsv } from '../../csv';
import { resetTargetsStoreForTesting } from '../../targetsStore';
import { resetOnboardingStoreForTesting } from '../../onboardingActions';
import { resetCheckInHistoryForTesting } from '../../checkInHistory';
import { resetNotificationSettingsStoreForTesting } from '../../notifications/settingsStore';
import { resetTargetOverrideForTesting } from '../../targetOverrideStore';
import type { Database } from '../../../db/database';

beforeEach(() => {
  resetTargetsStoreForTesting();
  resetOnboardingStoreForTesting();
  resetCheckInHistoryForTesting();
  resetNotificationSettingsStoreForTesting();
  resetTargetOverrideForTesting();
});

async function addFood(db: Database, date: string, name = 'Oats') {
  await foodRepo.addEntry(db, {
    id: `${date}-${name}`, date, logged_at: 1, name, grams: 50, kcal: 190, protein_g: 6, carbs_g: 30, fat_g: 4,
    source: 'manual', confidence: 'exact', pot_id: null, raw_input: null,
  });
}
const totalKcal = async (db: Database) =>
  (await db.getFirstAsync<{ k: number }>('SELECT SUM(kcal) AS k FROM day_intake'))!.k;

it('“Share a backup file” shares something Restore accepts', async () => {
  const db = await freshDb();
  await addFood(db, '2026-08-01');
  await exportJsonAndShare(db);

  const target = await freshDb();
  resetTargetsStoreForTesting();
  await restoreFromSnapshot(target, parseSnapshot(mockShared[0].contents));
  expect(await totalKcal(target)).toBe(190);
});

it('the spreadsheet export is a zip an ordinary unzip reads', async () => {
  const db = await freshDb();
  await addFood(db, '2026-08-01', 'Crème brûlée');
  const path = join(mkdtempSync(join(tmpdir(), 'joule-zip-')), 'out.zip');
  writeFileSync(path, await buildCsvZip(db));

  execFileSync('unzip', ['-tq', path]); // throws on a bad CRC or directory
  const names = execFileSync('unzip', ['-Z1', path]).toString().trim().split('\n');
  expect(names).toContain('food_entry.csv');
  expect(names.length).toBeGreaterThan(20);
  expect(execFileSync('unzip', ['-p', path, 'food_entry.csv']).toString()).toContain('Crème brûlée');
});

it('neutralises spreadsheet formulas but not numbers', () => {
  const csv = toCsv(
    [{ a: '=1+1', b: '@x', c: '-SUM(A1)', d: -5, e: '+3.5', f: 'plain' }],
    ['a', 'b', 'c', 'd', 'e', 'f']
  );
  expect(csv.split('\r\n')[1]).toBe("'=1+1,'@x,'-SUM(A1),-5,+3.5,plain");
});

describe('CSV import', () => {
  it('re-importing your own export leaves every day as it was, and says how many it skipped', async () => {
    const db = await freshDb();
    await addFood(db, '2026-08-01');
    await addFood(db, '2026-08-02');
    const result = await importDayIntakeCsv(db, await exportTableCsv(db, 'day_intake'));

    expect(result).toMatchObject({ rowsImported: 0, skippedExisting: 2, errors: [] });
    expect(await totalKcal(db)).toBe(380);
  });

  it('never overwrites a weigh-in', async () => {
    const db = await freshDb();
    await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80, confounder: null, source: 'manual' });
    const result = await importWeightLogCsv(db, 'date,weight_kg\n2026-08-01,90\n2026-08-02,81\n');
    expect(result).toMatchObject({ rowsImported: 1, skippedExisting: 1 });
    expect((await weightRepo.getByDate(db, '2026-08-01'))?.weight_kg).toBe(80);
  });

  it.each(['2026-08-01,0', '2026-08-01,-5', '01/12/2026,80', '2026-02-30,80', '2999-01-01,80', '2026-08-01,heavy'])(
    'rejects the weight row "%s"',
    async (row) => {
      const db = await freshDb();
      const result = await importWeightLogCsv(db, `date,weight_kg\n${row}\n`);
      expect(result.rowsImported).toBe(0);
      expect(result.errors).toHaveLength(1);
      expect(await db.getAllAsync('SELECT * FROM weight_log')).toEqual([]);
    }
  );

  it('rejects impossible intake, repeated days and the food list', async () => {
    const db = await freshDb();
    const plan = await planDayIntakeImport(
      db,
      'date,kcal,protein_g\n2026-08-01,999999,1\n2026-08-02,-1,1\n2026-08-03,2000,-4\n2026-08-04,500,1\n2026-08-04,600,1\n2026-08-05,2000,150\n'
    );
    expect(plan.rows.map((r) => r.date)).toEqual(['2026-08-05']);
    await expect(planDayIntakeImport(db, 'date,kcal,grams\n2026-08-01,100,50\n')).rejects.toThrow('food list');
    await expect(planDayIntakeImport(db, 'day,calories\nx,1\n')).rejects.toThrow('columns');
  });

  it('copes with Excel’s byte-order mark and capitals', async () => {
    const db = await freshDb();
    const result = await importWeightLogCsv(db, '\uFEFFDate,Weight_kg\r\n2026-08-01,80\r\n');
    expect(result.rowsImported).toBe(1);
  });

  it('writes all or nothing', async () => {
    const db = await freshDb();
    const plan = await planDayIntakeImport(db, 'date,kcal\n2026-08-01,2000\n2026-08-02,2100\n');
    let inserts = 0;
    const failing: Database = {
      ...db,
      runAsync: (sql, params) => {
        if (sql.includes('INSERT INTO food_entry') && ++inserts === 2) return Promise.reject(new Error('disk full'));
        return db.runAsync(sql, params);
      },
    };
    await expect(commitImport(failing, plan)).rejects.toThrow('disk full');
    expect(await db.getAllAsync('SELECT * FROM food_entry')).toEqual([]);
    expect(await db.getAllAsync('SELECT * FROM day_intake')).toEqual([]);
  });
});
