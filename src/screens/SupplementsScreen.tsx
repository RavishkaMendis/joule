// ═══════════════════════════════════════════════════════════════════════
// SupplementsScreen — due-today checklist + manage list (task brief
// "Feature 1 — Supplements").
//
// CLAUDE.md/PRD §10: "No streaks, no guilt, no red." This is the app's
// one checklist-shaped screen, which is exactly where a completion
// affordance is most tempting — deliberately absent here: no streak
// counter, no percentage, no colour change on the row itself beyond a
// plain checkbox fill. An unticked item just sits there, neutral,
// tomorrow it resets with zero memory of today.
//
// Logging a dose (tapping a due-today row) NEVER writes to food_entry by
// itself, no matter what kcal/protein_g the supplement carries — see
// src/lib/supplements/supplementActions.ts's header for why. A supplement
// with macros gets a separate "Add to food" action, confirmed first.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type } from '../lib/theme';
import { Button, ScreenHeader, SectionHeader } from '../components/ui';
import { getDatabase } from '../lib/db';
import { useToday } from '../lib/useToday';
import { useSingleFlight } from '../lib/useSingleFlight';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { formatGrams, formatKcal } from '../lib/format';
import * as supplementRepo from '../db/repositories/supplementRepo';
import type { SupplementRow } from '../db/types';
import { buildDueTodayList, type DueTodayItem } from '../lib/supplements/dueToday';
import { parseSchedule, describeSchedule } from '../lib/supplements/schedule';
import { toggleDose, logDoseAndFood, reactivateSupplement, archiveSupplement } from '../lib/supplements/supplementActions';

type Nav = NativeStackNavigationProp<RootStackParamList>;

function hasMacros(s: SupplementRow): boolean {
  return s.kcal > 0 || s.protein_g > 0;
}

export function SupplementsScreen() {
  const navigation = useNavigation<Nav>();
  const today = useToday();
  const once = useSingleFlight();

  const [dueToday, setDueToday] = useState<DueTodayItem[]>([]);
  const [allSupplements, setAllSupplements] = useState<SupplementRow[]>([]);
  const [inFood, setInFood] = useState<Set<string>>(new Set());
  const [loaded, setLoaded] = useState(false);

  const reload = useCallback(async () => {
    await runAction('load your supplements', async () => {
      const db = await getDatabase();
      const [supplements, logs, inFoodLog] = await Promise.all([
        supplementRepo.listAll(db),
        supplementRepo.getLogsForDate(db, today),
        supplementRepo.getIdsInFoodLog(db, today),
      ]);
      setAllSupplements(supplements);
      setDueToday(buildDueTodayList(supplements, logs, today));
      setInFood(inFoodLog);
      setLoaded(true);
    });
  }, [today]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  const write = (supplement: SupplementRow, what: string, action: () => Promise<void>) =>
    once(supplement.id, async () => {
      await runAction(what, async () => {
        await action();
        await reload();
      });
    });

  const handleToggle = (supplement: SupplementRow) =>
    write(supplement, 'save that', async () => {
      const { logged } = await toggleDose(await getDatabase(), supplement.id, today);
      if (!logged && inFood.has(supplement.id)) showToast('It’s still in your food log. Remove it there if you didn’t have it.');
    });

  const handleLogAsFood = (supplement: SupplementRow) => {
    Alert.alert(
      'Add to your food log?',
      `${supplement.name}: ${formatKcal(supplement.kcal)}, ${formatGrams(supplement.protein_g)} protein. It will count in today’s food.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Add to food',
          onPress: () =>
            void write(supplement, 'add that to your food log', async () => {
              await logDoseAndFood(await getDatabase(), supplement, today);
              showToast('Added to your food log');
            }),
        },
      ]
    );
  };

  const handleToggleActive = (supplement: SupplementRow) =>
    write(supplement, 'change that supplement', async () => {
      const db = await getDatabase();
      if (supplement.is_active !== 1) {
        await reactivateSupplement(db, supplement.id);
        return;
      }
      await archiveSupplement(db, supplement.id);
      showToast(`${supplement.name} archived`, {
        actionLabel: 'Undo',
        onAction: () => write(supplement, 'bring that back', async () => reactivateSupplement(db, supplement.id)),
      });
    });

  return (
    <View style={styles.screen}>
      <FlatList
        data={allSupplements}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <>
            <ScreenHeader
              title="Supplements"
              info="supplements"
              style={styles.header}
              right={<Button label="Add" size="sm" onPress={() => navigation.navigate('SupplementForm')} accessibilityHint="Opens the supplement form" />}
            />

            <SectionHeader title="Due today" />
            {dueToday.length === 0 ? (
              <Text style={styles.emptyText}>Nothing scheduled today.</Text>
            ) : (
              dueToday.map((item) => (
                <DueRow
                  key={item.supplement.id}
                  item={item}
                  inFood={inFood.has(item.supplement.id)}
                  onToggle={() => void handleToggle(item.supplement)}
                  onLogAsFood={hasMacros(item.supplement) ? () => handleLogAsFood(item.supplement) : undefined}
                />
              ))
            )}

            <SectionHeader title="All supplements" />
          </>
        }
        renderItem={({ item }) => (
          <ManageRow
            supplement={item}
            // "As needed" is never on today's list until it's been taken, so this is how to take it.
            onTake={
              item.is_active === 1 && parseSchedule(item.schedule).type === 'as_needed' && !dueToday.some((d) => d.supplement.id === item.id)
                ? () => void handleToggle(item)
                : undefined
            }
            onPress={() => navigation.navigate('SupplementForm', { id: item.id })}
            onToggleActive={() => void handleToggleActive(item)}
          />
        )}
        ListEmptyComponent={loaded ? <Text style={styles.emptyText}>No supplements yet. Tap Add to start.</Text> : null}
      />
    </View>
  );
}

function DueRow({
  item,
  inFood,
  onToggle,
  onLogAsFood,
}: {
  item: DueTodayItem;
  inFood: boolean;
  onToggle: () => void;
  onLogAsFood?: () => void;
}) {
  const { supplement, logged } = item;
  const spec = parseSchedule(supplement.schedule);
  return (
    <View style={styles.dueRow}>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [styles.dueRowMain, pressed && styles.rowPressed]}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: logged }}
        accessibilityLabel={`${supplement.name}, ${logged ? 'taken' : 'not ticked'} today`}
      >
        <View style={[styles.checkbox, logged && styles.checkboxChecked]}>
          {logged && <Ionicons name="checkmark" size={16} color={colors.onAccent} />}
        </View>
        <View style={styles.dueRowText}>
          <Text style={styles.dueRowName}>{supplement.name}</Text>
          <Text style={styles.dueRowMeta}>
            {supplement.dose}
            {supplement.unit ? ` ${supplement.unit}` : ''} · {describeSchedule(spec)}
          </Text>
        </View>
      </Pressable>
      {onLogAsFood &&
        (inFood ? (
          <Text style={styles.inFoodText}>In food log</Text>
        ) : (
          <Button label="Add to food" variant="ghost" size="sm" onPress={onLogAsFood} style={styles.logFoodButton} />
        ))}
    </View>
  );
}

function ManageRow({
  supplement,
  onTake,
  onPress,
  onToggleActive,
}: {
  supplement: SupplementRow;
  onTake?: () => void;
  onPress: () => void;
  onToggleActive: () => void;
}) {
  const spec = parseSchedule(supplement.schedule);
  const archived = supplement.is_active !== 1;
  return (
    <View style={styles.manageRow}>
      <Pressable onPress={onPress} style={({ pressed }) => [styles.manageRowMain, pressed && styles.rowPressed]} accessibilityRole="button">
        <Text style={[styles.dueRowName, archived && styles.archivedText]}>{supplement.name}</Text>
        <Text style={styles.dueRowMeta}>
          {supplement.dose}
          {supplement.unit ? ` ${supplement.unit}` : ''} · {describeSchedule(spec)}
          {archived ? ' · Archived' : ''}
        </Text>
      </Pressable>
      {onTake && <Button label="Take today" variant="ghost" size="sm" onPress={onTake} style={styles.archiveButton} />}
      <Button label={archived ? 'Reactivate' : 'Archive'} variant="ghost" size="sm" onPress={onToggleActive} style={styles.archiveButton} />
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
  },
  emptyText: {
    ...type.caption,
    color: colors.textTertiary,
  },
  dueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  dueRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    paddingVertical: spacing.cozy,
    paddingHorizontal: spacing.md,
    minHeight: 56,
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    marginRight: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  dueRowText: {
    flex: 1,
  },
  dueRowName: {
    ...type.body,
    color: colors.text,
  },
  dueRowMeta: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
    marginTop: 2,
  },
  inFoodText: {
    ...type.caption,
    color: colors.textSecondary,
    marginLeft: spacing.sm,
  },
  logFoodButton: {
    marginLeft: spacing.xs,
  },
  manageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  manageRowMain: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    paddingVertical: spacing.cozy,
    paddingHorizontal: spacing.md,
    minHeight: 56,
    justifyContent: 'center',
  },
  archivedText: {
    color: colors.textTertiary,
  },
  archiveButton: {
    marginLeft: spacing.xs,
  },
});
