// ═══════════════════════════════════════════════════════════════════════
// TDEEChart — PRD §9.2: "solid measured line with confidence band; dashed
// grey Zepp line; 'Strap bias: +19%' stat once 30 days exist."
//
// Phase 4 (build order item 19) adds the dashed Zepp/external-estimate
// line on top of Phase 1's solid measured line + band. The Zepp series is
// READ-ONLY reference data (src/db/repositories/externalEstimateRepo.ts,
// via useTrendsData) — this component only renders it, never blends it
// into `series`/`latest`, and never imports anything from src/engine's
// input types for it. The measured line stays visually primary: full
// opacity + solid stroke + the accent colour; Zepp renders dashed, grey,
// and thinner, so it can never be mistaken for the authoritative number
// (task brief: "must never look like the authoritative number").
//
// The band is always drawn — PRD §4.5 "always report a range, never a
// bare number" applies to the chart just as much as the Today headline.
// When dataQuality is 'seeding', an explicit label replaces the implied
// precision of a narrow band.
// ═══════════════════════════════════════════════════════════════════════

import { View, Text, StyleSheet } from 'react-native';
import { Button, InfoButton } from '../ui';
import Svg, { Polygon, Polyline } from 'react-native-svg';
import { colors, numeric, spacing, type } from '../../lib/theme';
import { chartCard } from './chartCard';
import { ChartGrid, CHART_GRID_LEFT } from './ChartGrid';
import { useChartWidth } from './chartWidth';
import { StatFigure } from '../StatFigure';
import { ChartHeader } from './ChartHeader';
import { seriesSummary } from './chartSummary';
import { formatNumber } from '../../lib/format';
import { linearScale, numericExtent, padDomain } from '../../lib/chartScale';
import { dayOffset } from '../../engine/date';
import type { TDEEChartPoint, ZeppChartPoint } from '../../lib/useTrendsData';
import type { StrapBiasResult } from '../../lib/analytics/strapBias';
import type { TDEEResult } from '../../engine/types';

type Props = {
  series: TDEEChartPoint[];
  latest: TDEEResult | null;
  /** Reference-only Zepp series (PRD §11) — dashed subordinate line, never affects the measured line/band above. */
  zeppSeries?: ZeppChartPoint[];
  strapBias?: StrapBiasResult;
  height?: number;
  /**
   * Opens the TDEE explainer. Rendered inside the hero card, directly under
   * the figure it explains — it used to sit BELOW the whole card on
   * TrendsScreen, explaining a number the user had already scrolled past.
   */
  onExplain?: () => void;
};

const CHART_PADDING = { top: 12, bottom: 12, left: CHART_GRID_LEFT, right: 8 };

function qualityLabel(quality: TDEEResult['dataQuality']): string {
  if (quality === 'seeding') return 'First estimate';
  if (quality === 'converging') return 'Still learning';
  return 'Settled';
}

/** How the watch's figure compares with Joule's, once there is enough overlap. */
export function watchComparisonLabel(bias: StrapBiasResult | undefined): string | null {
  if (!bias) return null;
  if (!bias.available) {
    if (bias.overlapDays === 0) return null; // no watch data imported — nothing to say
    return `Watch comparison in ${bias.daysNeeded} more day${bias.daysNeeded === 1 ? '' : 's'}.`;
  }
  if (bias.biasPercent === 0) return 'Your watch agrees closely.';
  return `Your watch reads about ${Math.abs(bias.biasPercent)}% ${bias.biasPercent > 0 ? 'high' : 'low'}.`;
}

export function TDEEChart({ series, latest, zeppSeries = [], strapBias, height = 160, onExplain }: Props) {
  const width = useChartWidth();
  // With no weigh-in the engine only has a placeholder body weight, so there
  // is no number worth showing yet.
  if (series.length === 0 || !latest) {
    return (
      <View style={chartCard.container}>
        <ChartHeader title="Daily burn" info="dailyBurn" />
        <Text style={chartCard.empty}>Log a weigh-in to get your first estimate.</Text>
      </View>
    );
  }

  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  // x is the DATE, not the point's position in the list: the watch line has a
  // point a day while the measured line has one every few days.
  const firstDate = series[0].date;
  const span = dayOffset(firstDate, series[series.length - 1].date);
  const xScale = linearScale([0, Math.max(span, 1)], [CHART_PADDING.left, CHART_PADDING.left + plotWidth]);
  const x = (date: string) => xScale(dayOffset(firstDate, date));

  // Points outside the measured dates are dropped rather than extrapolated.
  const zeppPositioned = zeppSeries
    .filter((p): p is ZeppChartPoint & { tdee_est: number } => p.tdee_est !== null)
    .filter((p) => p.date >= firstDate && p.date <= series[series.length - 1].date);

  const extent = numericExtent(
    series.map((p) => p.confidenceLow),
    series.map((p) => p.confidenceHigh),
    zeppPositioned.map((p) => p.tdee_est)
  ) ?? [latest.tdee - 200, latest.tdee + 200];
  const yDomain = padDomain(extent, 0.1, 50);
  const yScale = linearScale(yDomain, [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);

  const linePoints = series.map((p) => `${x(p.date)},${yScale(p.tdee)}`).join(' ');
  const zeppLinePoints = zeppPositioned.map((p) => `${x(p.date)},${yScale(p.tdee_est)}`).join(' ');

  // Confidence band as a closed polygon: upper bound left-to-right, then
  // lower bound right-to-left back to the start.
  const bandPoints = [
    ...series.map((p) => `${x(p.date)},${yScale(p.confidenceHigh)}`),
    ...[...series].reverse().map((p) => `${x(p.date)},${yScale(p.confidenceLow)}`),
  ].join(' ');

  const bandHalfWidth = Math.round((latest.confidenceHigh - latest.confidenceLow) / 2);
  const watchLabel = watchComparisonLabel(strapBias);
  const summary =
    seriesSummary('Daily burn', series.map((p) => ({ date: p.date, value: p.tdee })), 'kcal') +
    ' The shaded band is the likely range.';

  return (
    // The one hero figure on Trends, at `display` scale, with the band chart
    // directly under it as its evidence.
    <View style={chartCard.container}>
      <ChartHeader title="Daily burn" info="dailyBurn" />
      <StatFigure
        value={formatNumber(latest.tdee)}
        unit={`± ${formatNumber(bandHalfWidth)} kcal`}
        scale="display"
      />
      <View style={styles.qualityRow}>
        <Text style={styles.qualityLabel}>{qualityLabel(latest.dataQuality)}</Text>
        {latest.dataQuality === 'seeding' && <InfoButton id="firstEstimate" />}
      </View>
      {series.length > 1 ? (
        <View accessible accessibilityRole="image" accessibilityLabel={summary}>
          <Svg width={width} height={height}>
            <ChartGrid domain={yDomain} yScale={yScale} width={width} right={CHART_PADDING.right} />
            <Polygon points={bandPoints} fill={colors.accent} opacity={0.16} />
            {/* Watch line: dashed, grey, thinner — reference only, so it can
                never be mistaken for the measured line. */}
            {zeppPositioned.length > 1 && (
              <Polyline
                points={zeppLinePoints}
                fill="none"
                stroke={colors.confidence.medium}
                strokeWidth={1.5}
                strokeDasharray="4,4"
                opacity={0.8}
              />
            )}
            <Polyline
              points={linePoints}
              fill="none"
              stroke={colors.accent}
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </Svg>
        </View>
      ) : (
        <Text style={chartCard.empty}>The line appears after your second day.</Text>
      )}
      {series.length > 1 && zeppPositioned.length > 1 && (
        <View style={styles.watchRow}>
          <Text style={styles.note}>Dashed line: your watch</Text>
          <InfoButton id="watchData" />
        </View>
      )}
      {watchLabel && <Text style={styles.note}>{watchLabel}</Text>}
      {onExplain ? (
        <View style={styles.explainerRow}>
          <Button label="How this number works" variant="ghost" size="sm" onPress={onExplain} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  qualityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
    marginTop: spacing.xs,
  },
  qualityLabel: {
    ...type.small,
    color: colors.textSecondary,
  },
  watchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.xs,
  },
  note: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
  },
  explainerRow: {
    marginTop: spacing.xs,
    alignItems: 'flex-start',
    marginLeft: -spacing.md,
  },
});
