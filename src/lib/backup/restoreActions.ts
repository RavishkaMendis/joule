// Everything around a restore that isn't the database swap itself: reading the
// picked file, keeping a copy of what is about to be replaced, and putting the
// reminder schedule back in step.

import { Directory, File, Paths } from 'expo-file-system';
import type { Database } from '../../db/database';
import { disableReminder, onWeighInLogged } from '../notifications/reminderActions';
import { getNotificationPrefs } from '../notifications/settingsStore';
import { recordError } from '../errorLog';
import { UserError } from '../userError';
import { formatDate, toLocalISO } from '../localDate';
import { restoreFromSnapshot, type RestoreResult } from './restore';
import {
  assertFileSize,
  assertSnapshotSupported,
  buildBackupSnapshot,
  parseSnapshot,
  serializeSnapshot,
  snapshotHasUserData,
  type BackupSnapshot,
} from './snapshot';

export const SAFETY_DIR_NAME = 'joule-safety';

function safetyFile(): File {
  return new File(Paths.document, SAFETY_DIR_NAME, 'before-restore.json');
}

/** Opens the file picker. Null when the person backs out. Throws a readable error for a wrong or unsupported file. */
export async function pickBackupFile(): Promise<BackupSnapshot | null> {
  // Any type: cloud apps often label a .json file as plain text or "unknown".
  const picked = await File.pickFileAsync({ mimeTypes: ['application/json', 'text/plain', 'application/octet-stream'] });
  if (picked.canceled) return null;
  assertFileSize(picked.result.size);
  return parseSnapshot(await picked.result.text());
}

/** The copy taken before the last restore, if there is one. */
export async function readSafetyCopy(): Promise<BackupSnapshot | null> {
  const file = safetyFile();
  if (!file.exists) return null;
  return parseSnapshot(await file.text());
}

export function hasSafetyCopy(): boolean {
  return safetyFile().exists;
}

async function keepSafetyCopy(db: Database): Promise<void> {
  const current = await buildBackupSnapshot(db);
  // An empty app has nothing to keep, and must not overwrite a copy that does.
  if (!snapshotHasUserData(current)) return;
  const dir = new Directory(Paths.document, SAFETY_DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const file = safetyFile();
  if (file.exists) file.delete();
  file.create();
  file.write(serializeSnapshot(current));
}

/**
 * The restore the screens call. If the safety copy can't be written, nothing is
 * replaced.
 */
export async function restoreWithSafetyCopy(db: Database, snapshot: BackupSnapshot): Promise<RestoreResult> {
  assertSnapshotSupported(snapshot);
  try {
    await keepSafetyCopy(db);
  } catch (e) {
    recordError('restore', e);
    throw new UserError('Joule couldn’t save a copy of your current data first, so nothing was changed. Free up some space and try again.');
  }
  const result = await restoreFromSnapshot(db, snapshot);
  if (snapshot.app_notification_prefs) {
    try {
      if ((await getNotificationPrefs(db)).enabled) await onWeighInLogged(db);
      else await disableReminder(db);
    } catch (e) {
      // The data is restored; a reminder problem must not report otherwise.
      recordError('restore', e);
    }
  }
  return result;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-AU')} ${n === 1 ? one : many}`;

/** "12 weigh-ins, 340 food entries and 8 workouts" */
export function describeSnapshot(snapshot: BackupSnapshot): string {
  return `${plural(snapshot.weight_log.length, 'weigh-in')}, ${plural(snapshot.food_entry.length, 'food entry', 'food entries')} and ${plural(snapshot.workout_session?.length ?? 0, 'workout')}`;
}

/** What the person agrees to before a restore. */
export function restoreConfirmMessage(snapshot: BackupSnapshot): string {
  const made = new Date(snapshot.exported_at);
  const when = Number.isNaN(made.getTime()) ? '' : `, saved ${formatDate(toLocalISO(made))}`;
  return `This file has ${describeSnapshot(snapshot)}${when}.\n\nIt replaces your food log, weights, saved foods, pots, supplements, workouts, coach chat, targets and details on this phone. Progress photos stay as they are.`;
}
