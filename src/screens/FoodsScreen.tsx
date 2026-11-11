// ═══════════════════════════════════════════════════════════════════════
// FoodsScreen — PRD §9.4: "Two tabs. Saved foods (searchable,
// frequency-ranked). Active pots (name, kcal/g, remaining grams, tap to
// log a serving)."
//
// Saved-food search/ranking is entirely foodRepo.searchSavedFood (already
// orders by use_count DESC, last_used DESC — frequency-ranked per the
// PRD). Pot serving/decrement logic is entirely potRepo (task brief:
// "wire it up; do not reimplement") via src/lib/potActions.ts.
//
// REWORK ("the pots going to zero thing" — see potRepo.ts's own header for
// the full reasoning): the Pots tab is now filterable Active/Finished
// rather than a single always-active list — an archived pot used to be
// unreachable from any screen, which is the discoverability half of the
// bug. Reopening a finished pot or duplicating it for "cook this again"
// both happen from PotLogServingScreen, which every row here (in either
// filter) navigates to.
//
// SAVED-FOOD ROW TAP (task brief: "how to add saved food to my current
// day?" — the answer used to be "you can't"): a saved-food row is now
// tappable, matching the Pots tab's own row-interaction pattern in this
// same screen (Pressable row -> confirmation surface) rather than
// inventing a different one. It opens the ONE shared `ConfirmSheet` (PRD
// §7) via `pendingEntryFromSavedFood` so grams can be adjusted before
// saving — `default_grams` is only a captured guess from whenever the
// food was first logged — rather than committing to it blindly the way
// FoodEntryScreen's `logQuickAdd` one-tap path deliberately still does.
//
// WHAT DATE DOES IT LOG AGAINST? This screen has its own `DateHeader`
// (below). It defaults to today when opened cold (no param), but since the
// backfill fix's second report the FAB passes the day the user was browsing
// on Today, and that becomes the INITIAL value here — see the date-state
// doc below. It used to hardcode `todayLocalISO()`, reasoning that Foods is a bottom TAB with no `date` param and no
// cross-screen "day the app is showing" to read — which was true, but
// answered the wrong question. The owner's actual report was: "I forgot
// to log a meal yesterday and I can't log a saved meal for yesterday. Can
// you add a date option to the saved meals?" Foods is precisely where a
// forgotten meal gets added, so it should ask which day rather than assume
// today. One control governs both tabs — a saved food logs against it, and
// a pot carries it into PotLogServing — and it defaults to today so the
// ordinary "open Foods, tap a food" flow is unchanged.
//
// BACKFILL IS NOT A FIXTURE OF THIS SCREEN: the date is threaded onward
// (`PotLogServing`'s `date` param -> dateNav.resolveCaptureDate -> the
// food_entry row) rather than re-derived downstream, and every hop runs
// through `clampToToday`/`resolveCaptureDate`, the choke points that make
// a future-dated row impossible (see dateNav.ts's header for why a
// future-dated intake row would corrupt the engine's daily axis).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type, minTouchTarget } from '../lib/theme';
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
import { pendingEntryFromSavedFood, recordSavedFoodUse } from '../lib/foodEntryActions';
import { clampToToday, resolveCaptureDate } from '../lib/dateNav';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { DateHeader } from '../components/DateHeader';
import type { PendingEntry } from '../lib/pendingEntry';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Route = RouteProp<RootStackParamList, 'Foods'>;
type Tab = 'foods' | 'meals' | 'pots';
/**
 * Task brief #3 ("an archived pot is a recipe... reachable and
 * reopenable"): pots was previously a single always-active list with no
 * way to see a finished batch at all. This is the "section in Foods" half
 * of the fix — the other half (reopen / cook again) lives in
 * PotLogServingScreen, which this screen navigates every row to either
 * way.
 */
type PotFilter = 'active' | 'finished';

export function FoodsScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  // No `useSafeAreaInsets` here any more: this screen is a pushed stack
  // route since 2026-09-26 (see navigation.ts's Foods doc), so the stack
  // header already owns the top inset.
  // `route.params.tab` lets the + menu's "Saved meals" row open straight on Meals.
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? 'foods');
  const [potFilter, setPotFilter] = useState<PotFilter>('active');
  const [query, setQuery] = useState('');
  const [foods, setFoods] = useState<SavedFoodRow[]>([]);
  const [pots, setPots] = useState<PotRow[]>([]);
  // Saved meals (meal_template) — logged from here exactly like a saved food:
  // tap -> ConfirmSheet on this screen's date. `confirmMeal` keeps the id for
  // the use_count bump ConfirmSheet cannot do.
  const [meals, setMeals] = useState<TemplateSummary[]>([]);
  const [confirmMeal, setConfirmMeal] = useState<{ id: string; entries: PendingEntry[] } | null>(null);
  // The saved food currently open in the confirmation sheet, or null when
  // it's closed. Kept as the whole row (not just a built PendingEntry) so
  // the confirm handler below can still reach `.id` for the use_count
  // bump — see this file's header for why that bump can't happen inside
  // ConfirmSheet itself.
  const [confirmFood, setConfirmFood] = useState<SavedFoodRow | null>(null);

  /**
   * Which day a tap from this screen logs against (backfill fix — the
   * owner's own report: "I forgot to log a meal yesterday and I can't log
   * a saved meal for yesterday. Can you add a date option to the saved
   * meals?").
   *
   * This used to be hardcoded to `todayLocalISO()` with a long comment
   * explaining that no cross-screen "day the app is showing" existed to
   * read. That reasoning was sound but the conclusion was wrong: the fix
   * isn't to borrow Today's day, it's for this screen to have its own —
   * Foods is where the user goes to add a thing they forgot, so it should
   * ask which day rather than assume. `DateHeader` is reused verbatim
   * (same arrows, same calendar grid, same future days visibly disabled),
   * so there is one date-switching control in the app, not two.
   *
   * Initial value (backfill fix, second report — "I cannot still add pots
   * and saved meals to the day before"): Today's FAB now passes the day the
   * user was BROWSING, and that becomes the starting point here — so the
   * user who scrolled to yesterday on Today and tapped "Saved" lands on
   * Foods already looking at yesterday, instead of at a screen silently
   * reset to today that made them find and re-pick the date (which is what
   * "can't log for yesterday" felt like in practice). It is an initial
   * value, not a pin: the DateHeader below is unchanged and remains the
   * in-screen control, so opening Foods cold (no param) still defaults to
   * today exactly as before. Resolved through `resolveCaptureDate`, which
   * also runs every write through `clampToToday` (via DateHeader's own
   * steps and `resolveCaptureDate` downstream) so a future date can never
   * reach `food_entry` and corrupt the engine's daily axis.
   */
  const [date, setDate] = useState<string>(() => resolveCaptureDate(route.params?.date));

  const loadFoods = useCallback(async (q: string) => {
    const db = await getDatabase();
    const rows = await foodRepo.searchSavedFood(db, q.trim());
    setFoods(rows);
  }, []);

  const loadMeals = useCallback(async () => {
    const db = await getDatabase();
    setMeals(await listTemplateSummaries(db));
  }, []);

  const loadPots = useCallback(async (filter: PotFilter) => {
    const db = await getDatabase();
    const rows = filter === 'active' ? await potRepo.getActivePots(db) : await potRepo.getArchivedPots(db);
    setPots(rows);
  }, []);

  useFocusEffect(
    useCallback(() => {
      // Re-run with whatever query/filter is currently active. Deliberately
      // reads them from the enclosing closure rather than listing as
      // dependencies: re-running on every focus with stale values is fine
      // (cheap, local-only), and handleQueryChange/setPotFilter already
      // re-run independently of this focus effect.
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

  // Opens the shared ConfirmSheet for a tapped saved-food row (task brief:
  // "make a saved-food row tappable"). Building the PendingEntry happens
  // in the render below (pendingEntryFromSavedFood is pure/cheap) so it
  // always reflects the row currently in `confirmFood`.
  const handleFoodTap = useCallback((food: SavedFoodRow) => {
    setConfirmFood(food);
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
    // ConfirmSheet has already written the food_entry itself by the time
    // onConfirm fires (see its own header doc) — this only does the part
    // it can't: bumping the ORIGINATING saved_food row's use_count, since
    // ConfirmSheet has no notion that this PendingEntry came from one.
    await recordSavedFoodUse(db, confirmFood.id);
    setConfirmFood(null);
    // Refresh so "used Nx" and frequency ranking reflect the new count.
    void loadFoods(query);
  }, [confirmFood, loadFoods, query]);

  return (
    // ⚠️ `insets.top` is deliberately NOT added here any more. This screen
    // was a bottom tab with no navigation header, so it had to clear the
    // status bar itself; it is now a pushed stack route with a real header
    // ("Saved"), and adding the inset on top of that header would push the
    // content down by a second status bar's worth of dead space.
    <View style={[styles.screen, { paddingTop: spacing.md }]}>
      <Text style={styles.header}>Foods &amp; Pots</Text>

      {/* Owns BOTH tabs' date: a saved food tapped on the Foods tab logs
          against it, and a pot tapped on the Pots tab carries it into
          PotLogServing — one control, one answer to "which day is this
          going onto", never two. Sits above the tab row because it's a
          property of the screen, not of either list. */}
      <View style={styles.dateHeaderWrap}>
        <DateHeader date={date} onChangeDate={(next) => setDate(clampToToday(next))} />
      </View>

      <View style={styles.tabRow}>
        <TabButton label="Saved foods" active={tab === 'foods'} onPress={() => setTab('foods')} />
        <TabButton label="Meals" active={tab === 'meals'} onPress={() => setTab('meals')} />
        <TabButton label="Pots" active={tab === 'pots'} onPress={() => setTab('pots')} />
      </View>

      {tab === 'meals' ? (
        <>
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={handleQueryChange}
            placeholder="Search your meals…"
            placeholderTextColor={colors.textTertiary}
          />
          <FlatList
            data={meals.filter((m) => m.template.name.toLowerCase().includes(query.trim().toLowerCase()))}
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
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={handleQueryChange}
            placeholder="Search your foods…"
            placeholderTextColor={colors.textTertiary}
          />
          <FlatList
            data={foods}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => (
              <SavedFoodRowItem
                food={item}
                onTap={() => handleFoodTap(item)}
                onEdit={() => navigation.navigate('SavedFoodEdit', { savedFoodId: item.id })}
              />
            )}
            ListEmptyComponent={<Text style={styles.emptyText}>No saved foods yet — tap the bookmark on a logged food on Today, or tick Save when you log one.</Text>}
            // The search TextInput above keeps focus (and the keyboard up)
            // while this list is scrolled/tapped. Without this prop RN's
            // default ("never") means the FIRST tap on anything in the
            // list only dismisses the keyboard rather than reaching the
            // list — so tapping a saved-food row (now that it opens the
            // confirmation sheet — see this file's header) or a tap that
            // lands on the list while typing would need a second tap to
            // register. "handled" matches the app's other search-above-
            // list screens (see FoodEntryScreen's ScrollView).
            keyboardShouldPersistTaps="handled"
          />
        </>
      ) : (
        <>
          {/* The same two doors PotQuickAccessScreen offers, kept identical
              here so the choice does not depend on which tab the user came
              from. Labels are shortened for the row width; the accessibility
              labels carry the full intent. */}
          <View style={styles.potActionsRow}>
            <Pressable
              style={styles.createPotButton}
              onPress={() => navigation.navigate('PotCreate', { quick: true })}
              accessibilityRole="button"
              accessibilityLabel="Quick pot — photograph the finished pot"
            >
              <Text style={styles.createPotButtonText}>📷 Quick pot</Text>
            </Pressable>
            <Pressable
              style={styles.createPotButton}
              onPress={() => navigation.navigate('PotCreate')}
              accessibilityRole="button"
              accessibilityLabel="New pot — log every ingredient in detail"
            >
              <Text style={styles.createPotButtonText}>+ New pot</Text>
            </Pressable>
            {/* The receiving end of a pot shared from another phone — see
                PotImportScreen / src/lib/potShare.ts. Sits beside the two
                new-pot doors because from here they are the same intent
                ("get a pot onto this device"), just a different source. */}
            <Pressable
              style={styles.createPotButton}
              onPress={() => navigation.navigate('PotImport', { date })}
              accessibilityRole="button"
              accessibilityLabel="Import a pot shared from another phone"
            >
              <Text style={styles.createPotButtonText}>Import</Text>
            </Pressable>
          </View>
          {/* Task brief #3: past (finished) pots are a recipe, not trash —
              this is the "reachable" half of the fix. Reopening or
              duplicating a finished pot both happen from the same
              PotLogServing screen every row here already navigates to. */}
          <View style={styles.potFilterRow}>
            <TabButton label="Active" active={potFilter === 'active'} onPress={() => handlePotFilterChange('active')} />
            <TabButton label="Finished" active={potFilter === 'finished'} onPress={() => handlePotFilterChange('finished')} />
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

      {/* The ONE shared confirmation sheet (PRD §7), reused rather than a
          bespoke dialog — see this file's header for the date/grams/
          confidence reasoning. Rendered as a sibling of the tab content
          (ConfirmSheet is its own full-screen Modal) so mounting/
          unmounting it doesn't disturb the list's scroll position. */}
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
          entries={[pendingEntryFromSavedFood(confirmFood)]}
          date={date}
          onConfirm={handleConfirmFoodLogged}
          onCancel={() => setConfirmFood(null)}
          fallbackAction={undefined}
        />
      )}
    </View>
  );
}

/**
 * ⚠️ Deliberately NOT `SegmentedControl`, despite being the control that
 * component's own header names as its second original — so a later
 * "consistency" pass does not swap it and quietly restyle this screen.
 *
 * The two are not the same control after all, in two ways that matter here:
 * this pill fills `surfaceAlt` only when ACTIVE (an inactive tab is an
 * outline), while `SegmentedControl` is `surfaceAlt` at rest and marks
 * selection with the accent border alone; and this is `type.body` (16px)
 * where that one is `type.caption` (13px). Adopting it would shrink the
 * labels and grey every unselected tab — a real change to a browse surface
 * the owner tuned for the 10-second test, and one nobody asked for. The
 * reading-surface pass scoped itself to Today, Trends, Train and the
 * check-in; this is not one of them.
 *
 * What the two DO share — `radii.pill`, a hairline `colors.border`, the
 * 44dp `minTouchTarget` floor, and selection marked by a border rather
 * than an accent fill — is already identical here. The convergence that
 * mattered has happened; the remaining differences are choices.
 */
function TabButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.tabButton, active && styles.tabButtonActive]} accessibilityRole="button" accessibilityState={{ selected: active }}>
      <Text style={[styles.tabButtonText, active && styles.tabButtonTextActive]}>{label}</Text>
    </Pressable>
  );
}

// Tappable — matches PotRowItem's own row-interaction pattern in this
// same screen (Pressable row, pressed-state highlight) rather than
// inventing a different one for the Foods tab (task brief).
function SavedFoodRowItem({ food, onTap, onEdit }: { food: SavedFoodRow; onTap: () => void; onEdit: () => void }) {
  return (
    <View style={styles.row}>
      <Pressable
        onPress={onTap}
        style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
        accessibilityRole="button"
        accessibilityLabel={`Log ${food.name}, ${Math.round(food.default_grams)} grams`}
      >
        <View style={styles.rowMiddle}>
          <Text style={styles.rowName}>{food.name}</Text>
          <Text style={styles.rowMeta}>
            {Math.round(food.kcal_per_100g)} kcal/100g · used {food.use_count}×
          </Text>
        </View>
        <Text style={styles.rowGrams}>{Math.round(food.default_grams)}g</Text>
      </Pressable>
      <Pressable onPress={onEdit} style={styles.editButton} accessibilityRole="button" accessibilityLabel={`Edit ${food.name}`}>
        <Text style={styles.editButtonText}>Edit</Text>
      </Pressable>
    </View>
  );
}

function SavedMealRowItem({ summary, onTap, onEdit }: { summary: TemplateSummary; onTap: () => void; onEdit: () => void }) {
  const { template, itemCount, totals } = summary;
  return (
    <View style={styles.row}>
      <Pressable
        onPress={onTap}
        style={({ pressed }) => [styles.rowMain, pressed && styles.rowPressed]}
        accessibilityRole="button"
        accessibilityLabel={`Log ${template.name}, ${itemCount} items`}
      >
        <View style={styles.rowMiddle}>
          <Text style={styles.rowName}>{template.name}</Text>
          <Text style={styles.rowMeta}>
            {itemCount} {itemCount === 1 ? 'item' : 'items'} · used {template.use_count}×
          </Text>
        </View>
        <Text style={styles.rowGrams}>{Math.round(totals.kcal)} kcal</Text>
      </Pressable>
      <Pressable onPress={onEdit} style={styles.editButton} accessibilityRole="button" accessibilityLabel={`Edit ${template.name}`}>
        <Text style={styles.editButtonText}>Edit</Text>
      </Pressable>
    </View>
  );
}

function PotRowItem({ pot, finished, onTap }: { pot: PotRow; finished: boolean; onTap: () => void }) {
  // A pot can now exist with no cooked weight yet (task brief #1: created
  // from ingredients alone) — never show a fabricated 0.00 kcal/g, say so
  // honestly instead. Remaining grams go through potRemainingStatus so
  // "0g left" never appears as a bare, precise-looking fact (task brief
  // #3/"the pots going to zero thing") — a FINISHED pot shows that instead
  // of a remaining-grams figure, since finishing is now an explicit action
  // independent of whatever remaining_g happens to be.
  const remaining = potRemainingStatus(pot);
  return (
    <Pressable onPress={onTap} style={({ pressed }) => [styles.row, pressed && styles.rowPressed]} accessibilityRole="button">
      <View style={styles.rowMiddle}>
        <Text style={styles.rowName}>{pot.name}</Text>
        <Text style={styles.rowMeta}>{pot.kcal_per_g !== null ? `${pot.kcal_per_g.toFixed(2)} kcal/g` : 'Not yet weighed'}</Text>
      </View>
      {/* rowMeta above already says "Not yet weighed" when kcal_per_g is
          null (which happens exactly when remaining_g is too) — avoid
          saying it twice in the same row. */}
      <Text style={styles.rowGrams}>{finished ? 'Finished' : pot.remaining_g !== null ? remaining.label : ''}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    ...type.h1,
    color: colors.text,
    paddingHorizontal: spacing.lg,
    // design/canvas.json's rhythm (8 within a group / 24 between blocks /
    // 32 between sections) — a screen title opening onto its first block
    // is the 24 step. This was 16, which is why the title sat closer to
    // the date header than Trends' or Settings' titles sit to their own
    // first block; the three screens are peers and now step alike.
    marginBottom: spacing.lg,
  },
  /**
   * DateHeader carries its own horizontal padding (spacing.lg), matching
   * this screen's gutter — so this wrapper only adds the bottom gap.
   *
   * 8, not 16: the date header and the tab row below it answer the same
   * question ("what am I looking at — which day, which list"), so they are
   * one scope cluster and get the within-a-group step. The cluster as a
   * whole is then separated from the list by the 24 below. Before this the
   * screen stepped 16/16/16/8/8, which is a flat stack with no stated
   * hierarchy — every boundary looked equally important.
   */
  dateHeaderWrap: {
    marginBottom: spacing.sm,
  },
  tabRow: {
    flexDirection: 'row',
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
    // Ends the scope cluster: the list below is a new block.
    marginBottom: spacing.lg,
  },
  tabButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tabButtonActive: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.accent,
  },
  tabButtonText: {
    ...type.body,
    color: colors.textSecondary,
  },
  tabButtonTextActive: {
    color: colors.text,
  },
  searchInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  /** "+ New pot" / "Import pot" — one row, the screen's edge margins applied here rather than on each button so the pair sits on the same gutter every other row uses. */
  potActionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  createPotButton: {
    flex: 1,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  createPotButtonText: {
    ...type.bodyStrong,
    color: colors.accent,
    // Three of these share the row now, so a long label wraps rather than
    // pushing its neighbours around.
    textAlign: 'center',
  },
  potFilterRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingBottom: 96,
  },
  emptyText: {
    ...type.body,
    color: colors.textTertiary,
    marginTop: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: minTouchTarget,
  },
  editButton: {
    minWidth: minTouchTarget,
    minHeight: minTouchTarget,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingLeft: spacing.md,
  },
  editButtonText: {
    ...type.body,
    color: colors.accent,
  },
  rowMiddle: {
    flex: 1,
  },
  rowName: {
    ...type.body,
    color: colors.text,
  },
  rowMeta: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
    marginTop: 2,
  },
  rowGrams: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.text,
  },
});
