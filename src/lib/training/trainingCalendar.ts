// ═══════════════════════════════════════════════════════════════════════
// trainingCalendar — a Monday-first month grid marking the days something
// was trained. A day without training is simply an unmarked day: no streaks,
// no "missed" state.
// ═══════════════════════════════════════════════════════════════════════

export type CalendarCell = {
  /** ISO date, or null for the padding cells before the 1st / after the last day. */
  date: string | null;
  day: number;
  trained: boolean;
  isToday: boolean;
  isFuture: boolean;
};

export type MonthGrid = {
  year: number;
  /** 0-based. */
  month: number;
  title: string;
  weeks: CalendarCell[][];
  trainedDays: number;
};

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function iso(y: number, m0: number, d: number): string {
  return `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function buildMonthGrid(year: number, month0: number, trained: ReadonlySet<string>, todayISO: string): MonthGrid {
  const first = new Date(year, month0, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month0 + 1, 0).getDate();
  const cells: CalendarCell[] = [];
  for (let i = 0; i < lead; i++) cells.push({ date: null, day: 0, trained: false, isToday: false, isFuture: false });
  let trainedDays = 0;
  for (let d = 1; d <= days; d++) {
    const date = iso(year, month0, d);
    const t = trained.has(date);
    if (t) trainedDays++;
    cells.push({ date, day: d, trained: t, isToday: date === todayISO, isFuture: date > todayISO });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null, day: 0, trained: false, isToday: false, isFuture: false });
  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return { year, month: month0, title: `${MONTH_NAMES[month0]} ${year}`, weeks, trainedDays };
}

/** Month `delta` away from (year, month0). */
export function shiftMonth(year: number, month0: number, delta: number): { year: number; month: number } {
  const total = year * 12 + month0 + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
}
