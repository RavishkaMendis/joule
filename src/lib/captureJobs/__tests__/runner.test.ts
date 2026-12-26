// ═══════════════════════════════════════════════════════════════════════
// runner.ts is the one file in this module that calls into src/lib/ai/**
// (settled/tested elsewhere — this task calls it, does not edit it), so
// it's the one file here that mocks those calls wholesale, mirroring the
// pattern already used for scheduler.ts/expo-notifications.
// ═══════════════════════════════════════════════════════════════════════

const mockReadFileAsBase64 = jest.fn();
const mockRunLabelOcr = jest.fn();
const mockRunMealPhoto = jest.fn();
const mockPrepareImageForAi = jest.fn();

jest.mock('../../ai/imagePrep', () => ({
  prepareImageForAi: (...args: unknown[]) => mockPrepareImageForAi(...args),
}));

jest.mock('../../ai/media', () => ({
  readFileAsBase64: (...args: unknown[]) => mockReadFileAsBase64(...args),
}));

jest.mock('../../ai/runs', () => ({
  runLabelOcr: (...args: unknown[]) => mockRunLabelOcr(...args),
  runMealPhoto: (...args: unknown[]) => mockRunMealPhoto(...args),
}));

import { File, Paths } from 'expo-file-system';
import { captureJobSourceExists, executeCaptureJob } from '../runner';

const OK_RESULT = { ok: true, entries: [], rejectedCount: 0 };

beforeEach(() => {
  jest.clearAllMocks();
  // Default: the manipulator "works" and tags its output with the source uri.
  mockPrepareImageForAi.mockImplementation(async (uri: string) => ({ base64: `PREPARED(${uri})` }));
});

describe('label_ocr', () => {
  it('uses the already-in-memory base64 without touching the filesystem', async () => {
    mockRunLabelOcr.mockResolvedValue(OK_RESULT);
    await executeCaptureJob({ kind: 'label_ocr', photoUri: 'file:///label.jpg', photoBase64: 'BASE64', photoMimeType: 'image/jpeg' });

    expect(mockReadFileAsBase64).not.toHaveBeenCalled();
    expect(mockRunLabelOcr).toHaveBeenCalledWith('BASE64', 'image/jpeg');
  });

  it('downsizes from the file when no in-memory base64 survived (new jobs, and a post-restart retry)', async () => {
    mockRunLabelOcr.mockResolvedValue(OK_RESULT);

    await executeCaptureJob({ kind: 'label_ocr', photoUri: 'file:///label.jpg' });

    expect(mockPrepareImageForAi).toHaveBeenCalledWith('file:///label.jpg', { guide: undefined });
    expect(mockReadFileAsBase64).not.toHaveBeenCalled();
    expect(mockRunLabelOcr).toHaveBeenCalledWith('PREPARED(file:///label.jpg)', undefined);
  });

  it('passes the recorded scan guide to the manipulator so the photo is cropped', async () => {
    mockRunLabelOcr.mockResolvedValue(OK_RESULT);
    const guide = { previewWidth: 411, previewHeight: 891, x: 65, y: 235, width: 280, height: 420 };

    await executeCaptureJob({ kind: 'label_ocr', photoUri: 'file:///label.jpg', photoBase64: 'STALE', guide });

    // A crop was requested, so the in-memory payload (an un-cropped frame) must NOT win.
    expect(mockPrepareImageForAi).toHaveBeenCalledWith('file:///label.jpg', { guide });
    expect(mockRunLabelOcr).toHaveBeenCalledWith('PREPARED(file:///label.jpg)', undefined);
  });

  it('falls back to the raw file bytes if the manipulator cannot handle the photo', async () => {
    mockPrepareImageForAi.mockRejectedValue(new Error('unsupported'));
    mockReadFileAsBase64.mockResolvedValue('REREAD_BASE64');
    mockRunLabelOcr.mockResolvedValue(OK_RESULT);

    await executeCaptureJob({ kind: 'label_ocr', photoUri: 'file:///label.jpg' });

    expect(mockRunLabelOcr).toHaveBeenCalledWith('REREAD_BASE64', undefined);
  });
});

describe('meal_photo', () => {
  it('passes the text note and photo through', async () => {
    mockRunMealPhoto.mockResolvedValue(OK_RESULT);
    await executeCaptureJob({ kind: 'meal_photo', photoUri: 'file:///photo.jpg', photoBase64: 'PHOTO', textNote: 'chicken sushi' });

    expect(mockRunMealPhoto).toHaveBeenCalledWith('PHOTO', {
      photoMimeType: undefined,
      textNote: 'chicken sushi',
    });
  });



  it('sends several photos as an array, in order, each downsized from its own file', async () => {
    mockRunMealPhoto.mockResolvedValue(OK_RESULT);
    await executeCaptureJob({
      kind: 'meal_photo',
      photoUri: 'file:///a.jpg',
      photoUris: ['file:///a.jpg', 'file:///b.jpg', 'file:///c.jpg'],
      textNote: 'katsu curry',
    });

    expect(mockPrepareImageForAi.mock.calls.map((c) => c[0])).toEqual(['file:///a.jpg', 'file:///b.jpg', 'file:///c.jpg']);
    expect(mockRunMealPhoto).toHaveBeenCalledWith(
      ['PREPARED(file:///a.jpg)', 'PREPARED(file:///b.jpg)', 'PREPARED(file:///c.jpg)'],
      { photoMimeType: undefined, textNote: 'katsu curry' }
    );
  });

  it('an OLD persisted job (single photoUri, no photoUris) still runs, as one photo down the original path', async () => {
    mockRunMealPhoto.mockResolvedValue(OK_RESULT);
    await executeCaptureJob({ kind: 'meal_photo', photoUri: 'file:///old.jpg', textNote: 'toast' });

    expect(mockRunMealPhoto).toHaveBeenCalledWith('PREPARED(file:///old.jpg)', { photoMimeType: undefined, textNote: 'toast' });
  });

  it('reports an unreadable PHOTO as such, and sends nothing', async () => {
    mockPrepareImageForAi.mockRejectedValue(new Error('decode failed'));
    mockReadFileAsBase64.mockRejectedValue(new Error('photo file gone'));

    await expect(executeCaptureJob({ kind: 'meal_photo', photoUri: 'file:///photo.jpg' })).resolves.toEqual({
      ok: false,
      reason: 'photo_unreadable',
    });
    expect(mockRunMealPhoto).not.toHaveBeenCalled();
  });
});

describe('what is safe to send', () => {
  it('shrinks harder when four photos would not fit the request', async () => {
    mockPrepareImageForAi.mockImplementation(async (_uri: string, opts?: { maxEdge?: number }) => ({
      base64: 'A'.repeat(opts?.maxEdge ? 500_000 : 1_200_000),
    }));
    mockRunMealPhoto.mockResolvedValue(OK_RESULT);

    await executeCaptureJob({ kind: 'meal_photo', photoUri: 'a', photoUris: ['a', 'b', 'c', 'd'] });

    const sent = mockRunMealPhoto.mock.calls[0][0] as string[];
    expect(sent).toHaveLength(4);
    expect(sent.join('').length).toBeLessThanOrEqual(3_600_000);
  });

  it('sends nothing when one of four photos cannot be read', async () => {
    mockPrepareImageForAi.mockImplementation(async (uri: string) => {
      if (uri === 'c') throw new Error('gone');
      return { base64: uri };
    });
    mockReadFileAsBase64.mockRejectedValue(new Error('gone'));

    const result = await executeCaptureJob({ kind: 'meal_photo', photoUri: 'a', photoUris: ['a', 'b', 'c', 'd'] });

    expect(result).toEqual({ ok: false, reason: 'photo_unreadable' });
    expect(mockRunMealPhoto).not.toHaveBeenCalled();
  });

  it('does not send a HEIC file as a fallback', async () => {
    mockPrepareImageForAi.mockRejectedValue(new Error('unsupported'));
    mockReadFileAsBase64.mockResolvedValue('AAAAGGZ0eXBoZWljAAAAAA');

    const result = await executeCaptureJob({ kind: 'label_ocr', photoUri: 'a.heic' });

    expect(result).toEqual({ ok: false, reason: 'photo_unreadable' });
    expect(mockRunLabelOcr).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// captureJobSourceExists — the "is a retry even possible" check that
// CaptureJobsIndicator.tsx runs before offering "Try again" on a failed
// job. Uses the REAL `expo-file-system` File/Directory classes against
// real temp files (same approach as
// src/lib/backup/__tests__/autoBackup.test.ts) rather than mocking the
// module — `File#exists` is exactly the thing under test, so a mock
// would just assert against itself.
// ═══════════════════════════════════════════════════════════════════════
describe('captureJobSourceExists', () => {
  const scratchDir = Paths.cache;

  function writeTempFile(name: string): string {
    const file = new File(scratchDir, name);
    file.write('x');
    return file.uri;
  }

  function missingFileUri(name: string): string {
    return new File(scratchDir, name).uri;
  }

  it('is true for a meal_photo job whose photo file is still on disk', () => {
    const photoUri = writeTempFile(`capture-job-test-${Date.now()}-a.jpg`);
    try {
      expect(captureJobSourceExists({ kind: 'meal_photo', photoUri })).toBe(true);
    } finally {
      new File(photoUri).delete();
    }
  });

  it('is false for a meal_photo job whose photo file is gone (the two-day-old-cache-file case)', () => {
    const photoUri = missingFileUri(`capture-job-test-${Date.now()}-missing.jpg`);
    expect(captureJobSourceExists({ kind: 'meal_photo', photoUri })).toBe(false);
  });


  it('a multi-photo job is retryable only while EVERY photo is still on disk', () => {
    const a = writeTempFile(`capture-job-test-${Date.now()}-m1.jpg`);
    const b = writeTempFile(`capture-job-test-${Date.now()}-m2.jpg`);
    const input = { kind: 'meal_photo' as const, photoUri: a, photoUris: [a, b] };
    try {
      expect(captureJobSourceExists(input)).toBe(true);
      new File(b).delete();
      expect(captureJobSourceExists(input)).toBe(false);
    } finally {
      new File(a).delete();
      if (new File(b).exists) new File(b).delete();
    }
  });

  it('is true for a label_ocr job whose photo file is still on disk, false once it is gone', () => {
    const photoUri = writeTempFile(`capture-job-test-${Date.now()}-c.jpg`);
    try {
      expect(captureJobSourceExists({ kind: 'label_ocr', photoUri })).toBe(true);
    } finally {
      new File(photoUri).delete();
    }
    expect(captureJobSourceExists({ kind: 'label_ocr', photoUri })).toBe(false);
  });
});
