// ═══════════════════════════════════════════════════════════════════════
// WeeklyRollupTable — "a table beats a chart here" (dashboard rebuild
// brief). One row per calendar week: avg intake, avg expenditure, weight
// change, days logged. Most recent week first.
//
// Every cell independently renders "—" when its underlying value is null
// (a week with 0 logged days, or fewer than 2 weight readings) rather
// than a 0 that would misread as "ate/weighed nothing." Weight change is
// shown with a sign but no colour — same neutral tone whether up or down
// (PRD §10: no red, no guilt).
//
// Honesty defect fix: a real user saw "Intake 1,399 / Expend. 2,343"
// after two days of logging and asked how there could already be an
// expenditure figure — 2,343 was a Mifflin-St Jeor cold-start seed (PRD
// §4.3), pure arithmetic from height/weight/age/activity with zero
// information from actual logging, rendered as a bare number identical to
// genuinely measured intake. The Expend. column now dims non-'stable'
// weeks via the existing `colors.confidence` ladder and prefixes them
// with "~" — no new colour, per PRD §10's no-red rule and theme.ts's
// deliberate absence of a warning swatch. A footnote explains why.
// ═══════════════════════════════════════════════════════════════════════

import { View, Text, StyleSheet } from 'react-native';
import { colors, numeric, spacing, type } from '../../lib/theme';
import { chartCard } from './chartCard';
import { ChartHeader } from './ChartHeader';
import { formatNumber, formatSigned } from '../../lib/format';
import type { WeeklyRollupRow } from '../../lib/analytics/weeklyRollup';
import type { DataQuality } from '../../engine/types';

type Props = {
  rows: WeeklyRollupRow[];
};

const fmtKcal = (v: number | null): string => formatNumber(v);

/**
 * Burned gets its own formatter because, unlike intake, it is often not a
 * measurement: a '~' marks anything less than 'stable', so the number itself
 * says "estimate" before the shade does.
 */
function fmtExpenditure(v: number | null, quality: DataQuality | null): string {
  if (v === null) return '—';
  const rounded = formatNumber(v);
  return quality !== null && quality !== 'stable' ? `~${rounded}` : rounded;
}

/** Maps engine DataQuality onto the existing confidence-ladder colours — never a new hue. */
function expenditureColor(quality: DataQuality | null): string {
  if (quality === 'seeding') return colors.confidence.low;
  if (quality === 'converging') return colors.confidence.medium;
  return colors.text;
}

const fmtWeightChange = (v: number | null): string => (v === null ? '—' : `${formatSigned(v, 1)} kg`);

/** True if any displayed row's burn is not yet 'stable' — gates the "~" note. */
function hasEstimatedExpenditure(rows: WeeklyRollupRow[]): boolean {
  return rows.some((r) => r.expenditureQuality !== null && r.expenditureQuality !== 'stable');
}

export function WeeklyRollupTable({ rows }: Props) {
  // Most recent week first; a week with nothing in it is just noise.
  const displayRows = rows.filter((r) => r.daysLogged > 0 || r.weightChangeKg !== null).reverse();

  if (displayRows.length === 0) {
    return (
      <View style={chartCard.container}>
        <ChartHeader title="Weekly summary" info="weeklySummary" />
        <Text style={chartCard.empty}>Your first week appears once you log some food.</Text>
      </View>
    );
  }

  const cell = (text: string, style: object, key: string) => (
    <Text key={key} style={[styles.cell, style]} numberOfLines={1} adjustsFontSizeToFit>
      {text}
    </Text>
  );

  return (
    <View style={chartCard.container}>
      <ChartHeader title="Weekly summary" info="weeklySummary" />
      <View style={styles.headerRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {(
          [
            ['Week', styles.weekCol],
            ['Eaten', styles.numCol],
            ['Burned', styles.numCol],
            ['Weight', styles.numCol],
            ['Logged', styles.daysCol],
          ] as const
        ).map(([label, col]) => (
          <Text key={label} style={[styles.headerCell, col]} numberOfLines={1} adjustsFontSizeToFit>
            {label}
          </Text>
        ))}
      </View>
      {displayRows.map((row, i) => (
        <View
          key={row.weekStart}
          style={[styles.dataRow, i === displayRows.length - 1 && styles.dataRowLast]}
          accessible
          accessibilityLabel={`Week ${row.label}: eaten ${fmtKcal(row.avgIntakeKcal)} a day, burned ${fmtExpenditure(row.avgExpenditureKcal, row.expenditureQuality)} a day, weight ${fmtWeightChange(row.weightChangeKg)}, ${row.daysLogged} of ${row.daysInWeek} days logged.`}
        >
          {cell(row.label, styles.weekCol, 'week')}
          {cell(fmtKcal(row.avgIntakeKcal), styles.numCol, 'in')}
          {cell(
            fmtExpenditure(row.avgExpenditureKcal, row.expenditureQuality),
            StyleSheet.flatten([styles.numCol, { color: expenditureColor(row.expenditureQuality) }]),
            'out'
          )}
          {cell(fmtWeightChange(row.weightChangeKg), styles.numCol, 'kg')}
          {cell(`${row.daysLogged}/${row.daysInWeek}`, styles.daysCol, 'days')}
        </View>
      ))}
      {hasEstimatedExpenditure(displayRows) && <Text style={styles.footnote}>~ = estimate</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  footnote: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingBottom: spacing.xs,
  },
  headerCell: {
    ...type.sectionLabel,
    color: colors.textTertiary,
  },
  // Space instead of a rule between rows; alternate rows are not tinted
  // because a row's number colour already carries the quality signal.
  dataRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
  },
  dataRowLast: {
    paddingBottom: 0,
  },
  cell: {
    ...type.caption,
    ...numeric,
    color: colors.text,
  },
  // Wide enough for "30 Nov – 6 Dec" on one line.
  weekCol: {
    flex: 1.7,
  },
  numCol: {
    flex: 1,
    textAlign: 'right',
  },
  daysCol: {
    flex: 0.8,
    textAlign: 'right',
  },
});
