// ═══════════════════════════════════════════════════════════════════════
// CAPTURE JOB TYPES — the shape of a background analysis job.
//
// Task brief: "sometimes it takes a minute and I'm stuck waiting on the
// scan screen" — an AI call currently holds the user on the processing
// screen. This module's job is to let that call outlive the screen that
// started it, so the user can leave immediately.
//
// A job carries its OWN copy of whatever the AI call needs, independent
// of any screen's React state — that's what "survives navigation" and
// "survives the app being killed mid-flight" both actually require. Where
// possible it stores a file `uri` (already durable on disk) rather than
// the base64 payload itself, so a persisted row stays small; `runner.ts`
// re-reads the file when base64 isn't already in memory (the normal case
// right after capture, where the screen already has it, skips the extra
// read — see runner.ts's `resolveBase64`).
// ═══════════════════════════════════════════════════════════════════════

import type { PendingEntry } from '../pendingEntry';
import type { GuidePlacement } from '../scanGuide';

/**
 * Mirrors the AI capture paths that can run long enough to matter (PRD
 * §7.3/§7.4). Barcode lookup and manual entry are synchronous
 * local/network lookups, not AI calls, and never go through this
 * queue. Voice logging (PRD §7.1) was a third such path but has been
 * removed — the owner didn't use it — so `'voice'` no longer appears
 * here. A `food_entry` row logged that way before the removal still
 * carries `source: 'voice'` (see src/db/types.ts's `FoodEntrySource`),
 * but that's a persisted RESULT, unlike this transient working-state
 * union: an old capture job row can still have `input.kind === 'voice'`
 * on disk (see persistence.ts), and hydration is written to drop it
 * silently rather than assume this type still describes it.
 */
export type CaptureJobKind = 'meal_photo' | 'label_ocr';

/**
 * Everything needed to run (or re-run) a job's AI call. `*Base64`
 * fields are populated at submission time from data the screen already
 * has in memory (no redundant file read on the common path); they are
 * NOT persisted (see persistence.ts) and will be absent after an app
 * restart — `runner.ts` re-derives them from the corresponding `*Uri`
 * when missing, which is what makes a retry after a killed app possible
 * at all, as long as the OS hasn't cleared that cache file.
 *
 * ⚠️ 2026-09-29: the `voiceNote*` fields were removed with the voice-note
 * feature (see runs.ts). Persisted rows carrying them need no migration —
 * `input_json` is stored as JSON text and the extra keys are simply
 * ignored on hydration.
 */
export type CaptureJobInput =
  | {
      kind: 'meal_photo';
      /**
       * The first (primary) photo. Kept as its own required field — rather
       * than folded into `photoUris` — because every row persisted before
       * multi-angle meal photos has exactly this shape, and
       * `captureJobSourceExists`/the failed-job prompt read it. Read photos
       * through `mealPhotoUris`, never `photoUri` alone.
       */
      photoUri: string;
      /**
       * Every photo of the meal, in order, INCLUDING the first (so
       * `photoUris[0] === photoUri`). Absent on a job persisted before
       * multi-angle support, which means "just `photoUri`" — see
       * `mealPhotoUris`. Only URIs are persisted, never base64.
       */
      photoUris?: string[];
      /** Legacy in-memory fast path for the primary photo only; new jobs leave it unset and the runner downsizes from the file. */
      photoBase64?: string;
      photoMimeType?: string;
      /** Typed context, e.g. "chicken sushi, 2 tbsp oil" — PRD §7.4/§7.5. */
      textNote?: string;
    }
  | {
      kind: 'label_ocr';
      photoUri: string;
      photoBase64?: string;
      photoMimeType?: string;
      /**
       * Where the scan guide sat in the camera preview at capture time. When
       * present the runner crops the photo to it (see ai/imagePrep.ts);
       * absent for gallery picks, for rows persisted before cropping existed,
       * and wherever the capture screen could not measure the preview — all
       * of which send the full frame, as they always did.
       */
      guide?: GuidePlacement;
    };

/**
 * All photo URIs of a meal-photo input, primary first. The one place that
 * knows an old persisted job (`photoUri` only) and a new one (`photoUris`)
 * are the same thing.
 */
export function mealPhotoUris(input: Extract<CaptureJobInput, { kind: 'meal_photo' }>): string[] {
  return input.photoUris && input.photoUris.length > 0 ? input.photoUris : [input.photoUri];
}

export type CaptureJobStatus = 'processing' | 'done' | 'error';

/**
 * A job's public shape — what the store holds, persists, and hands to
 * React. `entries` (PRD §7's non-negotiable rule) is populated ONLY on
 * `status === 'done'` and is never written to `food_entry` by this
 * module — it is handed to the shared `ConfirmSheet`, and only the
 * user's own confirm action in that sheet ever reaches the log.
 */
export type CaptureJob = {
  id: string;
  /** ISO yyyy-mm-dd this will be logged against once confirmed. */
  date: string;
  input: CaptureJobInput;
  status: CaptureJobStatus;
  createdAt: number;
  updatedAt: number;
  entries?: PendingEntry[];
  /** Set on `status === 'error'` — the real failure reason, never a generic "something went wrong" (task brief: "the real error, never silently vanishing"). */
  errorMessage?: string;
  /**
   * How many times this job has been run, including the current/most
   * recent run — starts at 1 (`createJob`), bumped by every explicit
   * retry (`toRetrying`). Surfaced on the failed-job prompt once it
   * exceeds 1, so a job that keeps failing visibly says so rather than
   * looking like a fresh failure on every tap.
   */
  attempts: number;
};
