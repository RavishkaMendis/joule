import { parseRequiredNumber, isBlankOrInvalidNumber, resolveNumericFieldText } from '../numericInput';

describe('parseRequiredNumber', () => {
  it('rejects an empty string — blank is never a silent 0', () => {
    expect(parseRequiredNumber('')).toEqual({ valid: false, value: null });
  });

  it('rejects whitespace-only text', () => {
    expect(parseRequiredNumber('   ')).toEqual({ valid: false, value: null });
    expect(parseRequiredNumber('\t\n')).toEqual({ valid: false, value: null });
  });

  it('rejects non-numeric text', () => {
    expect(parseRequiredNumber('abc')).toEqual({ valid: false, value: null });
  });

  it('accepts a plain decimal', () => {
    expect(parseRequiredNumber('1.5')).toEqual({ valid: true, value: 1.5 });
  });

  it('accepts a comma decimal separator, per the app convention', () => {
    expect(parseRequiredNumber('1,5')).toEqual({ valid: true, value: 1.5 });
  });

  it('accepts a negative number as a syntactically valid parse (callers enforce sign/positivity themselves)', () => {
    expect(parseRequiredNumber('-3')).toEqual({ valid: true, value: -3 });
  });

  it('treats "0" as a genuinely valid value, not blank', () => {
    expect(parseRequiredNumber('0')).toEqual({ valid: true, value: 0 });
  });

  it('rejects a trailing-dot-only fragment ("1.") the same way Number does — not a special case here', () => {
    // Number('1.') === 1, which IS finite, so this parses as 1. The
    // transient "1." the user sees while typing "1.5" is exactly the
    // reason state is stored as raw text rather than a coerced number —
    // parseRequiredNumber only judges the text at submit time.
    expect(parseRequiredNumber('1.')).toEqual({ valid: true, value: 1 });
  });

  it('rejects a bare "."', () => {
    expect(parseRequiredNumber('.')).toEqual({ valid: false, value: null });
  });

  it('rejects "Infinity" — not a finite number', () => {
    expect(parseRequiredNumber('Infinity')).toEqual({ valid: false, value: null });
    expect(parseRequiredNumber('-Infinity')).toEqual({ valid: false, value: null });
  });

  it('accepts exponential notation, since Number() and Number.isFinite() do', () => {
    expect(parseRequiredNumber('1e5')).toEqual({ valid: true, value: 100000 });
  });

  it('rejects a lone "-" or "," with nothing else', () => {
    expect(parseRequiredNumber('-')).toEqual({ valid: false, value: null });
    expect(parseRequiredNumber(',')).toEqual({ valid: false, value: null });
  });

  it('trims surrounding whitespace around an otherwise-valid number', () => {
    expect(parseRequiredNumber('  42  ')).toEqual({ valid: true, value: 42 });
  });
});

describe('isBlankOrInvalidNumber', () => {
  it('is true for blank/whitespace-only text', () => {
    expect(isBlankOrInvalidNumber('')).toBe(true);
    expect(isBlankOrInvalidNumber('   ')).toBe(true);
  });

  it('is true for non-numeric text', () => {
    expect(isBlankOrInvalidNumber('abc')).toBe(true);
  });

  it('is false for a legitimate zero — the distinction that matters', () => {
    expect(isBlankOrInvalidNumber('0')).toBe(false);
  });

  it('is false for ordinary valid numbers, comma or dot decimal', () => {
    expect(isBlankOrInvalidNumber('1.5')).toBe(false);
    expect(isBlankOrInvalidNumber('1,5')).toBe(false);
    expect(isBlankOrInvalidNumber('-3')).toBe(false);
  });

  it('is true for "Infinity"', () => {
    expect(isBlankOrInvalidNumber('Infinity')).toBe(true);
  });
});

// The ConfirmSheet trap this closes: a numeric field holds the raw text the
// user is typing, but tapping a multiplier chip or the Atwater "use N kcal
// instead" button moves the row underneath it WITHOUT blurring the field
// (Pressables do not take focus on React Native). The held text then
// describes a number the row no longer contains.
describe('resolveNumericFieldText — a held draft vs. the row underneath it', () => {
  it('shows the canonical value when nothing is being typed', () => {
    expect(resolveNumericFieldText(null, '45')).toBe('45');
    expect(resolveNumericFieldText(null, '')).toBe('');
  });

  it('keeps a trailing decimal point — the reason the draft exists at all', () => {
    // Number('45.') is 45, so the row already holds 45 while the user is
    // mid-way through typing "45.5". Echoing the row back would delete the
    // point and turn the next keystroke into 455.
    expect(resolveNumericFieldText('45.', '45')).toBe('45.');
  });

  it('keeps a draft the canonical value only rounds — kcal is drawn rounded', () => {
    // kcal renders as String(Math.round(row.kcal)); a strict equality check
    // would yank "300.5" back as "301" mid-keystroke.
    expect(resolveNumericFieldText('300.5', '301')).toBe('300.5');
  });

  it('drops a draft the row has moved away from — a multiplier tap', () => {
    // Grams box focused and mid-edit at 45.5, then ×2 lands: the row is 91.
    expect(resolveNumericFieldText('45.5', '91')).toBe('91');
  });

  it('drops a draft when the Atwater button replaces the kcal value', () => {
    expect(resolveNumericFieldText('420', '385')).toBe('385');
  });

  it('drops a draft when the row is cleared from outside', () => {
    expect(resolveNumericFieldText('45.5', '')).toBe('');
  });

  it('keeps an empty draft against an empty row — a field being emptied by hand', () => {
    expect(resolveNumericFieldText('', '')).toBe('');
    expect(resolveNumericFieldText('   ', '')).toBe('   ');
  });

  it('drops an empty draft once the row gains a number', () => {
    expect(resolveNumericFieldText('', '250')).toBe('250');
  });

  it('treats a whole gram off as a different number, not rounding', () => {
    expect(resolveNumericFieldText('45', '46')).toBe('46');
  });

  it('agrees across a comma decimal, the app-wide convention', () => {
    expect(resolveNumericFieldText('1,5', '1.5')).toBe('1,5');
  });
});

describe('commas mean two different things', () => {
  test.each([
    ['1,200', 1200],
    ['12,345.6', 12345.6],
    ['1,234,567', 1234567],
    ['82,4', 82.4],
    ['82,45', 82.45],
    ['0,125', 0.125],
    ['0,5', 0.5],
    ['2329', 2329],
    [' 80.7 ', 80.7],
  ])('%s is %d', (typed, expected) => {
    expect(parseRequiredNumber(typed)).toMatchObject({ valid: true, value: expected });
  });
  test.each(['1,2,3', '1,20,0', 'abc', '', '1.2.3'])('"%s" is refused', (typed) => {
    expect(parseRequiredNumber(typed).valid).toBe(false);
  });
});
