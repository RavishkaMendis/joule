import {
  captureJobKindLabel,
  createJob,
  describeAiFailure,
  describeJob,
  markDone,
  markError,
  markInterrupted,
  toRetrying,
} from '../jobReducer';
import type { CaptureJobInput } from '../types';
import type { PendingEntry } from '../../pendingEntry';
import type { AiRunResult } from '../../ai/runs';

const MEAL_PHOTO_INPUT: CaptureJobInput = { kind: 'meal_photo', photoUri: 'file:///photo.jpg', photoBase64: 'AAAA' };
const LABEL_INPUT: CaptureJobInput = { kind: 'label_ocr', photoUri: 'file:///label.jpg', photoBase64: 'BBBB' };

const ENTRIES: PendingEntry[] = [
  { name: 'Rice', grams: 150, kcal: 200, protein_g: 4, carbs_g: 44, fat_g: 0.5, confidence: 'medium', source: 'meal_photo' },
];

describe('createJob', () => {
  it('starts a fresh job in processing with matching created/updated timestamps, on its first attempt', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    expect(job).toEqual({
      id: 'job_1',
      date: '2026-09-05',
      input: MEAL_PHOTO_INPUT,
      status: 'processing',
      createdAt: 1000,
      updatedAt: 1000,
      attempts: 1,
    });
  });
});

describe('markDone', () => {
  it('attaches entries, clears any prior error, and bumps updatedAt', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const errored = markError(job, 'network blip', 1500);
    const done = markDone(errored, ENTRIES, 2000);
    expect(done.status).toBe('done');
    expect(done.entries).toBe(ENTRIES);
    expect(done.errorMessage).toBeUndefined();
    expect(done.updatedAt).toBe(2000);
    // createdAt is never touched by any transition.
    expect(done.createdAt).toBe(1000);
  });
});

describe('markError', () => {
  it('records the message and clears any stale entries', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const done = markDone(job, ENTRIES, 1500);
    const errored = markError(done, 'Gemini timed out', 2000);
    expect(errored.status).toBe('error');
    expect(errored.errorMessage).toBe('Gemini timed out');
    expect(errored.entries).toBeUndefined();
  });
});

describe('markInterrupted', () => {
  it('turns a job stuck in processing into a retryable error', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const interrupted = markInterrupted(job, 5000);
    expect(interrupted.status).toBe('error');
    expect(interrupted.errorMessage).toMatch(/interrupted/i);
    expect(interrupted.errorMessage).toMatch(/retry/i);
  });

  it('is a no-op for a job that already settled — never overwrites a real result', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const done = markDone(job, ENTRIES, 1500);
    expect(markInterrupted(done, 5000)).toBe(done);

    const errored = markError(job, 'network blip', 1500);
    expect(markInterrupted(errored, 5000)).toBe(errored);
  });
});

describe('toRetrying', () => {
  it('moves an error job back to processing, clears the message, and bumps the attempt count', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const errored = markError(job, 'network blip', 1500);
    const retrying = toRetrying(errored, 2000);
    expect(retrying.status).toBe('processing');
    expect(retrying.errorMessage).toBeUndefined();
    expect(retrying.attempts).toBe(2);
  });

  it('bumps the attempt count again on a second retry, so a repeatedly-failing job keeps an accurate count', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const firstRetry = toRetrying(markError(job, 'network blip', 1500), 2000);
    const secondErrored = markError(firstRetry, 'timed out again', 2500);
    const secondRetry = toRetrying(secondErrored, 3000);
    expect(secondRetry.attempts).toBe(3);
  });

  it('is a no-op from any status other than error', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    expect(toRetrying(job, 2000)).toBe(job);

    const done = markDone(job, ENTRIES, 1500);
    expect(toRetrying(done, 2000)).toBe(done);
  });
});

describe('describeJob', () => {
  it.each([
    ['meal_photo' as const, 'processing' as const, /photo/i],
    ['label_ocr' as const, 'processing' as const, /label scan/i],
    ['meal_photo' as const, 'done' as const, /photo.*ready to confirm/i],
    ['label_ocr' as const, 'error' as const, /label scan.*failed/i],
  ])('describes a %s job in status %s', (kind, status, expected) => {
    const input: CaptureJobInput = kind === 'meal_photo' ? MEAL_PHOTO_INPUT : LABEL_INPUT;
    let job = createJob('job_1', '2026-09-05', input, 1000);
    if (status === 'done') job = markDone(job, ENTRIES, 1500);
    if (status === 'error') job = markError(job, 'boom', 1500);
    expect(describeJob(job)).toMatch(expected);
  });

  // A tap on a failed job used to retry it immediately (the bug this
  // whole prompt flow exists to fix — see jobPrompt.ts's header) — the
  // copy must not keep promising that.
  it('never tells the user a tap on a failed job will retry it', () => {
    const errored = markError(createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000), 'boom', 1500);
    expect(describeJob(errored)).not.toMatch(/tap to retry/i);
  });

  it('omits the attempt count on the first failure', () => {
    const errored = markError(createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000), 'boom', 1500);
    expect(describeJob(errored)).not.toMatch(/attempt/i);
  });

  it('shows the attempt count once a job has failed more than once', () => {
    const job = createJob('job_1', '2026-09-05', MEAL_PHOTO_INPUT, 1000);
    const firstError = markError(job, 'boom', 1500);
    const retried = toRetrying(firstError, 2000);
    const secondError = markError(retried, 'boom again', 2500);
    expect(describeJob(secondError)).toMatch(/attempt 2/i);
  });
});

describe('captureJobKindLabel', () => {
  it('gives a distinct, capitalised label per kind', () => {
    expect(captureJobKindLabel('meal_photo')).toBe('Photo');
    expect(captureJobKindLabel('label_ocr')).toBe('Label scan');
  });
});

describe('describeAiFailure', () => {
  const failure = (reason: Extract<AiRunResult, { ok: false }>['reason'], detail?: string): Extract<AiRunResult, { ok: false }> => ({
    ok: false,
    reason,
    detail,
  });

  it('gives the missing-proxy message regardless of kind, naming both env vars', () => {
    // ⚠️ 2026-09-29: this used to match /api key/i, back when a direct
    // Google key in .env was a supported transport. There is no direct
    // mode any more (see transport.ts), so the copy the user needs is the
    // proxy's two env vars — assert those, not the old wording.
    const message = describeAiFailure('meal_photo', failure('missing_key'));
    expect(message).toContain('EXPO_PUBLIC_JOULE_PROXY_URL');
    expect(message).toContain('EXPO_PUBLIC_JOULE_PROXY_TOKEN');
  });

  it('gives a photo-specific no_items message for meal_photo', () => {
    expect(describeAiFailure('meal_photo', failure('no_items'))).toMatch(/identify any food/i);
  });

  it('gives a label-specific no_items message for label_ocr', () => {
    expect(describeAiFailure('label_ocr', failure('no_items'))).toMatch(/nutrition panel/i);
  });

  it('surfaces the real network detail rather than a generic message', () => {
    expect(describeAiFailure('label_ocr', failure('network', 'HTTP 503: overloaded'))).toContain('HTTP 503: overloaded');
  });

  it('gives the parse_failed message', () => {
    expect(describeAiFailure('meal_photo', failure('parse_failed'))).toMatch(/couldn't be understood/i);
  });

  it('gives a distinct token-specific message for proxy_unauthorized, never the generic network copy', () => {
    const message = describeAiFailure('label_ocr', failure('proxy_unauthorized'));
    expect(message).toMatch(/token/i);
    expect(message).not.toMatch(/check your connection/i);
  });

  it('gives a distinct allowlist-specific message for proxy_model_not_permitted, surfacing the detail', () => {
    const message = describeAiFailure(
      'label_ocr',
      failure('proxy_model_not_permitted', 'Model not permitted by this proxy: gemini-9000')
    );
    expect(message).toMatch(/proxy/i);
    expect(message).toContain('gemini-9000');
  });
});
