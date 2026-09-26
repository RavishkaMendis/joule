// ═══════════════════════════════════════════════════════════════════════
// MacroTiles — the day's three macros, shown as three equal things.
//
// Replaces StatusBlock's macro section (owner: "lot of real estate wasted
// on the protein C and F could be much better used and better displayed").
// That section was a hierarchy: protein got a full-width row at 16px with
// a 4px bar, and carbs and fat shared a half-width row at 13px with 3px
// bars. Three quantities of the same kind, drawn at two different weights
// across two rows, with the smallest two carrying the least legible text
// in the block.
//
// ⚠️ Protein is STILL weighted — PRD §9.1 is explicit that it is "the
// macro that matters and the one most often missed", and that intent is
// not being dropped. What changed is HOW. The old display weighted it by
// SIZE (a bigger row, a bigger bar); this one weights it by POSITION and
// ORDER — first tile, and the only macro the rest of the app has an
// opinion about. Size was the wrong lever: it made two of the three
// numbers harder to read in order to say something about the third, when
// position says the same thing for free. All three now render at one
// scale, so all three are equally legible.
//
// Built on StatCard/StatFigure rather than hand-rolled, so a macro tile is
// the same object as a Train tile (see StatCard's header — that pair
// exists precisely to stop a fourth version of "figure with a qualifier"
// being written).
// ═══════════════════════════════════════════════════════════════════════

import { View, StyleSheet } from 'react-native';
import { spacing } from '../lib/theme';
import { StatCard } from './StatCard';
import { MacroRail } from './MacroRail';
import type { StoredTargets } from '../lib/targetsStore';

type MacroTotals = {
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};

type Props = {
  totals: MacroTotals;
  targets: StoredTargets | null;
};

function round(n: number): number {
  return Math.round(n);
}

export function MacroTiles({ totals, targets }: Props) {
  // Protein first, per PRD §9.1 — see the header for why this is now the
  // whole of protein's weighting rather than a size difference.
  const macros = [
    { key: 'protein', label: 'Protein', value: totals.protein_g, target: targets?.proteinG ?? null },
    { key: 'carbs', label: 'Carbs', value: totals.carbs_g, target: targets?.carbsG ?? null },
    { key: 'fat', label: 'Fat', value: totals.fat_g, target: targets?.fatG ?? null },
  ] as const;

  return (
    <View style={styles.grid}>
      {macros.map((macro) => (
        <StatCard
          key={macro.key}
          variant="tile"
          style={styles.tile}
          align="center"
          value={String(round(macro.value))}
          // The target is the QUALIFIER, not a second figure — "168 / 200 g"
          // is one reading of one quantity, which is exactly the
          // value/unit relationship StatFigure exists to express. A missing
          // target renders the bare unit, never "/ —" or a zero, so a
          // fresh install reads as "168 g so far" rather than as failing a
          // target that does not exist (PRD §10: data-neutral).
          unit={macro.target !== null ? `/ ${round(macro.target)} g` : 'g'}
          label={macro.label}
        >
          <MacroRail value={macro.value} target={macro.target} />
        </StatCard>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  // Equal thirds, not the Train grid's wrapping 2-up: these three are one
  // reading of one day, and a macro that wrapped to a second row would
  // read as a different kind of thing from the two above it.
  tile: {
    flex: 1,
    // Padding is `sm` from `variant="tile"`; this nudges it back up a step
    // because a centred figure with a rail needs breathing room the
    // left-aligned Train tiles do not.
    paddingVertical: spacing.md,
  },
});
