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
 *      as-is — that is what jobs submitted before downscaling existed carry.
 *   2. Otherwise the file is decoded, cropped to the label guide if one was
 *      recorded, downsized and re-encoded (ai/imagePrep.ts) — which is what
 *      keeps four meal photos under the proxy's body limit, and is why new
 *      jobs submit only a `uri`.
 *   3. If the manipulator cannot handle the file, fall back to whatever raw
 *      bytes exist rather than failing a scan over an optimisation: the
 *      in-memory payload, else the file read as-is. A full-size frame can
 *      still be too big for the proxy, in which case the proxy's own error
 *      reaches the user — better than a silent drop.
 *
 * A file that is simply gone still throws (from the final read), so the job
 * fails with the real reason.
 */
async function resolveBase64(uri: string, provided?: string, guide?: GuidePlacement): Promise<string> {
  if (provided && !guide) return provided;
  try {
    return (await prepareImageForAi(uri, { guide })).base64;
  } catch {
    if (provided) return provided;
    return readFileAsBase64(uri);
  }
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
  switch (input.kind) {
    case 'label_ocr': {
      const base64 = await resolveBase64(input.photoUri, input.photoBase64, input.guide);
      return runLabelOcr(base64, input.photoMimeType);
    }

    case 'meal_photo': {
      const uris = mealPhotoUris(input);
      // Sequential, not Promise.all: each decode holds a full-size bitmap,
      // and four in flight at once is the kind of spike that gets a phone's
      // app killed.
      const photos: string[] = [];
      for (let i = 0; i < uris.length; i++) {
        photos.push(await resolveBase64(uris[i], i === 0 ? input.photoBase64 : undefined));
      }
      // One photo goes down the original single-image path unchanged.
      return runMealPhoto(photos.length === 1 ? photos[0] : photos, {
        photoMimeType: input.photoMimeType,
        textNote: input.textNote,
      });
    }
  }
}
