// ═══════════════════════════════════════════════════════════════════════
// DashboardHeadlineStats — total volume, total working sets, sessions,
// average volume/session, over the selected window. Task brief's
// "headline stats" bullet.
//
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';
import { chartCard } from '../charts/chartCard';
import { StatCard } from '../StatCard';
import { InfoButton } from '../ui';
import { formatNumber } from '../../lib/format';
import type { HeadlineStats } from '../../lib/training/dashboardStats';

type Props = {
  stats: HeadlineStats;
  windowLabel: string;
};

export function DashboardHeadlineStats({ stats, windowLabel }: Props) {
  const header = (
    <View style={styles.headerRow}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Totals</Text>
        <InfoButton id="trainingVolume" />
      </View>
      <Text style={styles.subtitle}>{windowLabel}</Text>
    </View>
  );

  if (stats.sessionCount === 0) {
    return (
      <View style={styles.container}>
        {header}
        <Text style={styles.empty}>No workouts in this range.</Text>
      </View>
    );
  }

  // `kg` is split out of the value into the unit, so the figure is the
  // number and the unit is what it means — the same split every other
  // figure in the app now uses.
  const tiles: { label: string; value: string; unit: string }[] = [
    { label: 'Total volume', value: formatNumber(stats.totalVolume), unit: 'kg' },
    { label: 'Working sets', value: formatNumber(stats.workingSetCount), unit: 'sets' },
    { label: 'Workouts', value: formatNumber(stats.sessionCount), unit: 'logged' },
    { label: 'Average per workout', value: formatNumber(stats.avgVolumePerSession), unit: 'kg' },
  ];

  return (
    <View style={styles.container}>
      {header}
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
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  title: {
    ...chartCard.title,
  },
  subtitle: {
    ...chartCard.subtitle,
  },
  empty: {
    ...type.caption,
    color: colors.textSecondary,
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
});
