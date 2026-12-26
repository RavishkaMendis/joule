// Android backup folders are content:// URIs. This fake behaves as
// expo-file-system's Kotlin does (FileSystemFile.kt / FileSystemDirectory.kt)
// and as Android's folder provider does for duplicate names.

jest.mock('expo-file-system', () => {
  const files = new Map<string, string>();
  const control = { failWrites: false, truncateWrites: false };
  const join = (parts: unknown[]) => parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri)).join('/');

  class File {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get name() {
      return decodeURIComponent(this.uri.slice(this.uri.lastIndexOf('/') + 1));
    }
    get exists() {
      return files.has(this.uri);
    }
    create() {
      if (this.uri.startsWith('content:')) {
        throw new Error('File.create function does not work with SAF content:// uris, use `Directory.createFile` instead');
      }
    }
    write(contents: string) {
      if (!this.exists) this.create();
      if (control.failWrites) throw new Error('write failed: ENOSPC');
      files.set(this.uri, control.truncateWrites ? contents.slice(0, 10) : contents);
    }
    async text() {
      return files.get(this.uri) ?? '';
    }
    delete() {
      if (!files.delete(this.uri)) throw new Error(`uri '${this.uri}' does not exist`);
    }
  }

  class Directory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    createFile(name: string) {
      const dot = name.lastIndexOf('.');
      let unique = name;
      for (let n = 1; files.has(`${this.uri}/${encodeURIComponent(unique)}`); n++) {
        unique = `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
      }
      const file = new File(this, encodeURIComponent(unique));
      files.set(file.uri, '');
      return file;
    }
    list() {
      return [...files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => new File(uri));
    }
  }

  return { File, Directory, Paths: {}, __files: files, __control: control };
});
jest.mock('../../errorLog', () => ({ recordError: jest.fn() }));

import { Platform } from 'react-native';
import * as fs from 'expo-file-system';
import { freshDb } from '../../../db/repositories/__tests__/testHelpers';
import * as weightRepo from '../../../db/repositories/weightRepo';
import type { Database } from '../../../db/database';
import { backUpNow, runAutoBackupIfDue } from '../autoBackup';
import { getBackupHealth, describeBackupHealth, resetBackupLocationForTesting, getBackupPrefs } from '../backupLocation';

import { resetTargetsStoreForTesting } from '../../targetsStore';
import { resetOnboardingStoreForTesting } from '../../onboardingActions';
import { resetCheckInHistoryForTesting } from '../../checkInHistory';
import { resetNotificationSettingsStoreForTesting } from '../../notifications/settingsStore';
import { resetTargetOverrideForTesting } from '../../targetOverrideStore';

const ROOT = 'content://provider/tree/folder';
const { __files: files, __control: control } = fs as unknown as {
  __files: Map<string, string>;
  __control: { failWrites: boolean; truncateWrites: boolean };
};

const names = () => [...files.keys()].map((uri) => decodeURIComponent(uri.slice(uri.lastIndexOf('/') + 1))).sort();
const DAY = (d: number) => new Date(2026, 11, d, 9, 0).getTime();

function resetStores() {
  resetBackupLocationForTesting();
  resetTargetsStoreForTesting();
  resetOnboardingStoreForTesting();
  resetCheckInHistoryForTesting();
  resetNotificationSettingsStoreForTesting();
  resetTargetOverrideForTesting();
}

let db: Database;
beforeAll(() => {
  Platform.OS = 'android';
});
beforeEach(async () => {
  files.clear();
  control.failWrites = false;
  control.truncateWrites = false;
  resetStores();
  db = await freshDb();
  await weightRepo.upsertWeight(db, { date: '2026-12-01', weight_kg: 80, confounder: null, source: 'manual' });
  await getBackupPrefs(db);
  await db.runAsync('INSERT INTO app_backup_prefs (id, folder_uri) VALUES (1, ?)', [ROOT]);
});

it('writes a readable backup into a content:// folder', async () => {
  await expect(backUpNow(db, DAY(1))).resolves.toBe(true);
  expect(names()).toEqual(['joule-backup-2026-12-01.json']);
  expect(JSON.parse([...files.values()][0]).weight_log).toHaveLength(1);
});

it('replaces the same day’s file rather than piling up copies', async () => {
  await backUpNow(db, DAY(1));
  await backUpNow(db, DAY(1) + 1000);
  await backUpNow(db, DAY(1) + 2000);
  expect(names()).toHaveLength(1);
});

it('keeps the newest seven days and leaves other files alone', async () => {
  files.set(`${ROOT}/notes.txt`, 'mine');
  for (let d = 1; d <= 10; d++) await backUpNow(db, DAY(d));
  expect(names()).toEqual([
    ...[4, 5, 6, 7, 8, 9].map((d) => `joule-backup-2026-12-0${d}.json`),
    'joule-backup-2026-12-10.json',
    'notes.txt',
  ]);
});

it.each(['failWrites', 'truncateWrites'] as const)('never loses the last good backup (%s)', async (fault) => {
  await backUpNow(db, DAY(1));
  const good = [...files.entries()];
  control[fault] = true;
  await expect(backUpNow(db, DAY(1) + 1000)).rejects.toThrow();
  expect([...files.entries()]).toEqual(good);
});

it('makes a failure visible to Settings', async () => {
  await backUpNow(db, DAY(1));
  control.failWrites = true;
  await runAutoBackupIfDue(db, DAY(4));
  const health = await getBackupHealth(db, new Date(DAY(4)));
  expect(health).toMatchObject({ daysSince: 3, lastError: 'write failed: ENOSPC', needsFolder: false });
  expect(describeBackupHealth(health)).toBe('The last backup didn’t work');
});

it('an empty app does not replace the backup already in the folder', async () => {
  await backUpNow(db, DAY(1));
  const good = [...files.values()][0];
  await db.runAsync('DELETE FROM weight_log');
  await db.runAsync('DELETE FROM app_backup_files');
  await backUpNow(db, DAY(1) + 1000);
  expect([...files.values()]).toContain(good);
});
