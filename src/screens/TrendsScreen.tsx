// ═══════════════════════════════════════════════════════════════════════
// TrendsScreen — the charts. Read-only: useTrendsData never computes targets
// or writes anything. Panels, most foundational first: daily burn (the hero),
// weight trend, energy balance, weekly summary, protein, day of week, days
// logged, how food was logged. Each panel owns its own "not enough yet" state.
// Charts use react-native-svg directly.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, spacing, type } from '../lib/theme';
import { Button, Card, ScreenHeader } from '../components/ui';
import { SegmentedControl } from '../components/SegmentedControl';
import { useTrendsData } from '../lib/useTrendsData';
import { TRENDS_RANGE_OPTIONS, type TrendsRange } from '../lib/analytics/trendsData';
import { TDEEChart } from '../components/charts/TDEEChart';
import { WeightChart } from '../components/charts/WeightChart';
import { AdherenceChart } from '../components/charts/AdherenceChart';
import { EnergyBalanceChart } from '../components/charts/EnergyBalanceChart';
import { WeeklyRollupTable } from '../components/charts/WeeklyRollupTable';
import { DayOfWeekChart } from '../components/charts/DayOfWeekChart';
import { ProteinConsistencyChart } from '../components/charts/ProteinConsistencyChart';
import { DataQualityChart } from '../components/charts/DataQualityChart';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function TrendsScreen() {
  const [range, setRange] = useState<TrendsRange>('12w');
  const { loading, error, data, refresh } = useTrendsData(range);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const [refreshing, setRefreshing] = useState(false);

  // Runs on focus, and again when the range or the calendar day changes.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const openHistory = () => navigation.navigate('WeightHistory');
  const logWeight = () => navigation.navigate('WeightEntry');

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingTop: insets.top + spacing.md }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} tintColor={colors.textSecondary} />}
      >
        <ScreenHeader title="Trends" subtitle="What your logging says about you" style={styles.header} />

        {error && <Text style={styles.errorText}>{error}</Text>}

        {loading && !data ? (
          <ActivityIndicator color={colors.textSecondary} accessibilityLabel="Loading trends" />
        ) : !data ? null : !data.hasAnyData ? (
          <Card style={styles.emptyState}>
            <Text style={styles.emptyTitle}>Nothing to chart yet</Text>
            <Text style={styles.emptyBody}>Log some food and a morning weigh-in, and your charts appear here.</Text>
            <Button label="Log weight" variant="secondary" onPress={logWeight} style={styles.emptyButton} />
          </Card>
        ) : (
          <>
            <SegmentedControl options={TRENDS_RANGE_OPTIONS} value={range} onChange={setRange} style={styles.range} />
            {data.detailsProblem ? (
              // Same rule as Today: impossible stored details give no burn at all.
              <Card style={styles.detailsCard}>
                <Text style={styles.emptyTitle}>Check your details</Text>
                <Text style={styles.emptyBody}>{data.detailsProblem}</Text>
                <Button
                  label="Open Your details"
                  variant="secondary"
                  onPress={() => navigation.navigate('Profile')}
                  style={styles.emptyButton}
                />
              </Card>
            ) : (
              <TDEEChart
                series={data.tdeeSeries}
                latest={data.latestTdee}
                zeppSeries={data.zeppSeries}
                strapBias={data.strapBias}
                onExplain={() => navigation.navigate('TdeeExplainer')}
              />
            )}
            {/* This panel is the app's door to weight logging. */}
            <WeightChart
              series={data.weightSeries}
              latestKg={data.latestTrendKg}
              latestWeighIn={data.latestWeighIn}
              onPressWeight={openHistory}
              onLogWeight={logWeight}
            />
            {!data.detailsProblem && <EnergyBalanceChart series={data.energyBalanceSeries} />}
            <WeeklyRollupTable rows={data.weeklyRollup} />
            <ProteinConsistencyChart summary={data.proteinConsistency} />
            <DayOfWeekChart pattern={data.dayOfWeekPattern} />
            <AdherenceChart series={data.adherenceSeries} />
            <DataQualityChart summary={data.sourceBreakdown} />

            <Text style={styles.footnote}>
              {data.windowDays === 1 ? 'Your first day.' : `Last ${data.windowDays} days.`} Averages use fully logged
              days only, so today joins them tomorrow.
            </Text>
          </>
        )}

        <View style={styles.bottomPadding} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: spacing.lg,
  },
  header: {
    marginBottom: spacing.sm,
  },
  errorText: {
    ...type.caption,
    color: colors.textSecondary,
    paddingHorizontal: spacing.gutter,
    marginBottom: spacing.md,
  },
  // Matches the card treatment TodayScreen's own zero-data state
  // (firstRunBanner) uses — a bordered surface, not bare text floating in
  // empty space, so a fresh install reads as "deliberately waiting for
  // data" rather than "broken".
  emptyState: {
    marginHorizontal: spacing.gutter,
    marginTop: spacing.md,
    padding: spacing.lg,
  },
  emptyButton: {
    marginTop: spacing.md,
    alignSelf: 'flex-start',
  },
  detailsCard: {
    marginHorizontal: spacing.gutter,
    marginBottom: spacing.md,
    padding: spacing.lg,
  },
  range: {
    paddingHorizontal: spacing.gutter,
    marginBottom: spacing.md,
  },
  emptyTitle: {
    ...type.h2,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  emptyBody: {
    ...type.body,
    color: colors.textSecondary,
  },
  footnote: {
    ...type.caption,
    color: colors.textTertiary,
    paddingHorizontal: spacing.gutter,
    marginTop: spacing.sm,
  },
  bottomPadding: {
    height: 48,
  },
});
