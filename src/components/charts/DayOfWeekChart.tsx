// ═══════════════════════════════════════════════════════════════════════
// DayOfWeekChart — average logged intake by weekday. "Genuinely
// actionable (weekends usually differ) and computable from very little
// data" (dashboard rebuild brief).
//
// Weekdays with zero samples render as an empty slot (no bar), not a
// zero-height bar — same gap discipline as AdherenceChart. A single
// logged Tuesday is still worth showing; the chart doesn't wait for full
// coverage of all seven weekdays before rendering anything.
// ═══════════════════════════════════════════════════════════════════════

import { View, Text, StyleSheet } from 'react-native';
import Svg, { G, Rect, Text as SvgText } from 'react-native-svg';
import { colors, fonts, spacing, type } from '../../lib/theme';
import { formatNumber } from '../../lib/format';
import { chartCard } from './chartCard';
import { ChartHeader } from './ChartHeader';
import { useChartWidth } from './chartWidth';
import { StatFigure } from '../StatFigure';
import { linearScale } from '../../lib/chartScale';
import type { DayOfWeekPoint } from '../../lib/analytics/dayOfWeekPattern';

type Props = {
  pattern: DayOfWeekPoint[];
  height?: number;
};

const CHART_PADDING = { top: 16, bottom: 4, left: 4, right: 4 };
const BAR_GAP = 6;
/** Fewer logged days than this is not a pattern. */
const MIN_DAYS = 3;
const FULL_DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function DayOfWeekChart({ pattern, height = 150 }: Props) {
  const width = useChartWidth();
  const withData = pattern.filter((p) => p.avgKcal !== null);
  const sampleDays = withData.reduce((sum, p) => sum + p.sampleCount, 0);

  if (sampleDays < MIN_DAYS) {
    return (
      <View style={chartCard.container}>
        <ChartHeader title="By day of week" />
        <Text style={chartCard.empty}>Appears after {MIN_DAYS} fully logged days.</Text>
      </View>
    );
  }

  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  const barSlotWidth = plotWidth / pattern.length;
  const barWidth = Math.max(barSlotWidth - BAR_GAP, 1);

  const maxKcal = Math.max(...withData.map((p) => p.avgKcal as number), 1);
  const yScale = linearScale([0, maxKcal], [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);

  // The average day, not the average of the seven weekday averages.
  const overallAvg = withData.reduce((sum, p) => sum + (p.avgKcal as number) * p.sampleCount, 0) / sampleDays;
  const summary = `Average calories by weekday: ${pattern
    .map((p, i) => (p.avgKcal === null ? null : `${FULL_DAY[i]} ${formatNumber(p.avgKcal)}`))
    .filter(Boolean)
    .join(', ')}.`;

  return (
    <View style={chartCard.container}>
      <ChartHeader title="By day of week">
        <StatFigure value={formatNumber(overallAvg)} unit="kcal a day" />
      </ChartHeader>
      <View accessible accessibilityRole="image" accessibilityLabel={summary}>
        <Svg width={width} height={height}>
          {pattern.map((day, i) => {
            if (day.avgKcal === null) return null;
            const x = CHART_PADDING.left + i * barSlotWidth + BAR_GAP / 2;
            const barHeight = Math.max(yScale(0) - yScale(day.avgKcal), 1);
            const y = yScale(day.avgKcal);
            return (
              <G key={day.label}>
                <Rect x={x} y={y} width={barWidth} height={barHeight} fill={colors.accent} opacity={0.9} rx={4} />
                <SvgText
                  x={x + barWidth / 2}
                  y={y - 4}
                  fontSize={10}
                  fontFamily={fonts.regular}
                  fill={colors.textSecondary}
                  textAnchor="middle"
                >
                  {formatNumber(day.avgKcal)}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      <View style={styles.labelRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {pattern.map((day) => (
          <Text key={day.label} style={[styles.dayLabel, { width: barSlotWidth }]} numberOfLines={1} adjustsFontSizeToFit>
            {day.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  labelRow: {
    flexDirection: 'row',
    paddingHorizontal: CHART_PADDING.left,
    marginTop: spacing.xs,
  },
  dayLabel: {
    ...type.small,
    color: colors.textTertiary,
    textAlign: 'center',
  },
});
