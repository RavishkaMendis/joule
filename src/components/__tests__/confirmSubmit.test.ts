// ═══════════════════════════════════════════════════════════════════════
// confirmSubmit — the confirm sheet's primary action can never re-fire
// after the rows have already been committed.
//
// ── The bug this exists to prevent ─────────────────────────────────────
//
// `handleConfirm` writes each row via `foodRepo.addEntry`, and only THEN
// calls the caller's `onConfirm` (dismiss the sheet, schedule the
// notification). The insert loop is wrapped so that a failure partway
// through reports which rows landed — but the caller's own bookkeeping can
// fail *after* every row is in the database. That is the `committedEver`
// state: the meal is saved, and something else went wrong.
//
// The button label switches to "Close" and the error copy explains it, but
// the primary action stayed live. One more tap ran the insert loop again,
// and because `addEntry` mints a fresh id per row, it wrote a SECOND copy
// of every item into `food_entry` → `day_intake` → `computeTDEE`. Nothing
// on screen looked wrong: the list simply showed the meal twice, which
// reads as a rendering quirk rather than a corrupted day of intake.
//
// ── Why the predicate is a standalone export ───────────────────────────
//
// This repo's Jest config has no @testing-library/react-native (see
// macroProgress.test.ts's note), so the button's disabled state cannot be
// observed by mounting the component. The condition was also written out
// three times — `disabled`, the pressed-style guard, and
// `accessibilityState.disabled` — which is three chances to drift; a
// button that LOOKS disabled but still fires is worse than either state
// alone. So it lives once, as `canSubmitConfirm`, and is asserted directly.
// ═══════════════════════════════════════════════════════════════════════

import { canSubmitConfirm } from '../ConfirmSheet';

/** Everything is fine unless a test says otherwise. */
const enabled = { canConfirm: true, saving: false, committedEver: false };

describe('canSubmitConfirm', () => {
  it('allows the action in the ordinary case', () => {
    // Without this the whole file could pass by the predicate always
    // returning false, which would make the sheet unusable rather than
    // safe.
    expect(canSubmitConfirm(enabled)).toBe(true);
  });

  it('refuses once the rows are committed, even though everything else is fine', () => {
    // The load-bearing assertion. `canConfirm` is true and no save is in
    // flight — the ONLY thing standing between this state and a duplicated
    // meal is `committedEver`.
    expect(canSubmitConfirm({ ...enabled, committedEver: true })).toBe(false);
  });

  it('refuses while a save is in flight, so the insert loop cannot overlap itself', () => {
    expect(canSubmitConfirm({ ...enabled, saving: true })).toBe(false);
  });

  it('refuses when the rows do not describe a real meal', () => {
    expect(canSubmitConfirm({ ...enabled, canConfirm: false })).toBe(false);
  });

  it('every reason is independently sufficient — no reason is masked by another', () => {
    // Guards against a future `||`→`&&` slip or a dropped clause: each
    // refusal reason is checked ALONE, with the other two permissive.
    const reasons = ['canConfirm', 'saving', 'committedEver'] as const;
    for (const reason of reasons) {
      const refuser =
        reason === 'canConfirm' ? { ...enabled, canConfirm: false } : { ...enabled, [reason]: true };
      expect([reason, canSubmitConfirm(refuser)]).toEqual([reason, false]);
    }
  });

  it('only a fully-permissive state fires, so no combination is silently allowed', () => {
    // Exhaustive over the three booleans: exactly one of the eight states
    // is permitted. A predicate that allowed two would let a committed
    // sheet re-log.
    const states: boolean[] = [];
    for (const canConfirm of [true, false]) {
      for (const saving of [true, false]) {
        for (const committedEver of [true, false]) {
          if (canSubmitConfirm({ canConfirm, saving, committedEver })) states.push(true);
        }
      }
    }
    expect(states.length).toBe(1);
  });
});
