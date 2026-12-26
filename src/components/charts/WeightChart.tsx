// ═══════════════════════════════════════════════════════════════════════
// WeightChart — PRD §9.2: "faint dots for raw readings, solid line for
// Kalman-smoothed. Seeing the noise cloud around the smooth line is
// quietly reassuring."
//
// Both series are always rendered together — the smoothed line is never
// shown alone. Raw dots use textTertiary at reduced opacity (never a
// separate hue): PRD §10 bans anything reading as good/bad, and the dots
// are diagnostic texture, not a value judgement.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { colors, minTouchTarget, numeric, spacing, type } from '../../lib/theme';
import { chartCard } from './chartCard';
import { ChartHeader } from './ChartHeader';
import { seriesSummary } from './chartSummary';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '../ui';
import { formatNumber, formatWeightKg } from '../../lib/format';
import { formatDate } from '../../lib/localDate';
import { dayOffset } from '../../engine/date';
import { ChartGrid, CHART_GRID_LEFT } from './ChartGrid';
import { useChartWidth } from './chartWidth';
import { StatFigure } from '../StatFigure';
import { linearScale, numericExtent, padDomain } from '../../lib/chartScale';
import type { WeightChartPoint } from '../../lib/useTrendsData';

type Props = {
  series: WeightChartPoint[];
  /** Newest trend weight, even when the last weigh-in is older than the chart range. */
  latestKg?: number | null;
  latestWeighIn?: string | null;
  height?: number;
  /**
   * Opens the weight history. These are the app's doors to weight logging
   * (weight moved off Today), and they exist in the empty state too.
   */
  onPressWeight: () => void;
  onLogWeight: () => void;
};

const CHART_PADDING = { top: 12, bottom: 12, left: CHART_GRID_LEFT, right: 8 };

export function WeightChart({ series, latestKg, latestWeighIn, height = 160, onPressWeight, onLogWeight }: Props) {
  const width = useChartWidth();
  const newest = latestKg ?? series.at(-1)?.smoothedKg ?? null;
  const weighIns = series.filter((p) => p.rawKg !== null).length;

  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  let body;
  if (weighIns < 2) {
    body = (
      <Text style={chartCard.empty}>
        {newest === null
          ? 'No weigh-ins yet. Log your first one in the morning.'
          : weighIns === 0 && latestWeighIn
            ? `No weigh-ins in this range. Your last was ${formatDate(latestWeighIn, { weekday: false })}.`
            : 'One more weigh-in and your trend line appears.'}
      </Text>
    );
  } else {
    const first = series[0];
    const last = series[series.length - 1];
    const span = dayOffset(first.date, last.date);
    const xScale = linearScale([0, Math.max(span, 1)], [CHART_PADDING.left, CHART_PADDING.left + plotWidth]);
    const x = (date: string) => xScale(dayOffset(first.date, date));
    const extent = numericExtent(
      series.map((p) => p.rawKg),
      series.map((p) => p.smoothedKg)
    ) ?? [0, 1];
    const yDomain = padDomain(extent, 0.15, 1);
    const yScale = linearScale(yDomain, [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);
    const trendPoints = series.map((p) => `${x(p.date)},${yScale(p.smoothedKg)}`).join(' ');

    body = (
      <>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={seriesSummary(
            'Weight trend',
            series.map((p) => ({ date: p.date, value: p.smoothedKg })),
            'kg',
            1
          )}
        >
          <Svg width={width} height={height}>
            <ChartGrid
              domain={yDomain}
              yScale={yScale}
              width={width}
              right={CHART_PADDING.right}
              format={(v) => formatNumber(v, 1)}
            />
            {/* Raw weigh-ins: faint dots around the trend line. */}
            {series.map((p) =>
              p.rawKg !== null ? (
                <Circle key={`raw-${p.date}`} cx={x(p.date)} cy={yScale(p.rawKg)} r={2} fill={colors.textTertiary} opacity={0.55} />
              ) : null
            )}
            <Polyline points={trendPoints} fill="none" stroke={colors.accent} strokeWidth={2} />
          </Svg>
        </View>
        <View style={styles.axisRow}>
          <Text style={styles.axisLabel}>{formatDate(first.date, { weekday: false })}</Text>
          <Text style={styles.axisLabel}>{formatDate(last.date, { weekday: false })}</Text>
        </View>
      </>
    );
  }

  return (
    <View style={chartCard.container}>
      <ChartHeader title="Weight trend" info="weightTrend">
        {newest !== null && (
          <Pressable
            onPress={onPressWeight}
            hitSlop={8}
            style={styles.figureTarget}
            accessibilityRole="button"
            accessibilityLabel={`Weight trend ${formatWeightKg(newest)}. See all weigh-ins.`}
          >
            <StatFigure value={formatNumber(newest, 1)} unit="kg" />
            <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
          </Pressable>
        )}
      </ChartHeader>
      {body}
      <View style={styles.actions}>
        {newest !== null && <Button label="See all weigh-ins" variant="secondary" size="sm" onPress={onPressWeight} />}
        <Button label="Log weight" variant="secondary" size="sm" onPress={onLogWeight} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  figureTarget: {
    minHeight: minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
  },
  axisLabel: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.cozy,
  },
});
