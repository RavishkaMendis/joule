// ═══════════════════════════════════════════════════════════════════════
// ExerciseProgressCard — one exercise: the first and latest best set (with a
// proportional bar), the change since the previous workout (TrendBadge), and
// the estimated one-rep max over time.
//
// The bars span the whole history; the percentage is always latest vs the
// workout before it (computeExerciseProgression), so the two can point
// different ways. The panel's ⓘ says so.
//
// Weighted exercises compare weight; bodyweight and timed ones have no
// weight, so they compare reps or time.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, numeric, radii, spacing, type } from '../../lib/theme';
import type { BestSetForSession, ExerciseProgression } from '../../lib/training/progression';
import { formatSeconds } from '../../lib/training/exerciseType';
import { formatDate } from '../../lib/localDate';
import { formatLoadKg } from '../../lib/format';
import type { ExerciseType } from '../../db/types';
import { InfoButton } from '../ui';
import { TrendBadge } from './TrendBadge';
import { OneRepMaxBadge } from './OneRepMaxBadge';
import { OneRepMaxTrendChart } from './OneRepMaxTrendChart';

type Props = {
  exerciseName: string;
  exerciseType: ExerciseType;
  progression: ExerciseProgression;
};

/** "80 kg × 9", "12 reps", "45 s". */
export function progressSetLabel(type: ExerciseType, weightKg: number, reps: number): string {
  if (type === 'duration') return formatSeconds(reps);
  if (weightKg <= 0) return `${reps} ${reps === 1 ? 'rep' : 'reps'}`;
  return `${type === 'weighted_bodyweight' ? '+' : ''}${formatLoadKg(weightKg)} × ${reps}`;
}

export function ExerciseProgressCard({ exerciseName, exerciseType, progression }: Props) {
  const { history } = progression;
  if (history.length === 0) return null;

  const first = history[0];
  const latest = history[history.length - 1];
  const byWeight = first.weightKg > 0 || latest.weightKg > 0;
  const measure = (p: BestSetForSession) => (byWeight ? p.weightKg : p.reps);
  const max = Math.max(measure(first), measure(latest), 0.0001);
  const points =
    history.length >= 2
      ? [
          { point: first, color: colors.textTertiary },
          { point: latest, color: colors.text },
        ]
      : [{ point: first, color: colors.text }];
  const hasEstimate = history.some((h) => h.estimatedOneRepMax !== null);

  return (
    <View style={styles.card}>
      <Text style={styles.exerciseName}>{exerciseName}</Text>

      {points.map(({ point, color }) => (
        <View key={point.sessionId} style={styles.barRow}>
          {/* Date and set share a line above the bar, so nothing is squeezed into a narrow column. */}
          <View style={styles.barText}>
            <Text style={styles.barDate}>{formatDate(point.date, { weekday: false })}</Text>
            <Text style={styles.barValue}>{progressSetLabel(exerciseType, point.weightKg, point.reps)}</Text>
          </View>
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { flex: Math.max(measure(point) / max, 0.02), backgroundColor: color }]} />
            <View style={{ flex: Math.max(1 - measure(point) / max, 0.001) }} />
          </View>
        </View>
      ))}

      <TrendBadge progression={progression} />

      {hasEstimate && (
        <View>
          <View style={styles.estimateTitle}>
            <Text style={styles.estimateLabel}>Est. one-rep max</Text>
            <InfoButton id="estimatedOneRepMax" />
          </View>
          {history.length >= 2 ? <OneRepMaxTrendChart history={history} /> : <OneRepMaxBadge estimate={first.estimatedOneRepMax} />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  exerciseName: {
    ...type.bodyStrong,
    color: colors.text,
  },
  barRow: { gap: 4 },
  barText: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm },
  barDate: { ...type.small, color: colors.textSecondary },
  barValue: { ...type.small, ...numeric, color: colors.text },
  barTrack: {
    flexDirection: 'row',
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  barFill: {
    borderRadius: 4,
  },
  estimateTitle: { flexDirection: 'row', alignItems: 'center' },
  estimateLabel: { ...type.caption, color: colors.textSecondary },
});
