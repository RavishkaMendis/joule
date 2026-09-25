// ═══════════════════════════════════════════════════════════════════════
// ExerciseProgressionPanel — wraps one ExerciseProgressCard per selected
// exercise (exerciseSelection.ts picks which). Task brief: "per-exercise
// progression" + "estimated 1RM over time for main lifts" — see
// ExerciseProgressCard's header for why those two are combined per card.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';
import { chartCard } from '../charts/chartCard';
import type { ExerciseProgression } from '../../lib/training/progression';
import { ExerciseProgressCard } from './ExerciseProgressCard';

export type ExerciseProgressionItem = {
  exerciseId: string;
  exerciseName: string;
  progression: ExerciseProgression;
};

type Props = {
  items: ExerciseProgressionItem[];
};

export function ExerciseProgressionPanel({ items }: Props) {
  if (items.length === 0) {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Exercise progression</Text>
        <Text style={styles.empty}>
          Needs at least one logged working set. Once you do, this shows your best set (heaviest working set of a
          session) for the exercises you train most, first vs. most recent, plus an estimated 1-rep max trend.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Exercise progression</Text>
      <View style={styles.list}>
        {items.map((item) => (
          <ExerciseProgressCard key={item.exerciseId} exerciseName={item.exerciseName} progression={item.progression} />
        ))}
      </View>
      <Text style={styles.footnote}>
        &quot;Best set&quot; = the heaviest working set of a session (ties broken by more reps). % change and bar
        widths are based on best-set WEIGHT only, never reps or volume. Bars are scaled to that exercise&apos;s own
        first/latest weights and aren&apos;t comparable across exercises. Estimated 1RM uses the Epley formula and is
        shown with a confidence dot per point — bright for a set of 5 reps or fewer, dim for a high-rep set, since
        the formula is far less reliable there.
      </Text>
      <Text style={styles.footnote}>
        Showing the {items.length} exercise{items.length === 1 ? '' : 's'} you&apos;ve trained across the most
        sessions — not a hardcoded list of &quot;main lifts,&quot; since that would assume what you actually train.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // One card chrome for every panel in the app — `chartCard` exists for
  // exactly this and its own header records that eight Trends panels were
  // collapsed onto it. These three were missed: hand-rolled copies at
  // `radii.lg`/16px instead of `radii.md`/32px, so Train's analytics panels
  // rendered as a slightly different kind of object from Trends'. They now
  // spread the same primitive, which is what stops the drift recurring.
  container: {
    ...chartCard.container,
  },
  // `chartCard.title` carries no bottom margin (the Trends panels use
  // `headerRow` for that). These two have no header row and stack the
  // title straight onto the list/empty text, so they restore the 8px
  // the hand-rolled style had — without it the heading sits flush
  // against the paragraph in the empty state.
  title: {
    ...chartCard.title,
    marginBottom: spacing.sm,
  },
  empty: {
    ...type.caption,
    color: colors.textTertiary,
    lineHeight: 19,
  },
  list: {
    gap: spacing.lg,
  },
  footnote: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.sm,
    lineHeight: 16,
  },
});
