// ═══════════════════════════════════════════════════════════════════════
// LOCAL-TIME DATE HELPERS
//
// PRD §3: every date column in the schema (day_intake.date, weight_log.date,
// food_entry.date) is "ISO yyyy-mm-dd, local time" — i.e. what calendar day
// it is on the user's device, not UTC. This is deliberately distinct from
// src/engine/date.ts, which operates on ISO strings that already exist and
// does its day-index arithmetic in UTC (to dodge DST edge cases in pure
// day-offset math). App code producing "what date is it right now for the
// user" belongs here, at the app layer, not in the engine.
// ═══════════════════════════════════════════════════════════════════════

/** Today's date as an ISO yyyy-mm-dd string, in the device's local time zone. */
export function todayLocalISO(): string {
  return toLocalISO(new Date());
}

/** Format a JS Date as ISO yyyy-mm-dd using its local (not UTC) calendar fields. */
export function toLocalISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * True if `value` is a well-formed ISO yyyy-mm-dd local date naming a real
 * calendar day. The inverse of `toLocalISO`, deliberately placed beside it
 * so the module that defines the format also owns the test for it.
 *
 * The date round-trip is what makes this more than a regex: `2026-02-30`
 * and `2026-04-31` match the shape but are not days, and `new Date` rolls
 * them forward to the 2nd/1st of the following month rather than
 * rejecting them, so re-reading the fields back off the constructed Date
 * is the only way to catch it. Years below 0100 are rejected too, because
 * the two-digit-year constructor mapping (`new Date(26, ...)` -> 1926)
 * means they cannot round-trip — not a loss, since no date this app can
 * produce starts with `00`.
 */
export function isValidLocalISO(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** True if `dateISO` (yyyy-mm-dd) is today in local time. */
export function isToday(dateISO: string): boolean {
  return dateISO === todayLocalISO();
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/**
 * The ONE way a calendar date is written for a person: "Thu 24 Dec", with the
 * year added only when it is not this year ("Thu 24 Dec 2025"). `weekday:
 * false` gives the short "24 Dec" for chart axes and tight rows.
 *
 * Hand-built rather than `toLocaleDateString`, whose output depends on the
 * device locale and Hermes' Intl build ("Thu, Dec 24" on a US phone). A raw
 * ISO string must never reach the screen; an unparseable value is returned
 * unchanged so a bad row is visible rather than "NaN undefined".
 */
export function formatDate(dateISO: string, opts: { weekday?: boolean } = {}): string {
  if (!isValidLocalISO(dateISO)) return dateISO;
  const [y, m, d] = dateISO.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const base = `${d} ${MONTHS[m - 1]}`;
  const withDay = opts.weekday === false ? base : `${WEEKDAYS[date.getDay()]} ${base}`;
  return y === new Date().getFullYear() ? withDay : `${withDay} ${y}`;
}

/** Human label for a date relative to today: "Today", "Yesterday", "Tomorrow", else `formatDate`. */
export function relativeDayLabel(dateISO: string): string {
  const today = todayLocalISO();
  if (dateISO === today) return 'Today';
  const [y, m, d] = dateISO.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const diffDays = Math.round(
    (Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / (24 * 60 * 60 * 1000)
  );
  if (diffDays === -1) return 'Yesterday';
  if (diffDays === 1) return 'Tomorrow';
  return formatDate(dateISO);
}

/**
 * Always the calendar date, never "Today"/"Yesterday" — for places where the
 * date itself is the point (the capture screens' "Logging to <date>" banner).
 */
export function formatDayLabel(dateISO: string): string {
  return formatDate(dateISO);
}
