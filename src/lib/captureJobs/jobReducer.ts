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
  return markError(job, "Interrupted — the app closed before this finished analysing. Tap to retry.", now);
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
  switch (job.status) {
    case 'processing':
      return `Reading your ${KIND_LABEL_LOWER[job.input.kind]}…`;
    case 'done':
      return `${KIND_LABEL[job.input.kind]} ready to confirm`;
    case 'error': {
      const attemptNote = job.attempts > 1 ? ` (attempt ${job.attempts})` : '';
      return `${KIND_LABEL[job.input.kind]} failed${attemptNote} — tap for options`;
    }
  }
}

/**
 * Maps a failed `AiRunResult` to the exact user-facing copy each capture
 * screen already showed inline before this queue existed (MealPhotoScreen/
 * LabelScanScreen's own `switch (result.reason)` blocks) — centralised
 * here so a background job surfaces the identical honest message a
 * synchronous failure always has, whichever path the result takes to
 * reach the user (task brief: "the real error, never silently vanishing").
 *
 * ⚠️ 2026-09-29: every string here that named Gemini was rewritten when
 * Google was removed and OpenRouter became the only provider. The copy
 * deliberately does not name the vendor — the owner's mental model is
 * "Joule's AI", not "which company's model answered", and naming one
 * would mean rewriting all of these again the next time the provider
 * changes. The two proxy-specific cases still name the proxy, because
 * that IS the thing the user has to go fix.
 */
export function describeAiFailure(kind: CaptureJobKind, result: Extract<AiRunResult, { ok: false }>): string {
  switch (result.reason) {
    case 'missing_key':
      return 'AI logging needs the Joule proxy configured. Set EXPO_PUBLIC_JOULE_PROXY_URL and EXPO_PUBLIC_JOULE_PROXY_TOKEN in .env, or enter this manually.';
    case 'no_items':
      if (kind === 'label_ocr') {
        return "Couldn't read a plausible nutrition panel from that photo. Try a clearer, well-lit shot of the per-100g column, or enter it manually.";
      }
      return "Couldn't identify any food in that photo. Try a clearer shot, add a note describing it, or enter manually.";
    case 'parse_failed':
      return "The AI response couldn't be understood after a retry. Enter this one manually.";
    case 'network':
      return `Couldn't reach the AI (${result.detail ?? 'network error'}). Check your connection or enter manually.`;
    // The two proxy-specific failures below are deliberately NOT folded
    // into the 'network' copy above (task brief: "don't let it collapse
    // into a generic network error") — each names a different fix.
    case 'proxy_unauthorized':
      return "The Joule proxy rejected this device's token. Check EXPO_PUBLIC_JOULE_PROXY_TOKEN, or enter manually.";
    case 'proxy_model_not_permitted':
      return `The Joule proxy doesn't allow this model yet (${result.detail ?? 'model not permitted'}). Enter manually for now — the proxy's allowlist needs updating.`;
  }
}
