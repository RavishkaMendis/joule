// ═══════════════════════════════════════════════════════════════════════
// FoodsScreen — PRD §9.4: saved foods (frequency-ranked via
// foodRepo.searchSavedFood), saved meals, and pots (Active / Finished).
//
// Tapping a saved food or meal opens the ONE shared `ConfirmSheet` so grams
// can be adjusted before saving; `default_grams` is only a captured guess.
// A saved food is loaded through `loadPendingEntryFromSavedFood` (async) so
// its stored micronutrients reach the sheet.
//
// WHICH DAY? This screen owns a `DateHeader`, initialised from the day the
// FAB was opened on (`route.params.date`) and defaulting to today. It governs
// all three tabs: a saved food logs against it and a pot carries it into
// PotLogServing. Every hop runs through `clampToToday`/`resolveCaptureDate`
// so a future-dated row can never reach `food_entry` and corrupt the
// engine's daily axis.
//
// Pots: an archived pot is a recipe, not trash — the Finished filter makes
// it reachable, and reopening / cooking again happens in PotLogServing.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { useSelectedDay } from '../lib/useToday';
import { useSingleFlight } from '../lib/useSingleFlight';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { relativeDayLabel } from '../lib/localDate';
import { formatGrams, formatKcal, formatNumber } from '../lib/format';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as foodRepo from '../db/repositories/foodRepo';
import * as potRepo from '../db/repositories/potRepo';
import type { SavedFoodRow, PotRow } from '../db/types';
import {
  listTemplateSummaries,
  pendingEntriesFromTemplate,
  recordTemplateUse,
  type TemplateSummary,
} from '../lib/mealTemplateActions';
import { potRemainingStatus } from '../lib/potActions';
import { loadPendingEntryFromSavedFood, recordSavedFoodUse } from '../lib/foodEntryActions';
import { clampToToday, resolveCaptureDate } from '../lib/dateNav';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { DateHeader } from '../components/DateHeader';
import { Button, Card, ListRow, Pill, ScreenHeader } from '../components/ui';
import type { PendingEntry } from '../lib/pendingEntry';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Route = RouteProp<RootStackParamList, 'Foods'>;
type Tab = 'foods' | 'meals' | 'pots';
type PotFilter = 'active' | 'finished';

export function FoodsScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  // `route.params.tab` lets the + menu's "Saved meals" row open straight on Meals.
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? 'foods');
  const [potFilter, setPotFilter] = useState<PotFilter>('active');
  const [query, setQuery] = useState('');
  // null = still loading, so "nothing saved yet" never flashes first.
  const [foods, setFoods] = useState<SavedFoodRow[] | null>(null);
  const [pots, setPots] = useState<PotRow[] | null>(null);
  const [meals, setMeals] = useState<TemplateSummary[] | null>(null);
  const singleFlight = useSingleFlight();
  // The id is kept beside the entries because ConfirmSheet cannot bump
  // `use_count` on the originating saved food / meal itself.
  const [confirmMeal, setConfirmMeal] = useState<{ id: string; entries: PendingEntry[] } | null>(null);
  const [confirmFood, setConfirmFood] = useState<{ id: string; entry: PendingEntry } | null>(null);
  const { date, setDate } = useSelectedDay(resolveCaptureDate(route.params?.date));

  const loadFoods = useCallback(async (q: string) => {
    const db = await getDatabase();
    setFoods(await foodRepo.searchSavedFood(db, q.trim()));
  }, []);

  const loadMeals = useCallback(async () => {
    const db = await getDatabase();
    setMeals(await listTemplateSummaries(db));
  }, []);

  const loadPots = useCallback(async (filter: PotFilter) => {
    const db = await getDatabase();
    setPots(filter === 'active' ? await potRepo.getActivePots(db) : await potRepo.getArchivedPots(db));
  }, []);

  // Reloads on focus and whenever the search or pot filter changes, always with
  // what is on screen now.
  useFocusEffect(
    useCallback(() => {
      void runAction('load your saved foods', () => loadFoods(query));
    }, [loadFoods, query])
  );
  useFocusEffect(
    useCallback(() => {
      void runAction('load your pots', () => loadPots(potFilter));
    }, [loadPots, potFilter])
  );
  useFocusEffect(
    useCallback(() => {
      void runAction('load your saved meals', loadMeals);
    }, [loadMeals])
  );

  const handleFoodTap = useCallback(
    (food: SavedFoodRow) =>
      singleFlight('open', () =>
        runAction('open this food', async () => {
          const entry = await loadPendingEntryFromSavedFood(await getDatabase(), food);
          setConfirmFood({ id: food.id, entry });
        })
      ),
    [singleFlight]
  );

  const handleMealTap = useCallback(
    (summary: TemplateSummary) =>
      singleFlight('open', () =>
        runAction('open this meal', async () => {
          const entries = await pendingEntriesFromTemplate(await getDatabase(), summary.template.id);
          setConfirmMeal({ id: summary.template.id, entries });
        })
      ),
    [singleFlight]
  );

  // ConfirmSheet has already written the entries by the time this runs; this
  // only bumps the use count. Failing that is not worth alarming anyone.
  const loggedToast = () => showToast(`Logged to ${relativeDayLabel(date)}`);

  const handleConfirmMealLogged = async () => {
    if (!confirmMeal) return;
    setConfirmMeal(null);
    loggedToast();
    await runAction('update your saved meals', async () => {
      await recordTemplateUse(await getDatabase(), confirmMeal.id);
      await loadMeals();
    });
  };

  const handleConfirmFoodLogged = async () => {
    if (!confirmFood) return;
    setConfirmFood(null);
    loggedToast();
    await runAction('update your saved foods', async () => {
      await recordSavedFoodUse(await getDatabase(), confirmFood.id);
      await loadFoods(query);
    });
  };

  const filteredMeals = (meals ?? []).filter((m) => m.template.name.toLowerCase().includes(query.trim().toLowerCase()));

  const searchField = (placeholder: string) => (
    <TextInput
      style={styles.searchInput}
      value={query}
      onChangeText={setQuery}
      placeholder={placeholder}
      placeholderTextColor={colors.textTertiary}
      returnKeyType="search"
      accessibilityLabel={placeholder}
    />
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Saved" />

      {/* Owns the date for ALL tabs — one answer to "which day is this going onto". */}
      <View style={styles.dateHeaderWrap}>
        <DateHeader date={date} onChangeDate={(next) => setDate(clampToToday(next))} />
      </View>

      <View style={styles.pillRow}>
        <Pill label="Saved foods" selected={tab === 'foods'} onPress={() => setTab('foods')} />
        <Pill label="Saved meals" selected={tab === 'meals'} onPress={() => setTab('meals')} />
        <Pill label="Pots" selected={tab === 'pots'} onPress={() => setTab('pots')} />
      </View>

      {tab === 'meals' ? (
        <>
          {searchField('Search saved meals')}
          <FlatList
            data={filteredMeals}
            keyExtractor={(item) => item.template.id}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => (
              <SavedMealRowItem
                summary={item}
                onTap={() => void handleMealTap(item)}
                onEdit={() => navigation.navigate('MealTemplateEdit', { templateId: item.template.id })}
              />
            )}
            ListEmptyComponent={
              meals === null ? null : (
                <Text style={styles.emptyText}>
                  {query.trim()
                    ? 'No saved meals match.'
                    : 'No saved meals yet. On Today, tap the bookmark on a meal to save it.'}
                </Text>
              )
            }
            keyboardShouldPersistTaps="handled"
          />
        </>
      ) : tab === 'foods' ? (
        <>
          {searchField('Search saved foods')}
          <FlatList
            data={foods}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => (
              <SavedFoodRowItem
                food={item}
                onTap={() => void handleFoodTap(item)}
                onEdit={() => navigation.navigate('SavedFoodEdit', { savedFoodId: item.id })}
              />
            )}
            ListEmptyComponent={
              foods === null ? null : (
                <Text style={styles.emptyText}>
                  {query.trim()
                    ? 'No saved foods match.'
                    : 'No saved foods yet. On Today, tap the bookmark on a food, or turn on “Save for next time” when you log one.'}
                </Text>
              )
            }
            // The search field keeps focus while the list is tapped; without
            // "handled" the first tap on a row would only dismiss the keyboard.
            keyboardShouldPersistTaps="handled"
          />
        </>
      ) : (
        <>
          {/* Same doors PotQuickAccessScreen offers, so the choice does not depend on how the user arrived. */}
          <View style={styles.potActionsRow}>
            <Button
              label="Quick pot"
              variant="secondary"
              size="sm"
              style={styles.potAction}
              onPress={() => navigation.navigate('PotCreate', { quick: true })}
              accessibilityHint="Photograph the finished pot"
            />
            <Button
              label="New pot"
              variant="secondary"
              size="sm"
              style={styles.potAction}
              onPress={() => navigation.navigate('PotCreate')}
              accessibilityHint="Log every ingredient in detail"
            />
            <Button
              label="Import"
              variant="secondary"
              size="sm"
              style={styles.potAction}
              onPress={() => navigation.navigate('PotImport', { date })}
              accessibilityHint="Import a pot shared from another phone"
            />
          </View>
          <View style={styles.pillRow}>
            <Pill label="Active" selected={potFilter === 'active'} onPress={() => setPotFilter('active')} />
            <Pill label="Finished" selected={potFilter === 'finished'} onPress={() => setPotFilter('finished')} />
          </View>
          <FlatList
            data={pots}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => (
              <PotRowItem
                pot={item}
                finished={potFilter === 'finished'}
                onTap={() => navigation.navigate('PotLogServing', { potId: item.id, date })}
              />
            )}
            ListEmptyComponent={
              pots === null ? null : (
                <Text style={styles.emptyText}>
                  {potFilter === 'active'
                    ? 'No active pots. Cook a batch and add it with “New pot”.'
                    : 'No finished pots yet. Pots you finish show up here to reopen or cook again.'}
                </Text>
              )
            }
          />
        </>
      )}

      {/* ConfirmSheet is its own full-screen Modal, rendered as a sibling so it does not disturb list scroll. */}
      {confirmMeal && (
        <ConfirmSheet
          entries={confirmMeal.entries}
          date={date}
          onConfirm={handleConfirmMealLogged}
          onCancel={() => setConfirmMeal(null)}
          fallbackAction={undefined}
        />
      )}
      {confirmFood && (
        <ConfirmSheet
          entries={[confirmFood.entry]}
          date={date}
          onConfirm={handleConfirmFoodLogged}
          onCancel={() => setConfirmFood(null)}
          fallbackAction={undefined}
        />
      )}
    </View>
  );
}

/** A tappable row (log) with a quiet Edit action beside it. */
function LogRow({
  title,
  subtitle,
  value,
  accessibilityLabel,
  onTap,
  onEdit,
}: {
  title: string;
  subtitle: string;
  value: string;
  accessibilityLabel: string;
  onTap: () => void;
  onEdit: () => void;
}) {
  return (
    <Card padded={false} style={styles.itemCard}>
      <View style={styles.itemRow}>
        <ListRow
          title={title}
          subtitle={subtitle}
          value={value}
          chevron={false}
          onPress={onTap}
          accessibilityHint={accessibilityLabel}
          style={styles.itemMain}
        />
        <Button label="Edit" variant="ghost" size="sm" onPress={onEdit} accessibilityHint={`Edit ${title}`} />
      </View>
    </Card>
  );
}

function SavedFoodRowItem({ food, onTap, onEdit }: { food: SavedFoodRow; onTap: () => void; onEdit: () => void }) {
  return (
    <LogRow
      title={food.name}
      subtitle={`${formatNumber(food.kcal_per_100g)} kcal per 100 g · used ${food.use_count}×`}
      value={formatGrams(food.default_grams)}
      accessibilityLabel={`Log ${food.name}, ${Math.round(food.default_grams)} grams`}
      onTap={onTap}
      onEdit={onEdit}
    />
  );
}

function SavedMealRowItem({ summary, onTap, onEdit }: { summary: TemplateSummary; onTap: () => void; onEdit: () => void }) {
  const { template, itemCount, totals } = summary;
  return (
    <LogRow
      title={template.name}
      subtitle={`${itemCount} ${itemCount === 1 ? 'item' : 'items'} · used ${template.use_count}×`}
      value={formatKcal(totals.kcal)}
      accessibilityLabel={`Log ${template.name}, ${itemCount} items`}
      onTap={onTap}
      onEdit={onEdit}
    />
  );
}

function PotRowItem({ pot, finished, onTap }: { pot: PotRow; finished: boolean; onTap: () => void }) {
  // A pot can exist with no cooked weight yet — never show a fabricated 0.00
  // kcal/g. Remaining grams go through potRemainingStatus so "0g left" never
  // appears as a bare, precise-looking fact; a finished pot says "Finished".
  const remaining = potRemainingStatus(pot);
  return (
    <Card padded={false} style={styles.itemCard}>
      <ListRow
        title={pot.name}
        subtitle={pot.kcal_per_g !== null ? `${pot.kcal_per_g.toFixed(2)} kcal/g` : undefined}
        value={finished ? 'Finished' : remaining.label}
        onPress={onTap}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  dateHeaderWrap: { marginBottom: spacing.sm },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: spacing.gutter,
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  searchInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    marginHorizontal: spacing.gutter,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    marginBottom: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  potActionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginHorizontal: spacing.gutter,
    marginBottom: spacing.md,
  },
  potAction: { flex: 1, paddingHorizontal: spacing.xs },
  listContent: { paddingHorizontal: spacing.gutter, paddingBottom: 96 },
  emptyText: { ...type.body, color: colors.textSecondary, marginTop: spacing.md },
  itemCard: { marginBottom: spacing.sm },
  itemRow: { flexDirection: 'row', alignItems: 'center', paddingRight: spacing.xs },
  itemMain: { flex: 1 },
});
