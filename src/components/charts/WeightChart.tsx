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
import { ChartGrid, CHART_GRID_LEFT } from './ChartGrid';
import { useChartWidth } from './chartWidth';
import { StatFigure } from '../StatFigure';
import { linearScale, numericExtent, padDomain } from '../../lib/chartScale';
import type { WeightChartPoint } from '../../lib/useTrendsData';

type Props = {
  series: WeightChartPoint[];
  height?: number;
  /**
   * Opens the weight history/manage screen. This figure is the app's door
   * to weight logging — weight moved off Today, and both of Today's old
   * entry points went with it (see WeightHistoryScreen's header). The
   * figure is the right place for it: it is the number you would tap if
   * you wanted to change it, and it exists in both the empty and the
   * populated state, so the door is never gated on having data yet.
   */
  onPressWeight: () => void;
};

const CHART_PADDING = { top: 12, bottom: 12, left: CHART_GRID_LEFT, right: 8 };

export function WeightChart({ series, height = 160, onPressWeight }: Props) {
  const width = useChartWidth();
  if (series.length === 0) {
    return (
      <View style={chartCard.container}>
        <View style={chartCard.headerRow}>
          <Text style={chartCard.title}>Weight</Text>
          <Pressable
            onPress={onPressWeight}
            hitSlop={8}
            style={styles.figureTarget}
            accessibilityRole="button"
            accessibilityLabel="No weigh-ins yet. Tap to log your first."
          >
            <Text style={chartCard.subtitle}>Log one</Text>
          </Pressable>
        </View>
        <Text style={chartCard.empty}>No weigh-ins yet — log your first this morning.</Text>
      </View>
    );
  }

  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  const xScale = linearScale([0, Math.max(series.length - 1, 1)], [CHART_PADDING.left, CHART_PADDING.left + plotWidth]);

  const extent = numericExtent(
    series.map((p) => p.rawKg),
    series.map((p) => p.smoothedKg)
  ) ?? [0, 1];
  const yDomain = padDomain(extent, 0.15, 1);
  const yScale = linearScale(yDomain, [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);

  const smoothedPoints = series.map((p, i) => `${xScale(i)},${yScale(p.smoothedKg)}`).join(' ');

  const first = series[0];
  const last = series[series.length - 1];

  return (
    <View style={chartCard.container}>
      <View style={chartCard.headerRow}>
        <Text style={chartCard.title}>Weight</Text>
        {/* The Kalman-smoothed weight is the figure; "smoothed" is what
            distinguishes it from the raw dots below, so it belongs in the
            unit rather than being dropped.

            Pressable (task: "clicking on the current weight we can manage
            and edit weights or add new weight") — this is the app's only
            door to weight logging now that Today no longer carries one.
            Wrapped rather than given an onPress because StatFigure is
            presentational and shared with five other panels. */}
        <Pressable
          onPress={onPressWeight}
          hitSlop={8}
          style={styles.figureTarget}
          accessibilityRole="button"
          accessibilityLabel={`Weight ${last.smoothedKg.toFixed(1)} kg smoothed. Tap to manage weigh-ins.`}
        >
          <StatFigure value={last.smoothedKg.toFixed(1)} unit="kg smoothed" />
        </Pressable>
      </View>
      <Svg width={width} height={height}>
        <ChartGrid domain={yDomain} yScale={yScale} width={width} right={CHART_PADDING.right} format={(v) => v.toFixed(1)} />
        {/* Raw readings: faint dots — the "noise cloud" PRD §9.2 wants visible. */}
        {series.map((p, i) =>
          p.rawKg !== null ? (
            <Circle key={`raw-${p.date}`} cx={xScale(i)} cy={yScale(p.rawKg)} r={2} fill={colors.textTertiary} opacity={0.55} />
          ) : null
        )}
        {/* Kalman-smoothed line: solid, full-brightness. */}
        <Polyline points={smoothedPoints} fill="none" stroke={colors.accent} strokeWidth={2} />
      </Svg>
      <View style={styles.axisRow}>
        <Text style={styles.axisLabel}>{first.date}</Text>
        <Text style={styles.axisLabel}>{last.date}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // 44dp minimum on the tappable figure — the door to weight logging is
  // the one control in this panel that must never be fiddly to hit.
  figureTarget: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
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
});
