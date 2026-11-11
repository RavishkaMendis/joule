// ═══════════════════════════════════════════════════════════════════════
// supersets — grouping adjacent exercises in a session (or routine).
//
// A superset is stored as `superset_group` on the slots: the same non-null
// number on two or more ADJACENT slots. The database cannot enforce
// "adjacent, at least two", and moving or removing a slot can break both, so
// `normalizeSupersetGroups` is applied after every structural change:
//
//   - a run of one slot is not a superset  -> cleared
//   - the same number reappearing after a gap is a different superset
//     -> the later run is renumbered
//
// `supersetLayout` is the display side: each slot's role in its group
// (first / middle / last), a letter per group and a 1-based position, which
// is the "A1 / A2" label the cards show.
// ═══════════════════════════════════════════════════════════════════════

export type GroupedSlot = { group: number | null };

/** The group value each slot should carry, in position order. Pure; the input is not mutated. */
export function normalizeSupersetGroups(groups: (number | null)[]): (number | null)[] {
  const out: (number | null)[] = groups.map(() => null);
  const used = new Set<number>();
  let max = groups.reduce<number>((m, g) => (g !== null && g > m ? g : m), 0);
  let i = 0;
  while (i < groups.length) {
    const g = groups[i];
    if (g === null) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < groups.length && groups[j + 1] === g) j++;
    if (j > i) {
      let value = g;
      if (used.has(value)) value = ++max;
      used.add(value);
      for (let k = i; k <= j; k++) out[k] = value;
    }
    i = j + 1;
  }
  return out;
}

/** An unused group number. */
export function nextGroupId(groups: (number | null)[]): number {
  return groups.reduce<number>((m, g) => (g !== null && g > m ? g : m), 0) + 1;
}

/**
 * Link slot `index` with the one after it. Returns the new group values
 * (already normalised). Joining two existing groups merges them. A no-op for
 * the last slot.
 */
export function linkWithNext(groups: (number | null)[], index: number): (number | null)[] {
  if (index < 0 || index + 1 >= groups.length) return normalizeSupersetGroups(groups);
  const a = groups[index];
  const b = groups[index + 1];
  const target = a ?? b ?? nextGroupId(groups);
  const next = groups.map((g) => g);
  next[index] = target;
  next[index + 1] = target;
  if (a !== null && b !== null && a !== b) {
    for (let k = 0; k < next.length; k++) if (next[k] === b) next[k] = target;
  }
  return normalizeSupersetGroups(next);
}

/** Take slot `index` out of its superset. */
export function unlinkSlot(groups: (number | null)[], index: number): (number | null)[] {
  const next = groups.map((g) => g);
  if (index >= 0 && index < next.length) next[index] = null;
  return normalizeSupersetGroups(next);
}

export type SupersetRole = 'none' | 'first' | 'middle' | 'last';

export type SlotLayout = {
  role: SupersetRole;
  /** "A", "B"... per superset, in order of appearance; null when not in one. */
  letter: string | null;
  /** 1-based position within the superset; 0 when not in one. */
  position: number;
  /** "A1", "A2"... or null. */
  label: string | null;
};

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Display layout for normalised groups. */
export function supersetLayout(groups: (number | null)[]): SlotLayout[] {
  const norm = normalizeSupersetGroups(groups);
  const letterOf = new Map<number, string>();
  return norm.map((g, i) => {
    if (g === null) return { role: 'none', letter: null, position: 0, label: null };
    if (!letterOf.has(g)) letterOf.set(g, LETTERS[letterOf.size % LETTERS.length]);
    const letter = letterOf.get(g)!;
    const prevSame = i > 0 && norm[i - 1] === g;
    const nextSame = i + 1 < norm.length && norm[i + 1] === g;
    let position = 1;
    for (let k = i - 1; k >= 0 && norm[k] === g; k--) position++;
    const role: SupersetRole = prevSame && nextSame ? 'middle' : prevSame ? 'last' : 'first';
    return { role, letter, position, label: `${letter}${position}` };
  });
}

/** True when slot `index` can be linked with the next one (it exists and they are not already in the same group). */
export function canLinkWithNext(groups: (number | null)[], index: number): boolean {
  if (index < 0 || index + 1 >= groups.length) return false;
  const a = groups[index];
  return !(a !== null && a === groups[index + 1]);
}
