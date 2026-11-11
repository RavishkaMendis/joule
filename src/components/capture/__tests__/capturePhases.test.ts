// ═══════════════════════════════════════════════════════════════════════
// CAPTURE PHASE MACHINE — transition tests.
//
// The load-bearing case here is the reported "dead end while analysing"
// bug: cancelling out of `processing` must return to `review` with the
// exact photo and typed note intact, never drop back to a blank camera.
// Equally important: `handleHardwareBack` must have a defined, non-null
// action in every phase except `camera` and `confirming` (where the
// navigator/Modal already own back behaviour) — that is the "does the
// Android hardware back button work everywhere" requirement from the
// task brief, made testable without a device.
// ═══════════════════════════════════════════════════════════════════════

import {
  addExtraPhotos,
  cancelProcessing,
  draftPhotos,
  MAX_MEAL_PHOTOS,
  remainingPhotoSlots,
  removePhotoAt,
  handleHardwareBack,
  INITIAL_CAPTURE_PHASE,
  resetAfterConfirm,
  retryFromError,
  toCamera,
  toConfirming,
  toError,
  toProcessing,
  toReview,
  updateTextNote,
  type CapturedPhoto,
} from '../capturePhases';

const PHOTO: CapturedPhoto = { uri: 'file:///tmp/photo.jpg', base64: 'AAAA' };

describe('INITIAL_CAPTURE_PHASE', () => {
  it('starts in the camera phase', () => {
    expect(INITIAL_CAPTURE_PHASE).toEqual({ phase: 'camera' });
  });
});

describe('toReview', () => {
  it('lands on review with an empty note', () => {
    const state = toReview(PHOTO);
    expect(state).toEqual({
      phase: 'review',
      draft: { photo: PHOTO, textNote: '' },
    });
  });
});

describe('updateTextNote', () => {
  it('updates the note only while in review', () => {
    const review = toReview(PHOTO);
    const updated = updateTextNote(review, 'chicken sushi, 5 pieces');
    expect(updated).toEqual({
      phase: 'review',
      draft: { photo: PHOTO, textNote: 'chicken sushi, 5 pieces' },
    });
  });

  it('is a no-op outside review', () => {
    expect(updateTextNote(INITIAL_CAPTURE_PHASE, 'x')).toBe(INITIAL_CAPTURE_PHASE);
    const processing = toProcessing(toReview(PHOTO));
    expect(updateTextNote(processing, 'x')).toBe(processing);
  });

});

describe('toProcessing', () => {
  it('carries the exact draft forward from review', () => {
    let state = toReview(PHOTO);
    state = updateTextNote(state, 'fried rice, 2 tbsp oil');

    const processing = toProcessing(state);
    expect(processing.phase).toBe('processing');
    if (processing.phase === 'processing') {
      expect(processing.draft).toEqual({
        photo: PHOTO,
        textNote: 'fried rice, 2 tbsp oil',
      });
    }
  });

  it('is a no-op outside review (e.g. double-tap from camera)', () => {
    expect(toProcessing(INITIAL_CAPTURE_PHASE)).toBe(INITIAL_CAPTURE_PHASE);
  });
});

describe('cancelProcessing — the dead-end fix', () => {
  it('returns to review with the photo and typed note fully intact', () => {
    let state = toReview(PHOTO);
    state = updateTextNote(state, 'chicken sushi');
    const processing = toProcessing(state);

    const cancelled = cancelProcessing(processing);

    expect(cancelled).toEqual({
      phase: 'review',
      draft: { photo: PHOTO, textNote: 'chicken sushi' },
    });
  });

  it('preserves the photo through cancel too', () => {
    const processing = toProcessing(toReview(PHOTO));

    const cancelled = cancelProcessing(processing);
    expect(cancelled.phase).toBe('review');
    if (cancelled.phase === 'review') {
      expect(cancelled.draft.photo).toEqual(PHOTO);
    }
  });

  it('is a no-op outside processing', () => {
    const review = toReview(PHOTO);
    expect(cancelProcessing(review)).toBe(review);
    expect(cancelProcessing(INITIAL_CAPTURE_PHASE)).toBe(INITIAL_CAPTURE_PHASE);
  });
});

describe('toConfirming / toError', () => {
  it('moves processing to confirming, keeping the draft', () => {
    const processing = toProcessing(toReview(PHOTO));
    const confirming = toConfirming(processing);
    expect(confirming.phase).toBe('confirming');
    if (confirming.phase === 'confirming') {
      expect(confirming.draft.photo).toEqual(PHOTO);
    }
  });

  it('moves processing to error with a message, keeping the draft', () => {
    const processing = toProcessing(toReview(PHOTO));
    const errored = toError(processing, 'Network error');
    expect(errored).toEqual({
      phase: 'error',
      draft: { photo: PHOTO, textNote: '' },
      message: 'Network error',
    });
  });

  it('are no-ops outside processing', () => {
    const review = toReview(PHOTO);
    expect(toConfirming(review)).toBe(review);
    expect(toError(review, 'x')).toBe(review);
  });
});

describe('retryFromError', () => {
  it('returns to review with the draft intact, ready to retry', () => {
    const processing = toProcessing(toReview(PHOTO));
    const errored = toError(processing, 'Network error');
    const retried = retryFromError(errored);
    expect(retried).toEqual({
      phase: 'review',
      draft: { photo: PHOTO, textNote: '' },
    });
  });

  it('is a no-op outside error', () => {
    const review = toReview(PHOTO);
    expect(retryFromError(review)).toBe(review);
  });
});

describe('toCamera / resetAfterConfirm', () => {
  it('always returns a fresh camera phase, dropping any draft', () => {
    expect(toCamera()).toEqual({ phase: 'camera' });
    expect(resetAfterConfirm()).toEqual({ phase: 'camera' });
  });
});

describe('handleHardwareBack', () => {
  it('defers to the navigator from camera', () => {
    expect(handleHardwareBack(INITIAL_CAPTURE_PHASE)).toBeNull();
  });

  it('goes from review back to camera (retake)', () => {
    const review = toReview(PHOTO);
    expect(handleHardwareBack(review)).toEqual({ phase: 'camera' });
  });

  it('cancels processing back to review, never navigating away or dropping the draft', () => {
    let state = toReview(PHOTO);
    state = updateTextNote(state, 'chicken sushi');
    const processing = toProcessing(state);

    const result = handleHardwareBack(processing);
    expect(result).not.toBeNull();
    expect(result).toEqual({
      phase: 'review',
      draft: { photo: PHOTO, textNote: 'chicken sushi' },
    });
  });

  it('goes from error back to review with the draft intact', () => {
    const processing = toProcessing(toReview(PHOTO));
    const errored = toError(processing, 'boom');
    expect(handleHardwareBack(errored)).toEqual({
      phase: 'review',
      draft: { photo: PHOTO, textNote: '' },
    });
  });

  it('defers to the ConfirmSheet modal from confirming', () => {
    const confirming = toConfirming(toProcessing(toReview(PHOTO)));
    expect(handleHardwareBack(confirming)).toBeNull();
  });

  it('has a non-null action in every phase except camera and confirming', () => {
    const phases = ['review', 'processing', 'error'] as const;
    for (const phase of phases) {
      let state = toReview(PHOTO);
      if (phase === 'processing') state = toProcessing(state);
      if (phase === 'error') state = toError(toProcessing(toReview(PHOTO)), 'x');
      expect(handleHardwareBack(state)).not.toBeNull();
    }
  });
});


describe('multi-angle meal photos', () => {
  const photo = (n: number): CapturedPhoto => ({ uri: `file:///tmp/p${n}.jpg` });

  it('a single-photo draft has no extraPhotos key at all (shape unchanged for one photo)', () => {
    const state = toReview(photo(1));
    expect(state.phase === 'review' && 'extraPhotos' in state.draft).toBe(false);
    expect(state.phase === 'review' && draftPhotos(state.draft)).toEqual([photo(1)]);
  });

  it('adds angles in order, keeping the typed note', () => {
    const typed = updateTextNote(toReview(photo(1)), 'katsu curry');
    const added = addExtraPhotos(typed, [photo(2), photo(3)]);
    if (added.phase !== 'review') throw new Error('expected review');
    expect(draftPhotos(added.draft)).toEqual([photo(1), photo(2), photo(3)]);
    expect(added.draft.textNote).toBe('katsu curry');
    expect(remainingPhotoSlots(added.draft)).toBe(MAX_MEAL_PHOTOS - 3);
  });

  it('caps at MAX_MEAL_PHOTOS, dropping the overflow of a multi-select', () => {
    const added = addExtraPhotos(toReview(photo(1)), [photo(2), photo(3), photo(4), photo(5), photo(6)]);
    if (added.phase !== 'review') throw new Error('expected review');
    expect(draftPhotos(added.draft)).toHaveLength(MAX_MEAL_PHOTOS);
    expect(draftPhotos(added.draft).map((p) => p.uri)).toEqual([1, 2, 3, 4].map((n) => photo(n).uri));
    // and a further add is a no-op returning the same state
    expect(addExtraPhotos(added, [photo(9)])).toBe(added);
  });

  it('only adds or removes while in review', () => {
    const processing = toProcessing(toReview(photo(1)));
    expect(addExtraPhotos(processing, [photo(2)])).toBe(processing);
    expect(removePhotoAt(processing, 0)).toBe(processing);
    expect(addExtraPhotos(toCamera(), [photo(2)])).toEqual({ phase: 'camera' });
  });

  it('removes an extra angle', () => {
    const state = addExtraPhotos(toReview(photo(1)), [photo(2), photo(3)]);
    const removed = removePhotoAt(state, 1);
    if (removed.phase !== 'review') throw new Error('expected review');
    expect(draftPhotos(removed.draft)).toEqual([photo(1), photo(3)]);
  });

  it('removing the primary promotes the next angle', () => {
    const state = addExtraPhotos(toReview(photo(1)), [photo(2), photo(3)]);
    const removed = removePhotoAt(state, 0);
    if (removed.phase !== 'review') throw new Error('expected review');
    expect(removed.draft.photo).toEqual(photo(2));
    expect(draftPhotos(removed.draft)).toEqual([photo(2), photo(3)]);
  });

  it('removing down to one photo restores the single-photo shape', () => {
    const state = addExtraPhotos(toReview(photo(1)), [photo(2)]);
    const removed = removePhotoAt(state, 1);
    expect(removed).toEqual({ phase: 'review', draft: { photo: photo(1), textNote: '' } });
  });

  it('removing the only photo is a retake (back to the camera)', () => {
    expect(removePhotoAt(toReview(photo(1)), 0)).toEqual({ phase: 'camera' });
  });

  it('ignores an out-of-range index', () => {
    const state = toReview(photo(1));
    expect(removePhotoAt(state, 5)).toBe(state);
    expect(removePhotoAt(state, -1)).toBe(state);
  });

  it('cancelling processing keeps every angle', () => {
    const state = addExtraPhotos(toReview(photo(1)), [photo(2)]);
    const back = cancelProcessing(toProcessing(state));
    if (back.phase !== 'review') throw new Error('expected review');
    expect(draftPhotos(back.draft)).toEqual([photo(1), photo(2)]);
  });
});
