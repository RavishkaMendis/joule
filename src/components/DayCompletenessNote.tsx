// ═══════════════════════════════════════════════════════════════════════
// DayCompletenessNote — the ONLY control in the app that can set
// `day_intake.is_complete`, and the correction PRD §4.4 assumes exists.
//
// ── WHY THIS EXISTS ────────────────────────────────────────────────────
//
// `intakeRepo.setComplete` was written for exactly this and had zero
// callers outside its own tests. Meanwhile `recomputeDay` defaults a day
// to `is_complete = 1` the instant it is first touched. So a past day
// where someone logged breakfast, got distracted, and closed the app was
// a permanently-marked-complete, low-calorie observation sitting at the
// highest recency weight in the 14-day half-life regression window —
// and the engine had no way to know it was a half-day. That is the
// largest remaining hole in CLAUDE.md's "missing data is never imputed":
// the rule held for days with no row, and leaked for days with a partial
// one.
//
// ── WHY IT IS THIS QUIET ───────────────────────────────────────────────
//
// A missed day is data-neutral to the algorithm (PRD §10: no streaks, no
// guilt, no red). If the app ever *asks* whether you logged everything,
// it is asking you to account for yourself, and the honest answer becomes
// "yes" — which is worse than no flag at all. So this never prompts, never
// badges, never appears on its own: it is a line the owner reaches for
// when they know a day is wrong, sitting where they'd already be looking
// (the foot of that day's log). Styling is `textTertiary` at `type.small`
// — present, findable, and the least prominent thing on the screen.
//
// The one state that is NOT quiet is the flagged state, deliberately: an
// exclusion the user forgot they set is its own data-integrity bug, so a
// partial day keeps a visible explanation and a one-tap way back. It is
// still neutral grey, not a warning — the day is not an error, it is a
// day that doesn't count.
//
// ── WHAT IT DELIBERATELY DOES NOT DO ───────────────────────────────────
//
// Own any database access. It takes the current flag and a callback; the
// screen does the write and the engine refresh. That keeps this testable
// by inspection and keeps the "one place that writes day_intake" story in
// TodayScreen, next to the code that already reloads the day.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, type } from '../lib/theme';

type Props = {
  /** Copy only: "today" vs "this day". Never used to decide behaviour. */
  isToday: boolean;
  /** Current `day_intake.is_complete` for the date on screen. A date with no row at all reads as complete (intakeRepo.recomputeDay's first-touch default), so this arriving as `true` means either "complete" or "never touched" — which is what we want, since both need the same offering. */
  isComplete: boolean;
  /**
   * How many food_entry rows the day has. Gates the OFFER only: with
   * nothing logged, the day is already excluded from the intake series by
   * engineInput's empty-rollup rule, so there is nothing to correct and
   * nothing to say. A day already marked partial always renders, so the
   * undo is never hidden by the very state it undoes.
   */
  entryCount: number;
  onSetComplete: (isComplete: boolean) => void;
};

export function DayCompletenessNote({ isToday, isComplete, entryCount, onSetComplete }: Props) {
  if (isComplete && entryCount === 0) return null;

  const dayWord = isToday ? 'today' : 'this day';

  if (!isComplete) {
    return (
      <View style={styles.partialNote}>
        <Text style={styles.partialTitle}>Marked as not fully logged</Text>
        <Text style={styles.partialBody}>
          Joule leaves {dayWord} out of its calorie maths — a partly-logged day would otherwise read as a very low
          one. Your weight reading still counts.
        </Text>
        <Pressable
          onPress={() => onSetComplete(true)}
          accessibilityRole="button"
          accessibilityLabel="Count this day again"
          hitSlop={8}
          style={styles.partialAction}
        >
          <Text style={styles.partialActionText}>Count this day again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <Pressable
      onPress={() => onSetComplete(false)}
      accessibilityRole="button"
      accessibilityLabel={`Not everything logged ${isToday ? 'today' : 'on this day'}`}
      accessibilityHint="Leaves this day out of Joule's calorie estimate. Your weight reading still counts."
      hitSlop={8}
      style={styles.offer}
    >
      <Text style={styles.offerText}>Not everything logged {isToday ? 'today' : 'on this day'}?</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  offer: {
    minHeight: 32,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  offerText: {
    ...type.small,
    color: colors.textTertiary,
  },
  partialNote: {
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.sm,
    padding: spacing.md,
  },
  partialTitle: {
    ...type.caption,
    fontWeight: '600' as const,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  partialBody: {
    ...type.small,
    color: colors.textTertiary,
  },
  partialAction: {
    minHeight: 32,
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  partialActionText: {
    ...type.caption,
    color: colors.accent,
  },
});
