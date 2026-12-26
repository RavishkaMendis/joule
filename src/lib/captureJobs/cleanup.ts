// Start-up tidy of the photos the capture paths leave in the cache folder.
// A file is removed only when no job still points at it AND it is older than a
// day, so a photo being worked on right now is never touched.

import { Directory, File, Paths } from 'expo-file-system';

/** Where expo-camera, expo-image-picker and expo-image-manipulator write. */
const CACHE_FOLDERS = ['Camera', 'ImagePicker', 'ImageManipulator'];
export const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;

const basename = (uri: string) => uri.slice(uri.lastIndexOf('/') + 1);

export function isOrphan(
  file: { uri: string; modifiedAt: number | null | undefined },
  keep: ReadonlySet<string>,
  now: number
): boolean {
  if (typeof file.modifiedAt !== 'number') return false;
  if (now - file.modifiedAt < ORPHAN_MIN_AGE_MS) return false;
  return !keep.has(basename(file.uri));
}

/** Best-effort: a failed tidy must never affect the app. */
export function cleanupCaptureFiles(keepUris: string[], now: number = Date.now()): void {
  const keep = new Set(keepUris.map(basename));
  for (const name of CACHE_FOLDERS) {
    try {
      const dir = new Directory(Paths.cache, name);
      if (!dir.exists) continue;
      for (const entry of dir.list()) {
        if (!(entry instanceof File)) continue;
        if (isOrphan({ uri: entry.uri, modifiedAt: entry.modificationTime }, keep, now)) entry.delete();
      }
    } catch (err) {
      console.error('[capture] cache tidy failed', err);
    }
  }
}
