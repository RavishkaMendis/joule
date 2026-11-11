// ═══════════════════════════════════════════════════════════════════════
// sessionTitle — readable dates and a meaningful default title for a
// workout session.
//
// A session's `name` is the owner's own text and is NEVER rewritten ("7/10"
// is a legitimate title). When it is blank, the title is derived at display
// time — the muscle groups trained ("Chest & Back"), or failing that the
// time of day ("Evening workout") — and nothing derived is written back, so
// it follows the session if sets are edited later.
// ═══════════════════════════════════════════════════════════════════════

import type { ExerciseCategory } from '../../db/types';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-10-22" -> "Thu 22 Oct". Unparseable input is returned as-is rather than throwing. */
export function formatSessionDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return iso;
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

export function timeOfDayLabel(startedAt: number): string {
  const h = new Date(startedAt).getHours();
  if (h < 5) return 'Late-night workout';
  if (h < 12) return 'Morning workout';
  if (h < 17) return 'Afternoon workout';
  if (h < 22) return 'Evening workout';
  return 'Late-night workout';
}

const GROUP_LABEL: Record<string, string> = {
  chest: 'Chest',
  back: 'Back',
  legs: 'Legs',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core',
};

/**
 * `setsByCategory` is how many working sets hit each muscle group; the
 * title names the (up to) two busiest. Three or more groups is a full-body
 * day and reads "Full body".
 */
export function defaultSessionTitle(
  setsByCategory: Partial<Record<ExerciseCategory, number>>,
  startedAt: number
): string {
  const groups = (Object.entries(setsByCategory) as [string, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (groups.length === 0) return timeOfDayLabel(startedAt);
  if (groups.length >= 3) return 'Full body';
  return groups.map(([g]) => GROUP_LABEL[g] ?? g).join(' & ');
}

/** The title to show: the owner's text if present, otherwise the derived one. */
export function sessionDisplayTitle(
  name: string | null,
  setsByCategory: Partial<Record<ExerciseCategory, number>>,
  startedAt: number
): string {
  const trimmed = name?.trim();
  return trimmed ? trimmed : defaultSessionTitle(setsByCategory, startedAt);
}
