// ═══════════════════════════════════════════════════════════════════════
// numericInput — shared parsing/validation for free-text numeric fields
// (grams, kcal, macros, weight, rate, meals-per-day, ...).
//
// The trap this exists to close: `Number('')` is `0`, and `0` is
// `Number.isFinite`-true. Every numeric TextInput in this app stores its
// raw text in state (so the user can type "1." or "-" transiently without
// the field fighting them), and several screens historically validated
// with `Number.isFinite(Number(text))` alone — which treats an emptied
// field exactly like a deliberately-entered 0. For a kcal value or an
// ingredient's contribution to a pot's kcal_per_g, a silent 0 is a data
// corruption, not a reasonable default (PRD §10 "everything editable
// forever" assumes the numbers logged are real).
//
// `parseRequiredNumber` is the one place that distinction is decided:
// blank/whitespace-only text is always invalid, never a silent 0.
// ═══════════════════════════════════════════════════════════════════════

export type NumberFieldValidity =
  | { valid: true; value: number }
  | { valid: false; value: null };

/**
 * Turns typed digits into something `Number` understands. A comma means two
 * different things: "82,4" is a decimal comma, "1,200" is a thousands
 * separator. Reading the second as the first turned 1,200 kcal into 1.2.
 * A comma followed by exactly three digits, after a whole number that isn't 0,
 * is taken as thousands ("0,125" stays a decimal).
 */
export function normaliseNumberText(text: string): string {
  const t = text.trim().replace(/\u2212/g, '-');
  if (/^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(t)) return t.replace(/,/g, '');
  return t.replace(',', '.');
}

/**
 * Parses a free-text numeric field (accepting comma as a decimal
 * separator, per the rest of the app's convention) and reports whether
 * the text is a genuinely present, finite number.
 *
 * Blank or whitespace-only text is always `valid: false` — it must never
 * be treated as an implicit 0. This is distinct from "0 is invalid";
 * callers that want to additionally require a positive value should check
 * `result.value > 0` themselves (grams and kcal generally should; a macro
 * like fat_g legitimately can be 0 for e.g. a black coffee).
 */
export function parseRequiredNumber(text: string): NumberFieldValidity {
  if (text.trim().length === 0) return { valid: false, value: null };
  const parsed = Number(normaliseNumberText(text));
  if (!Number.isFinite(parsed)) return { valid: false, value: null };
  return { valid: true, value: parsed };
}

/** True when `text` is blank/whitespace-only or does not parse to a finite number. */
export function isBlankOrInvalidNumber(text: string): boolean {
  return !parseRequiredNumber(text).valid;
}

/**
 * Which text a numeric field should DISPLAY while it holds a draft the user
 * is part-way through typing: that draft, or the canonical value that has
 * just arrived from the row underneath it.
 *
 * A field keeps the raw typed text in state (see this module's header —
 * `Number('45.')` is 45, so echoing the parsed number back mid-keystroke is
 * what makes a decimal point impossible to type). But holding that text is
 * only correct while the row still holds the number the text spells. When
 * the row moves for any other reason — a one-tap ×2 multiplier, the Atwater
 * "use N kcal instead" button, a fresh scan landing — the held text is no
 * longer a description of anything, and the field silently contradicts the
 * figures beside it: the macros double while the grams box still reads the
 * old weight.
 *
 * The field cannot see who caused the change, so it compares instead. The
 * comparison is deliberately tolerant by exactly the display's own
 * rounding: `kcal` is rendered as `String(Math.round(row.kcal))`, so a draft
 * of "300.5" legitimately describes a canonical "301", and demanding strict
 * equality would yank the text back mid-keystroke — the very bug the draft
 * exists to prevent. A whole gram off is a different number; half a kcal is
 * the same one, drawn smaller.
 */
export function resolveNumericFieldText(draft: string | null, canonical: string): string {
  if (draft === null) return canonical;

  const typed = parseRequiredNumber(draft);
  const stored = parseRequiredNumber(canonical);

  // A blank field: the draft describes an empty row, and an empty row is
  // what a blank canonical means too. Only a row that has since gained a
  // number counts as the draft having gone stale.
  if (!typed.valid) return stored.valid ? canonical : draft;
  if (!stored.valid) return canonical;

  if (typed.value === stored.value) return draft;
  return Math.round(typed.value) === stored.value ? draft : canonical;
}
