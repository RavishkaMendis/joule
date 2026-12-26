// ═══════════════════════════════════════════════════════════════════════
// FoodEntryScreen — PRD §9 manual food entry, plus the search-cascade UX
// this task adds. Three ways in:
//
//   1. Search — types into one box, results appear grouped by source
//      (PRD §10 "Confidence always visible": My foods / Generic / Open
//      Food Facts, so the user can see where a number came from):
//        Tier 1: local saved_food  — instant, offline, personal.
//        Tier 2: bundled AFCD      — instant, offline, ~1,588 generic
//                                     foods (rice, chicken breast, dal...).
//        Tier 3: Open Food Facts   — networked, debounced, cancellable,
//                                     never blocks typing or throws.
//      Tapping any result populates the form below exactly like tapping a
//      saved food always has.
//   2. A miss ("no matches") never dead-ends the user (PRD §7.2's
//      principle applied to search) — the typed query is already sitting
//      in the Name field below, ready for manual entry, and an explicit
//      empty-state message says so.
//   3. Free-text a name with grams + macros directly, optionally "save to
//      my foods" so the personal library grows (PRD §7.3 lists this
//      pattern for label OCR; applies just as well to plain manual entry).
//
// Editing an existing entry (route.params.entryId set) pre-fills the form
// from that entry and calls editFoodEntry instead of logManualEntry/
// logQuickAdd — same screen, same date-threading, PRD §10 "everything
// editable forever" including moving an entry to a different date.
//
// ── LIVE MACRO RECALCULATION (owner report) ──────────────────────────
// "I cannot change the weight to recalculate the calories and the macros
// accordingly. This is a mandatory feature — same for all logged food."
//
// The five numeric fields used to be five independent strings: typing a
// new `grams` moved the gram figure and left kcal/protein/carbs/fat
// exactly where they were, on both a freshly-logged food and an entry
// being edited. They now scale from a retained per-100g basis via
// src/lib/foodFormRecalc.ts, which is the same fix (and the same shape)
// as the one pot ingredients already went through — see that module's
// header for the full reasoning. The basis comes from a search result's
// own `per100g` when one was tapped, or from the logged entry's own
// stored numbers when editing, and a hand-typed row synthesizes one the
// moment it's complete — so every one of those entry points recalculates.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, macroColors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { Button, Card, InfoButton, Pill, ScreenHeader } from '../components/ui';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { relativeDayLabel } from '../lib/localDate';
import { resolveCaptureDate } from '../lib/dateNav';
import * as foodRepo from '../db/repositories/foodRepo';
import type { EntryConfidence, FoodEntryRow, MealType, SavedFoodRow } from '../db/types';
import { PotPortionEdit } from '../components/pot/PotPortionEdit';
import {
  logManualEntry,
  logQuickAdd,
  editFoodEntry,
  deleteFoodEntry,
  exactFormNumber,
  recordSavedFoodUse,
  LEGACY_SAVED_FOOD_CONFIDENCE,
  type FormPrefill,
} from '../lib/foodEntryActions';
import * as nutrientRepo from '../db/repositories/nutrientRepo';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { defaultMealTypeForNow, MEAL_TYPES, MEAL_TYPE_LABEL } from '../lib/mealType';
import { formatNumber } from '../lib/format';
import { searchLocal, searchRemote, afcdToEntry } from '../lib/foodSources/searchCascade';
import type { AfcdFoodRow } from '../lib/foodSources/afcd';
import { parseRequiredNumber } from '../lib/numericInput';
import {
  applyFormGramsEdit,
  applyFormMacroEdit,
  basisFromLoggedNumbers,
  formatDerivedNumber,
  macroStringsFromBasis,
  type FoodFormValues,
} from '../lib/foodFormRecalc';
import { checkAtwaterConsistency, formatAtwaterNote } from '../lib/atwaterCheck';
import {
  checkEnergyDensity,
  formatEnergyDensityProblem,
  type EnergyBasis,
  type PendingEntry,
} from '../lib/pendingEntry';
import type { MicrosPer100g, MicrosSource } from '../lib/nutrients';

type Nav = NativeStackNavigationProp<RootStackParamList, 'FoodEntry'>;
type Route = RouteProp<RootStackParamList, 'FoodEntry'>;

type NumField = 'grams' | 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g';

/** How long to wait after the last keystroke before hitting Open Food Facts's network (PRD §9.1's 10-second test — this must never feel like it's blocking typing). */
const OFF_SEARCH_DEBOUNCE_MS = 350;

/** Remote search status, surfaced in the UI so a slow/failed network call is visible rather than a silent gap where results should be. */
type RemoteStatus = 'idle' | 'loading' | 'ok' | 'error';

export function FoodEntryScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const insets = useSafeAreaInsets();
  // See dateNav.resolveCaptureDate — same route-param guard as
  // WeightEntryScreen. Editing a past entry threads its own stored date
  // through here, so this also covers the edit path, not just logging.
  const date = resolveCaptureDate(route.params?.date);
  const entryId = route.params?.entryId;
  const isEditing = entryId !== undefined;

  const [query, setQuery] = useState('');
  const [savedResults, setSavedResults] = useState<SavedFoodRow[]>([]);
  const [afcdResults, setAfcdResults] = useState<AfcdFoodRow[]>([]);
  const [offResults, setOffResults] = useState<PendingEntry[]>([]);
  const [offStatus, setOffStatus] = useState<RemoteStatus>('idle');
  const [selectedFood, setSelectedFood] = useState<SavedFoodRow | null>(null);
  /** Source of the currently-populated form, for the entry's provenance (PRD §10). Reset to 'manual' by any hand-edit. */
  const [entrySource, setEntrySource] = useState<'manual' | 'afcd' | 'barcode'>('manual');

  const [name, setName] = useState('');
  // The five numeric fields plus the per-100g basis they scale from — see
  // src/lib/foodFormRecalc.ts. Held as one value so a grams edit rewrites
  // the macros and the basis together, never in two competing setStates.
  const [fields, setFields] = useState<FoodFormValues>({
    grams: '',
    kcal: '',
    protein_g: '',
    carbs_g: '',
    fat_g: '',
  });
  const [saveToMyFoods, setSaveToMyFoods] = useState(false);
  // What a tapped search result knew beyond its four macros. Both are SPARSE:
  // absent means "the source did not say", never zero.
  //   - `energyBasis` carries the macros the source never supplied
  //     (`unknownMacros`) plus alcohol / polyols / fibre, so the Atwater check
  //     below can treat a missing macro as unknown instead of 0 — the same
  //     handling ConfirmSheet gives these entries via `atwaterInputForRow`.
  //   - `micros` is the result's per-100 g micronutrient panel, written
  //     against the logged entry so Open Food Facts hits reach Nutrients.
  const [energyBasis, setEnergyBasis] = useState<EnergyBasis | null>(null);
  const [micros, setMicros] = useState<{ per100g: MicrosPer100g; source: MicrosSource } | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(!isEditing);
  const singleFlight = useSingleFlight();
  const [prefill, setPrefill] = useState<FormPrefill | null>(null);
  /** How trustworthy the numbers in the form are; only typing over them makes them "exact". */
  const [confidence, setConfidence] = useState<EntryConfidence>('exact');
  const [mealType, setMealType] = useState<MealType | null>(() => (isEditing ? null : defaultMealTypeForNow()));
  /** The entry as stored, when editing. */
  const [original, setOriginal] = useState<FoodEntryRow | null>(null);
  // A pot portion is edited as a portion (see PotPortionEdit), not in grams.
  const [potPortion, setPotPortion] = useState<FoodEntryRow | null>(null);

  // Pre-fill from the existing entry when editing.
  useEffect(() => {
    if (!isEditing || !entryId) return;
    let cancelled = false;
    (async () => {
      const db = await getDatabase();
      const existing = await foodRepo.getEntry(db, entryId);
      if (!cancelled && existing?.pot_fraction) setPotPortion(existing);
      if (!cancelled && existing) {
        setOriginal(existing);
        setMealType(existing.meal_type);
        setName(existing.name);
        // A basis from the entry's own numbers, so changing the grams of an
        // ALREADY-LOGGED entry recalculates like a fresh scan does. A 0 g
        // entry yields none.
        const basis = basisFromLoggedNumbers(existing.grams, {
          kcal: existing.kcal,
          protein_g: existing.protein_g,
          carbs_g: existing.carbs_g,
          fat_g: existing.fat_g,
        });
        const shown: FoodFormValues = {
          grams: formatDerivedNumber(existing.grams),
          kcal: formatDerivedNumber(existing.kcal),
          protein_g: formatDerivedNumber(existing.protein_g),
          carbs_g: formatDerivedNumber(existing.carbs_g),
          fat_g: formatDerivedNumber(existing.fat_g),
          per100g: basis ?? undefined,
        };
        setFields(shown);
        setPrefill({
          fields: shown,
          exact: {
            grams: existing.grams,
            kcal: existing.kcal,
            protein_g: existing.protein_g,
            carbs_g: existing.carbs_g,
            fat_g: existing.fat_g,
          },
        });
      }
      if (!cancelled) setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [isEditing, entryId]);

  // ── Tier 1 + 2: saved_food + AFCD. Both are local and effectively
  // instant, so they run on every keystroke with no debounce — comfortably
  // under the 10-second test (PRD §9.1).
  const localRequestId = useRef(0);
  const runLocalSearch = useCallback(async (text: string) => {
    if (isEditing) return;
    const requestId = ++localRequestId.current;
    if (text.trim().length === 0) {
      setSavedResults([]);
      setAfcdResults([]);
      return;
    }
    const db = await getDatabase();
    const { savedFood, afcd } = await searchLocal(db, text.trim());
    if (requestId !== localRequestId.current) return;
    setSavedResults(savedFood);
    setAfcdResults(afcd);
  }, [isEditing]);

  useEffect(() => {
    void runLocalSearch(query);
  }, [query, runLocalSearch]);

  // ── Tier 3: Open Food Facts, debounced and cancellable. A network call
  // fires per keystroke would neither respect OFF's rate limits nor stay
  // under the 10-second test if the connection is slow — debounce absorbs
  // fast typing, and the requestId guard discards any response that
  // arrives after a newer query has superseded it (never lets a stale
  // slow response clobber fresher results, and never throws into the UI
  // on a network failure — see searchRemote/searchOpenFoodFacts).
  const offRequestId = useRef(0);
  useEffect(() => {
    if (isEditing) return;
    const text = query.trim();
    if (text.length === 0) {
      setOffResults([]);
      setOffStatus('idle');
      return;
    }

    const thisRequestId = ++offRequestId.current;
    setOffStatus('loading');
    const timer = setTimeout(() => {
      void searchRemote(text).then((result) => {
        if (offRequestId.current !== thisRequestId) return; // superseded — discard
        if (result.ok) {
          setOffResults(result.results);
          setOffStatus('ok');
        } else {
          setOffResults([]);
          setOffStatus('error');
        }
      });
    }, OFF_SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [query, isEditing]);

  /**
   * Every field edit goes through here. A grams edit rescales the macros
   * from the row's basis; a macro edit keeps the typed text verbatim and
   * (when the row is complete) makes the user's number the new basis —
   * both per src/lib/foodFormRecalc.ts. A hand-edit is also what makes the
   * entry "manual" again, so provenance and the basis move together.
   */
  const setField = (field: NumField, value: string) => {
    // A new weight is the same food at another amount. A new figure is the
    // person's own, so it stops being the picked food's.
    if (field !== 'grams') {
      setSelectedFood(null);
      setEntrySource('manual');
      setConfidence('exact');
    }
    // Typing into a macro the source never supplied makes it known.
    if (energyBasis?.unknownMacros?.includes(field as 'protein_g' | 'carbs_g' | 'fat_g')) {
      setEnergyBasis({
        ...energyBasis,
        unknownMacros: energyBasis.unknownMacros.filter((m) => m !== field),
      });
    }
    setFields((prev) => (field === 'grams' ? applyFormGramsEdit(prev, value) : applyFormMacroEdit(prev, field, value)));
  };

  const applySavedFood = (food: SavedFoodRow) => {
    setSelectedFood(food);
    setEnergyBasis(null);
    setMicros(null);
    setSaveToMyFoods(false);
    setEntrySource('manual'); // saved_food entries always log via logQuickAdd/manual, never re-tagged afcd/barcode
    setConfidence(food.confidence ?? LEGACY_SAVED_FOOD_CONFIDENCE);
    setName(food.name);
    const grams = food.default_grams;
    const per100g = {
      kcal: food.kcal_per_100g,
      protein_g: food.protein_per_100g,
      carbs_g: food.carbs_per_100g,
      fat_g: food.fat_per_100g,
    };
    // The saved food's REAL per-100g values, so editing grams here rescales exactly.
    setFields({ grams: String(grams), ...macroStringsFromBasis(per100g, grams), per100g });
    setPrefill(null);
    clearSearch();
    void runAction('load this food', async () => {
      const stored = await nutrientRepo.getForSavedFood(await getDatabase(), food.id);
      if (stored) setMicros({ per100g: stored.micros, source: stored.source });
    });
  };

  /** Shared by AFCD and Open Food Facts taps — both hand over a PendingEntry on a 100g basis. */
  const applyPendingEntry = (entry: PendingEntry, source: 'afcd' | 'barcode') => {
    setSelectedFood(null);
    setEntrySource(source);
    setConfidence(entry.confidence);
    setName(entry.name);
    setEnergyBasis(entry.energyBasis ?? null);
    setMicros(entry.microsPer100g ? { per100g: entry.microsPer100g, source: entry.microsSource ?? 'label' } : null);
    // AFCD/OFF hits carry their own `per100g` — use it verbatim. The
    // fallback derives a basis from the entry's own numbers rather than
    // inventing a zero basis, which would silently zero every macro the
    // first time the user touched grams.
    const basis =
      entry.per100g ??
      basisFromLoggedNumbers(entry.grams, {
        kcal: entry.kcal,
        protein_g: entry.protein_g,
        carbs_g: entry.carbs_g,
        fat_g: entry.fat_g,
      });
    const shown: FoodFormValues = {
      grams: formatDerivedNumber(entry.grams),
      kcal: formatDerivedNumber(entry.kcal),
      protein_g: formatDerivedNumber(entry.protein_g),
      carbs_g: formatDerivedNumber(entry.carbs_g),
      fat_g: formatDerivedNumber(entry.fat_g),
      per100g: basis ?? undefined,
    };
    setFields(shown);
    setPrefill({
      fields: shown,
      exact: {
        grams: entry.grams,
        kcal: entry.kcal,
        protein_g: entry.protein_g,
        carbs_g: entry.carbs_g,
        fat_g: entry.fat_g,
      },
    });
    clearSearch();
  };

  const clearSearch = () => {
    setQuery('');
    setSavedResults([]);
    setAfcdResults([]);
    setOffResults([]);
    setOffStatus('idle');
  };

  // A blank string coerces to 0 via Number(''), which also passes
  // Number.isFinite — parseRequiredNumber's blank check stops a cleared
  // field from silently logging as a real, distinct-from-empty zero.
  // grams/kcal have no legitimate 0 (a 0-kcal, 0-gram entry is not a real
  // food log), but protein/carbs/fat legitimately CAN be 0 (e.g. black
  // coffee has 0g fat) — the fix is requiring the field be non-blank and
  // parseable, not requiring it be positive.
  const num = (field: NumField): { valid: boolean; value: number | null } => parseRequiredNumber(fields[field]);

  /**
   * AUDIT FIX (arithmetic audit, point 6 — "nothing upstream can hand
   * computeTDEE a NaN, negative, or absurd intake"): `parseRequiredNumber`
   * only rejects blank/non-numeric text (by design), so a stray minus
   * sign in kcal/protein/carbs/fat previously passed `canSave` below and
   * would have been written straight into `food_entry`, then summed into
   * `day_intake` — corrupting the engine's actual input for that day. Pot
   * ingredients already guard against this (potActions.ts's
   * `ingredientRowIsValid`); this closes the same gap here. 0 stays valid
   * (a legitimate value — black coffee has 0g fat); only negative is
   * rejected.
   */
  const isNonNegative = (field: NumField): boolean => {
    const parsed = num(field);
    return parsed.valid && (parsed.value as number) >= 0;
  };

  // Atwater cross-check (src/lib/atwaterCheck.ts) — recomputed live from
  // whatever is currently typed/selected, exactly like ConfirmSheet's
  // per-row check. This screen is the second (and last) place a
  // PendingEntry can reach food_entry WITHOUT ever passing through
  // ConfirmSheet (search/AFCD/OFF results here populate these same
  // fields directly, and manual entry never used the sheet at all), so
  // it needs its own copy of the same human-beat check, not a shared
  // component — this screen owns its own field state and Save button.
  const gramsField = num('grams');
  const kcalField = num('kcal');
  const proteinField = num('protein_g');
  const carbsField = num('carbs_g');
  const fatField = num('fat_g');
  // Mirrors ConfirmSheet's `atwaterInputForRow`: a macro the picked result
  // never supplied is unknown (null), not 0, and the optional energy terms
  // (alcohol / polyols / fibre, per 100 g) scale to the grams being logged.
  const unknownMacros = new Set(energyBasis?.unknownMacros ?? []);
  const atwaterScale = gramsField.valid && (gramsField.value as number) > 0 ? (gramsField.value as number) / 100 : 0;
  const scaledTerm = (per100: number | undefined) => (per100 === undefined ? undefined : per100 * atwaterScale);
  const atwater = checkAtwaterConsistency({
    kcal: kcalField.valid ? kcalField.value : null,
    protein_g: unknownMacros.has('protein_g') ? null : proteinField.valid ? proteinField.value : null,
    carbs_g: unknownMacros.has('carbs_g') ? null : carbsField.valid ? carbsField.value : null,
    fat_g: unknownMacros.has('fat_g') ? null : fatField.valid ? fatField.value : null,
    alcohol_g: scaledTerm(energyBasis?.alcohol_g),
    polyols_g: scaledTerm(energyBasis?.polyols_g),
    fiber_g: scaledTerm(energyBasis?.fiber_g),
  });

  // PRD §6's energy rail, applied to the ABSOLUTE kcal this form collects.
  // Upstream lookups (barcode/OFF/label OCR) already run
  // `isPlausibleKcalPer100g` before anything reaches this screen, but
  // manual entry never did, and neither does a lookup result once the user
  // edits a field — these four inputs are the last word on what gets
  // written. A kJ panel typed into the kcal field (1,500 kcal for 100 g)
  // saved clean before this, with the grams sitting right beside it and
  // nothing comparing the two.
  const densityProblem =
    kcalField.valid && gramsField.valid && (gramsField.value as number) > 0
      ? checkEnergyDensity(kcalField.value as number, gramsField.value as number)
      : null;

  // A supplement or an unweighed pot serving has no weight; it must stay editable.
  const zeroGramsAllowed = original !== null && original.grams === 0;
  const gramsOk = gramsField.valid && ((gramsField.value as number) > 0 || (zeroGramsAllowed && gramsField.value === 0));
  const canSave =
    name.trim().length > 0 &&
    gramsOk &&
    densityProblem === null &&
    isNonNegative('kcal') &&
    isNonNegative('protein_g') &&
    isNonNegative('carbs_g') &&
    isNonNegative('fat_g');

  // Real empty state (PRD §7.2 "never dead-end the user"): only once every
  // tier has definitively finished, never while OFF is still loading.
  const hasAnyResults = savedResults.length > 0 || afcdResults.length > 0 || offResults.length > 0;
  const showEmptyState =
    !isEditing && query.trim().length > 0 && !hasAnyResults && offStatus !== 'loading';

  const handleSave = () =>
    singleFlight('save', async () => {
      if (!canSave) return;
      // canSave already guarantees every field below parses.
      const value = (field: NumField) => exactFormNumber(field, fields, prefill);
      const grams = value('grams');
      const numbers = {
        name: name.trim(),
        grams,
        kcal: value('kcal'),
        protein_g: value('protein_g'),
        carbs_g: value('carbs_g'),
        fat_g: value('fat_g'),
      };

      setSaving(true);
      const ok = await runAction('save this food', async () => {
        const db = await getDatabase();
        if (isEditing && entryId) {
          const mealChanged = mealType !== null && mealType !== original?.meal_type;
          await editFoodEntry(db, entryId, {
            date,
            ...numbers,
            mealType: mealChanged ? mealType : undefined,
            mealGroupId: mealChanged ? original?.meal_group_id : undefined,
          });
        } else if (selectedFood && !gramsChangedFromDefault(selectedFood, grams) && name.trim() === selectedFood.name) {
          await logQuickAdd(db, selectedFood, date, Date.now(), mealType ?? undefined);
        } else {
          await logManualEntry(db, {
            date,
            ...numbers,
            confidence,
            source: entrySource,
            saveToMyFoods: saveToMyFoods && !selectedFood,
            mealType,
            microsPer100g: micros?.per100g,
            microsSource: micros?.source,
          });
          if (selectedFood) await recordSavedFoodUse(db, selectedFood.id);
        }
      });
      setSaving(false);
      if (!ok) return;
      haptics.success();
      navigation.goBack();
    });

  // The delete shows its own "Undo" toast.
  const handleDelete = () =>
    singleFlight('save', async () => {
      if (!entryId) return;
      setSaving(true);
      const ok = await runAction('delete that', async () => deleteFoodEntry(await getDatabase(), entryId));
      setSaving(false);
      if (ok) navigation.goBack();
    });

  if (!loaded) return <View style={styles.screen} />;
  if (potPortion) return <PotPortionEdit entry={potPortion} />;

  const saveDisabled = !canSave;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <ScreenHeader
          title={isEditing ? 'Edit entry' : 'Add food'}
          subtitle={relativeDayLabel(date)}
          style={styles.header}
        />

        {!isEditing && (
          <>
            <TextInput
              style={styles.searchInput}
              value={query}
              maxLength={120}
              onChangeText={(text) => {
                setQuery(text);
                // Carry the typed text straight into Name as it's typed
                // (PRD §7.2: never dead-end the user) — if search comes
                // up empty, the field the user needs next is already
                // filled in rather than making them retype it.
                setSelectedFood(null);
                setEnergyBasis(null);
                setMicros(null);
                setEntrySource('manual');
                setPrefill(null);
                setName(text);
              }}
              placeholder="Search foods… e.g. sushi, rice, chicken breast"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Search foods"
            />

            {savedResults.length > 0 && (
              <ResultGroup
                label="Saved foods"
                rows={savedResults.map((food) => ({
                  key: food.id,
                  name: food.name,
                  meta: `${formatNumber(food.kcal_per_100g)} kcal per 100 g`,
                  onPress: () => applySavedFood(food),
                }))}
              />
            )}

            {afcdResults.length > 0 && (
              <ResultGroup
                label="Australian food database"
                rows={afcdResults.map((food) => ({
                  key: food.id,
                  name: food.name,
                  meta: `${formatNumber(food.kcal_per_100g)} kcal per 100 g`,
                  onPress: () => applyPendingEntry(afcdToEntry(food), 'afcd'),
                }))}
              />
            )}

            {(offResults.length > 0 || offStatus === 'loading' || offStatus === 'error') && (
              <ResultGroup
                label="Open Food Facts"
                loading={offStatus === 'loading'}
                errorText={offStatus === 'error' ? "Couldn't reach Open Food Facts. Try again, or type the numbers in below." : undefined}
                rows={offResults.map((entry, i) => ({
                  key: entry.barcode ?? `${entry.name}-${i}`,
                  name: entry.name,
                  meta: `${formatNumber(entry.kcal)} kcal per 100 g`,
                  onPress: () => applyPendingEntry(entry, 'barcode'),
                }))}
              />
            )}

            {showEmptyState && (
              <Text style={styles.emptyState}>
                No matches for &ldquo;{query.trim()}&rdquo;. Type the numbers in below.
              </Text>
            )}
          </>
        )}

        <Card style={styles.formCard}>
          <View style={[styles.labelRow, styles.firstLabelRow]}>
            <Text style={styles.label}>Name</Text>
          </View>
          <TextInput
            style={styles.textInput}
            value={name}
            onChangeText={setName}
            accessibilityLabel="Name"
            maxLength={120}
            placeholder="e.g. Chicken breast"
            placeholderTextColor={colors.textTertiary}
          />

          <View style={styles.row}>
            <NumericField label="Grams" value={fields.grams} onChange={(v) => setField('grams', v)} />
            <NumericField label="kcal" value={fields.kcal} onChange={(v) => setField('kcal', v)} />
          </View>
          <View style={styles.row}>
            <NumericField
              label="Protein g"
              dot={macroColors.protein}
              value={fields.protein_g}
              onChange={(v) => setField('protein_g', v)}
            />
            <NumericField
              label="Carbs g"
              dot={macroColors.carbs}
              value={fields.carbs_g}
              onChange={(v) => setField('carbs_g', v)}
            />
            <NumericField
              label="Fat g"
              dot={macroColors.fat}
              value={fields.fat_g}
              onChange={(v) => setField('fat_g', v)}
            />
          </View>

          {/* The rate the grams field recalculates from. */}
          {fields.per100g && (
            <Text style={styles.basisNote}>
              {formatNumber(fields.per100g.kcal)} kcal per 100 g. Change the grams and the rest recalculates.
            </Text>
          )}
        </Card>

        <View style={styles.mealRow}>
          {MEAL_TYPES.map((t) => (
            <Pill key={t} label={MEAL_TYPE_LABEL[t]} selected={t === mealType} onPress={() => setMealType(t)} />
          ))}
        </View>
        {original?.meal_group_id && <Text style={styles.mealHint}>Changing this moves the whole meal.</Text>}

        {/* Blocking, unlike the Atwater note below it, and the difference
            is deliberate. Atwater compares two of the user's own numbers
            against each other and is often just a rounding disagreeing —
            offerable, never enforced. This one says the entry is not a
            food: nothing edible exceeds 900 kcal/100 g, so the number
            cannot be what the user meant, and saving it would put a ~4x
            error straight into the day's intake (PRD §6 names this exact
            trap). Same shape as the rail the barcode and OCR paths
            already enforce. */}
        {densityProblem !== null && (
          <View style={styles.note}>
            <Text style={styles.noteText} accessibilityLiveRegion="polite">
              {formatEnergyDensityProblem(densityProblem, num('grams').value as number, num('kcal').value as number)}
            </Text>
          </View>
        )}

        {atwater.status === 'mismatch' && (
          <View style={styles.note}>
            <View style={styles.noteRow}>
              <Text style={[styles.noteText, styles.noteFlex]}>{formatAtwaterNote(atwater)}</Text>
              <InfoButton id="caloriesDontMatch" />
            </View>
            <Button
              label={`Use ${formatNumber(atwater.expectedKcal)} kcal instead`}
              variant="ghost"
              size="sm"
              onPress={() => setField('kcal', String(Math.round(atwater.expectedKcal)))}
              accessibilityHint={`Replaces the stated ${Math.round(atwater.statedKcal)} kcal with the macro-derived figure`}
              style={styles.noteButton}
            />
          </View>
        )}

        {!isEditing && !selectedFood && (
          <Card style={styles.saveToggleCard}>
            {/* Same words as ConfirmSheet's identical control — one action,
                one vocabulary. It names the destination because Foods
                stopped being a tab on 2026-09-26 (see navigation.ts), so
                "Saved" is otherwise a place the user has never been. */}
            <View style={styles.saveToggleText}>
              <Text style={styles.saveLabel}>Save for next time</Text>
              <Text style={styles.saveToggleHint}>Find it later with + under Saved foods</Text>
            </View>
            <Switch
              value={saveToMyFoods}
              onValueChange={(v) => {
                haptics.selection();
                setSaveToMyFoods(v);
              }}
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
              accessibilityLabel="Save for next time"
            />
          </Card>
        )}

        <View style={styles.actions}>
          {!canSave && <Text style={styles.mealHint}>Enter a name, grams above 0, and calories and macros.</Text>}
          <View style={styles.actionsRow}>
            <Button
              label="Cancel"
              variant="secondary"
              onPress={() => navigation.goBack()}
              style={styles.cancelButton}
            />
            <Button
              label={saving ? 'Saving…' : 'Save'}
              onPress={() => void handleSave()}
              disabled={saveDisabled && !saving}
              loading={saving}
              style={styles.saveButton}
            />
          </View>
          {isEditing && (
            <Button
              label="Delete entry"
              variant="ghost"
              onPress={() => void handleDelete()}
              disabled={saving}
              fullWidth
              style={styles.deleteButton}
            />
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function gramsChangedFromDefault(food: SavedFoodRow, grams: number): boolean {
  return Math.abs(grams - food.default_grams) > 0.5;
}

/**
 * One labelled group of search results (PRD §10 "Confidence always
 * visible" applied to search: grouping by source, not just a flat list,
 * is what lets the user see whether a number came from their own saved
 * foods, the bundled generic database, or a crowd-sourced OFF product).
 */
function ResultGroup({
  label,
  rows,
  loading,
  errorText,
}: {
  label: string;
  rows: { key: string; name: string; meta: string; onPress: () => void }[];
  loading?: boolean;
  errorText?: string;
}) {
  return (
    <View style={styles.resultsGroup}>
      <View style={styles.resultsGroupHeader}>
        <Text style={styles.resultsGroupLabel}>{label}</Text>
        {loading && <ActivityIndicator size="small" color={colors.textSecondary} />}
      </View>
      {errorText && <Text style={styles.resultsError}>{errorText}</Text>}
      {rows.length > 0 && (
        <Card padded={false} style={styles.resultsBox}>
          {rows.slice(0, 6).map((row, index) => (
            <Pressable
              key={row.key}
              onPress={row.onPress}
              style={({ pressed }) => [
                styles.resultRow,
                index > 0 && styles.resultDivider,
                pressed && styles.resultRowPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`${row.name}, ${row.meta}`}
            >
              <Text style={styles.resultName} numberOfLines={2}>
                {row.name}
              </Text>
              <Text style={styles.resultMeta}>{row.meta}</Text>
            </Pressable>
          ))}
        </Card>
      )}
    </View>
  );
}

function NumericField({
  label,
  value,
  onChange,
  dot,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** A macro's data hue as a legend dot beside the label. Decoration only. */
  dot?: string;
}) {
  return (
    <View style={styles.numericField}>
      <View style={styles.labelRow}>
        {dot !== undefined && <View style={[styles.dot, { backgroundColor: dot }]} />}
        <Text style={styles.label}>{label}</Text>
      </View>
      <TextInput
        style={[styles.textInput, styles.numericTextInput]}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={colors.textTertiary}
        selectTextOnFocus
        accessibilityLabel={label}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: spacing.gutter,
  },
  // ScreenHeader brings its own gutter; this screen's content already has one.
  header: {
    paddingHorizontal: 0,
    paddingBottom: spacing.md,
  },
  searchInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 52,
    marginBottom: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  resultsGroup: {
    marginBottom: spacing.xs,
  },
  resultsGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
  },
  resultsGroupLabel: {
    ...type.sectionLabel,
    color: colors.textSecondary,
  },
  resultsError: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  emptyState: {
    ...type.body,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  resultsBox: {
    marginBottom: spacing.sm,
  },
  resultRow: {
    minHeight: minTouchTarget,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  resultDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  resultRowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  resultName: {
    ...type.label,
    color: colors.text,
    flex: 1,
  },
  resultMeta: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  formCard: {
    marginTop: spacing.sm,
    paddingTop: spacing.xs,
  },
  label: {
    ...type.caption,
    color: colors.textSecondary,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  firstLabelRow: {
    marginTop: spacing.cozy,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
  },
  textInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  numericTextInput: {
    ...numeric,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  numericField: {
    flex: 1,
  },
  basisNote: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.cozy,
  },
  note: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.cozy,
    marginTop: spacing.sm,
    gap: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  noteText: {
    ...type.caption,
    color: colors.textSecondary,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  noteFlex: {
    flex: 1,
  },
  mealRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  mealHint: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  noteButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm,
  },
  saveToggleCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  saveToggleText: {
    flex: 1,
  },
  saveLabel: {
    ...type.label,
    color: colors.text,
  },
  saveToggleHint: {
    ...type.small,
    color: colors.textSecondary,
  },
  actions: {
    marginTop: spacing.lg,
    gap: spacing.sm,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  cancelButton: {
    flex: 1,
  },
  saveButton: {
    flex: 2,
  },
  deleteButton: {
    marginTop: spacing.xs,
  },
});
