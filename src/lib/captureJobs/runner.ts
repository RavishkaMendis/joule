// ═══════════════════════════════════════════════════════════════════════
// CAPTURE JOB RUNNER — the one file in this module that calls into
// src/lib/ai/** (runs.ts/media.ts are settled/tested elsewhere per the
// task brief: call them, don't edit them). Mirrors the "one file imports
// the risky dependency, everything else is mockable" convention already
// used in this codebase (src/lib/db.ts is the only file importing
// `expo-sqlite`; src/lib/notifications/scheduler.ts the only one
// importing `expo-notifications`).
//
// Takes a `CaptureJobInput` (see types.ts) and produces the same
// `AiRunResult` the screens used to get directly from `runMealPhoto` /
// `runLabelOcr` — the store (store.ts) is the only caller, and it
// doesn't care which underlying path ran. (A third path, `runVoiceParse`,
// existed here until voice logging was removed — see types.ts's
// `CaptureJobKind` comment.)
// ═══════════════════════════════════════════════════════════════════════

import { File } from 'expo-file-system';
import { readFileAsBase64 } from '../ai/media';
import { prepareImageForAi } from '../ai/imagePrep';
import { runLabelOcr, runMealPhoto, type AiRunResult } from '../ai/runs';
import type { GuidePlacement } from '../scanGuide';
import { mealPhotoUris, type CaptureJobInput } from './types';

/**
 * The base64 to send for one photo.
 *
 *   1. A legacy in-memory payload (`provided`) with no crop to apply is used
 *      as-is.
 *   2. Otherwise the file is decoded, cropped to the label guide if one was
 *      recorded, downsized and re-encoded as JPEG (ai/imagePrep.ts), which
 *      also handles HEIC and PNG gallery picks.
 *   3. If the manipulator cannot handle the file, fall back to the raw bytes,
 *      except HEIC, which the model cannot read.
 *
 * Throws `UnreadablePhoto` when there is nothing usable to send.
 */
async function resolveBase64(uri: string, provided?: string, guide?: GuidePlacement, maxEdge?: number): Promise<string> {
  if (provided && !guide && !maxEdge) return provided;
  try {
    return (await prepareImageForAi(uri, { guide, ...(maxEdge ? { maxEdge } : {}) })).base64;
  } catch (err) {
    console.error('[capture] could not prepare photo', err);
    if (provided) return provided;
    let raw: string;
    try {
      raw = await readFileAsBase64(uri);
    } catch {
      throw new UnreadablePhoto();
    }
    // "ftyp" at byte 4: a HEIC/HEIF container.
    if (/^[A-Za-z0-9+/]{6}Z0eX/.test(raw)) throw new UnreadablePhoto();
    return raw;
  }
}

class UnreadablePhoto extends Error {}

/** Base64 budget for all photos of one request, under the proxy's 4 MB body cap with room for the prompt. */
const MAX_PHOTOS_CHARS = 3_600_000;
/** Smaller long edges tried in turn when the usual size does not fit the budget. */
const SMALLER_EDGES = [1024, 800];

/**
 * All photos, shrunk further if together they would not fit. Sequential, not
 * Promise.all: each decode holds a full-size bitmap, and four in flight at
 * once is the kind of spike that gets a phone's app killed. Every photo must
 * read: sending three of four would estimate a different meal.
 */
async function resolvePhotos(uris: string[], provided?: string, guide?: GuidePlacement): Promise<string[] | null> {
  for (const maxEdge of [undefined, ...SMALLER_EDGES]) {
    const photos: string[] = [];
    for (let i = 0; i < uris.length; i++) {
      photos.push(await resolveBase64(uris[i], i === 0 ? provided : undefined, guide, maxEdge));
    }
    if (photos.reduce((sum, p) => sum + p.length, 0) <= MAX_PHOTOS_CHARS) return photos;
  }
  return null;
}

/**
 * The one file `executeCaptureJob` cannot proceed without for a given
 * input — the meal-photo/label-OCR photo(s). A multi-angle meal photo needs
 * ALL of its photos: retrying with some of them silently missing would send
 * the model a different meal than the one the user photographed.
 */
function requiredSourceUris(input: CaptureJobInput): string[] {
  switch (input.kind) {
    case 'meal_photo':
      return mealPhotoUris(input);
    case 'label_ocr':
      return [input.photoUri];
  }
}

/**
 * Whether a retry of this job could even attempt to re-read its source
 * bytes — checked BEFORE offering "Try again" on a failed job (see
 * CaptureJobsIndicator.tsx / jobPrompt.ts). types.ts's header documents
 * why this matters: `*Base64` payloads are deliberately not persisted, so
 * after a restart a retry can only work "as long as the OS hasn't cleared
 * that cache file" — a two-day-old camera cache file usually hasn't
 * survived. Without this check the app was offering, and automatically
 * performing, a retry that was guaranteed to fail.
 *
 * Synchronous — `expo-file-system`'s new `File#exists` is a plain getter,
 * no I/O await needed (see ../ai/media.ts's header for why this app uses
 * that API rather than the legacy `readAsStringAsync`-style one).
 */
export function captureJobSourceExists(input: CaptureJobInput): boolean {
  return requiredSourceUris(input).every((uri) => new File(uri).exists);
}

export async function executeCaptureJob(input: CaptureJobInput): Promise<AiRunResult> {
  let photos: string[] | null;
  try {
    photos =
      input.kind === 'label_ocr'
        ? await resolvePhotos([input.photoUri], input.photoBase64, input.guide)
        : await resolvePhotos(mealPhotoUris(input), input.photoBase64);
  } catch (err) {
    if (err instanceof UnreadablePhoto) return { ok: false, reason: 'photo_unreadable' };
    throw err;
  }
  if (!photos) return { ok: false, reason: 'photo_too_large' };

  // Everything prepared here is a JPEG, whatever the source file was.
  switch (input.kind) {
    case 'label_ocr':
      return runLabelOcr(photos[0], input.photoMimeType);
    case 'meal_photo':
      // One photo goes down the original single-image path unchanged.
      return runMealPhoto(photos.length === 1 ? photos[0] : photos, {
        photoMimeType: input.photoMimeType,
        textNote: input.textNote,
      });
  }
}
