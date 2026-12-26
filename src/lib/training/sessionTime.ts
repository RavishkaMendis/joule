// ═══════════════════════════════════════════════════════════════════════
// sessionTime — the clock arithmetic behind logging a past workout and
// editing a session's start time / duration on the finish screen.
//
// Everything is local time (the same convention as `workout_session.date`).
// A duration is stored as `ended_at - started_at`, never as its own column.
// ═══════════════════════════════════════════════════════════════════════

const MINUTE = 60000;
const TWELVE_HOURS = 12 * 60 * MINUTE;

/** Minutes since local midnight for an epoch-ms instant. */
export function minutesOfDay(epochMs: number): number {
  const d = new Date(epochMs);
  return d.getHours() * 60 + d.getMinutes();
}

/** Epoch ms for `dateISO` (yyyy-mm-dd, local) at `minutes` past local midnight. Clamped to 0..1439. */
export function combineDateAndTime(dateISO: string, minutes: number): number {
  const [y, m, d] = dateISO.split('-').map(Number);
  const clamped = Math.min(1439, Math.max(0, Math.round(minutes)));
  return new Date(y, m - 1, d, Math.floor(clamped / 60), clamped % 60, 0, 0).getTime();
}

/** "07:05". */
export function formatClock(minutes: number): string {
  const c = Math.min(1439, Math.max(0, Math.round(minutes)));
  return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
}

/** Shift a time of day, clamped to the same day (no wrap: a start time stays on its date). */
export function shiftClock(minutes: number, delta: number): number {
  return Math.min(1439, Math.max(0, minutes + delta));
}

/** Shift a duration, never below `min` and never above 24 h. */
export function shiftDuration(minutes: number | null, delta: number, fallback = 60, min = 1): number {
  const base = minutes ?? fallback;
  return Math.min(24 * 60, Math.max(min, base + delta));
}

/** Stored duration in whole minutes, or null when the session has no usable end. */
export function storedDurationMinutes(startedAt: number, endedAt: number | null): number | null {
  if (endedAt === null || endedAt <= startedAt) return null;
  return Math.max(1, Math.round((endedAt - startedAt) / MINUTE));
}

/**
 * The duration the finish screen starts from. In order: what was stored; the
 * moment Finish was tapped or the last set was logged, if that is within 12 h
 * of the start (a live workout); otherwise null — a workout logged after the
 * fact has no honest default, so the screen shows "Not set" rather than a
 * number that was never true.
 */
export function initialDuration(input: {
  startedAt: number;
  endedAtStored: number | null;
  finishTapAt?: number;
  lastLoggedAt?: number;
}): number | null {
  // A stored end is the answer, including `ended_at === started_at`, which is
  // how "finished, duration unknown" is written (no extra column needed).
  if (input.endedAtStored !== null) return storedDurationMinutes(input.startedAt, input.endedAtStored);
  for (const t of [input.finishTapAt, input.lastLoggedAt]) {
    if (t !== undefined && t > input.startedAt && t - input.startedAt < TWELVE_HOURS) {
      return Math.max(1, Math.round((t - input.startedAt) / MINUTE));
    }
  }
  return null;
}

const HOUR = 60 * MINUTE;

/**
 * When a workout being finished at `now` actually ended, or null when that
 * can't be known. Sets ticked long before Finish mean the phone was left
 * running, so the last set is the end. Sets first ticked hours after the
 * start mean it was written up after the fact.
 */
export function suggestedEndAt(input: { startedAt: number; now: number; firstSetAt: number | null; lastSetAt: number | null }): number | null {
  const { startedAt, now, firstSetAt, lastSetAt } = input;
  if (firstSetAt !== null && firstSetAt - startedAt > 3 * HOUR) return null;
  const end = lastSetAt !== null && now - lastSetAt > HOUR ? lastSetAt : now;
  if (end <= startedAt || end - startedAt >= TWELVE_HOURS) return null;
  return end;
}

/** "Today", "Yesterday" or the weekday-date. `today` is an ISO date. */
export function relativeDayLabel(dateISO: string, today: string, formatDate: (iso: string) => string): string {
  if (dateISO === today) return 'Today';
  const [y, m, d] = today.split('-').map(Number);
  const yest = new Date(y, m - 1, d - 1);
  const yISO = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, '0')}-${String(yest.getDate()).padStart(2, '0')}`;
  return dateISO === yISO ? 'Yesterday' : formatDate(dateISO);
}
