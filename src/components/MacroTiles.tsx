// ═══════════════════════════════════════════════════════════════════════
// MacroTiles — the day's three macros, shown as three equal things.
//
// Three cards of one kind at one scale (owner: "lot of real estate wasted on
// the protein C and F could be much better used and better displayed"). Each
// carries its macro's data hue — protein teal, carbs gold, fat lilac — on a
// dot beside the label and on the rail's fill, and nowhere else: the figure
// stays `colors.text`, so a hue is a LEGEND, never a verdict.
//
// ⚠️ Protein is STILL weighted — PRD §9.1 calls it "the macro that matters
// and the one most often missed" — but by POSITION (first tile), not by size.
// Size made two of the three numbers harder to read to say something about
// the third; all three render at one scale.
//
// A missing target renders the bare unit, never "/ —" or a zero, so a fresh
// install reads as "168 g so far" rather than as failing a target that does
// not exist (PRD §10: data-neutral). Over-target is the same picture as
// under-target (see MacroRail).
// ═══════════════════════════════════════════════════════════════════════

import { Text, View, StyleSheet } from 'react-native';
import { colors, macroColors, numeric, radii, spacing, type } from '../lib/theme';
import { Card } from './ui';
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
  const macros = [
    { key: 'protein', label: 'Protein', value: totals.protein_g, target: targets?.proteinG ?? null, color: macroColors.protein },
    { key: 'carbs', label: 'Carbs', value: totals.carbs_g, target: targets?.carbsG ?? null, color: macroColors.carbs },
    { key: 'fat', label: 'Fat', value: totals.fat_g, target: targets?.fatG ?? null, color: macroColors.fat },
  ] as const;

  return (
    <View style={styles.grid}>
      {macros.map((macro) => {
        const unit = macro.target !== null ? `/ ${round(macro.target)} g` : 'g';
        return (
          <Card
            key={macro.key}
            style={styles.tile}
            accessible
            accessibilityLabel={`${macro.label}, ${round(macro.value)}${macro.target !== null ? ` of ${round(macro.target)}` : ''} grams`}
          >
            <View style={styles.labelRow}>
              <View style={[styles.dot, { backgroundColor: macro.color }]} />
              <Text style={styles.label}>{macro.label}</Text>
            </View>
            <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>
              {round(macro.value)}
            </Text>
            <Text style={styles.unit} numberOfLines={1}>
              {unit}
            </Text>
            <MacroRail value={macro.value} target={macro.target} color={macro.color} />
          </Card>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  // Equal thirds, not a wrapping 2-up: these three are one reading of one
  // day, and a macro that wrapped to a second row would read as a different
  // kind of thing from the two above it.
  tile: {
    flex: 1,
    padding: spacing.cozy,
    paddingBottom: spacing.md,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  label: {
    ...type.caption,
    color: colors.textSecondary,
  },
  value: {
    ...type.figure,
    color: colors.text,
    marginTop: spacing.sm,
  },
  unit: {
    ...type.statUnit,
    ...numeric,
    color: colors.textSecondary,
  },
});
