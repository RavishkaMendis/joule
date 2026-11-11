// ═══════════════════════════════════════════════════════════════════════
// setKind — the four labels a set can carry in the logger: normal, warm-up
// (W), drop (D), failure (F). Tapping the set number cycles through them.
//
// This is a VIEW over two existing columns, not a new one:
//   - warm-up  = `is_warmup = 1`   (and `set_type` left as it was)
//   - drop     = `set_type = 'drop'`
//   - failure  = `set_type = 'failure'`
//   - normal   = `is_warmup = 0` and any other `set_type`
// `is_warmup` keeps owning "is this a warm-up" (schema.ts's v7 header is
// explicit that a second representation of that would be duplication), so a
// warm-up is never ALSO a drop or a failure set here: the cycle gives each
// set exactly one kind.
//
// 'myo_rep' and 'partials' (written by the older logger) read as 'normal'
// and are left untouched until the owner actually cycles that set.
//
// Failure is a label, not a different kind of arithmetic: it counts toward
// volume, PRs and e1RM exactly like a normal working set. Warm-ups are the
// only kind that is excluded from all three.
// ═══════════════════════════════════════════════════════════════════════

import type { SetType } from '../../db/types';

export type SetKind = 'normal' | 'warmup' | 'drop' | 'failure';

export const SET_KIND_CYCLE: readonly SetKind[] = ['normal', 'warmup', 'drop', 'failure'];

export type SetKindFields = {
  is_warmup: number | boolean;
  set_type: SetType | string;
};

export function kindOfSet(set: SetKindFields): SetKind {
  const warm = typeof set.is_warmup === 'number' ? set.is_warmup === 1 : !!set.is_warmup;
  if (warm) return 'warmup';
  if (set.set_type === 'drop') return 'drop';
  if (set.set_type === 'failure') return 'failure';
  return 'normal';
}

export function nextKind(kind: SetKind): SetKind {
  const i = SET_KIND_CYCLE.indexOf(kind);
  return SET_KIND_CYCLE[(i + 1) % SET_KIND_CYCLE.length];
}

/** The column values that store `kind`. */
export function fieldsForKind(kind: SetKind): { is_warmup: 0 | 1; set_type: SetType } {
  switch (kind) {
    case 'warmup':
      return { is_warmup: 1, set_type: 'straight' };
    case 'drop':
      return { is_warmup: 0, set_type: 'drop' };
    case 'failure':
      return { is_warmup: 0, set_type: 'failure' };
    default:
      return { is_warmup: 0, set_type: 'straight' };
  }
}

/** The single character shown in the set-number cell. `ordinal` is the 1-based number among working sets (warm-ups do not consume a number). */
export function kindBadge(kind: SetKind, ordinal: number): string {
  if (kind === 'warmup') return 'W';
  if (kind === 'drop') return 'D';
  if (kind === 'failure') return 'F';
  return String(ordinal);
}

export const KIND_LABEL: Record<SetKind, string> = {
  normal: 'Normal set',
  warmup: 'Warm-up set',
  drop: 'Drop set',
  failure: 'Set to failure',
};
