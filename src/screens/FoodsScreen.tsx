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
  const [foods, setFoods] = useState<SavedFoodRow[]>([]);
  const [pots, setPots] = useState<PotRow[]>([]);
  const [meals, setMeals] = useState<TemplateSummary[]>([]);
  // The id is kept beside the entries because ConfirmSheet cannot bump
  // `use_count` on the originating saved food / meal itself.
  const [confirmMeal, setConfirmMeal] = useState<{ id: string; entries: PendingEntry[] } | null>(null);
  const [confirmFood, setConfirmFood] = useState<{ id: string; entry: PendingEntry } | null>(null);
  const [date, setDate] = useState<string>(() => resolveCaptureDate(route.params?.date));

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

  useFocusEffect(
    useCallback(() => {
      // Re-run with whatever query/filter is current. Read from the closure
      // rather than listed as dependencies: refreshing on every focus with
      // slightly stale values is cheap and local-only.
      void loadFoods(query);
      void loadPots(potFilter);
      void loadMeals();
    }, [loadFoods, loadPots, loadMeals])
  );

  const handleQueryChange = (text: string) => {
    setQuery(text);
    void loadFoods(text);
  };

  const handlePotFilterChange = (filter: PotFilter) => {
    setPotFilter(filter);
    void loadPots(filter);
  };

  const handleFoodTap = useCallback(async (food: SavedFoodRow) => {
    const db = await getDatabase();
    setConfirmFood({ id: food.id, entry: await loadPendingEntryFromSavedFood(db, food) });
  }, []);

  const handleMealTap = useCallback(async (summary: TemplateSummary) => {
    const db = await getDatabase();
    const entries = await pendingEntriesFromTemplate(db, summary.template.id);
    setConfirmMeal({ id: summary.template.id, entries });
  }, []);

  const handleConfirmMealLogged = useCallback(async () => {
    if (!confirmMeal) return;
    const db = await getDatabase();
    await recordTemplateUse(db, confirmMeal.id);
    setConfirmMeal(null);
    void loadMeals();
  }, [confirmMeal, loadMeals]);

  const handleConfirmFoodLogged = useCallback(async () => {
    if (!confirmFood) return;
    const db = await getDatabase();
    // ConfirmSheet has already written the food_entry by the time onConfirm
    // fires; this only does the part it can't — the use_count bump.
    await recordSavedFoodUse(db, confirmFood.id);
    setConfirmFood(null);
    void loadFoods(query);
  }, [confirmFood, loadFoods, query]);

  const filteredMeals = meals.filter((m) => m.template.name.toLowerCase().includes(query.trim().toLowerCase()));

  const searchField = (placeholder: string) => (
    <TextInput
      style={styles.searchInput}
      value={query}
      onChangeText={handleQueryChange}
      placeholder={placeholder}
      placeholderTextColor={colors.textTertiary}
      returnKeyType="search"
      accessibilityLabel={placeholder}
    />
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader title="Foods & pots" />

      {/* Owns the date for ALL tabs — one answer to "which day is this going onto". */}
      <View style={styles.dateHeaderWrap}>
        <DateHeader date={date} onChangeDate={(next) => setDate(clampToToday(next))} />
      </View>

      <View style={styles.pillRow}>
        <Pill label="Saved foods" selected={tab === 'foods'} onPress={() => setTab('foods')} />
        <Pill label="Meals" selected={tab === 'meals'} onPress={() => setTab('meals')} />
        <Pill label="Pots" selected={tab === 'pots'} onPress={() => setTab('pots')} />
      </View>

      {tab === 'meals' ? (
        <>
          {searchField('Search your meals…')}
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
              <Text style={styles.emptyText}>
                No saved meals yet — expand a meal on Today and tap Save as meal, or tap the bookmark on it.
              </Text>
            }
            keyboardShouldPersistTaps="handled"
          />
        </>
      ) : tab === 'foods' ? (
        <>
          {searchField('Search your foods…')}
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
              <Text style={styles.emptyText}>
                No saved foods yet — tap the bookmark on a logged food on Today, or tick Save when you log one.
              </Text>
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
            <Pill label="Active" selected={potFilter === 'active'} onPress={() => handlePotFilterChange('active')} />
            <Pill label="Finished" selected={potFilter === 'finished'} onPress={() => handlePotFilterChange('finished')} />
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
              <Text style={styles.emptyText}>
                {potFilter === 'active'
                  ? 'No active pots — cook a batch and log it here.'
                  : "No finished pots yet — pots you've finished show up here, ready to reopen or cook again."}
              </Text>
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
      subtitle={`${Math.round(food.kcal_per_100g)} kcal/100g · used ${food.use_count}×`}
      value={`${Math.round(food.default_grams)}g`}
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
      value={`${Math.round(totals.kcal)} kcal`}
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
        subtitle={pot.kcal_per_g !== null ? `${pot.kcal_per_g.toFixed(2)} kcal/g` : 'Not yet weighed'}
        value={finished ? 'Finished' : pot.remaining_g !== null ? remaining.label : undefined}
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
