// ═══════════════════════════════════════════════════════════════════════
// AUTOMATIC SNAPSHOTS — on-foreground, throttled, rolling backup set.
//
// Task brief: "Write a full JSON snapshot on app foreground, throttled to
// at most once per day... Keep a rolling set of the last ~7 snapshots...
// pruning older ones... Never block the UI or app start. Failures must be
// silent-but-recorded, never a crash or a modal. If no folder has been
// granted, do nothing at all."
//
// This file is split deliberately into pure functions (shouldRunBackup,
// filenameForDate, selectFilesToPrune) that touch neither the filesystem
// nor the clock's ambient Date.now(), and an impure orchestrator
// (runAutoBackupIfDue) that does. The pure half is what
// src/lib/backup/__tests__/autoBackup.test.ts exercises directly — no
// mocking expo-file-system needed to prove the throttle/pruning logic is
// correct.
// ═══════════════════════════════════════════════════════════════════════

import { Directory, File } from 'expo-file-system';
import type { Database } from '../../db/database';
import { recordError } from '../errorLog';
import { buildBackupSnapshot, serializeSnapshot, snapshotHasUserData } from './snapshot';
import {
  getBackupDirectory,
  getBackupPrefs,
  recordBackupSuccess,
  recordBackupFailure,
  listWrittenBackups,
  rememberWrittenBackup,
  forgetWrittenBackup,
} from './backupLocation';

/** Once per day, not once per launch — repeated foregrounds within the same day are no-ops. */
export const BACKUP_THROTTLE_MS = 24 * 60 * 60 * 1000;

/** "A single overwritten file is not a backup" — keep this many timestamped snapshots before pruning. */
export const MAX_SNAPSHOTS_TO_KEEP = 7;

const FILENAME_PREFIX = 'joule-backup-';
const FILENAME_SUFFIX = '.json';
// Matches joule-backup-YYYY-MM-DD.json, capturing the date for sorting. Android
// adds " (1)" when a second file of the same name is created in a folder.
const FILENAME_PATTERN = /^joule-backup-(\d{4}-\d{2}-\d{2})(?: \(\d+\))?\.json$/;

/** Pure: should a backup run right now, given when the last one happened? `lastRunAtMs` null means "never". */
export function shouldRunBackup(lastRunAtMs: number | null, nowMs: number, throttleMs: number = BACKUP_THROTTLE_MS): boolean {
  if (lastRunAtMs === null) return true;
  return nowMs - lastRunAtMs >= throttleMs;
}

/** Pure: the YYYY-MM-DD-stamped filename for a snapshot taken at `dateIso` (local calendar date). */
export function filenameForDate(dateIso: string): string {
  return `${FILENAME_PREFIX}${dateIso}${FILENAME_SUFFIX}`;
}

/** Pure: local yyyy-mm-dd for a given instant, matching the engine's date convention (local time, not UTC). */
export function toLocalDateIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Pure: given the current filenames present in the backup folder, return
 * the subset that should be deleted to keep at most `keep` of our own
 * timestamped snapshots. Non-matching filenames (anything the user or
 * another app put in that folder) are left alone entirely — this module
 * only ever touches files it recognizes as its own. Oldest-by-date-in-
 * filename are pruned first; ties (shouldn't happen in practice, since
 * the throttle limits us to one per day) are broken by string order.
 */
export function selectFilesToPrune(existingFilenames: string[], keep: number = MAX_SNAPSHOTS_TO_KEEP): string[] {
  const ours = existingFilenames
    .map((name) => ({ name, match: FILENAME_PATTERN.exec(name) }))
    .filter((x): x is { name: string; match: RegExpExecArray } => x.match !== null)
    .map((x) => ({ name: x.name, date: x.match[1] }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));

  if (ours.length <= keep) return [];
  return ours.slice(0, ours.length - keep).map((x) => x.name);
}

/**
 * Impure orchestrator: call on every app-foreground event. Silently does
 * nothing if no folder has been granted (Android, before first grant —
 * on iOS getBackupDirectory never returns null, see backupLocation.ts),
 * or if the throttle says it's too soon. Every failure (permission
 * revoked, folder deleted, disk full, write error) is caught and
 * recorded via recordBackupFailure rather than thrown — this must never
 * crash the app or interrupt startup, per the task brief. Never awaited
 * by a caller that needs it to block startup; callers should
 * fire-and-forget this from a foreground listener.
 */
export async function runAutoBackupIfDue(db: Database, nowMs: number = Date.now()): Promise<void> {
  try {
    const dir = await getBackupDirectory(db);
    if (!dir) return; // No folder granted yet (Android-only state) — do nothing at all, per brief.

    const prefs = await getBackupPrefs(db);
    if (!shouldRunBackup(prefs.lastBackupAt, nowMs)) return;

    await writeSnapshotAndPrune(db, dir, nowMs);
    await recordBackupSuccess(db, nowMs);
  } catch (e) {
    recordError('backup', e);
    // Silent-but-recorded: never throw out of here. The failure is
    // visible on the Backup row in Settings, never a modal or a crash.
    try {
      await recordBackupFailure(db, e instanceof Error ? e.message : String(e));
    } catch {
      // If even recording the failure fails (e.g. DB itself is in a bad
      // state), there's nothing further this function can safely do —
      // swallow rather than throw, matching "never a crash".
    }
  }
}

export const WRITE_FAILED_MESSAGE = 'Joule couldn’t write to the backup folder. Choose the folder again in Backup.';

/** Throws unless the file reads back exactly as written. */
async function writeAndVerify(file: File, contents: string): Promise<void> {
  file.write(contents);
  if ((await file.text()) !== contents) throw new Error(WRITE_FAILED_MESSAGE);
}

function deleteQuietly(file: File): boolean {
  try {
    file.delete();
    return true;
  } catch {
    // Best-effort: a file that can't be deleted now is tried again next time.
    return false;
  }
}

/** A SAF listing's name can be "primary:joule-…" at the top of a volume. */
const plainName = (name: string): string => name.slice(name.lastIndexOf(':') + 1);

/**
 * Android folders (content://). `new File(dir, name).create()` always throws
 * there; files come from `dir.createFile`, which never overwrites (a repeat name
 * gets " (1)"). So the new copy is written and read back FIRST, and only then
 * are older ones removed: a failed write never costs the last good backup.
 */
async function writeToSafFolder(
  db: Database,
  dir: Directory,
  date: string,
  contents: string,
  atMs: number,
  replaceOlder: boolean
): Promise<void> {
  const created = dir.createFile(filenameForDate(date), 'application/json');
  try {
    await writeAndVerify(created, contents);
  } catch (e) {
    deleteQuietly(created);
    throw e;
  }
  await rememberWrittenBackup(db, { uri: created.uri, date, written_at: atMs });
  if (!replaceOlder) return;

  // Ours = what we remember writing into this folder, plus anything there with
  // our name (after a reinstall the memory is empty).
  const root = `${dir.uri.replace(/\/+$/, '')}/`;
  const ours = new Map<string, { date: string; at: number }>();
  try {
    for (const entry of dir.list()) {
      const match = entry instanceof File ? FILENAME_PATTERN.exec(plainName(entry.name)) : null;
      if (match) ours.set(entry.uri, { date: match[1], at: 0 });
    }
  } catch {
    // A folder that can't be listed still has the new backup in it.
  }
  for (const file of await listWrittenBackups(db)) {
    if (file.uri.startsWith(root)) ours.set(file.uri, { date: file.date, at: file.written_at });
  }
  ours.delete(created.uri);

  // Newest first; keep one per date, MAX_SNAPSHOTS_TO_KEEP dates including this one.
  const older = [...ours].sort(([, a], [, b]) => b.date.localeCompare(a.date) || b.at - a.at);
  const keptDates = new Set([date]);
  for (const [uri, info] of older) {
    if (!keptDates.has(info.date) && keptDates.size < MAX_SNAPSHOTS_TO_KEEP) {
      keptDates.add(info.date);
      continue;
    }
    const file = new File(uri);
    if (!file.exists || deleteQuietly(file)) await forgetWrittenBackup(db, uri);
  }
}

/** The app's own folder (file://, iOS): write beside the target, check, then swap in. */
async function writeToAppFolder(dir: Directory, date: string, contents: string, replaceOlder: boolean): Promise<void> {
  const filename = filenameForDate(date);
  if (!replaceOlder && new File(dir, filename).exists) return;

  const temp = new File(dir, `${filename}.tmp`);
  if (temp.exists) temp.delete();
  temp.create();
  try {
    await writeAndVerify(temp, contents);
    await temp.move(new File(dir, filename), { overwrite: true });
  } catch (e) {
    deleteQuietly(new File(dir, `${filename}.tmp`));
    throw e;
  }
  if (!replaceOlder) return;

  const names = dir.list().flatMap((entry) => ('name' in entry ? [entry.name] : []));
  for (const name of selectFilesToPrune(names)) deleteQuietly(new File(dir, name));
}

/**
 * Writes one snapshot file into `dir` and prunes older ones beyond
 * MAX_SNAPSHOTS_TO_KEEP. A snapshot of an empty app (a fresh reinstall pointed
 * at the old folder) never replaces or prunes anything.
 */
export async function writeSnapshotAndPrune(db: Database, dir: Directory, atMs: number = Date.now()): Promise<void> {
  const snapshot = await buildBackupSnapshot(db);
  const date = toLocalDateIso(new Date(atMs));
  const contents = serializeSnapshot(snapshot);
  const replaceOlder = snapshotHasUserData(snapshot);

  if (dir.uri.startsWith('content:')) await writeToSafFolder(db, dir, date, contents, atMs, replaceOlder);
  else await writeToAppFolder(dir, date, contents, replaceOlder);
}

/** "Back up now": writes and records either way. Returns false when no folder is chosen. */
export async function backUpNow(db: Database, nowMs: number = Date.now()): Promise<boolean> {
  const dir = await getBackupDirectory(db);
  if (!dir) return false;
  try {
    await writeSnapshotAndPrune(db, dir, nowMs);
    await recordBackupSuccess(db, nowMs);
  } catch (e) {
    await recordBackupFailure(db, e instanceof Error ? e.message : String(e));
    throw e;
  }
  return true;
}
