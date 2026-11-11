// ═══════════════════════════════════════════════════════════════════════
// previousSets — the "Previous" column: what the owner did for this set
// number the last time he trained this exercise, and the placeholder rows a
// fresh exercise card starts with.
//
// MATCHING IS BY CLASS, NOT BY RAW INDEX. A warm-up matches the Nth warm-up
// of last time and a working set matches the Nth working set. Matching on a
// raw position would shift every row by one the first session he skips a
// warm-up (his working set 1 would be compared with last time's warm-up),
// which makes the one column that exists to be glanced at between sets lie.
//
// Drop-set segments ride along with their parent: a previous set that was
// 100 x 8 with a drop to 80 x 6 reads "100 x 8" with `drops: 1`, and the
// matching drop row in today's card reads its own segment by index.
//
// Nothing here is a completed set. These are PLACEHOLDERS (greyed hints):
// a number that was never typed and never ticked must not be able to reach
// the log, the volume total or a PR.
// ═══════════════════════════════════════════════════════════════════════

import { kindOfSet, type SetKind } from './setKind';

export type PreviousSegment = { weightKg: number; reps: number };

export type PreviousSet = {
  kind: SetKind;
  weightKg: number;
  reps: number;
  /** Drop/extra segments that followed this set, in order. */
  segments: PreviousSegment[];
};

export type PreviousSetInput = {
  weight_kg: number;
  reps: number;
  is_warmup: number | boolean;
  set_type: string;
  set_index: number;
  logged_at: number;
  segments?: { weight_kg: number; reps: number; segment_index: number }[];
};

/** Shape last session's rows into ordered `PreviousSet`s (logging order). */
export function shapePreviousSets(rows: PreviousSetInput[]): PreviousSet[] {
  return [...rows]
    .sort((a, b) => (a.logged_at === b.logged_at ? a.set_index - b.set_index : a.logged_at - b.logged_at))
    .map((r) => ({
      kind: kindOfSet(r),
      weightKg: r.weight_kg,
      reps: r.reps,
      segments: [...(r.segments ?? [])]
        .sort((a, b) => a.segment_index - b.segment_index)
        .map((s) => ({ weightKg: s.weight_kg, reps: s.reps })),
    }));
}

/**
 * The previous set for a row of `kind` that is the `ordinal`-th (0-based)
 * of its class in today's card. Warm-ups form one class; every other kind
 * (normal, drop, failure) forms the "working" class, so changing a set from
 * normal to failure does not change which previous set it is compared with.
 */
export function previousForRow(previous: PreviousSet[], kind: SetKind, ordinal: number): PreviousSet | null {
  const wantWarmup = kind === 'warmup';
  const pool = previous.filter((p) => (p.kind === 'warmup') === wantWarmup);
  return pool[ordinal] ?? null;
}

/** One placeholder row for a fresh exercise card. */
export type DraftSeed = {
  kind: SetKind;
  placeholderKg: number | null;
  placeholderReps: number | null;
};

/**
 * The rows a card starts with: one per set last time (same kinds, same
 * order), carrying that set's numbers as placeholders. No history at all
 * gives a single empty working row — never a fabricated default weight.
 */
export function seedDraftsFromPrevious(previous: PreviousSet[]): DraftSeed[] {
  if (previous.length === 0) return [{ kind: 'normal', placeholderKg: null, placeholderReps: null }];
  return previous.map((p) => ({
    // Drop and failure labels are carried over: the owner repeats a
    // workout to repeat how he trained it.
    kind: p.kind,
    placeholderKg: p.weightKg,
    placeholderReps: p.reps,
  }));
}
