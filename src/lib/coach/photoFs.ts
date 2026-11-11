// ═══════════════════════════════════════════════════════════════════════
// coach/photoFs — the real, expo-backed implementation of `PhotoFs`.
//
// Kept apart from progressPhotos.ts so the logic there (which keeps the
// files and the rows in step) can be unit-tested with a fake filesystem;
// importing expo-file-system / expo-image-manipulator in a Node test would
// reach for native modules.
//
// Photos are written under the DOCUMENT directory (`Paths.document`), not
// cache: the OS may purge cache at any time, and a progress photo is the
// one thing here the user cannot re-create. They are downscaled first
// (longest edge MAX_EDGE_PX, JPEG 0.7) — a progress photo needs to show a
// physique, not 12 megapixels, and the same file is what gets base64'd into
// a coach request if the user attaches it, so size matters twice.
// ═══════════════════════════════════════════════════════════════════════

import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { PhotoFs } from './progressPhotos';

export const PHOTO_DIR_NAME = 'progress-photos';
export const MAX_EDGE_PX = 1280;
export const JPEG_QUALITY = 0.7;

function photoDir(): Directory {
  const dir = new Directory(Paths.document, PHOTO_DIR_NAME);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function fileFor(relPath: string): File {
  return new File(Paths.document, relPath);
}

export const expoPhotoFs: PhotoFs = {
  async importPhoto(sourceUri, id, size) {
    const context = ImageManipulator.manipulate(sourceUri);
    // Resize by the longest edge, and never enlarge. When the size is
    // unknown, constrain the width only — portrait phone photos (the norm
    // for progress shots) are then bounded on their long edge too after the
    // aspect ratio is kept.
    if (size && size.width > 0 && size.height > 0) {
      const longest = Math.max(size.width, size.height);
      if (longest > MAX_EDGE_PX) {
        context.resize(size.width >= size.height ? { width: MAX_EDGE_PX } : { height: MAX_EDGE_PX });
      }
    } else {
      context.resize({ width: MAX_EDGE_PX });
    }
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });

    const relPath = `${PHOTO_DIR_NAME}/${id}.jpg`;
    const dir = photoDir();
    const temp = new File(saved.uri);
    const dest = new File(dir, `${id}.jpg`);
    try {
      await temp.copy(dest, { overwrite: true });
    } finally {
      // The manipulator wrote into cache; that copy is now redundant either way.
      try {
        if (temp.exists) temp.delete();
      } catch {
        // Cache cleanup is best-effort.
      }
    }
    return relPath;
  },

  async deleteFile(relPath) {
    const file = fileFor(relPath);
    if (file.exists) file.delete();
  },

  async readBase64(relPath) {
    return fileFor(relPath).base64();
  },

  uriFor(relPath) {
    return fileFor(relPath).uri;
  },
};
