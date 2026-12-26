// ═══════════════════════════════════════════════════════════════════════
// ProteinConsistencyChart — PRD §9.1: "the macro that matters and the one
// most often missed." Shows hit-rate AND a distribution histogram, not
// just an average — an average of 150g can hide "half the days at 220g,
// half at 80g," which the histogram makes visible at a glance.
//
// No colour grading by bucket (PRD §10: no red, no guilt) — every bucket
// bar is the same neutral tone regardless of whether it's above or below
// target. The hit-rate stat is framed descriptively ("hit target on N/M
// days"), not as a score or grade.
// ═══════════════════════════════════════════════════════════════════════

import { View, Text, StyleSheet } from 'react-native';
import Svg, { G, Rect, Text as SvgText } from 'react-native-svg';
import { colors, fonts, numeric, spacing, type, macroColors } from '../../lib/theme';
import { formatGrams } from '../../lib/format';
import { chartCard } from './chartCard';
import { ChartHeader } from './ChartHeader';
import { useChartWidth } from './chartWidth';
import { StatFigure } from '../StatFigure';
import { linearScale } from '../../lib/chartScale';
import type { ProteinConsistencySummary } from '../../lib/analytics/proteinConsistency';

type Props = {
  summary: ProteinConsistencySummary;
  height?: number;
};

const CHART_PADDING = { top: 16, bottom: 4, left: 4, right: 4 };
const BAR_GAP = 6;
const MIN_LOGGED_DAYS_FOR_HISTOGRAM = 3;

export function ProteinConsistencyChart({ summary, height = 130 }: Props) {
  if (summary.loggedDays === 0) {
    return (
      <View style={chartCard.container}>
        <ChartHeader title="Protein" info="proteinConsistency" />
        <Text style={chartCard.empty}>Appears after your first fully logged day.</Text>
      </View>
    );
  }

  const showHistogram = summary.histogram.length > 0 && summary.loggedDays >= MIN_LOGGED_DAYS_FOR_HISTOGRAM;

  return (
    <View style={chartCard.container}>
      <ChartHeader title="Protein" info="proteinConsistency">
        {/* The null guard is load-bearing: with no protein logged there is no
            figure, but the unit would still render and label nothing. */}
        {summary.avgProteinG !== null && <StatFigure value={formatGrams(summary.avgProteinG)} unit="a day" />}
      </ChartHeader>

      <Text style={styles.hitRateText}>
        {summary.hitRateFraction !== null
          ? `Reached your current target on ${summary.daysHitTarget} of ${summary.loggedDays} fully logged days (${Math.round(summary.hitRateFraction * 100)}%).`
          : 'Set a protein target in Daily targets to see how often you reach it.'}
      </Text>

      {showHistogram ? (
        <Histogram buckets={summary.histogram} height={height} />
      ) : summary.hitRateFraction !== null ? (
        <Text style={styles.hint}>A chart appears after {MIN_LOGGED_DAYS_FOR_HISTOGRAM} fully logged days.</Text>
      ) : null}
    </View>
  );
}

function Histogram({ buckets, height }: { buckets: ProteinConsistencySummary['histogram']; height: number }) {
  const width = useChartWidth();
  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  const barSlotWidth = plotWidth / buckets.length;
  const barWidth = Math.max(barSlotWidth - BAR_GAP, 1);
  const maxCount = Math.max(...buckets.map((b) => b.count), 1);
  const yScale = linearScale([0, maxCount], [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);
  const spoken = buckets.map((b) => `${b.label} of target on ${b.count} days`).join(', ');

  return (
    <View>
      <View accessible accessibilityRole="image" accessibilityLabel={`Days by share of protein target: ${spoken}.`}>
        <Svg width={width} height={height}>
          {buckets.map((bucket, i) => {
            if (bucket.count === 0) return null;
            const x = CHART_PADDING.left + i * barSlotWidth + BAR_GAP / 2;
            const barHeight = Math.max(yScale(0) - yScale(bucket.count), 2);
            const y = yScale(bucket.count);
            return (
              <G key={bucket.label}>
                <Rect x={x} y={y} width={barWidth} height={barHeight} fill={macroColors.protein} opacity={0.9} rx={4} />
                <SvgText
                  x={x + barWidth / 2}
                  y={y - 4}
                  fontSize={10}
                  fontFamily={fonts.regular}
                  fill={colors.textSecondary}
                  textAnchor="middle"
                >
                  {bucket.count}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      <View style={styles.labelRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {buckets.map((bucket) => (
          <Text key={bucket.label} style={[styles.bucketLabel, { width: barSlotWidth }]} numberOfLines={1} adjustsFontSizeToFit>
            {bucket.label}
          </Text>
        ))}
      </View>
      <Text style={styles.hint}>Number of days, by how much of your protein target you ate.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hitRateText: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  hint: {
    ...type.small,
    color: colors.textTertiary,
  },
  labelRow: {
    flexDirection: 'row',
    paddingHorizontal: CHART_PADDING.left,
    marginTop: spacing.xs,
  },
  bucketLabel: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
    textAlign: 'center',
  },
});
