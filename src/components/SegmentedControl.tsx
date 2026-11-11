// ═══════════════════════════════════════════════════════════════════════
// SegmentedControl — a row of pill choices, one selected.
//
// Consolidates two controls that had drifted apart while claiming to be
// the same thing:
//
//   WindowSelector (Train)    active = SOLID accent fill, 26px tall
//   TabButton      (Foods)    active = accent BORDER,     44px tall
//
// Two differences, and the drift was not neutral:
//
//   1. **The active state.** FoodsScreen's border is the convention
//      `ConfirmSheet.tsx` documents and the one this app should have: the
//      accent marks the selection by outlining it, and the label brightens
//      to `colors.text`. WindowSelector filled the whole pill with
//      `colors.accent`, which made the window selector — a filter, not an
//      action — the loudest object on the Train dashboard, competing with
//      the FAB for the eye. theme.ts scopes the accent to "the FAB, links,
//      active tab — nothing else"; a solid fill spends that budget on a
//      control the user sets once.
//
//   2. **The touch target.** `minTouchTarget * 0.6` is 26.4dp — under the
//      44dp floor theme.ts:85-91 documents ("any tappable control smaller
//      than this should get hitSlop/minHeight/minWidth padded up to this
//      value rather than relying on its visual size alone"). WindowSelector
//      had no hitSlop. This is a real pre-existing accessibility defect
//      that the consolidation fixes rather than propagates.
//
// Both are deliberate, visible changes to the Train dashboard. Reported as
// deviations rather than smuggled in under "no visual change".
//
// ⚠️ The active state is a BORDER plus brightened text. Never
// accent-COLOURED text: at 13px on a dark surface the accent's own contrast
// is marginal, and coloured text reads as a link rather than a selection.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import * as haptics from '../lib/haptics';
import { colors, fonts, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
};

export type SegmentedControlProps<T extends string> = {
  /** Data-driven, so a caller keeps its own option list (e.g. DASHBOARD_WINDOW_OPTIONS). */
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Layout only — margins/padding belong to the screen, not the control. */
  style?: StyleProp<ViewStyle>;
};

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
}: SegmentedControlProps<T>) {
  return (
    <View style={[styles.row, style]} accessibilityRole="tablist">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => {
              if (!active) haptics.selection();
              onChange(opt.value);
            }}
            style={[styles.pill, active && styles.pillActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.pillText, active && styles.pillTextActive]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/**
 * Exported so designInvariants.test.ts can assert the active state is a
 * border and a brightened label rather than an accent fill or accent text.
 * The repo's Jest setup has no renderer (see macroProgress.test.ts's note),
 * so the style objects are the only testable surface for this rule.
 */
export const segmentedStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  pill: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  pillActive: {
    borderColor: colors.accent,
  },
  pillText: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  pillTextActive: {
    color: colors.text,
    fontFamily: fonts.semibold,
  },
});

const styles = segmentedStyles;
