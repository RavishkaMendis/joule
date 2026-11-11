// ═══════════════════════════════════════════════════════════════════════
// exerciseRules — what may happen to a custom exercise, decided without
// touching the database.
//
// DELETE vs HIDE (the owner's call was "your call, justify it"):
//   - Never used  -> real delete. Nothing refers to it, so nothing is lost.
//   - Has history -> HIDE (archive), not "blocked". `PRAGMA foreign_keys =
//     ON` means a hard delete of an exercise with sets throws, and
//     cascading would silently erase months of training to tidy a name.
//     A bare refusal leaves the owner with a junk entry in his picker
//     forever, which is the exact complaint a custom-exercise feature
//     exists to fix. Hiding removes it from the picker, keeps every set,
//     and is reversible from the picker's "Hidden" list.
//   - Seeded      -> neither; shared reference data.
// ═══════════════════════════════════════════════════════════════════════

export type ExerciseUsageCounts = {
  sets: number;
  programSlots: number;
  sessionSlots: number;
  /** Saved routines that include it (schema v13). Optional so older callers keep compiling. */
  routineSlots?: number;
};

export type RemovalDecision =
  | { action: 'delete' }
  | { action: 'hide'; reason: string }
  | { action: 'none'; reason: string };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function decideExerciseRemoval(isCustom: boolean, usage: ExerciseUsageCounts): RemovalDecision {
  if (!isCustom) return { action: 'none', reason: 'This is part of the built-in library, so it cannot be changed or deleted.' };
  const parts: string[] = [];
  if (usage.sets > 0) parts.push(plural(usage.sets, 'logged set', 'logged sets'));
  if (usage.programSlots > 0) parts.push(plural(usage.programSlots, 'saved program slot', 'saved program slots'));
  if (usage.sessionSlots > 0) parts.push(plural(usage.sessionSlots, 'workout', 'workouts'));
  if ((usage.routineSlots ?? 0) > 0) parts.push(plural(usage.routineSlots ?? 0, 'saved routine', 'saved routines'));
  if (parts.length === 0) return { action: 'delete' };
  return {
    action: 'hide',
    reason: `It is used by ${parts.join(' and ')}, so it cannot be deleted without erasing that history. Hiding it removes it from the exercise list and keeps everything you logged.`,
  };
}

export type NameCheck = { ok: true; name: string } | { ok: false; message: string };

/** Trim and reject blank or duplicate (case-insensitive) names. `existingNames` should exclude the exercise being edited. */
export function validateExerciseName(raw: string, existingNames: string[]): NameCheck {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length === 0) return { ok: false, message: 'Give the exercise a name.' };
  if (name.length > 60) return { ok: false, message: 'Keep the name under 60 characters.' };
  if (existingNames.some((n) => n.trim().toLowerCase() === name.toLowerCase())) {
    return { ok: false, message: `There is already an exercise called "${name}".` };
  }
  return { ok: true, name };
}
