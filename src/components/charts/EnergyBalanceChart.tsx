// ═══════════════════════════════════════════════════════════════════════
// EnergyBalanceChart — "the single most explanatory view in the app: it
// shows *why* weight is moving" (dashboard rebuild brief). Intake and
// expenditure drawn as two lines with the gap between them shaded — a
// surplus and a deficit render in the same neutral tone (no red/green
// good/bad framing, PRD §10), just different fill directions.
//
// Gap discipline: a day with no logged intake renders NEITHER a line
// segment NOR a shaded gap through that day — see the `null` handling in
// buildSegments below. A missing value must never interpolate through as
// if it were known.
//
// Honesty defect fix — the more serious half of the bug: while
// expenditure is a Mifflin-St Jeor cold-start seed (PRD §4.3), the shaded
// gap between it and logged intake is "your intake vs. a formula's
// guess," not evidence of a real surplus/deficit. Shading it identically
// to a gap built from a converged/stable estimate is the most misleading
// thing on this screen — it visually asserts a measured result that
// isn't one yet.
//
// So: "Burned" is a solid line when measured and DASHED while it is a first
// estimate, and no gap is shaded (or averaged) over those days.
// Only fully logged days are passed in (see analytics/trendsData.ts).
// ═══════════════════════════════════════════════════════════════════════

import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Polygon } from 'react-native-svg';
import { colors, spacing, type } from '../../lib/theme';
import { chartCard } from './chartCard';
import { ChartHeader } from './ChartHeader';
import { formatNumber } from '../../lib/format';
import { ChartGrid, CHART_GRID_LEFT } from './ChartGrid';
import { useChartWidth } from './chartWidth';
import { StatFigure } from '../StatFigure';
import { linearScale, numericExtent, padDomain } from '../../lib/chartScale';
import type { EnergyBalancePoint } from '../../lib/analytics/energyBalance';

type Props = {
  series: EnergyBalancePoint[];
  height?: number;
};

const CHART_PADDING = { top: 12, bottom: 12, left: CHART_GRID_LEFT, right: 8 };
const MIN_POINTS_TO_RENDER = 3;

/** Split a series into contiguous runs where both values are known, so lines/fills never bridge a gap. */
function contiguousRuns<T>(series: T[], isKnown: (item: T) => boolean): number[][] {
  const runs: number[][] = [];
  let current: number[] = [];
  series.forEach((item, i) => {
    if (isKnown(item)) {
      current.push(i);
    } else if (current.length > 0) {
      runs.push(current);
      current = [];
    }
  });
  if (current.length > 0) runs.push(current);
  return runs;
}

/**
 * Further split contiguous runs at seeding/non-seeding boundaries, so a
 * run that starts seeded and later converges gets separate polyline/fill
 * treatment for each stretch instead of one run painted uniformly. Index
 * order and contiguity within each sub-run are preserved.
 */
function splitBySeeding(run: number[], series: EnergyBalancePoint[]): { indices: number[]; seeded: boolean }[] {
  const groups: { indices: number[]; seeded: boolean }[] = [];
  for (const i of run) {
    const seeded = series[i].expenditureQuality === 'seeding';
    const last = groups[groups.length - 1];
    if (last && last.seeded === seeded) {
      last.indices.push(i);
    } else {
      groups.push({ indices: [i], seeded });
    }
  }
  return groups;
}

export function EnergyBalanceChart({ series, height = 170 }: Props) {
  const width = useChartWidth();
  const knownDaysCount = series.filter((p) => p.intakeKcal !== null && p.expenditureKcal !== null).length;

  if (series.length === 0 || knownDaysCount < MIN_POINTS_TO_RENDER) {
    return (
      <View style={chartCard.container}>
        <ChartHeader title="Energy balance" info="energyBalance" />
        <Text style={chartCard.empty}>
          Appears after {MIN_POINTS_TO_RENDER} fully logged days and a weigh-in.
        </Text>
      </View>
    );
  }

  const plotWidth = width - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = height - CHART_PADDING.top - CHART_PADDING.bottom;

  const xScale = linearScale([0, Math.max(series.length - 1, 1)], [CHART_PADDING.left, CHART_PADDING.left + plotWidth]);

  const extent = numericExtent(
    series.map((p) => p.intakeKcal),
    series.map((p) => p.expenditureKcal)
  ) ?? [1500, 2500];
  const yDomain = padDomain(extent, 0.12, 50);
  const yScale = linearScale(yDomain, [CHART_PADDING.top + plotHeight, CHART_PADDING.top]);

  const bothKnown = (p: EnergyBalancePoint) => p.intakeKcal !== null && p.expenditureKcal !== null;
  const runs = contiguousRuns(series, bothKnown);
  const seedingSubRuns = runs.flatMap((run) => splitBySeeding(run, series));
  const anySeeding = series.some((p) => bothKnown(p) && p.expenditureQuality === 'seeding');

  const intakePolylines = runs.map((run) =>
    run.map((i) => `${xScale(i)},${yScale(series[i].intakeKcal as number)}`).join(' ')
  );
  // Expenditure line split at seeding boundaries so seeded stretches can
  // render further dimmed than the usual "estimated" dashed grey.
  const expenditureSegments = seedingSubRuns.map((group) => ({
    points: group.indices.map((i) => `${xScale(i)},${yScale(series[i].expenditureKcal as number)}`).join(' '),
    seeded: group.seeded,
  }));
  // Shaded gap polygon per seeding sub-run: intake line forward,
  // expenditure line back. Seeded sub-runs are still computed (so the
  // outline can be drawn faintly) but rendered with fill suppressed below
  // — the gap over a seeded estimate is "intake vs. a formula's guess,"
  // not a measured surplus/deficit, and should not visually assert one.
  const gapSegments = seedingSubRuns.map((group) => {
    const forward = group.indices.map((i) => `${xScale(i)},${yScale(series[i].intakeKcal as number)}`);
    const backward = [...group.indices].reverse().map((i) => `${xScale(i)},${yScale(series[i].expenditureKcal as number)}`);
    return { points: [...forward, ...backward].join(' '), seeded: group.seeded };
  });

  // Averaged over measured days only: a difference against a first estimate
  // is not a surplus or deficit.
  const balances = series
    .filter((p) => p.expenditureQuality !== 'seeding')
    .map((p) => p.balanceKcal)
    .filter((b): b is number => b !== null);
  const avgBalance = balances.length === 0 ? null : balances.reduce((a, b) => a + b, 0) / balances.length;
  const direction =
    avgBalance === null || Math.round(avgBalance) === 0 ? 'vs burn' : avgBalance < 0 ? 'under burn' : 'over burn';
  const summary =
    avgBalance === null
      ? 'Calories eaten and burned each day. Your daily burn is still a first estimate.'
      : `Calories eaten and burned each day. On average you ate ${formatNumber(Math.abs(avgBalance))} kcal a day ${direction}, over ${balances.length} days.`;

  // A day with gaps either side would draw as an invisible one-point line.
  const lonely = runs.filter((run) => run.length === 1).map((run) => run[0]);

  return (
    <View style={chartCard.container}>
      <ChartHeader title="Energy balance" info="energyBalance">
        {avgBalance !== null && (
          // The direction is part of the number: over and under are opposite
          // claims, so it is spelled out beside the figure.
          <StatFigure value={formatNumber(Math.abs(avgBalance))} unit={`kcal a day ${direction}`} />
        )}
      </ChartHeader>
      <View accessible accessibilityRole="image" accessibilityLabel={summary}>
        <Svg width={width} height={height}>
          <ChartGrid domain={yDomain} yScale={yScale} width={width} right={CHART_PADDING.right} />
          {gapSegments.map(
            (seg, i) =>
              // Fill suppressed over first-estimate days: see module header.
              !seg.seeded && <Polygon key={`gap-${i}`} points={seg.points} fill={colors.accent} opacity={0.1} />
          )}
          {expenditureSegments.map((seg, i) => (
            <Polyline
              key={`exp-${i}`}
              points={seg.points}
              fill="none"
              stroke={colors.textSecondary}
              strokeWidth={2}
              strokeDasharray={seg.seeded ? '4,3' : undefined}
            />
          ))}
          {intakePolylines.map((points, i) => (
            <Polyline key={`intake-${i}`} points={points} fill="none" stroke={colors.accent} strokeWidth={2} />
          ))}
          {lonely.map((i) => (
            <G key={`dot-${i}`}>
              <Circle cx={xScale(i)} cy={yScale(series[i].expenditureKcal as number)} r={2} fill={colors.textSecondary} />
              <Circle cx={xScale(i)} cy={yScale(series[i].intakeKcal as number)} r={2.5} fill={colors.accent} />
            </G>
          ))}
        </Svg>
      </View>
      <View style={styles.legendRow}>
        <LegendItem label="Eaten" color={colors.accent} />
        {series.some((p) => bothKnown(p) && p.expenditureQuality !== 'seeding') && (
          <LegendItem label="Burned" color={colors.textSecondary} />
        )}
        {anySeeding && <LegendItem label="Burned (first estimate)" color={colors.textSecondary} dashed />}
      </View>
    </View>
  );
}

function LegendItem({ label, color, dashed = false }: { label: string; color: string; dashed?: boolean }) {
  return (
    <View style={styles.legendItem}>
      <Svg width={16} height={4}>
        <Line x1={0} x2={16} y1={2} y2={2} stroke={color} strokeWidth={2} strokeDasharray={dashed ? '4,3' : undefined} />
      </Svg>
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.md,
    rowGap: spacing.xs,
    marginTop: spacing.xs,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  legendText: {
    ...type.small,
    color: colors.textTertiary,
  },
});
