// ═══════════════════════════════════════════════════════════════════════
// EXPORT/IMPORT UI ACTIONS — PRD §12: a full backup file, and every table as
// CSV, via the share sheet. src/db/export.ts builds the strings; this writes
// them to the cache folder and hands them to the OS.
// ═══════════════════════════════════════════════════════════════════════

import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import type { Database } from '../db/database';
import { exportAllCsv } from '../db/export';
import { buildBackupSnapshot, serializeSnapshot, assertFileSize } from './backup/snapshot';
import { createZip } from './backup/zip';
import { todayLocalISO } from './localDate';
import { UserError } from './userError';

/** Shared files live here until they are certainly no longer being read. */
const EXPORT_DIR_NAME = 'joule-exports';

const exportDir = () => new Directory(Paths.cache, EXPORT_DIR_NAME);

/** Removes anything left from an earlier share. Call on app start. */
export function clearSharedFiles(): void {
  try {
    const dir = exportDir();
    if (dir.exists) dir.delete();
  } catch {
    // The cache folder is the system's to clean up in the end.
  }
}

async function writeAndShare(filename: string, contents: string | Uint8Array, mimeType: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new UserError('Sharing isn’t available on this phone.');
  clearSharedFiles();
  const dir = exportDir();
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, filename);
  file.create();
  file.write(contents);
  try {
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
  } finally {
    // On iOS the sheet resolves once the other app has its copy. Android can
    // resolve while the receiving app is still reading, so there the file is
    // removed at the next share or app start instead.
    if (Platform.OS === 'ios') clearSharedFiles();
  }
}

/** One file that "Restore from a backup file" accepts. */
export async function exportJsonAndShare(db: Database): Promise<void> {
  const contents = serializeSnapshot(await buildBackupSnapshot(db));
  await writeAndShare(`joule-backup-${todayLocalISO()}.json`, contents, 'application/json');
}

/** A zip with one CSV per table. */
export async function buildCsvZip(db: Database): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  // The byte-order mark makes Excel read accented food names properly.
  return createZip(
    Object.entries(await exportAllCsv(db)).map(([table, csv]) => ({
      name: `${table}.csv`,
      data: encoder.encode(`\uFEFF${csv}`),
    }))
  );
}

export async function exportCsvZipAndShare(db: Database): Promise<void> {
  await writeAndShare(`joule-spreadsheets-${todayLocalISO()}.zip`, await buildCsvZip(db), 'application/zip');
}

/** The text of a CSV the person picked, or null if they backed out. */
export async function pickCsvText(): Promise<string | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ['text/csv', 'text/comma-separated-values', 'text/plain'] });
  if (picked.canceled) return null;
  assertFileSize(picked.result.size);
  return picked.result.text();
}
