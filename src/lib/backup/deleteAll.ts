// "Delete all my data". Everything Joule holds on this phone goes: every table,
// progress photos, cached captures, the app's own copies and scheduled
// notifications. What it can't reach (backup files the person saved, the
// phone's cloud backup) is named on the confirm screen.

import { Directory, File, Paths } from 'expo-file-system';
import type { Database } from '../../db/database';
import { seedStatements } from '../../db/migrations';
import { exclusive } from '../transaction';
import * as captureJobs from '../captureJobs/store';
import { cancelEveryNotification } from '../notifications/scheduler';
import { forgetRecentErrors } from '../errorLog';
import { PHOTO_DIR_NAME } from '../coach/photoFs';
import { SAFETY_DIR_NAME } from './restoreActions';

/** Kept in step with IOS_BACKUP_SUBFOLDER in backupLocation.ts. */
const APP_BACKUP_DIR_NAME = 'joule-backups';

/**
 * Empties every table, found from the database itself so a table added later
 * can't be missed, then puts the starter exercises and programs back (no
 * migration will run again to do it).
 */
export function wipeDatabase(db: Database): Promise<void> {
  // The whole thing takes one turn in the write queue: no save may run while
  // foreign keys are off.
  return exclusive(db, async () => {
    // Overwrite freed pages rather than leaving the old rows in the file.
    await db.execAsync('PRAGMA secure_delete = ON');
    await db.execAsync('PRAGMA foreign_keys = OFF');
    try {
      const tables = await db.getAllAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
      );
      await db.execAsync('BEGIN IMMEDIATE');
      try {
        for (const { name } of tables) await db.execAsync(`DELETE FROM "${name}"`);
        for (const statement of seedStatements()) await db.execAsync(statement);
        await db.execAsync('COMMIT');
      } catch (e) {
        await db.execAsync('ROLLBACK').catch(() => {});
        throw e;
      }
    } finally {
      await db.execAsync('PRAGMA foreign_keys = ON');
    }
    // Tidy-up only; the rows are already gone.
    await db.execAsync('VACUUM').catch(() => {});
    await db.execAsync('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => {});
  });
}

function removeAll(entries: (File | Directory)[]): number {
  let failed = 0;
  for (const entry of entries) {
    try {
      if (entry.exists) entry.delete();
    } catch {
      failed += 1;
    }
  }
  return failed;
}

/** `filesLeft` is how many photo or backup folders could not be removed, so the screen never claims otherwise. */
export async function deleteAllData(db: Database): Promise<{ filesLeft: number }> {
  for (const job of captureJobs.getSnapshot()) captureJobs.dismissJob(db, job.id);
  await cancelEveryNotification().catch(() => {});
  await wipeDatabase(db);
  forgetRecentErrors();

  const filesLeft = removeAll(
    [PHOTO_DIR_NAME, APP_BACKUP_DIR_NAME, SAFETY_DIR_NAME].map((name) => new Directory(Paths.document, name))
  );
  try {
    // Cached photos and exports. The system may hold some cache files open.
    removeAll(Paths.cache.list());
  } catch {
    // An unlistable cache folder is left to the system.
  }
  return { filesLeft };
}
