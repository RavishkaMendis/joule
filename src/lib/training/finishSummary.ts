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
import type { ExerciseType } from '../../db/types';
import { formatSeconds } from './exerciseType';
import { formatLoadKg, formatNumber } from '../format';

/** One plain line per PR, e.g. "Heaviest weight · 100 kg". */
export function prLabel(pr: SessionPR, exerciseType: ExerciseType = 'weight_reps'): string {
  switch (pr.kind) {
    case 'weight':
      return `Heaviest weight · ${formatLoadKg(pr.value)}`;
    case 'reps':
      if (exerciseType === 'duration') return `Longest time · ${formatSeconds(pr.value)}`;
      // 0 kg is bodyweight: "at 0 kg" reads as a mistake.
      return pr.weightKg ? `Most reps at ${formatLoadKg(pr.weightKg)} · ${pr.value}` : `Most reps · ${pr.value}`;
    case 'e1rm':
      return `Best est. one-rep max · ${formatLoadKg(Math.round(pr.value * 10) / 10)}`;
    default:
      return `Most volume in a workout · ${formatNumber(pr.value)} kg`;
  }
}
