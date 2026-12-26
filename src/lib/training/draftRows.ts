// ═══════════════════════════════════════════════════════════════════════
// draftRows — pure helpers behind the uncompleted rows in the set table.
//
// A draft row is NOT a logged set. It carries typed text plus greyed
// placeholders (last time's numbers). Only ticking it turns it into a set,
// and `resolveDraftNumbers` is the single place that decides what numbers
// that tick commits.
// ═══════════════════════════════════════════════════════════════════════

import { formatPerformance } from './exerciseType';
import type { ExerciseType } from '../../db/types';
import type { PreviousSet, PreviousSegment } from './previousSets';

/** Parse a typed number ("82.5", "82,5"). Blank or junk is null — never an implicit 0. */
export function parseNum(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (t.length === 0) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export type DraftNumbers = { weightKg: number; reps: number };

/**
 * What ticking a draft commits. Typed text wins; an empty field falls back
 * to its placeholder; reps must end up a positive whole number or the tick
 * is refused (`null`) — a set with no reps was never performed. An empty
 * weight with no placeholder is 0 kg, which is valid (bodyweight) as long as
 * reps are present.
 */
export function resolveDraftNumbers(input: {
  kgText: string;
  repsText: string;
  placeholderKg: number | null;
  placeholderReps: number | null;
}): DraftNumbers | null {
  const reps = parseNum(input.repsText) ?? input.placeholderReps;
  if (reps === null || !Number.isInteger(reps) || reps <= 0) return null;
  const kg = parseNum(input.kgText) ?? input.placeholderKg ?? 0;
  if (kg < 0) return null;
  return { weightKg: kg, reps };
}

/** "100 × 8" for the Previous column; null when there is nothing to show. */
export function previousLabel(prev: PreviousSet | null, exerciseType: ExerciseType = 'weight_reps'): string | null {
  if (!prev) return null;
  const base = formatPerformance(exerciseType, prev.weightKg, prev.reps);
  return prev.segments.length > 0 ? `${base} +${prev.segments.length}` : base;
}

/** Placeholder for the next drop segment: last time's matching segment if there was one, else ~80% of the weight above, rounded to 2.5 kg. Reps are never guessed. */
export function dropPlaceholder(weightAboveKg: number, previousSegment: PreviousSegment | null): { kg: number | null; reps: number | null } {
  if (previousSegment) return { kg: previousSegment.weightKg, reps: previousSegment.reps };
  if (weightAboveKg <= 0) return { kg: null, reps: null };
  const kg = Math.max(2.5, Math.round((weightAboveKg * 0.8) / 2.5) * 2.5);
  return { kg, reps: null };
}

/**
 * A typed correction to a set that is already ticked. Null when it isn't a
 * number that could have been lifted: the field then goes back to what is saved.
 * An emptied added-weight field means none.
 */
export function parseEdit(kgText: string, repsText: string, exerciseType: ExerciseType = 'weight_reps'): DraftNumbers | null {
  const kg = kgText.trim() === '' && exerciseType !== 'weight_reps' ? 0 : parseNum(kgText);
  const reps = parseNum(repsText);
  if (kg === null || kg < 0 || reps === null || !Number.isInteger(reps) || reps <= 0) return null;
  return { weightKg: kg, reps };
}
