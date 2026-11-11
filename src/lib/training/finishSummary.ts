// ═══════════════════════════════════════════════════════════════════════
// finishSummary — the numbers on the "workout done" screen, plus the rule
// for what finishing an EMPTY workout does.
//
// A workout with no completed sets is never kept on finish: the only
// choices are keep logging or discard. (Abandoned empty sessions were
// piling up in the history as "0 kg · 0 sets".)
// ═══════════════════════════════════════════════════════════════════════

export function finishDecision(completedSetCount: number): 'summarise' | 'discard' {
  return completedSetCount > 0 ? 'summarise' : 'discard';
}

/** Whole minutes, never negative. */
export function durationMinutes(startedAt: number, endedAt: number): number {
  return Math.max(0, Math.round((endedAt - startedAt) / 60000));
}

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatKg(kg: number): string {
  return Number.isInteger(kg) ? String(kg) : kg.toFixed(1).replace(/\.0$/, '');
}

import type { SessionPR } from './records';

/** One plain line per PR, e.g. "Heaviest weight · 100 kg". */
export function prLabel(pr: SessionPR): string {
  switch (pr.kind) {
    case 'weight':
      return `Heaviest weight · ${formatKg(pr.value)} kg`;
    case 'reps':
      return `Most reps at ${formatKg(pr.weightKg ?? 0)} kg · ${pr.value}`;
    case 'e1rm':
      return `Best estimated 1RM · ${formatKg(Math.round(pr.value * 10) / 10)} kg`;
    default:
      return `Best session volume · ${Math.round(pr.value).toLocaleString()} kg`;
  }
}
