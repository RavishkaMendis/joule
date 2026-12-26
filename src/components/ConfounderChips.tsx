// ═══════════════════════════════════════════════════════════════════════
// ConfounderChips — PRD §9.6: "an optional one-tap confounder chip row
// (ate out / travel / ill / poor sleep / alcohol)."
//
// Framed as making the reading *more* useful, not a confession (task
// brief / PRD §9.6) — labels below are worded as plain facts about the
// night before, not admissions of guilt, and there's no visual penalty
// (red, warning icon, etc.) for tapping one.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, Text, View, StyleSheet } from 'react-native';
import { colors, radii, spacing, type, minTouchTarget } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { InfoButton } from './ui/InfoButton';
import type { Confounder } from '../engine/types';

/**
 * Exported (with `confounderLabel` below) so WeightHistoryScreen can name
 * a reading's confounder in its own row without keeping a second copy of
 * these five labels. A duplicate list would drift the moment one is
 * reworded, and the two would then disagree about the same stored value.
 */
export const CONFOUNDER_OPTIONS: { value: Confounder; label: string }[] = [
  { value: 'ate_out', label: 'Ate out' },
  { value: 'travel', label: 'Travel' },
  { value: 'ill', label: 'Feeling unwell' },
  { value: 'poor_sleep', label: 'Slept poorly' },
  { value: 'alcohol', label: 'Had a drink' },
];

/** Display label for a stored confounder value, or null when there is none. */
export function confounderLabel(value: Confounder | null): string | null {
  if (value === null) return null;
  return CONFOUNDER_OPTIONS.find((c) => c.value === value)?.label ?? null;
}

type Props = {
  selected: Confounder | null;
  onSelect: (value: Confounder | null) => void;
};

export function ConfounderChips({ selected, onSelect }: Props) {
  return (
    <View style={styles.container}>
      <View style={styles.hintRow}>
        <Text style={styles.hint}>Tag this day (optional)</Text>
        <InfoButton id="toughDay" />
      </View>
      <View style={styles.row}>
        {CONFOUNDER_OPTIONS.map((c) => {
          const active = selected === c.value;
          return (
            <Pressable
              key={c.value}
              onPress={() => {
                haptics.selection();
                onSelect(active ? null : c.value);
              }}
              style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && !active && styles.chipPressed]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{c.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {},
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  hint: {
    ...type.caption,
    color: colors.textSecondary,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  chipPressed: {
    backgroundColor: colors.surfaceRaised,
  },
  chipActive: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accent,
  },
  chipText: {
    ...type.label,
    color: colors.textSecondary,
  },
  chipTextActive: {
    color: colors.text,
  },
});
