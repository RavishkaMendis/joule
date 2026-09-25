// ═══════════════════════════════════════════════════════════════════════
// DashboardHeadlineStats — total volume, total working sets, sessions,
// average volume/session, over the selected window. Task brief's
// "headline stats" bullet.
//
// Zero sessions in the window gets a full explanatory empty state (task
// brief: "state what it needs and when it appears, rather than rendering
// ... a one-bar chart that looks broken") — not a wall of zero tiles,
// which would look like a bug rather than an honest "nothing here yet."
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';
import { chartCard } from '../charts/chartCard';
import { StatCard } from '../StatCard';
import type { HeadlineStats } from '../../lib/training/dashboardStats';

type Props = {
  stats: HeadlineStats;
  windowLabel: string;
};

export function DashboardHeadlineStats({ stats, windowLabel }: Props) {
  if (stats.sessionCount === 0) {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>Headline stats</Text>
        <Text style={styles.empty}>
          No sessions logged ({windowLabel}) — start a workout and this fills in with total volume, sets, and your
          average per session.
        </Text>
      </View>
    );
  }

  // `kg` is split out of the value into the unit, so the figure is the
  // number and the unit is what it means — the same split every other
  // figure in the app now uses.
  const tiles: { label: string; value: string; unit: string }[] = [
    { label: 'Total volume', value: Math.round(stats.totalVolume).toLocaleString(), unit: 'kg' },
    { label: 'Working sets', value: stats.workingSetCount.toLocaleString(), unit: 'sets' },
    { label: 'Sessions', value: stats.sessionCount.toLocaleString(), unit: 'logged' },
    {
      label: 'Avg volume/session',
      value: stats.avgVolumePerSession !== null ? Math.round(stats.avgVolumePerSession).toLocaleString() : '—',
      unit: 'kg avg',
    },
  ];

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Headline stats</Text>
        <Text style={styles.subtitle}>{windowLabel}</Text>
      </View>
      <View style={styles.grid}>
        {tiles.map((tile) => (
          // `figure` (20px), not `display` (40px). These tiles are ~135px of
          // usable content in a 2-up grid on a phone, and total volume over
          // an all-time window reaches six figures — "123,456" at 40px is
          // ~145px and would overflow. The lift here is structural (a real
          // StatFigure with a real unit and label) rather than a size jump.
          <StatCard key={tile.label} variant="tile" style={styles.tile} value={tile.value} unit={tile.unit} label={tile.label} />
        ))}
      </View>
      {stats.warmupSetCount > 0 && (
        <Text style={styles.footnote}>
          Volume = Σ(weight × reps) over working sets; {stats.warmupSetCount} warm-up set
          {stats.warmupSetCount === 1 ? '' : 's'} in this window {stats.warmupSetCount === 1 ? 'is' : 'are'} excluded
          from volume and this set count. Sessions with no session in a given week aren&apos;t zeros dragging the
          average down — the average is only ever over sessions that actually happened.
        </Text>
      )}
      {stats.warmupSetCount === 0 && (
        <Text style={styles.footnote}>
          Volume = Σ(weight × reps) over working sets (warm-ups excluded). The average is over sessions that
          actually happened — a week with no session isn&apos;t counted as a zero-volume week.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // Shared card chrome — `chartCard` (see its header: every panel in the
  // app uses this one primitive, so a Train panel cannot drift from a
  // Trends one).
  container: {
    ...chartCard.container,
  },
  headerRow: {
    ...chartCard.headerRow,
  },
  title: {
    ...chartCard.title,
  },
  subtitle: {
    ...chartCard.subtitle,
  },
  empty: {
    ...type.caption,
    color: colors.textTertiary,
    lineHeight: 19,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  // Layout only — the surface, radius and padding come from StatCard's
  // `variant="tile"`, so a Train tile and any future nested tile cannot
  // drift apart.
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
  },
  footnote: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.sm,
    lineHeight: 16,
  },
});
