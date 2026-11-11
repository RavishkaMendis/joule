// ═══════════════════════════════════════════════════════════════════════
// coach/progressPhotos — adding and deleting progress photos so that the
// FILE and the ROW can never drift apart.
//
//   add:    store the (downscaled) file, then insert the row. If the insert
//           fails the file is removed again — no orphan files.
//   delete: remove the file, then the row. A file that is already gone is
//           fine (the row must still be deletable); any OTHER failure to
//           delete the file aborts BEFORE the row goes, so the user is never
//           told a photo is deleted while its pixels are still on the phone.
//
// Photos are only ever sent to the model when the user attaches them to a
// message (src/lib/coach/coachService.ts). Nothing in this file reads one
// for any other reason.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import * as photoRepo from '../../db/repositories/progressPhotoRepo';
import type { ProgressPhotoRow } from '../../db/repositories/progressPhotoRepo';
import { generateId } from '../ids';

/** Filesystem seam. `photoFs.ts` is the real one; tests pass a fake. */
export type PhotoFs = {
  /** Downscale `sourceUri`, store it under the document directory, and return its RELATIVE path. */
  importPhoto(sourceUri: string, id: string, size?: { width: number; height: number }): Promise<string>;
  /** Remove a stored file. An already-missing file is not an error. */
  deleteFile(relPath: string): Promise<void>;
  readBase64(relPath: string): Promise<string>;
  /** A displayable URI for a stored file. */
  uriFor(relPath: string): string;
};

export const MAX_PHOTO_NOTE_CHARS = 200;

export type AddPhotoInput = {
  sourceUri: string;
  size?: { width: number; height: number };
  /** Epoch ms; defaults to now. */
  takenAt?: number;
  note?: string | null;
};

export async function addProgressPhoto(
  db: Database,
  input: AddPhotoInput,
  fs: PhotoFs,
  newId: () => string = () => generateId('photo')
): Promise<ProgressPhotoRow> {
  const id = newId();
  const relPath = await fs.importPhoto(input.sourceUri, id, input.size);
  const note = input.note?.trim() ? input.note.trim().slice(0, MAX_PHOTO_NOTE_CHARS) : null;
  const row: ProgressPhotoRow = { id, file_path: relPath, taken_at: input.takenAt ?? Date.now(), note };
  try {
    await photoRepo.insertPhoto(db, row);
  } catch (e) {
    try {
      await fs.deleteFile(relPath);
    } catch {
      // Best effort: the insert failure is the error worth reporting.
    }
    throw e;
  }
  return row;
}

/** Returns false when there was no such photo (already deleted). */
export async function deleteProgressPhoto(db: Database, id: string, fs: PhotoFs): Promise<boolean> {
  const row = await photoRepo.getPhoto(db, id);
  if (!row) return false;
  await fs.deleteFile(row.file_path);
  await photoRepo.deletePhotoRow(db, id);
  return true;
}
