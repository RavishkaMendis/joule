// ═══════════════════════════════════════════════════════════════════════
// MuscleGroupBalanceChart — "which regions get volume, which are
// neglected" (task brief: "genuinely actionable for someone returning to
// the gym"). Plain View bars (not SVG) proportional to each category's
// share of total working volume — same "stacked bar via flex" technique
// DataQualityChart already uses, not a new charting approach.
//
// Every one of the six categories always gets a row, even at zero volume
// — that's the entire point: a neglected region has to be visible as an
// explicit zero, not missing from the list. No red/warning colour on the
// neglected rows (PRD §10) — they're the same neutral tone as everything
// else, just visibly shorter/zero.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, numeric, spacing, type } from '../../lib/theme';
import { chartCard } from '../charts/chartCard';
import { InfoButton } from '../ui';
import { formatNumber } from '../../lib/format';
import type { MuscleGroupVolume } from '../../lib/training/muscleGroupBalance';

type Props = {
  balance: MuscleGroupVolume[];
};

const CATEGORY_LABELS: Record<string, string> = {
  chest: 'Chest',
  back: 'Back',
  legs: 'Legs',
  shoulders: 'Shoulders',
  arms: 'Arms',
  core: 'Core',
  uncategorized: 'Other',
};

function fmtVolume(v: number): string {
  return `${formatNumber(v)} kg`;
}

export function MuscleGroupBalanceChart({ balance }: Props) {
  const totalSets = balance.reduce((sum, b) => sum + b.setCount, 0);

  const header = (
    <View style={styles.titleRow}>
      <Text style={styles.title}>Muscle balance</Text>
      <InfoButton id="muscleBalance" />
    </View>
  );

  if (totalSets === 0) {
    return (
      <View style={styles.container}>
        {header}
        <Text style={styles.empty}>No working sets logged yet.</Text>
      </View>
    );
  }

  const maxVolume = Math.max(...balance.map((b) => b.volume), 1);

  return (
    <View style={styles.container}>
      {header}
      <View style={styles.list}>
        {balance.map((row) => {
          const widthFraction = maxVolume > 0 ? row.volume / maxVolume : 0;
          return (
            <View
              key={row.category}
              style={styles.row}
              accessible
              accessibilityLabel={`${CATEGORY_LABELS[row.category] ?? row.category}: ${row.setCount === 0 ? 'no sets' : `${row.setCount} sets, ${fmtVolume(row.volume)}`}`}
            >
              <Text style={styles.rowLabel}>{CATEGORY_LABELS[row.category] ?? row.category}</Text>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { flex: Math.max(widthFraction, 0.015) }]} />
                <View style={{ flex: Math.max(1 - widthFraction, 0.001) }} />
              </View>
              <View style={styles.rowValues}>
                <Text style={styles.rowVolume}>{row.volume > 0 ? fmtVolume(row.volume) : row.setCount > 0 ? '0 kg' : '—'}</Text>
                {row.fraction !== null && row.volume > 0 && (
                  <Text style={styles.rowFraction}>{Math.round(row.fraction * 100)}%</Text>
                )}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // One card chrome for every panel in the app — `chartCard` exists for
  // exactly this and its own header records that eight Trends panels were
  // collapsed onto it. These three were missed: hand-rolled copies at
  // `radii.lg`/16px instead of `radii.md`/32px, so Train's analytics panels
  // rendered as a slightly different kind of object from Trends'. They now
  // spread the same primitive, which is what stops the drift recurring.
  container: {
    ...chartCard.container,
  },
  // `chartCard.title` carries no bottom margin (the Trends panels use
  // `headerRow` for that). These two have no header row and stack the
  // title straight onto the list/empty text, so they restore the 8px
  // the hand-rolled style had — without it the heading sits flush
  // against the paragraph in the empty state.
  titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.sm },
  title: {
    ...chartCard.title,
  },
  empty: {
    ...type.caption,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  list: {
    gap: spacing.xs,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowLabel: {
    ...type.sectionLabel,
    color: colors.textSecondary,
    minWidth: 84,
  },
  barTrack: {
    flex: 1,
    flexDirection: 'row',
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  barFill: {
    backgroundColor: colors.neutral,
    opacity: 0.85,
    borderRadius: 5,
  },
  rowValues: {
    minWidth: 82,
    alignItems: 'flex-end',
  },
  rowVolume: {
    ...type.caption,
    ...numeric,
    color: colors.text,
  },
  rowFraction: {
    ...type.small,
    ...numeric,
    color: colors.textSecondary,
  },
});
