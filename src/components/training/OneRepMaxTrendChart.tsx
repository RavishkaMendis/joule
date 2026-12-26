// ═══════════════════════════════════════════════════════════════════════
// OneRepMaxTrendChart — estimated one-rep max across workouts for one
// exercise, each point carrying oneRepMax.ts's own rep-count confidence (an
// estimate from 12 reps must not look like one from 3).
//
// Reuses BestSetForSession.estimatedOneRepMax from computeExerciseProgression
// directly — no 1RM math lives here, only layout. Confidence is shown by
// SHAPE as well as tone: a solid dot is reliable, a ring is a high-rep
// estimate. Shade alone is not readable for everyone.
//
// Rendered only when history.length >= 2 — a single point has no "over
// time" to show; the caller falls back to a plain OneRepMaxBadge.
// ═══════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { colors, numeric, spacing, type } from '../../lib/theme';
import { linearScale, numericExtent, padDomain } from '../../lib/chartScale';
import { useChartWidth } from '../charts/chartWidth';
import { formatDate } from '../../lib/localDate';
import { formatLoadKg } from '../../lib/format';
import type { BestSetForSession } from '../../lib/training/progression';

type Props = {
  history: BestSetForSession[];
  height?: number;
};

const CHART_PADDING = { top: 10, bottom: 6, left: 6, right: 6 };

export function OneRepMaxTrendChart({ history, height = 90 }: Props) {
  const fallback = useChartWidth();
  const [measured, setMeasured] = useState<number | null>(null);
  const withEstimate = history.filter((h) => h.estimatedOneRepMax !== null);
  if (withEstimate.length < 2) return null;

  const width = measured ?? fallback;
  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  const xScale = linearScale([0, Math.max(withEstimate.length - 1, 1)], [CHART_PADDING.left, CHART_PADDING.left + plotWidth]);
  const extent = numericExtent(withEstimate.map((h) => h.estimatedOneRepMax!.value)) ?? [0, 1];
  const yDomain = padDomain(extent, 0.2, 1);
  const yScale = linearScale(yDomain, [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);

  const points = withEstimate.map((h, i) => `${xScale(i)},${yScale(h.estimatedOneRepMax!.value)}`).join(' ');
  const first = withEstimate[0];
  const latest = withEstimate[withEstimate.length - 1];
  const value = (h: BestSetForSession) => formatLoadKg(Math.round(h.estimatedOneRepMax!.value));
  const anyLowConfidence = withEstimate.some((h) => h.estimatedOneRepMax!.confidence === 'low');

  return (
    <View
      style={styles.container}
      onLayout={(e) => setMeasured(Math.round(e.nativeEvent.layout.width))}
      accessible
      accessibilityLabel={`Estimated one-rep max went from ${value(first)} on ${formatDate(first.date)} to ${value(latest)} on ${formatDate(latest.date)}.`}
    >
      <Svg width={width} height={height}>
        <Polyline points={points} fill="none" stroke={colors.textTertiary} strokeWidth={1.5} opacity={0.6} />
        {withEstimate.map((h, i) => {
          const { confidence, value: v } = h.estimatedOneRepMax!;
          const low = confidence === 'low';
          return (
            <Circle
              key={h.sessionId}
              cx={xScale(i)}
              cy={yScale(v)}
              r={low ? 3 : confidence === 'medium' ? 3.5 : 4}
              fill={low ? colors.surface : colors.confidence[confidence === 'high' ? 'exact' : confidence]}
              stroke={colors.textSecondary}
              strokeWidth={low ? 1.5 : 0}
            />
          );
        })}
      </Svg>
      <Text style={styles.caption}>
        Latest {value(latest)}
        {anyLowConfidence ? ' · rings are high-rep sets' : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignSelf: 'stretch',
    marginTop: spacing.xs,
  },
  caption: {
    ...type.small,
    ...numeric,
    color: colors.textSecondary,
    marginTop: 2,
  },
});
