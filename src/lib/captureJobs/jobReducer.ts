// ═══════════════════════════════════════════════════════════════════════
// CAPTURE JOB REDUCER — pure state transitions, deliberately I/O-free.
//
// Same philosophy as src/components/capture/capturePhases.ts: the store
// (store.ts) owns persistence, the actual Gemini call, and notifications;
// this file only ever computes "given a job and an event, what's the new
// job", so it's unit-testable without touching SQLite, expo-notifications,
// or React Native at all.
// ═══════════════════════════════════════════════════════════════════════

import type { AiRunResult } from '../ai/runs';
import { isToday, relativeDayLabel } from '../localDate';
import type { PendingEntry } from '../pendingEntry';
import type { CaptureJob, CaptureJobInput, CaptureJobKind } from './types';

/** review/submit -> processing. The only place a job is born. `attempts` starts at 1 — this run counts as the first. */
export function createJob(id: string, date: string, input: CaptureJobInput, now: number): CaptureJob {
  return { id, date, input, status: 'processing', createdAt: now, updatedAt: now, attempts: 1 };
}

/** processing -> done, once Gemini returns a usable result. Clears any stale error from a previous failed attempt. */
export function markDone(job: CaptureJob, entries: PendingEntry[], now: number): CaptureJob {
  return { ...job, status: 'done', entries, errorMessage: undefined, updatedAt: now };
}

/** processing -> error, preserving the input so a retry can re-run it. */
export function markError(job: CaptureJob, message: string, now: number): CaptureJob {
  return { ...job, status: 'error', errorMessage: message, entries: undefined, updatedAt: now };
}

/**
 * Store-restart recovery: a job still `processing` when the store
 * rehydrates from disk means the process that owned it is gone — no
 * promise is ever coming back to settle it. Task brief: "never silently
 * vanishing" — this turns a job that would otherwise sit stuck forever
 * into a plain, retryable error. No-op on a job that isn't `processing`
 * (so re-hydrating twice, or hydrating a fresh in-memory job that hasn't
 * round-tripped through storage yet, is always safe).
 */
export function markInterrupted(job: CaptureJob, now: number): CaptureJob {
  if (job.status !== 'processing') return job;
  return markError(job, 'Joule closed before this finished. Try again.', now);
}

/** error -> processing, for an explicit retry. Bumps `attempts` — this is the one place a retry actually happens. No-op from any other status. */
export function toRetrying(job: CaptureJob, now: number): CaptureJob {
  if (job.status !== 'error') return job;
  return { ...job, status: 'processing', errorMessage: undefined, updatedAt: now, attempts: job.attempts + 1 };
}

const KIND_LABEL: Record<CaptureJobKind, string> = {
  meal_photo: 'Photo',
  label_ocr: 'Label scan',
};

/** Lower-case variant for mid-sentence use ("reading your photo…"). */
const KIND_LABEL_LOWER: Record<CaptureJobKind, string> = {
  meal_photo: 'photo',
  label_ocr: 'label scan',
};

/** The capitalised, standalone label for a job's kind ("Photo", "Label scan") — used as the title of the failed-job Try again / Discard prompt (see jobPrompt.ts). */
export function captureJobKindLabel(kind: CaptureJobKind): string {
  return KIND_LABEL[kind];
}

/**
 * The Today pill / notification body for a job, given its current status.
 * Pure and exhaustively tested so the copy can't silently drift from what
 * the three screens' own inline error text used to say.
 *
 * The error copy says "tap for options", not "tap to retry" — tapping a
 * failed job used to retry it immediately (the bug this queue's dismiss
 * flow exists to fix: see jobPrompt.ts's header), so the copy must not
 * promise that anymore. Once `attempts` exceeds 1 the count is folded in
 * too, so a job that keeps failing visibly says so.
 */
export function describeJob(job: CaptureJob): string {
  // A scan started for another day says so: it will be logged there, not today.
  const day = isToday(job.date) ? '' : ` \u00b7 ${relativeDayLabel(job.date)}`;
  return describeStatus(job) + day;
}

function describeStatus(job: CaptureJob): string {
  switch (job.status) {
    case 'processing':
      return `Reading your ${KIND_LABEL_LOWER[job.input.kind]}…`;
    case 'done':
      return `${KIND_LABEL[job.input.kind]} ready to review`;
    case 'error': {
      const attemptNote = job.attempts > 1 ? ` (attempt ${job.attempts})` : '';
      return `${KIND_LABEL[job.input.kind]} failed${attemptNote}. Tap for options`;
    }
  }
}

/**
 * The words for a failed `AiRunResult`, used by every capture path. Plain
 * language only: the technical detail is logged where the error happens
 * (ai/runs.ts) and never shown.
 */
export function describeAiFailure(kind: CaptureJobKind, result: Extract<AiRunResult, { ok: false }>): string {
  switch (result.reason) {
    case 'missing_key':
      return 'Photo estimates aren\u2019t available in this version of the app. Enter this yourself.';
    case 'consent_required':
      return 'Nothing was sent. Allow AI features, then try again.';
    case 'no_items':
      if (kind === 'label_ocr') {
        return 'Couldn\u2019t read the nutrition panel. Retake it in good light with the per 100 g column sharp, or enter it yourself.';
      }
      return 'Couldn\u2019t identify any food in that photo. Try a closer, brighter shot, add a note saying what it is, or enter it yourself.';
    case 'parse_failed':
      return 'The answer came back garbled twice. Try again, or enter it yourself.';
    case 'network':
      return 'Couldn\u2019t reach the AI service. Check your connection and try again.';
    case 'timeout':
      return 'This is taking too long. Check your connection and try again.';
    case 'rate_limited':
      return 'Too many requests right now. Try again in a few minutes.';
    case 'service':
      return 'The AI service had a problem. Try again in a few minutes, or enter it yourself.';
    case 'photo_unreadable':
      return 'A photo couldn\u2019t be read on this phone. Take it again.';
    case 'photo_too_large':
      return 'These photos are too big to send. Try fewer photos.';
    case 'proxy_unauthorized':
    case 'proxy_model_not_permitted':
      return 'Photo estimates aren\u2019t working in this version of the app. Update Joule, or enter it yourself.';
  }
}
