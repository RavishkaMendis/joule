// ═══════════════════════════════════════════════════════════════════════
// ConfirmSheet — where the "Save for next time" control lives.
//
// ⚠️ THIS IS A PLACEMENT TEST, AND IT EXISTS BECAUSE PLACEMENT WAS THE
// WHOLE BUG. The control itself was never broken: it toggled state, and
// `handleConfirm` wrote `saved_food` correctly. It was rendered LAST in the
// row — after Grams / kcal / Protein / Carbs / Fat — which put it below the
// fold behind the sheet's pinned Cancel/Log footer. The sheet is a fast
// confirm whose numbers are normally already right, so nothing ever gave
// the user a reason to scroll, and a control past the last number is a
// control that does not exist in practice. That is the entire reason the
// owner's saved-foods library held exactly one item despite the
// acquisition path being fully built, and it is why the `saved_food`
// write path has unit tests that all passed while the feature was, in
// practice, invisible.
//
// So the assertion is about ORDER in the rendered tree, not about pixels.
// It is deliberately loose about the exact position ("before the numeric
// fields", not "immediately after the name") because several sensible
// layouts satisfy it; it is strict about the one thing that failed —
// that the user reaches it before they reach the numbers, i.e. without
// scrolling past five fields in a sheet that gives them no reason to
// scroll.
// ═══════════════════════════════════════════════════════════════════════

import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ConfirmSheet } from '../ConfirmSheet';
import type { PendingEntry } from '../../lib/pendingEntry';

// `useSafeAreaInsets` throws without a SafeAreaProvider above it. Every
// other prop this sheet needs is local; only the insets come from context,
// and the value is irrelevant to what is asserted here.
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

/** A single barcode-shaped item — the fast path, and the case this control is for. */
const ENTRY: PendingEntry = {
  name: 'Greek yoghurt',
  grams: 170,
  kcal: 100,
  protein_g: 17,
  carbs_g: 4,
  fat_g: 0,
  confidence: 'exact',
  source: 'barcode',
  per100g: { kcal: 59, protein_g: 10, carbs_g: 2.4, fat_g: 0.2 },
};

function renderSheet(entries: PendingEntry[]): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <ConfirmSheet entries={entries} date="2026-09-26" onConfirm={async () => {}} onCancel={() => {}} />
    );
  });
  return renderer;
}

/**
 * Every string in the rendered tree, in render order. Order is the thing
 * under test, so this walks the tree rather than searching it — `findAll`
 * would return the same node regardless of where it sits.
 */
function textInOrder(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) textInOrder(child, out);
    return out;
  }
  if (node && typeof node === 'object' && 'children' in node) {
    textInOrder((node as { children: unknown }).children, out);
    return out;
  }
  return out;
}

/** Index of the first string matching `pattern`, or -1. */
function indexOfText(texts: string[], pattern: RegExp): number {
  return texts.findIndex((t) => pattern.test(t));
}

describe('ConfirmSheet — the save-for-later control is reached before the numbers', () => {
  test('"Save for next time" renders above the numeric fields, not below them', () => {
    const texts = textInOrder(renderSheet([ENTRY]).toJSON());

    const save = indexOfText(texts, /^Save for next time$/);
    const grams = indexOfText(texts, /^Grams$/);
    const kcal = indexOfText(texts, /^kcal$/);

    // All three must be present. A missing control is the failure this
    // test is named for, so it must fail loudly rather than pass on
    // `-1 < n` — which is exactly what a naive index comparison would do
    // if the label were renamed or the control deleted.
    expect(save).toBeGreaterThanOrEqual(0);
    expect(grams).toBeGreaterThanOrEqual(0);
    expect(kcal).toBeGreaterThanOrEqual(0);

    // The finding, stated as an assertion: the user meets the save
    // decision before the number stack, so it is reachable without
    // scrolling in a sheet that discourages scrolling.
    expect(save).toBeLessThan(grams);
    expect(save).toBeLessThan(kcal);
  });

  test('it names where the saved food will be found', () => {
    // The Foods screen stopped being a tab on 2026-09-26 (see
    // navigation.ts's Foods doc), so "Saved" is otherwise a place the user
    // has never been. Saying the address is the point of this line: a
    // promise to save something into a location the user cannot name is
    // not an offer, it is a mystery.
    const text = JSON.stringify(renderSheet([ENTRY]).toJSON());
    expect(text).toMatch(/Saved/);
  });

  test('the control is present for a multi-item capture too', () => {
    // Per-row, so a two-item meal gets one each. Not asserted: that saving
    // a whole meal is one tap — it is not, deliberately. A meal is what
    // `meal_template` is for (Today's own save-as-template path), and a
    // per-100g food row is the wrong object for "my usual breakfast".
    const texts = textInOrder(renderSheet([ENTRY, { ...ENTRY, name: 'Blueberries' }]).toJSON());
    expect(texts.filter((t) => t === 'Save for next time')).toHaveLength(2);
  });
});
