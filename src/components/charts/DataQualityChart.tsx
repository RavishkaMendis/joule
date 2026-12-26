// ═══════════════════════════════════════════════════════════════════════
// DataQualityChart — PRD §10: "A ±15% photo estimate must not look
// identical to a barcode scan." Shows how much of logged intake (by kcal,
// not entry count) came from each confidence tier, so the user knows how
// much to trust their own numbers.
//
// Uses colors.confidence's fading-opacity ladder (same hue throughout,
// per theme.ts) rather than a red/amber/green trust signal — this is
// information, not a grade. No entry is ever framed as "wrong."
// ═══════════════════════════════════════════════════════════════════════

import { View, Text, StyleSheet } from 'react-native';
import { colors, numeric, spacing, type } from '../../lib/theme';
import { chartCard } from './chartCard';
import { ChartHeader } from './ChartHeader';
import { StatFigure } from '../StatFigure';
import type { SourceBreakdownSummary } from '../../lib/analytics/sourceBreakdown';

type Props = {
  summary: SourceBreakdownSummary;
};

const CONFIDENCE_LABELS: Record<string, string> = {
  exact: 'Barcode or label',
  high: 'Matched food',
  medium: 'Rough estimate',
  low: 'Photo estimate',
};

export function DataQualityChart({ summary }: Props) {
  if (summary.totalKcal <= 0) {
    return (
      <View style={chartCard.container}>
        <ChartHeader title="How your food was logged" info="dataQuality" />
        <Text style={[chartCard.empty, styles.empty]}>Log a meal and you&apos;ll see how exact your entries are.</Text>
      </View>
    );
  }

  const nonZero = summary.byConfidence.filter((c) => c.kcal > 0);
  const percent = (f: number | null) => `${Math.round((f ?? 0) * 100)}%`;
  const spoken = nonZero.map((c) => `${CONFIDENCE_LABELS[c.confidence]} ${percent(c.fraction)}`).join(', ');

  return (
    <View style={chartCard.container}>
      <ChartHeader title="How your food was logged" info="dataQuality">
        {summary.trustedFraction !== null && (
          <StatFigure value={percent(summary.trustedFraction)} unit="exact or close" />
        )}
      </ChartHeader>

      {/* Stacked horizontal bar, one segment per confidence tier present. */}
      <View
        style={styles.stackBar}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Share of calories by how they were logged: ${spoken}.`}
      >
        {nonZero.map((c) => (
          <View
            key={c.confidence}
            style={{
              flex: c.fraction ?? 0,
              backgroundColor: colors.confidence[c.confidence],
              height: '100%',
            }}
          />
        ))}
      </View>

      <View style={styles.legend}>
        {nonZero.map((c) => (
          <View key={c.confidence} style={styles.legendRow}>
            <View style={[styles.swatch, { backgroundColor: colors.confidence[c.confidence] }]} />
            <Text style={styles.legendLabel}>{CONFIDENCE_LABELS[c.confidence] ?? c.confidence}</Text>
            <Text style={styles.legendValue}>{percent(c.fraction)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // chartCard.empty has no lineHeight (a one-line empty state everywhere
  // else) — this one wraps to multiple lines, so it needs one added back.
  empty: {
    lineHeight: 19,
  },
  stackBar: {
    flexDirection: 'row',
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
    marginBottom: spacing.sm,
  },
  legend: {
    gap: 4,
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  swatch: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendLabel: {
    ...type.small,
    color: colors.textSecondary,
    flex: 1,
  },
  legendValue: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
  },
});
