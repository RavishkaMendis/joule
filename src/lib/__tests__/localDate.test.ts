import { formatDate,
  toLocalISO,
  todayLocalISO,
  isValidLocalISO,
  isToday,
  relativeDayLabel,
  formatDayLabel,
} from '../localDate';
import { addLocalDaysISO } from '../dateNav';

describe('toLocalISO / todayLocalISO', () => {
  it('formats a Date using local calendar fields, zero-padded', () => {
    expect(toLocalISO(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(toLocalISO(new Date(2026, 11, 31))).toBe('2026-12-31');
  });

  it('todayLocalISO matches toLocalISO(new Date()) at call time', () => {
    expect(todayLocalISO()).toBe(toLocalISO(new Date()));
  });
});

describe('isValidLocalISO — the inverse of toLocalISO, guarding date-typed inputs', () => {
  it('accepts every date toLocalISO can produce', () => {
    expect(isValidLocalISO(toLocalISO(new Date(2026, 0, 5)))).toBe(true);
    expect(isValidLocalISO(todayLocalISO())).toBe(true);
    expect(isValidLocalISO('2026-12-31')).toBe(true);
    // Leap day on a leap year.
    expect(isValidLocalISO('2028-02-29')).toBe(true);
  });

  it('rejects a string that is not the yyyy-mm-dd shape at all', () => {
    expect(isValidLocalISO('')).toBe(false);
    expect(isValidLocalISO('today')).toBe(false);
    expect(isValidLocalISO('2026-9-5')).toBe(false); // unpadded
    expect(isValidLocalISO('2026/09/05')).toBe(false);
    expect(isValidLocalISO('2026-09-05T00:00:00Z')).toBe(false); // a full ISO timestamp
    expect(isValidLocalISO(' 2026-09-05')).toBe(false);
  });

  it('AUDIT FIX: rejects a shape-valid but impossible day, which a regex alone accepts', () => {
    // new Date(2026, 1, 30) rolls forward to 2 March rather than refusing,
    // so the round-trip — not the pattern — is what catches these.
    expect(isValidLocalISO('2026-02-30')).toBe(false);
    expect(isValidLocalISO('2026-04-31')).toBe(false);
    expect(isValidLocalISO('2026-13-01')).toBe(false);
    expect(isValidLocalISO('2026-00-10')).toBe(false);
    expect(isValidLocalISO('2026-01-00')).toBe(false);
    // A non-leap-year 29 February.
    expect(isValidLocalISO('2026-02-29')).toBe(false);
  });
});

describe('isToday', () => {
  const today = todayLocalISO();

  it('is true for today', () => {
    expect(isToday(today)).toBe(true);
  });

  it('is false for yesterday or tomorrow', () => {
    expect(isToday(addLocalDaysISO(today, -1))).toBe(false);
    expect(isToday(addLocalDaysISO(today, 1))).toBe(false);
  });
});

describe('relativeDayLabel', () => {
  const today = todayLocalISO();

  it('labels today, yesterday, tomorrow specially', () => {
    expect(relativeDayLabel(today)).toBe('Today');
    expect(relativeDayLabel(addLocalDaysISO(today, -1))).toBe('Yesterday');
    expect(relativeDayLabel(addLocalDaysISO(today, 1))).toBe('Tomorrow');
  });

  it('names the calendar day beyond +/-1 day, never a raw ISO string', () => {
    const lastWeek = addLocalDaysISO(today, -7);
    expect(relativeDayLabel(lastWeek)).toBe(formatDate(lastWeek));
    expect(relativeDayLabel(lastWeek)).not.toContain(lastWeek);
  });
});

describe('formatDayLabel — capture screens\' "Logging to <date>" banner text', () => {
  it('renders a short weekday + day + month label', () => {
    // 2026-08-26 is a Wednesday.
    expect(formatDayLabel('2026-08-26')).toMatch(/\bWed\b/);
    expect(formatDayLabel('2026-08-26')).toMatch(/\b26\b/);
    expect(formatDayLabel('2026-08-26')).toMatch(/\bAug\b/);
  });

  it('handles a year boundary correctly (no off-by-one from month indexing)', () => {
    // 2026-01-01 is a Thursday.
    expect(formatDayLabel('2026-01-01')).toMatch(/\bThu\b/);
    expect(formatDayLabel('2026-01-01')).toMatch(/\bJan\b/);
  });
});
