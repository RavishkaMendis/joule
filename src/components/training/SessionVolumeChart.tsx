// ═══════════════════════════════════════════════════════════════════════
// SessionVolumeChart — total volume per workout, in order.
//
// Bars are a single neutral colour, not coloured by muscle group — see
// sessionVolumeSeries.ts's header for why. A lighter week is not a failure,
// so there is no warning fill. A week with no workout has no bar; it is not
// drawn as zero. The ⓘ explains volume.
// ═══════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { colors, spacing, type } from '../../lib/theme';
import { linearScale } from '../../lib/chartScale';
import { chartCard } from '../charts/chartCard';
import { useChartWidth } from '../charts/chartWidth';
import { InfoButton } from '../ui';
import { formatDate } from '../../lib/localDate';
import { formatNumber } from '../../lib/format';
import type { SessionVolumePoint } from '../../lib/training/sessionVolumeSeries';

type Props = {
  series: SessionVolumePoint[];
  height?: number;
};

const CHART_PADDING = { top: 12, bottom: 4, left: 4, right: 4 };

export function SessionVolumeChart({ series, height = 160 }: Props) {
  const fallback = useChartWidth();
  const [measured, setMeasured] = useState<number | null>(null);

  const header = (
    <View style={styles.titleRow}>
      <Text style={styles.title}>Volume over time</Text>
      <InfoButton id="trainingVolume" />
    </View>
  );

  if (series.length === 0) {
    return (
      <View style={styles.container}>
        {header}
        <Text style={styles.empty}>No workouts in this range.</Text>
      </View>
    );
  }

  const width = measured ?? fallback;
  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  // Bars shrink with the number of workouts, so years of them still fit.
  const slot = plotWidth / series.length;
  const barWidth = Math.min(slot * 0.8, 32);

  const maxVolume = Math.max(...series.map((p) => p.totalVolume), 1);
  const yScale = linearScale([0, maxVolume * 1.1], [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);
  const average = series.reduce((sum, p) => sum + p.totalVolume, 0) / series.length;

  const first = series[0];
  const last = series[series.length - 1];
  const summary =
    series.length === 1
      ? `One workout on ${formatDate(first.date)}, ${formatNumber(first.totalVolume)} kilograms.`
      : `${series.length} workouts from ${formatDate(first.date)} to ${formatDate(last.date)}. Average ${formatNumber(average)} kilograms, latest ${formatNumber(last.totalVolume)}, highest ${formatNumber(maxVolume)}.`;

  return (
    <View style={styles.container}>
      {header}
      <Text style={styles.subtitle}>Average {formatNumber(average)} kg a workout</Text>
      <View accessible accessibilityLabel={summary} onLayout={(e) => setMeasured(Math.round(e.nativeEvent.layout.width))}>
        <Svg width={width} height={height}>
          {series.map((point, i) => {
            const barHeight = Math.max(yScale(0) - yScale(point.totalVolume), point.totalVolume > 0 ? 2 : 1);
            const fill =
              point.totalVolume === maxVolume && point.totalVolume > 0
                ? colors.text
                : point.totalVolume > average
                  ? colors.textSecondary
                  : colors.textTertiary;
            return (
              <Rect
                key={point.sessionId}
                x={CHART_PADDING.left + i * slot + (slot - barWidth) / 2}
                y={yScale(0) - barHeight}
                width={barWidth}
                height={barHeight}
                fill={fill}
                opacity={point.totalVolume > 0 ? 1 : 0.25}
                rx={1.5}
              />
            );
          })}
        </Svg>
      </View>
      <View style={styles.axisRow}>
        <Text style={styles.axisLabel}>{formatDate(first.date, { weekday: false })}</Text>
        {series.length > 1 && <Text style={styles.axisLabel}>{formatDate(last.date, { weekday: false })}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Shared card chrome, so a Train panel cannot drift from a Trends one.
  container: {
    ...chartCard.container,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  title: {
    ...chartCard.title,
  },
  subtitle: {
    ...chartCard.subtitle,
    marginBottom: spacing.sm,
  },
  empty: {
    ...type.caption,
    color: colors.textSecondary,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  axisLabel: {
    ...type.small,
    color: colors.textSecondary,
  },
});
