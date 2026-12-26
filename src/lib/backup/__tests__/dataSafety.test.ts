// What a shared backup file can do when it comes back, what a restore refuses,
// and that "Delete all my data" really does.

jest.mock('../../captureJobs/store', () => ({ getSnapshot: () => [], dismissJob: jest.fn() }));
jest.mock('../../notifications/scheduler', () => ({ cancelEveryNotification: jest.fn(async () => {}) }));
jest.mock('../../errorLog', () => ({
  ...jest.requireActual('../../errorLog'),
  recordError: jest.fn(),
}));

import { createTestDatabase } from '../../../db/__tests__/testDb';
import { runMigrations, LATEST_SCHEMA_VERSION } from '../../../db/migrations';
import { exportFullJson } from '../../../db/export';
import type { Database } from '../../../db/database';
import * as weightRepo from '../../../db/repositories/weightRepo';
import * as foodRepo from '../../../db/repositories/foodRepo';
import { buildBackupSnapshot, parseSnapshot, assertFileSize, NewerBackupError, BACKUP_FORMAT_VERSION } from '../snapshot';
import { restoreFromSnapshot } from '../restore';
import { wipeDatabase } from '../deleteAll';
import { grantAiConsent, hasAiConsent } from '../../aiConsent';
import { writeError } from '../../errorLog';
import { getBackupPrefs, resetBackupLocationForTesting, rememberWrittenBackup } from '../backupLocation';
import { saveAcceptedTargets, getAcceptedTargets, resetTargetsStoreForTesting } from '../../targetsStore';
import { resetOnboardingStoreForTesting } from '../../onboardingActions';
import { resetCheckInHistoryForTesting } from '../../checkInHistory';
import { resetTargetOverrideForTesting } from '../../targetOverrideStore';
import {
  getNotificationPrefs,
  saveNotificationPrefs,
  resetNotificationSettingsStoreForTesting,
} from '../../notifications/settingsStore';

async function freshDb(): Promise<Database> {
  resetTargetsStoreForTesting();
  resetOnboardingStoreForTesting();
  resetCheckInHistoryForTesting();
  resetTargetOverrideForTesting();
  resetNotificationSettingsStoreForTesting();
  resetBackupLocationForTesting();
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

async function withData(): Promise<Database> {
  const db = await freshDb();
  await weightRepo.upsertWeight(db, { date: '2026-08-01', weight_kg: 80, confounder: null, source: 'manual' });
  await foodRepo.addEntry(db, {
    id: 'f1', date: '2026-08-01', logged_at: 1, name: 'Oats', grams: 50, kcal: 190, protein_g: 6, carbs_g: 30, fat_g: 4,
    source: 'manual', confidence: 'exact', pot_id: null, raw_input: null, meal_type: null, meal_group_id: null, meal_name: null,
  });
  await saveAcceptedTargets(db, { targetKcal: 2000, proteinG: 150, fatG: 60, carbsG: 200, railReason: null });
  return db;
}

describe('the file older builds shared', () => {
  it('restores what it holds, and leaves this phone’s targets alone', async () => {
    const oldShare = JSON.stringify(await exportFullJson(await withData(), LATEST_SCHEMA_VERSION));
    const db = await freshDb();
    await saveAcceptedTargets(db, { targetKcal: 1800, proteinG: 140, fatG: 55, carbsG: 180, railReason: null });

    await restoreFromSnapshot(db, parseSnapshot(oldShare));

    expect(await db.getAllAsync('SELECT * FROM weight_log')).toHaveLength(1);
    expect(await db.getAllAsync('SELECT * FROM food_entry')).toHaveLength(1);
    expect((await getAcceptedTargets(db))?.targetKcal).toBe(1800);
  });

  it('is still told apart from a random JSON file', () => {
    expect(() => parseSnapshot('{"day_intake":[],"weight_log":[]}')).toThrow('isn’t a Joule backup');
  });
});

describe('a backup from a newer Joule', () => {
  it.each([
    ['schema_version', LATEST_SCHEMA_VERSION + 1],
    ['backup_format_version', BACKUP_FORMAT_VERSION + 1],
  ])('is refused before anything is wiped (%s)', async (field, value) => {
    const db = await withData();
    const file = { ...(await buildBackupSnapshot(db)), [field]: value, weight_log: [] };

    expect(() => parseSnapshot(JSON.stringify(file))).toThrow(NewerBackupError);
    await expect(restoreFromSnapshot(db, file)).rejects.toThrow('Update Joule first');
    expect(await db.getAllAsync('SELECT * FROM weight_log')).toHaveLength(1);
  });
});

describe('restore', () => {
  it('brings back the reminder setting, keeping this phone’s own handle', async () => {
    const source = await withData();
    await saveNotificationPrefs(source, { enabled: true, hour: 6, minute: 30, scheduledIdentifier: 'other-phone' });
    const file = await buildBackupSnapshot(source);
    const db = await freshDb();
    await restoreFromSnapshot(db, file);
    expect(await getNotificationPrefs(db)).toEqual({ enabled: true, hour: 6, minute: 30, scheduledIdentifier: null });
  });

  it('leaves out bad rows instead of failing or keeping them', async () => {
    const file = JSON.parse(JSON.stringify(await buildBackupSnapshot(await withData())));
    file.weight_log.push(null, { date: '01/12/2026', weight_kg: 80 }, { date: '2026-08-02', weight_kg: -5 }, { date: '2026-08-03', weight_kg: 'x' });
    file.food_entry.push({ ...file.food_entry[0] }, { ...file.food_entry[0], id: 'f2', date: 'yesterday' });
    file.coach_message = [{ id: 'm', role: 'system', text: 'x', created_at: 1 }];
    file.coach_memory = Array.from({ length: 50 }, (_, i) => ({ id: `n${i}`, text: 'a'.repeat(400), created_at: i }));
    file.app_target_snapshot.rail_reason_json = '{broken';

    const db = await freshDb();
    const result = await restoreFromSnapshot(db, file);

    expect(await db.getAllAsync('SELECT date FROM weight_log')).toEqual([{ date: '2026-08-01' }]);
    expect(await db.getAllAsync('SELECT id FROM food_entry')).toEqual([{ id: 'f1' }]);
    const memory = await db.getAllAsync<{ id: string; text: string }>('SELECT * FROM coach_memory ORDER BY created_at');
    expect(memory).toHaveLength(40);
    expect(memory[0].id).toBe('n10');
    expect(memory[0].text).toHaveLength(280);
    expect((await getAcceptedTargets(db))?.railReason).toBeNull();
    expect(result.skippedRows).toBeGreaterThan(0);
  });

  it('neither backs up nor changes the AI permission', async () => {
    const source = await withData();
    await grantAiConsent(source);
    expect(JSON.stringify(await buildBackupSnapshot(source))).not.toContain('app_ai_consent');
    const db = await freshDb();
    await restoreFromSnapshot(db, await buildBackupSnapshot(source));
    expect(await hasAiConsent(db)).toBe(false);
  });

  it('refuses a file over 100 MB before reading it', () => {
    expect(() => assertFileSize(101 * 1024 * 1024)).toThrow('too big');
    expect(() => assertFileSize(5_000_000)).not.toThrow();
  });
});

describe('delete all my data', () => {
  const tableNames = async (db: Database) =>
    (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")).map((t) => t.name);

  it('empties every table in the database, leaving only the starter rows', async () => {
    const db = await withData();
    // Make the tables that are created on first use.
    await buildBackupSnapshot(db);
    await grantAiConsent(db);
    await writeError(db, { at: 1, source: 'error', message: 'x' });
    await getBackupPrefs(db);
    await rememberWrittenBackup(db, { uri: 'content://x', date: '2026-08-01', written_at: 1 });

    // One row in every table there is, whatever it is.
    await db.execAsync('PRAGMA foreign_keys = OFF');
    await db.execAsync('PRAGMA ignore_check_constraints = ON');
    for (const table of await tableNames(db)) {
      const columns = await db.getAllAsync<{ name: string; type: string }>(`PRAGMA table_info(${table})`);
      await db.runAsync(
        `INSERT OR REPLACE INTO ${table} (${columns.map((c) => c.name).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
        columns.map((c) => (/INT|REAL/i.test(c.type) ? 1 : 'mine'))
      );
    }
    await db.execAsync('PRAGMA ignore_check_constraints = OFF');

    await wipeDatabase(db);

    const fresh = await freshDb();
    for (const table of await tableNames(db)) {
      const rows = await db.getAllAsync(`SELECT * FROM ${table}`);
      const starter = (await tableNames(fresh)).includes(table) ? await fresh.getAllAsync(`SELECT * FROM ${table}`) : [];
      expect({ table, rows }).toEqual({ table, rows: starter });
    }
  });
});
