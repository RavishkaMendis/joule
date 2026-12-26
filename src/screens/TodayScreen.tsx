// ═══════════════════════════════════════════════════════════════════════
// TodayScreen — PRD §9.1, the app's landing screen.
//
// Layout order:
//   1. Date header (task addition: previous/next + calendar picker)
//   2. At most ONE next action (capture result / check-in / first run)
//   3. Status block (headline kcal, remaining, PCF, daily burn + trend), weight
//   4. At most one meal prompt (dismissible for the day)
//   5. Entry list (selected day's items, tap to edit, swipe to delete)
//   6. FAB (tap for the input-method menu — PRD §9.1 originally also
//      specified "hold for voice"; voice logging has since been removed)
//
// WEIGHT: one row under the status block, for the day being viewed — today's
// weigh-in or "Log weight", one tap to WeightEntry. The owner asked for it,
// it was lost in a redesign, and TodayScreen.test.tsx now pins it. The trend
// and the history list stay on Trends.
//
// NO SAVED-FOOD CHIPS, NO POT ROW (owner report: "Saved foods come up in
// the dashboard as well which takes a lot of screen real-estate. Easy if
// only saved in the saved section and I can choose a date and a meal to
// just add it. Same with pots. If I can do that from that page rather
// than both hanging in the dashboard would be great"). Both used to render
// here as one-tap rows above the entry list. Both now live entirely on the
// Foods tab, which owns its own date switcher (see FoodsScreen) — so the
// dashboard is what it's for: the day's numbers and the day's log.
//
// The saved-food library is not LESS reachable for this: the FAB's manual
// entry, a Foods-tab tap, and a barcode scan were already three separate
// routes to the same food, and the tab is one tap from here. Pots likewise
// keep a dedicated entry point in the FAB's "Meal prep" (PotQuickAccess).
// (Saved MEALS were later removed from Today too — see the Action group below.)
// The meal prompt stays because it is not a library —
// they are the specific things this user eats often and repeats, which is
// exactly the "highest value-per-line-of-code" case PRD §9.1 describes,
// and both already route through the one shared ConfirmSheet rather than
// logging blind. "Repeat yesterday" was a ROW of one pill per repeatable
// meal; it is now a single time-aware prompt for the meal you are actually
// in (`suggestMealForNow`, src/lib/mealSuggestion.ts) — see MealPrompt's
// header for why three permanent pills for a once-a-day decision was the
// wrong shape.
//
// Wiring constraint (task brief, the most important one): this screen
// reads `targets` from useEngine's stored snapshot and NEVER calls
// computeTargets itself. It only calls computeTDEE (via useEngine) for
// the live TDEE/trend display — that call is cheap/pure and safe to run
// on every load, unlike targets which only change at the weekly check-in.
//
// Date navigation (task addition): `selectedDate` defaults to today and
// is the single source of truth for every date-scoped read/write on this
// screen (entries, the weight prompt) — no
// special-casing "today" vs "a past day" anywhere below; the repos
// already thread `date` throughout. `clampToToday` (dateNav.ts) is the
// one choke point preventing the selected date from ever crossing into
// the future, since a future-dated intake row would corrupt the TDEE
// engine's daily axis.
//
// The engine/targets (`engine.tdee`, `engine.targets`) are read from
// useEngine exactly as before and are NOT re-derived per selected date —
// PRD §5: targets change only at the weekly check-in, and the TDEE
// display is a live "right now" read of the whole history, not a
// per-day-view computation. Browsing to a past day changes which day's
// entries/status you're looking at; it does not change what "the current
// TDEE" means.
//
// Weekly check-in gating (coordinator-flagged audit): the check-in
// banner/entry point is shown ONLY when `selectedDate` is today. See the
// decision note below `checkInDue` for why.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, spacing, type, minTouchTarget, numeric, radii } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { useEngine } from '../lib/useEngine';
import { CHECK_IN_DUE_MS, checkInCountdownLabel, daysUntilCheckIn } from '../lib/checkInLogic';
import { todayLocalISO } from '../lib/localDate';
import { useSelectedDay } from '../lib/useToday';
import { useSingleFlight } from '../lib/useSingleFlight';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { formatWeightKg } from '../lib/format';
import * as weightRepo from '../db/repositories/weightRepo';
import { clampToToday, previousDay } from '../lib/dateNav';
import * as foodRepo from '../db/repositories/foodRepo';
import * as intakeRepo from '../db/repositories/intakeRepo';
import type { FoodEntryRow, MealType } from '../db/types';
import { StatusBlock } from '../components/StatusBlock';
import { Card, ListRow, ScreenHeader } from '../components/ui';
import { DayCompletenessNote } from '../components/DayCompletenessNote';
import { MealPrompt } from '../components/MealPrompt';
import { SaveTemplateSheet } from '../components/SaveTemplateSheet';
import { EntryList } from '../components/EntryList';
import { ConfirmSheet } from '../components/ConfirmSheet';
import type { PendingEntry } from '../lib/pendingEntry';
import type { MealGroup } from '../lib/mealGrouping';
import { Fab, FAB_CLEARANCE } from '../components/Fab';
import { InputMethodMenu, type InputMethod } from '../components/InputMethodMenu';
import { DateHeader } from '../components/DateHeader';
// Background scan jobs (task brief: "the scanning can take a minute" —
// src/lib/captureJobs). This component owns its own runtime wiring
// entirely; rendering it is the only integration point Today needs.
import { CaptureJobsIndicator } from '../components/capture/CaptureJobsIndicator';
import { useCaptureJobsList } from '../lib/captureJobs';
import {
  changeMealType,
  deleteFoodEntry,
  deleteMealGroup,
  pendingEntriesForMealOnDate,
  subscribeLogChanges,
} from '../lib/foodEntryActions';
import { MEAL_TYPES } from '../lib/mealType';
import { suggestMealForNow } from '../lib/mealSuggestion';
import { saveEntriesAsTemplate } from '../lib/mealTemplateActions';
import { saveEntryToMyFoods } from '../lib/savedFoodActions';
import { renameMealGroup, groupDisplayLabel } from '../lib/mealGroupActions';
import { dismissMealPromptForDay, isMealPromptDismissed } from '../lib/mealPromptDismissal';
import { getAcceptedTargets } from '../lib/targetsStore';
// CHECK_IN_DUE_MS now lives in src/lib/checkInLogic.ts, beside
// `daysUntilCheckIn` — the banner's gate and the countdown label must be
// the same number, not two constants that happen to agree.

/**
 * Minimum logged intake days (out of the engine's history window) before
 * the check-in banner is allowed to appear at all — fixes the "banner on
 * a brand-new install with zero data" defect. Rule chosen: a check-in with
 * fewer than 3 logged days has nothing meaningful to review yet (the
 * engine itself won't attempt a measured TDEE with less than 2 logged
 * days of intake plus 2 weight readings — see hasEnoughForMeasured in
 * src/engine/tdee.ts), so 3 gives a one-day margin over that floor rather
 * than firing the instant the engine's own minimum is technically met.
 * This is a UI nudge gate only; it does not change what the check-in
 * screen itself is willing to compute.
 */
const CHECK_IN_MIN_LOGGED_DAYS = 3;

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** Half-width door: weight and nutrients sit side by side so the food log starts higher. */
function Tile({
  icon,
  title,
  subtitle,
  onPress,
  testID,
}: {
  icon: 'scale-outline' | 'nutrition-outline';
  title: string;
  subtitle?: string;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
    >
      <Ionicons name={icon} size={22} color={colors.accent} />
      <View style={styles.tileText}>
        <Text style={styles.tileTitle}>{title}</Text>
        {subtitle ? <Text style={styles.tileSubtitle}>{subtitle}</Text> : null}
      </View>
    </Pressable>
  );
}

export function TodayScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const engine = useEngine();
  const jobs = useCaptureJobsList();
  const [entries, setEntries] = useState<FoodEntryRow[]>([]);
  const [weightKg, setWeightKg] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // "Did I log everything on this day?" (PRD §4.4). A date with no
  // day_intake row at all reads as complete, which is the same default
  // recomputeDay applies on first touch — so this is simply `!== 0` on a
  // row that may not exist yet. Owned here (not by the note component)
  // because this is the only screen with the write path AND the engine
  // refresh that has to follow it — the flag changes what computeTDEE
  // sees, so a stale TDEE would be shown otherwise.
  const [dayIsComplete, setDayIsComplete] = useState(true);
  // ⚠️ No `templates` state: saved meals no longer render on Today at all
  // (owner: the daily bubble is gone). They live under + → Saved meals.
  // The last ACCEPTED (measured) target, read only to tell the owner what a
  // live manual override is standing in front of. Never written from here.
  const [measuredKcal, setMeasuredKcal] = useState<number | null>(null);
  // "Not today" for the repeat-yesterday card, persisted for the local day.
  const [mealPromptDismissed, setMealPromptDismissed] = useState(false);
  // The group being renamed, or null when the sheet is closed.
  const [renameTarget, setRenameTarget] = useState<MealGroup | null>(null);
  // R2 — meal types the previous day logged that today hasn't yet. Only
  // ever rendered while viewing today (see the row below) — browsing a
  // past day has no well-defined "yesterday" to nudge toward repeating.
  const [repeatableMealTypes, setRepeatableMealTypes] = useState<MealType[]>([]);
  // The group currently being named for "save as template" (R1) — null
  // when the sheet is closed.
  const [saveTemplateTarget, setSaveTemplateTarget] = useState<MealGroup | null>(null);
  // Confirm-sheet state for R2 (repeat yesterday's meal) — the same "build a
  // PendingEntry[], open the existing ConfirmSheet" plumbing every other
  // input path uses. `null` when no sheet is open.
  const [confirmEntries, setConfirmEntries] = useState<PendingEntry[] | null>(null);
  // The date this screen is showing. Follows today across midnight (or a night
  // in the background) while the owner is on today; a day they picked stays
  // put. Every read and write below uses it, and every capture route is handed
  // it.
  const { date: selectedDate, today, setDate: setSelectedDate } = useSelectedDay();
  const isViewingToday = selectedDate === today;
  const singleFlight = useSingleFlight();

  // Single choke point: no date-nav control can put the selection in the
  // future — a future-dated intake row would corrupt the engine's daily axis.
  const changeSelectedDate = useCallback(
    (candidate: string) => {
      setSelectedDate(clampToToday(candidate));
    },
    [setSelectedDate]
  );

  // Each input path (PRD §7) is just a different way to populate the one
  // shared ConfirmSheet, so this only picks a capture route — nothing
  // here writes to the log.
  //
  // Every capture route, including barcode/label/photo, threads
  // `selectedDate` through (task correction: a previous pass here logged
  // every camera route against today unconditionally, reasoning they
  // were "live capture only" — that's wrong. Photographing a nutrition
  // label for something eaten yesterday is a perfectly ordinary backfill
  // action, and PRD §10 promises "everything editable forever, including
  // past days." Silently landing those on today would be a data-integrity
  // bug the user only notices days later. Each capture screen shows a
  // "Logging to <date>" line whenever `selectedDate` isn't today, so this
  // is never a SILENT change of date — see CaptureHint's dateLabel usage
  // in those screens). Voice logging (a fifth capture route) was removed —
  // the owner didn't use it; see InputMethodMenu.tsx.
  const handleSelectInput = useCallback(
    (method: InputMethod) => {
      setMenuOpen(false);
      switch (method) {
        case 'saved':
          // Saved foods and pots. This route is pushed onto the ROOT stack,
          // not this tab's — Foods stopped being a tab on 2026-09-26 (see
          // navigation.ts's Foods doc), so it is reached from here, which is
          // where logging starts and therefore the only place a "use what I
          // saved" option means anything. `date` (backfill fix, second
          // report: "I cannot still add pots and saved meals to the day
          // before") carries the browsed day so Foods OPENS on it instead of
          // silently resetting to today. This is an initial value, not a
          // pin: FoodsScreen keeps its own DateHeader and can switch days
          // freely from there, so backfilling a different past day is still
          // fully in-screen — see FoodsScreen's date-state doc.
          navigation.navigate('Foods', { date: selectedDate });
          break;
        case 'meals':
          // Saved meals — the Foods route opened on its Meals tab, same
          // browsed-day hand-off as 'saved' above.
          navigation.navigate('Foods', { date: selectedDate, tab: 'meals' });
          break;
        case 'pot':
          // `date` (backfill fix, second report — the case above has the
          // full story): a pot itself isn't logged against a day, but a
          // serving from one is, and PotQuickAccess's whole job is to hand
          // off to PotLogServing. Without this, that handoff landed every
          // serving on today no matter which day the user was browsing —
          // the exact "can't add pots to the day before" report. Resolved
          // by PotQuickAccess through dateNav.resolveCaptureDate like
          // every other capture route.
          navigation.navigate('PotQuickAccess', { date: selectedDate });
          break;
        case 'barcode':
          navigation.navigate('BarcodeScan', { date: selectedDate });
          break;
        case 'label':
          navigation.navigate('LabelScan', { date: selectedDate });
          break;
        case 'photo':
          navigation.navigate('MealPhoto', { date: selectedDate });
          break;
        case 'manual':
          navigation.navigate('FoodEntry', { date: selectedDate });
          break;
      }
    },
    [navigation, selectedDate]
  );

  const hasEnoughHistoryForCheckIn = (engine.tdee?.loggedDaysInWindow ?? 0) >= CHECK_IN_MIN_LOGGED_DAYS;
  // Decision (coordinator-flagged audit): the weekly check-in ALWAYS
  // reviews the trailing week ending TODAY, never a hypothetical week
  // ending on whatever past day this screen happens to be showing.
  // WeeklyCheckInScreen computes off todayLocalISO() unconditionally and
  // takes no date param — that is intentional, not an oversight: PRD §5
  // frames the check-in as a real-world weekly event ("fires Sunday
  // morning"), and computeTDEE/computeTargets read the actual accumulated
  // history regardless of which day Today's UI is scrolled to, so "the
  // week ending on a past day I'm browsing" isn't a meaningful question
  // the engine even answers differently. To keep that unambiguous rather
  // than silently surprising, the banner/entry point to WeeklyCheckIn is
  // only ever shown while viewing today — browsing to a past day hides
  // it entirely rather than opening it and having it quietly ignore the
  // browsed date.
  const checkInDue =
    isViewingToday &&
    hasEnoughHistoryForCheckIn &&
    (engine.targets === null || Date.now() - engine.targets.acceptedAt >= CHECK_IN_DUE_MS);

  // The countdown to the next recalculation. Gated three ways:
  //
  //   - `isViewingToday`, matching `checkInDue` above — browsing a past day
  //     hides the check-in entry point, so it must hide its countdown too.
  //   - `!engine.targetsAreManual`, because with an owner override live the
  //     accepted target is NOT what's in effect and the check-in will not
  //     change it (it offers a hand-back instead — CLAUDE.md). "Target
  //     updates in 4 days" would then simply be false. Silence is the
  //     honest rendering; the override's own UI says what's going on.
  //   - `daysUntilCheckIn` returns null when never checked in or already
  //     due, so neither of those renders a fabricated or expired number.
  const checkInCountdown = checkInCountdownLabel(
    isViewingToday && !engine.targetsAreManual
      ? daysUntilCheckIn(engine.targets?.acceptedAt ?? null, Date.now())
      : null
  );

  // Only the newest load may write state: flicking through days quickly must
  // not leave one day's entries under another day's heading.
  const loadSeq = useRef(0);
  const loadDayData = useCallback(async () => {
    const seq = ++loadSeq.current;
    const db = await getDatabase();
    const [dayEntries, prevDayEntries, dayIntake, accepted, dismissed, weighIn] = await Promise.all([
      foodRepo.getEntriesForDate(db, selectedDate),
      foodRepo.getEntriesForDate(db, previousDay(selectedDate)),
      intakeRepo.getDay(db, selectedDate),
      getAcceptedTargets(db),
      isMealPromptDismissed(db, todayLocalISO()),
      weightRepo.getByDate(db, selectedDate),
    ]);
    if (seq !== loadSeq.current) return;
    setWeightKg(weighIn?.weight_kg ?? null);
    setEntries(dayEntries);
    setMeasuredKcal(accepted?.targetKcal ?? null);
    setMealPromptDismissed(dismissed);
    // No row = never touched = complete (matches intakeRepo's first-touch
    // default). Read from the DB rather than mirrored from the toggle so
    // the note can never disagree with what the engine was actually fed.
    setDayIsComplete(dayIntake?.is_complete !== 0);

    // R2 — a meal type is "repeatable" once yesterday logged it and today
    // hasn't yet. Standalone/Unsorted entries (meal_type null) never
    // participate — there is no meal slot to attribute the repeat to.
    const todayMealTypes = new Set(dayEntries.map((e) => e.meal_type).filter((m): m is MealType => m !== null));
    const yesterdayMealTypes = new Set(prevDayEntries.map((e) => e.meal_type).filter((m): m is MealType => m !== null));
    setRepeatableMealTypes(MEAL_TYPES.filter((mt) => yesterdayMealTypes.has(mt) && !todayMealTypes.has(mt)));
  }, [selectedDate]);

  useEffect(() => {
    void loadDayData();
  }, [loadDayData]);

  // Re-pull the selected day's entries and re-run the
  // (cheap, pure) TDEE computation whenever this screen regains focus —
  // e.g. returning from the food/weight entry modals after a save.
  const { refresh: refreshEngine } = engine;
  useFocusEffect(
    useCallback(() => {
      void loadDayData();
      void refreshEngine();
    }, [loadDayData, refreshEngine])
  );

  // A toast's "Undo" brings rows back while this screen is already in front.
  useEffect(
    () =>
      subscribeLogChanges(() => {
        void loadDayData();
        void refreshEngine();
      }),
    [loadDayData, refreshEngine]
  );

  const totals = entries.reduce(
    (acc, e) => ({
      kcal: acc.kcal + e.kcal,
      protein_g: acc.protein_g + e.protein_g,
      carbs_g: acc.carbs_g + e.carbs_g,
      fat_g: acc.fat_g + e.fat_g,
    }),
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  );

  const reloadAll = useCallback(async () => {
    await loadDayData();
    await refreshEngine();
  }, [loadDayData, refreshEngine]);

  // Deletes show their own "Undo" toast (foodEntryActions).
  const handleDelete = useCallback(
    (entry: FoodEntryRow) =>
      singleFlight(`delete:${entry.id}`, async () => {
        await runAction('delete that', async () => deleteFoodEntry(await getDatabase(), entry.id));
        await reloadAll();
      }),
    [singleFlight, reloadAll]
  );

  const handleDeleteGroup = useCallback(
    (mealGroupId: string) =>
      singleFlight(`delete:${mealGroupId}`, async () => {
        await runAction('delete that meal', async () => deleteMealGroup(await getDatabase(), mealGroupId));
        await reloadAll();
      }),
    [singleFlight, reloadAll]
  );

  // Moving a row or a whole meal. Meal type doesn't feed the engine.
  const handleChangeMealType = useCallback(
    (entryIds: string[], mealType: MealType) =>
      singleFlight('meal-type', async () => {
        await runAction('move that', async () => changeMealType(await getDatabase(), entryIds, mealType));
        await loadDayData();
      }),
    [singleFlight, loadDayData]
  );

  // R2 — yesterday's entries rebuilt as PendingEntry[] for a fresh confirm.
  const handleTapRepeatMeal = useCallback(
    (mealType: MealType) =>
      singleFlight('repeat', () =>
        runAction('open yesterday\u2019s meal', async () => {
          const db = await getDatabase();
          setConfirmEntries(await pendingEntriesForMealOnDate(db, previousDay(selectedDate), mealType));
        })
      ),
    [singleFlight, selectedDate]
  );

  // ConfirmSheet has already written every row; this only reloads.
  const handleConfirmRepeat = useCallback(async () => {
    setConfirmEntries(null);
    await reloadAll();
  }, [reloadAll]);

  const handleCancelConfirm = useCallback(() => {
    setConfirmEntries(null);
  }, []);

  const handleDismissMealPrompt = useCallback(async () => {
    setMealPromptDismissed(true);
    await runAction('hide that', async () => dismissMealPromptForDay(await getDatabase(), todayLocalISO()));
  }, []);

  // The one writer of `is_complete` in the app. The engine refresh is not
  // optional: this flag changes which days computeTDEE includes.
  const handleSetDayComplete = useCallback(
    (isComplete: boolean) =>
      singleFlight('complete', async () => {
        setDayIsComplete(isComplete);
        await runAction('update this day', async () =>
          intakeRepo.setComplete(await getDatabase(), selectedDate, isComplete)
        );
        await reloadAll();
      }),
    [singleFlight, selectedDate, reloadAll]
  );

  const handleRequestSaveAsTemplate = useCallback((group: MealGroup) => {
    setSaveTemplateTarget(group);
  }, []);

  const handleSaveTemplateName = useCallback(
    (name: string) =>
      singleFlight('template', async () => {
        if (!saveTemplateTarget) return;
        const ok = await runAction('save this meal', async () =>
          saveEntriesAsTemplate(await getDatabase(), name, saveTemplateTarget.members)
        );
        if (!ok) return;
        setSaveTemplateTarget(null);
        // A saved meal is stored per 100 g, so anything with no weight can't go in: say which.
        const skipped = saveTemplateTarget.members.filter((m) => !(m.grams > 0)).map((m) => m.name);
        showToast(
          skipped.length === 0
            ? `Saved \u201c${name}\u201d to Saved meals`
            : `Saved \u201c${name}\u201d without ${skipped.join(', ')} (no weight)`
        );
      }),
    [singleFlight, saveTemplateTarget]
  );

  // Saving twice is harmless — the existing food is returned, not duplicated.
  const handleSaveEntryToFoods = useCallback(
    (entry: FoodEntryRow) =>
      singleFlight(`save:${entry.id}`, () =>
        runAction('save this food', async () => {
          const { food, created } = await saveEntryToMyFoods(await getDatabase(), entry);
          showToast(created ? `Saved \u201c${food.name}\u201d to Saved foods` : 'Already in Saved foods');
        })
      ),
    [singleFlight]
  );

  const handleRenameGroup = useCallback(
    (name: string) =>
      singleFlight('rename', async () => {
        if (!renameTarget) return;
        const ok = await runAction('rename this meal', async () =>
          renameMealGroup(await getDatabase(), renameTarget.members, name)
        );
        if (!ok) return;
        setRenameTarget(null);
        await loadDayData();
      }),
    [singleFlight, renameTarget, loadDayData]
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await runAction('refresh', reloadAll);
    setRefreshing(false);
  }, [reloadAll]);

  // First-run guidance: a brand-new install has no targets and no entries
  // yet — instead of a bare "0" and dead space, tell the user the two
  // concrete next actions that get the engine started (PRD §9.1's 10-second
  // test starts paying off only once there's something logged; PRD §9.6
  // wants a daily weigh-in habit from day one). Only shown while viewing
  // today — browsing to an empty past day is not "first run", it's just
  // a day with nothing logged, and must render neutrally (PRD §10: no
  // guilt) rather than re-showing onboarding copy.
  const isFirstRun = isViewingToday && engine.targets === null && entries.length === 0 && !engine.loading;

  // ─────────────────────────────────────────────────────────────────────
  // One next action (UI redesign brief): Today had accumulated four
  // candidates for "the thing to do next" — an in-flight capture result,
  // the weight prompt, the check-in banner, and the first-run welcome —
  // all capable of stacking on top of each other. Only the single
  // highest-priority one renders at a time; everything else on the
  // screen (the date header, the repeat-yesterday row, the entry list)
  // stays reachable and unaffected by this. The quick-add chip row and
  // the active-pots row this comment used to name were both removed on
  // the owner's instruction — saved foods belong in Foods, not on Today.
  //
  // Priority, highest first:
  //   1. An in-flight capture result — a scan finished while the user was
  //      elsewhere and is now sitting there wanting a decision. Most
  //      time-sensitive: it's the tail end of an action already started.
  //   2. The weekly check-in — due at most weekly, never daily.
  //   3. The first-run welcome — only relevant once, and only when there
  //      is truly nothing else to show.
  //
  // The weight prompt was slot 2 and is gone (task: weight belongs on
  // Trends). Its removal is why this ladder is now three deep rather than
  // four — and it is worth noting that nothing replaced it, deliberately:
  // a daily weigh-in nudge is exactly the kind of standing obligation this
  // screen is meant to be free of, and the morning reminder notification
  // already owns that job (src/lib/notifications).
  //
  // `hasCaptureResult` reads the same `useCaptureJobsList` store
  // CaptureJobsIndicator itself subscribes to; CaptureJobsIndicator stays
  // unconditionally mounted below regardless of this (it owns its own
  // runtime wiring — store hydration, the notification-tap listener —
  // and already renders nothing when there are no jobs), so this is only
  // used to make the OTHER two defer to it, never to gate its mount.
  const hasCaptureResult = jobs.length > 0;
  const nextAction: 'capture' | 'details' | 'checkin' | 'firstrun' | null = hasCaptureResult
    ? 'capture'
    : engine.detailsProblem
    ? 'details'
    : checkInDue
      ? 'checkin'
      : isFirstRun
        ? 'firstrun'
        : null;

  // Which meal, if any, is worth offering to repeat right now. `new Date()`
  // is read here rather than held in state: this screen re-renders on
  // focus and on every data load, so the answer is recomputed whenever the
  // user actually looks at it. A ticking timer to catch the moment lunch
  // becomes dinner would cost a re-render every minute to serve a prompt
  // nobody is looking at.
  const repeatableMealNow = isViewingToday
    ? suggestMealForNow(new Date(), repeatableMealTypes)
    : null;

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          // Room under the last row so the + button never covers its calories.
          { paddingTop: insets.top + spacing.md, paddingBottom: FAB_CLEARANCE + insets.bottom },
        ]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.textSecondary} />}
      >
        <ScreenHeader
          title="Today"
          right={
            <Pressable
              onPress={() => navigation.navigate('Settings')}
              accessibilityRole="button"
              accessibilityLabel="Settings"
              hitSlop={8}
              style={({ pressed }) => [styles.settingsTarget, pressed && styles.settingsTargetPressed]}
            >
              <Ionicons name="settings-outline" size={22} color={colors.textSecondary} />
            </Pressable>
          }
        />

        <View style={styles.tightSpacer} />
        <DateHeader date={selectedDate} onChangeDate={changeSelectedDate} />

        {/* CaptureJobsIndicator stays unconditionally mounted — it owns its
            own runtime wiring (job-store hydration, the notification-tap
            listener) and already renders nothing when there are no jobs.
            It also happens to be priority 1 of the "one next action" group
            below: whenever it has something to show, `nextAction` above
            has already deferred every other candidate to it. */}
        <CaptureJobsIndicator />

        {/* One next action (redesign brief): at most one of these three
            renders at a time — see `nextAction` above for the priority
            order and why. A single blockSpacer separates this slot from
            the date header above it since it's a related nudge tied to
            "today", not yet a new section; StatusBlock below gets the
            larger sectionSpacer regardless of whether anything rendered
            here, so the layout doesn't jump when there's nothing to show. */}
        {nextAction === 'details' && (
          <>
            <View style={styles.blockSpacer} />
            <Card padded={false} style={styles.banner}>
              <ListRow
                testID="today-details-row"
                title="Check your details"
                subtitle={engine.detailsProblem ?? undefined}
                onPress={() => navigation.navigate('Profile')}
                left={<Ionicons name="person-circle-outline" size={24} color={colors.accent} />}
              />
            </Card>
          </>
        )}

        {nextAction === 'checkin' && (
          <>
            <View style={styles.blockSpacer} />
            <Card padded={false} style={styles.banner}>
              <ListRow
                title="Weekly check-in is ready"
                subtitle="See this week's numbers"
                onPress={() => navigation.navigate('WeeklyCheckIn')}
                left={<Ionicons name="checkmark-circle-outline" size={24} color={colors.accent} />}
              />
            </Card>
          </>
        )}

        {nextAction === 'firstrun' && (
          <>
            <View style={styles.blockSpacer} />
            <Card style={styles.banner}>
              <Text style={styles.firstRunTitle}>Welcome to Joule</Text>
              <Text style={styles.firstRunBody}>
                Log what you eat with the + button and weigh in each morning. Joule adjusts your target once a week.
              </Text>
            </Card>
          </>
        )}

        {/* Status group: the day's headline numbers are the single most
            important thing on this screen, so it gets the biggest gap
            above it (sectionSpacer) to separate it from date/banner
            chrome. The check-in countdown below it uses tightSpacer — it
            annotates this block rather than opening a section. */}
        <View style={styles.sectionSpacer} />
        <StatusBlock
          totals={totals}
          targets={engine.targets}
          targetsAreManual={engine.targetsAreManual}
          measuredKcal={measuredKcal}
          onManualTargetsPress={() => navigation.navigate('Targets')}
          tdee={engine.tdee}
          footnote={nextAction === 'checkin' ? null : checkInCountdown}
        />

        <View style={styles.tiles}>
          <Tile
            testID="today-weight-row"
            icon="scale-outline"
            title={weightKg === null ? 'Log weight' : 'Weight'}
            subtitle={weightKg === null ? undefined : formatWeightKg(weightKg)}
            onPress={() => navigation.navigate('WeightEntry', { date: selectedDate })}
          />
          <Tile
            testID="today-nutrients-row"
            icon="nutrition-outline"
            title="Nutrients"
            onPress={() => navigation.navigate('Nutrients', { date: selectedDate })}
          />
        </View>

        {/* Action group: the one meal prompt, when there is one and it has
            not been dismissed for the day. Tap = one-tap-then-review (a
            mandatory ConfirmSheet beat); × hides it until tomorrow.

            Saved meals are deliberately NOT here — they live under
            + → Saved meals. */}
        {repeatableMealNow && !mealPromptDismissed && (
          <>
            <View style={styles.sectionSpacer} />
            <MealPrompt
              mealType={repeatableMealNow}
              onTap={(mt) => void handleTapRepeatMeal(mt)}
              onDismiss={() => void handleDismissMealPrompt()}
            />
          </>
        )}

        {/* Log group: today's entries are a review/reference list, the
            quietest section on the screen — same large gap to read as a
            distinct group, not fused to the row above it. */}
        <View style={styles.sectionSpacer} />
        <EntryList
          entries={entries}
          isToday={isViewingToday}
          onEdit={(entry) => navigation.navigate('FoodEntry', { date: entry.date, entryId: entry.id })}
          onDelete={(entry) => void handleDelete(entry)}
          onDeleteGroup={(mealGroupId) => void handleDeleteGroup(mealGroupId)}
          onChangeMealType={(entryIds, mealType) => void handleChangeMealType(entryIds, mealType)}
          onSaveGroupAsTemplate={handleRequestSaveAsTemplate}
          onSaveEntryToFoods={(entry) => void handleSaveEntryToFoods(entry)}
          onRenameGroup={setRenameTarget}
        />

        {/* Foot of the log, not its own section: "did I log everything"
            is a question about the list directly above it, and putting it
            anywhere more prominent would turn a correction into a prompt
            (see DayCompletenessNote's header). It renders a visible note
            whenever the day is flagged partial, so the exclusion can
            never be something the user forgets they set. */}
        <View style={styles.tightSpacer} />
        <DayCompletenessNote
          isToday={isViewingToday}
          isComplete={dayIsComplete}
          entryCount={entries.length}
          onSetComplete={(next) => void handleSetDayComplete(next)}
        />
      </ScrollView>

      <Fab onPress={() => setMenuOpen(true)} />
      <InputMethodMenu visible={menuOpen} onSelect={handleSelectInput} onClose={() => setMenuOpen(false)} />

      <SaveTemplateSheet
        visible={saveTemplateTarget !== null}
        suggestedName={saveTemplateTarget ? groupDisplayLabel(saveTemplateTarget) : ''}
        onSave={(name) => void handleSaveTemplateName(name)}
        onClose={() => setSaveTemplateTarget(null)}
      />

      <SaveTemplateSheet
        visible={renameTarget !== null}
        suggestedName={renameTarget && renameTarget.members.length > 0 ? renameTarget.displayName : ''}
        title="Rename meal"
        subtitle="What this meal is called on Today."
        placeholder="Meal name"
        saveLabel="Rename"
        onSave={(name) => void handleRenameGroup(name)}
        onClose={() => setRenameTarget(null)}
      />

      {/* R2's confirm beat — same Modal-based sheet every other
          input path renders directly from a screen (see FoodsScreen's
          "Saved foods" tap for the identical pattern). No fallbackAction:
          there is no lookup here to fall back from. */}
      {confirmEntries && (
        <ConfirmSheet
          entries={confirmEntries}
          date={selectedDate}
          onConfirm={handleConfirmRepeat}
          onCancel={handleCancelConfirm}
        />
      )}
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
  settingsTarget: {
    width: minTouchTarget,
    height: minTouchTarget,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  settingsTargetPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  banner: {
    marginHorizontal: spacing.gutter,
  },
  firstRunTitle: {
    ...type.bodyStrong,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  firstRunBody: {
    ...type.caption,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  tightSpacer: {
    height: spacing.sm,
  },
  // Separates a related-but-distinct block from what's above it (e.g. the
  // one-next-action slot from the date header) — bigger than tightSpacer
  // (same-group), smaller than sectionSpacer (new section).
  blockSpacer: {
    height: spacing.lg,
  },
  // Separates distinct sections (status -> next action -> entry list) so
  // the screen reads as grouped content instead of one even stack.
  sectionSpacer: {
    height: spacing.xl,
  },
  tiles: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.gutter,
    marginTop: spacing.sm,
  },
  tile: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    padding: spacing.cozy,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tilePressed: {
    backgroundColor: colors.surfaceAlt,
  },
  tileText: {
    flex: 1,
  },
  tileTitle: {
    ...type.bodyStrong,
    color: colors.text,
  },
  tileSubtitle: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
});
