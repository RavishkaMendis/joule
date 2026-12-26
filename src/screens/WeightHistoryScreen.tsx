// ═══════════════════════════════════════════════════════════════════════
// WeightHistoryScreen — every weigh-in, newest first, each one editable
// and deletable (task: "clicking on the current weight we can manage and
// edit weights or add new weight").
//
// ⚠️ THIS SCREEN IS THE APP'S ONLY DOOR TO WEIGHT LOGGING. Both previous
// doors lived on Today (the WeightPrompt card and StatusBlock's
// "permanent second door" row); both were removed when weight moved to
// Trends, where the trend it feeds actually lives. Trends' weight figure
// pushes this screen, and this screen pushes WeightEntryScreen — so the
// chain from "the number I can see" to "change it" is never broken.
// StatusBlock.test.tsx's "the owner can always log a weight in one tap"
// guarantee moved here with it; see that test's own header.
//
// A row opens WeightEntry for that day, where it is edited or deleted (with
// Undo). A missing day is just a missing observation to the engine, never a
// zero.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import { Button, ListRow, ScreenHeader } from '../components/ui';
import { getDatabase } from '../lib/db';
import { relativeDayLabel } from '../lib/localDate';
import { useToday } from '../lib/useToday';
import { runAction } from '../lib/runAction';
import { formatWeightKg } from '../lib/format';
import { subscribeLogChanges } from '../lib/foodEntryActions';
import * as weightRepo from '../db/repositories/weightRepo';
import type { WeightLogRow } from '../db/types';
import { confounderLabel } from '../components/ConfounderChips';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function WeightHistoryScreen() {
  const navigation = useNavigation<Nav>();
  const today = useToday();

  const [readings, setReadings] = useState<WeightLogRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    await runAction('load your weigh-ins', async () => {
      // Newest first: `getAll` is ascending because that is what the engine wants.
      setReadings([...(await weightRepo.getAll(await getDatabase()))].reverse());
      setLoaded(true);
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );
  // "Undo" on a deleted weigh-in arrives while this screen is already in front.
  useEffect(() => subscribeLogChanges(() => void reload()), [reload]);

  return (
    <View style={styles.screen}>
      <FlatList
        data={readings}
        keyExtractor={(item) => item.date}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <ScreenHeader
            title="Weight"
            style={styles.header}
            right={
              <Button label="Add weight" size="sm" onPress={() => navigation.navigate('WeightEntry', { date: today })} />
            }
          />
        }
        renderItem={({ item, index }) => (
          <ListRow
            title={relativeDayLabel(item.date)}
            subtitle={confounderLabel(item.confounder) ?? undefined}
            right={<Text style={styles.value}>{formatWeightKg(item.weight_kg)}</Text>}
            divider={index < readings.length - 1}
            onPress={() => navigation.navigate('WeightEntry', { date: item.date })}
            accessibilityHint={`${formatWeightKg(item.weight_kg)}. Opens it to change or delete.`}
            style={[styles.row, index === 0 && styles.first, index === readings.length - 1 && styles.last]}
          />
        )}
        ListEmptyComponent={
          loaded ? <Text style={styles.emptyText}>No weigh-ins yet. One each morning works best.</Text> : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  listContent: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xxl,
  },
  header: {
    paddingHorizontal: 0,
    marginBottom: spacing.sm,
  },
  // Rows joined into one card.
  row: {
    backgroundColor: colors.surface,
  },
  first: {
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
  },
  last: {
    borderBottomLeftRadius: radii.lg,
    borderBottomRightRadius: radii.lg,
  },
  value: {
    ...type.figureSm,
    color: colors.text,
  },
  emptyText: {
    ...type.body,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
});
