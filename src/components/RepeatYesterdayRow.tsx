// ═══════════════════════════════════════════════════════════════════════
// RepeatYesterdayRow — R2 (competitive gap): "repeat yesterday's [meal]"
// in one tap. Renders one pill per meal type that had entries yesterday
// but has none logged yet today — same horizontal-pill shape as
// QuickAddChips/TemplateChips, so it reads as one family of quick actions
// rather than a fourth, differently-styled affordance.
//
// Deliberately never says "you haven't logged lunch yet" — PRD §10 bans
// guilt/nagging copy. The row simply doesn't exist once every meal type
// either has today's entries or had nothing yesterday either; there is no
// state where it renders as a reminder of something missing.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, ScrollView, Text, StyleSheet } from 'react-native';
import { colors, radii, spacing, type, minTouchTarget } from '../lib/theme';
import { MEAL_TYPE_LABEL } from '../lib/mealType';
import type { MealType } from '../db/types';

type Props = {
  mealTypes: MealType[];
  onTap: (mealType: MealType) => void;
  disabled?: boolean;
};

export function RepeatYesterdayRow({ mealTypes, onTap, disabled }: Props) {
  if (mealTypes.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.container}
    >
      {mealTypes.map((mealType) => (
        <Pressable
          key={mealType}
          onPress={() => onTap(mealType)}
          disabled={disabled}
          style={({ pressed }) => [styles.chip, pressed && !disabled && styles.chipPressed, disabled && styles.chipDisabled]}
          accessibilityRole="button"
          accessibilityLabel={`Repeat yesterday's ${MEAL_TYPE_LABEL[mealType]}`}
          accessibilityState={{ disabled: !!disabled }}
        >
          <Text style={styles.chipText}>↺ {MEAL_TYPE_LABEL[mealType]}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    marginTop: spacing.sm,
  },
  row: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  chip: {
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  chipPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  chipText: {
    ...type.body,
    color: colors.textSecondary,
  },
});
