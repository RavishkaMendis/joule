// ═══════════════════════════════════════════════════════════════════════
// exerciseType — how a set of an exercise is logged and how it reads.
//
//   weight_reps          kg x reps (the default)
//   bodyweight_reps      reps only
//   weighted_bodyweight  reps, plus optional ADDED load (>= 0)
//   duration             seconds, stored in `reps` (weight stays 0)
//
// Assisted (negative) loads are NOT modelled: volume, records and the 1RM
// estimate all assume a weight >= 0, and storing a negative would silently
// drop those sets from every record. "Weighted" covers the added-load case.
// ═══════════════════════════════════════════════════════════════════════

import type { ExerciseType } from '../../db/types';
import { formatKg } from './finishSummary';

export const EXERCISE_TYPES: { value: ExerciseType; label: string; hint: string }[] = [
  { value: 'weight_reps', label: 'Weight & reps', hint: 'Barbell, dumbbell, machine, cable' },
  { value: 'bodyweight_reps', label: 'Bodyweight reps', hint: 'Reps only' },
  { value: 'weighted_bodyweight', label: 'Bodyweight + weight', hint: 'Reps plus any weight you add, e.g. weighted dips. Don’t enter machine assistance here.' },
  { value: 'duration', label: 'Duration', hint: 'Time held, in seconds' },
];

export function parseExerciseType(raw: string | null | undefined): ExerciseType {
  return raw === 'bodyweight_reps' || raw === 'weighted_bodyweight' || raw === 'duration' ? raw : 'weight_reps';
}

export type SetColumns = {
  showWeight: boolean;
  weightLabel: string;
  repsLabel: string;
};

export function columnsFor(type: ExerciseType): SetColumns {
  switch (type) {
    case 'bodyweight_reps':
      return { showWeight: false, weightLabel: 'KG', repsLabel: 'REPS' };
    case 'weighted_bodyweight':
      return { showWeight: true, weightLabel: '+KG', repsLabel: 'REPS' };
    case 'duration':
      return { showWeight: false, weightLabel: 'KG', repsLabel: 'SEC' };
    default:
      return { showWeight: true, weightLabel: 'KG', repsLabel: 'REPS' };
  }
}

/** 45 -> "45 s", 90 -> "1:30", 600 -> "10:00". */
export function formatSeconds(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

/** One performance as text: "100 × 8", "BW × 12", "+10 × 8", "12 reps", "45 s". */
export function formatPerformance(type: ExerciseType, weightKg: number, reps: number): string {
  switch (type) {
    case 'duration':
      return formatSeconds(reps);
    case 'bodyweight_reps':
      return `${reps} reps`;
    case 'weighted_bodyweight':
      return weightKg === 0 ? `BW × ${reps}` : `+${formatKg(weightKg)} × ${reps}`;
    default:
      return weightKg === 0 ? `BW × ${reps}` : `${formatKg(weightKg)} × ${reps}`;
  }
}

/** A stored muscle or equipment tag as it reads on screen: "arms" -> "Arms". */
export function tagLabel(tag: string): string {
  const text = tag.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Arms · + Shoulders, Back · Dumbbell". */
export function exerciseMetaLine(
  e: { category: string | null; equipment: string | null; secondary_muscles?: string | null },
  extra?: string | null
): string {
  const secondary = parseSecondaryMuscles(e.secondary_muscles);
  return [
    e.category ? tagLabel(e.category) : null,
    secondary.length > 0 ? `+ ${secondary.map(tagLabel).join(', ')}` : null,
    e.equipment ? tagLabel(e.equipment) : null,
    extra ? tagLabel(extra) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Secondary muscles are stored as "arms,shoulders". */
export function parseSecondaryMuscles(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

export function serializeSecondaryMuscles(muscles: string[]): string | null {
  const unique = [...new Set(muscles.map((m) => m.trim().toLowerCase()).filter((m) => m.length > 0))];
  return unique.length > 0 ? unique.join(',') : null;
}

/** A free name for a duplicate: "Bench Press (copy)", then "(copy 2)"... compared case-insensitively. */
export function duplicateName(base: string, existingNames: string[]): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  let candidate = `${base} (copy)`;
  let n = 2;
  while (taken.has(candidate.toLowerCase())) candidate = `${base} (copy ${n++})`;
  return candidate;
}
