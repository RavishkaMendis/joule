// ═══════════════════════════════════════════════════════════════════════
// TemplateChips — R1 (competitive gap): a saved multi-item meal, one tap
// away. The same horizontal-pill pattern as RepeatYesterdayRow (this row
// and that one are what's left of the family; the one-tap quick-add chip
// row it originally borrowed the pattern from is gone — see TodayScreen's
// header), but semantically different — tapping here does NOT log
// directly, the way FoodEntryScreen's `logQuickAdd` one-tap 10-second-test
// path does. A template can be several items at once, so it always opens
// the shared ConfirmSheet for a review/edit beat first; the caller is
// responsible for building that PendingEntry[] (mealTemplateActions.ts's
// `pendingEntriesFromTemplate`) and rendering the sheet.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, ScrollView, Text, StyleSheet } from 'react-native';
import { colors, radii, spacing, type, minTouchTarget } from '../lib/theme';
import type { MealTemplateRow } from '../db/types';

type Props = {
  templates: MealTemplateRow[];
  onTap: (template: MealTemplateRow) => void;
  disabled?: boolean;
};

export function TemplateChips({ templates, onTap, disabled }: Props) {
  if (templates.length === 0) return null;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      style={styles.container}
    >
      {templates.map((tmpl) => (
        <Pressable
          key={tmpl.id}
          onPress={() => onTap(tmpl)}
          disabled={disabled}
          style={({ pressed }) => [styles.chip, pressed && !disabled && styles.chipPressed, disabled && styles.chipDisabled]}
          accessibilityRole="button"
          accessibilityLabel={`Log template ${tmpl.name}`}
          accessibilityState={{ disabled: !!disabled }}
        >
          <Text style={styles.chipText} numberOfLines={1}>
            {tmpl.name}
          </Text>
          <Text style={styles.chipSubtext}>Template</Text>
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
  // Same border/fill as RepeatYesterdayRow's pill — deliberately not
  // accent colored (accent is reserved for FAB/links/active-tab, never
  // chip chrome, per theme.ts) — the "Template" subtext is what
  // distinguishes this row, not a different color.
  chip: {
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    maxWidth: 160,
  },
  chipPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  chipDisabled: {
    opacity: 0.4,
  },
  chipText: {
    ...type.body,
    color: colors.text,
  },
  chipSubtext: {
    ...type.small,
    color: colors.textTertiary,
  },
});
