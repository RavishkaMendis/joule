// ═══════════════════════════════════════════════════════════════════════
// weekSummary — the compact "this week" card on the workout home: how many
// sessions, and working sets per muscle group. Weeks start on Monday.
// Warm-ups are excluded (the same rule as volume and PRs); drop-set
// segments count as sets of their parent's group.
// ═══════════════════════════════════════════════════════════════════════

import type { ExerciseCategory } from '../../db/types';

export type WeekSet = {
  sessionId: string;
  /** ISO yyyy-mm-dd of the session. */
  date: string;
  category: ExerciseCategory | null;
  isWarmup: boolean;
  /** Extra drop segments hanging off this set. */
  segmentCount: number;
};

export type WeekSummary = {
  sessions: number;
  totalSets: number;
  setsByCategory: { category: ExerciseCategory | 'other'; sets: number }[];
};

/** ISO date of the Monday on or before `iso`. */
export function weekStartISO(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const back = (dt.getDay() + 6) % 7;
  dt.setDate(dt.getDate() - back);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

export function computeWeekSummary(sets: WeekSet[], todayISO: string): WeekSummary {
  const start = weekStartISO(todayISO);
  const inWeek = sets.filter((s) => s.date >= start && s.date <= todayISO && !s.isWarmup);
  const sessions = new Set(inWeek.map((s) => s.sessionId)).size;
  const byCat = new Map<ExerciseCategory | 'other', number>();
  for (const s of inWeek) {
    const key = s.category ?? 'other';
    byCat.set(key, (byCat.get(key) ?? 0) + 1 + s.segmentCount);
  }
  const setsByCategory = [...byCat.entries()]
    .map(([category, n]) => ({ category, sets: n }))
    .sort((a, b) => b.sets - a.sets || a.category.localeCompare(b.category));
  return { sessions, totalSets: setsByCategory.reduce((a, c) => a + c.sets, 0), setsByCategory };
}
