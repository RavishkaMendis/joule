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
// Deleting is the one thing WeightEntryScreen could never do. `weightRepo
// .deleteWeight` has existed since the schema landed and had **zero
// callers** anywhere in src/ — a reading logged by mistake (a typo'd
// 8.2 instead of 82.0) could be corrected but never removed, which is a
// hole in PRD §10's "everything editable forever". This is where it
// closes.
//
// ⚠️ Deleting a reading is NOT a data-loss event for the engine, and the
// copy here says so: the Kalman filter treats a missing day as a missing
// observation (prediction step only, uncertainty grows) rather than as a
// zero. Removing a bad reading makes the estimate better, not worse —
// so this screen must never frame deletion as destructive-to-progress,
// only as "this number was wrong". No red, no guilt (CLAUDE.md).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, minTouchTarget, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { relativeDayLabel, todayLocalISO } from '../lib/localDate';
import * as weightRepo from '../db/repositories/weightRepo';
import type { WeightLogRow } from '../db/types';
import { confounderLabel } from '../components/ConfounderChips';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function WeightHistoryScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const today = todayLocalISO();

  const [readings, setReadings] = useState<WeightLogRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    const db = await getDatabase();
    const rows = await weightRepo.getAll(db);
    // Newest first — the reading you want to correct is almost always the
    // recent one, and `getAll` returns ascending because that is what the
    // engine wants. Reversing here keeps the repo's contract intact
    // rather than adding a second ordering mode to it.
    setReadings([...rows].reverse());
    setLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  const handleDelete = useCallback(
    (row: WeightLogRow) => {
      Alert.alert(
        'Delete this reading?',
        `${row.weight_kg} kg on ${relativeDayLabel(row.date)}. The trend will carry on without it — a missing day is just a missing day to the engine, never a zero.`,
        [
          { text: 'Keep it', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () =>
              void (async () => {
                const db = await getDatabase();
                await weightRepo.deleteWeight(db, row.date);
                await reload();
              })(),
          },
        ]
      );
    },
    [reload]
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.md }]}>
      <FlatList
        data={readings}
        keyExtractor={(item) => item.date}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <>
            <Text style={styles.header}>Weight</Text>
            <Text style={styles.intro}>
              Every weigh-in, newest first. Tap one to change it, or add a reading you missed.
            </Text>

            <Pressable
              onPress={() => navigation.navigate('WeightEntry', { date: today })}
              style={({ pressed }) => [styles.addButton, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel="Add a weight reading"
            >
              <Text style={styles.addButtonText}>+ Add weight</Text>
            </Pressable>
          </>
        }
        renderItem={({ item }) => (
          <WeightRow
            row={item}
            isToday={item.date === today}
            onPress={() => navigation.navigate('WeightEntry', { date: item.date })}
            onDelete={() => handleDelete(item)}
          />
        )}
        ListEmptyComponent={
          loaded ? (
            <Text style={styles.emptyText}>
              No weigh-ins yet. One reading a morning is all the engine needs to start measuring.
            </Text>
          ) : null
        }
      />
    </View>
  );
}

function WeightRow({
  row,
  isToday,
  onPress,
  onDelete,
}: {
  row: WeightLogRow;
  isToday: boolean;
  onPress: () => void;
  onDelete: () => void;
}) {
  const confounder = confounderLabel(row.confounder);
  // relativeDayLabel gives "Today"/"Yesterday" for the two recent cases
  // and the ISO date beyond that — the same wording WeightEntryScreen's
  // own title uses, so tapping a row lands on a screen naming the same
  // day the row did.
  const dayLabel = relativeDayLabel(row.date);

  return (
    <View style={styles.row}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
        accessibilityRole="button"
        accessibilityLabel={`${row.weight_kg} kg on ${dayLabel}. Tap to edit.`}
      >
        <View style={styles.rowText}>
          <Text style={styles.rowDate}>{isToday ? 'Today' : dayLabel}</Text>
          {confounder && <Text style={styles.rowMeta}>{confounder}</Text>}
        </View>
        <Text style={styles.rowValue}>
          {row.weight_kg}
          <Text style={styles.rowUnit}> kg</Text>
        </Text>
      </Pressable>

      <Pressable
        onPress={onDelete}
        style={({ pressed }) => [styles.deleteButton, pressed && styles.rowPressed]}
        accessibilityRole="button"
        accessibilityLabel={`Delete the reading for ${dayLabel}`}
        hitSlop={8}
      >
        <Text style={styles.deleteButtonText}>Delete</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  header: {
    ...type.h1,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  // Caption/tertiary, not a banner: this explains the screen, it is not a
  // warning about what deleting does (see the file header — deletion is
  // engine-neutral and must not be dressed as risky).
  intro: {
    ...type.caption,
    color: colors.textSecondary,
    lineHeight: 19,
    marginBottom: spacing.md,
  },
  addButton: {
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  addButtonText: {
    ...type.body,
    color: colors.accent,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    minHeight: minTouchTarget,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  rowText: {
    flex: 1,
  },
  rowDate: {
    ...type.body,
    color: colors.text,
  },
  rowMeta: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  rowValue: {
    ...type.body,
    ...numeric,
    color: colors.text,
  },
  rowUnit: {
    ...type.caption,
    color: colors.textSecondary,
  },
  deleteButton: {
    marginLeft: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  // textSecondary, never a red/alarm tone — the row is already behind a
  // destructive-style Alert confirmation, and CLAUDE.md bans red outright.
  deleteButtonText: {
    ...type.caption,
    color: colors.textSecondary,
  },
  emptyText: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.md,
  },
});
