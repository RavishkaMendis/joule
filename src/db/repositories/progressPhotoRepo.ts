// ═══════════════════════════════════════════════════════════════════════
// progressPhotoRepo — rows for `progress_photo` (schema v11).
//
// This module only owns the ROWS. The files live under the app's document
// directory and are written/removed by src/lib/coach/progressPhotos.ts,
// which keeps the two in step (a row without a file, or a file without a
// row, is the failure mode it exists to prevent).
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';

export type ProgressPhotoRow = {
  id: string;
  /** Relative to the document directory, never an absolute URI. */
  file_path: string;
  /** Epoch ms the photo was taken/added. */
  taken_at: number;
  note: string | null;
};

export async function insertPhoto(db: Database, row: ProgressPhotoRow): Promise<void> {
  await db.runAsync('INSERT INTO progress_photo (id, file_path, taken_at, note) VALUES (?, ?, ?, ?)', [
    row.id,
    row.file_path,
    row.taken_at,
    row.note,
  ]);
}

export async function getPhoto(db: Database, id: string): Promise<ProgressPhotoRow | null> {
  return db.getFirstAsync<ProgressPhotoRow>('SELECT * FROM progress_photo WHERE id = ?', [id]);
}

/** Newest first — the gallery order. */
export async function listPhotos(db: Database): Promise<ProgressPhotoRow[]> {
  return db.getAllAsync<ProgressPhotoRow>('SELECT * FROM progress_photo ORDER BY taken_at DESC, rowid DESC');
}

export async function getPhotosByIds(db: Database, ids: string[]): Promise<ProgressPhotoRow[]> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await db.getAllAsync<ProgressPhotoRow>(`SELECT * FROM progress_photo WHERE id IN (${placeholders})`, ids);
  // Preserve the caller's order (the order the user attached them in).
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is ProgressPhotoRow => r !== undefined);
}

export async function updateNote(db: Database, id: string, note: string | null): Promise<void> {
  await db.runAsync('UPDATE progress_photo SET note = ? WHERE id = ?', [note, id]);
}

export async function updateTakenAt(db: Database, id: string, takenAt: number): Promise<void> {
  await db.runAsync('UPDATE progress_photo SET taken_at = ? WHERE id = ?', [takenAt, id]);
}

export async function deletePhotoRow(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM progress_photo WHERE id = ?', [id]);
}

export async function countPhotos(db: Database): Promise<{ count: number; firstTakenAt: number | null; lastTakenAt: number | null }> {
  const row = await db.getFirstAsync<{ count: number; first: number | null; last: number | null }>(
    'SELECT COUNT(*) AS count, MIN(taken_at) AS first, MAX(taken_at) AS last FROM progress_photo'
  );
  return { count: row?.count ?? 0, firstTakenAt: row?.first ?? null, lastTakenAt: row?.last ?? null };
}
