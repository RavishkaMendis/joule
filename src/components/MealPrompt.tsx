// ═══════════════════════════════════════════════════════════════════════
// MealPrompt — one meal, one tap, at the moment you would actually eat it.
//
// Replaces RepeatYesterdayRow (task: "the 'Lunch Dinner Snack' blocks are
// there for no reason"). That row rendered a pill for EVERY meal yesterday
// had and today hadn't, all day long, in a horizontal scroller — three
// pills of permanent real-estate serving a decision you make once, at one
// hour. This renders at most ONE card, for the meal the clock is in, and
// only when repeating it is possible (`suggestMealForNow`).
//
// Copy rules (PRD §10, CLAUDE.md "no streaks, no guilt, no red"):
//   - The card never mentions what is MISSING. "Nothing logged for lunch
//     yet" is a statement about the user's conduct, and it is exactly the
//     nag the old component's header promised never to write. The
//     subtitle states the clock instead — "It's lunchtime" — which is the
//     real reason this card appeared, and is a fact about the world
//     rather than about the person.
//   - The action is the headline, not the prompt. Someone glancing at
//     Today should read what one tap DOES ("Repeat yesterday's lunch"),
//     not a reminder that they have not done something.
//
// The whole card is the touch target rather than a trailing button: there
// is exactly one action here, so splitting it would only create a small
// target next to a large dead one.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, Text, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { MEAL_TYPE_LABEL } from '../lib/mealType';
import type { MealType } from '../db/types';

type Props = {
  mealType: MealType;
  onTap: (mealType: MealType) => void;
  /**
   * "Not today" — hides the card for the rest of the local day. Optional so
   * the card still renders as ONE target when no dismiss is wired. The label
   * says "hide", not "skip": it is about the suggestion, never the meal.
   */
  onDismiss?: () => void;
  disabled?: boolean;
};

export function MealPrompt({ mealType, onTap, onDismiss, disabled }: Props) {
  const label = MEAL_TYPE_LABEL[mealType];
  // Lowercase for mid-sentence use: "It's lunchtime", not "It's Lunchtime".
  const lower = label.toLowerCase();
  // Built as whole strings rather than JSX interpolation: `It&apos;s {lower}time.`
  // compiles to three sibling text nodes, so the rendered copy is
  // fragmented — which reads identically but cannot be asserted on as a
  // sentence, and is the sort of thing that quietly breaks a screen reader
  // or a copy check later. One node, one string.
  const actionText = `Repeat yesterday's ${lower}`;
  const whyText = `It's ${lower}time.`;

  return (
    <View style={styles.card}>
      <Pressable
        onPress={() => {
          haptics.tap();
          onTap(mealType);
        }}
        disabled={disabled}
        style={({ pressed }) => [styles.main, pressed && !disabled && styles.cardPressed, disabled && styles.cardDisabled]}
        accessibilityRole="button"
        accessibilityLabel={`Repeat yesterday's ${label}`}
        accessibilityState={{ disabled: !!disabled }}
      >
        <Ionicons name="refresh" size={20} color={colors.accent} />
        <View style={styles.mainText}>
          <Text style={styles.action}>{actionText}</Text>
          <Text style={styles.why}>{whyText}</Text>
        </View>
      </Pressable>
      {onDismiss && (
        <Pressable
          onPress={onDismiss}
          style={styles.dismiss}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Hide this suggestion for today"
        >
          <Ionicons name="close" size={20} color={colors.textSecondary} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing.gutter,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
    // Explicit floor rather than relying on padding to clear it — the
    // whole card is the target, and `minHeight` is the one guarantee that
    // survives a font-scale change on the device.
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  main: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    minHeight: minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.cozy,
  },
  mainText: {
    flex: 1,
  },
  dismiss: {
    minWidth: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  cardDisabled: {
    opacity: 0.4,
  },
  action: {
    ...type.bodyStrong,
    color: colors.text,
  },
  why: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
});
