// ═══════════════════════════════════════════════════════════════════════
// ExerciseProgressionPanel — one ExerciseProgressCard for each of the
// exercises trained most often (exerciseSelection.ts picks them).
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';
import { chartCard } from '../charts/chartCard';
import { InfoButton } from '../ui';
import type { ExerciseProgression } from '../../lib/training/progression';
import type { ExerciseType } from '../../db/types';
import { ExerciseProgressCard } from './ExerciseProgressCard';

export type ExerciseProgressionItem = {
  exerciseId: string;
  exerciseName: string;
  exerciseType: ExerciseType;
  progression: ExerciseProgression;
};

export function ExerciseProgressionPanel({ items }: { items: ExerciseProgressionItem[] }) {
  return (
    <View style={styles.container}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Exercise progress</Text>
        <InfoButton id="exerciseProgress" />
      </View>
      {items.length === 0 ? (
        <Text style={styles.empty}>No working sets logged yet.</Text>
      ) : (
        <View style={styles.list}>
          {items.map((item) => (
            <ExerciseProgressCard
              key={item.exerciseId}
              exerciseName={item.exerciseName}
              exerciseType={item.exerciseType}
              progression={item.progression}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Shared card chrome, so a Train panel cannot drift from a Trends one.
  container: {
    ...chartCard.container,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  title: {
    ...chartCard.title,
  },
  empty: {
    ...type.caption,
    color: colors.textSecondary,
  },
  list: {
    gap: spacing.lg,
  },
});
