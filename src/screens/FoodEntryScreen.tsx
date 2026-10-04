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
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { relativeDayLabel } from '../lib/localDate';
import { resolveCaptureDate } from '../lib/dateNav';
import * as foodRepo from '../db/repositories/foodRepo';
import type { SavedFoodRow } from '../db/types';
import { logManualEntry, logQuickAdd, editFoodEntry, deleteFoodEntry } from '../lib/foodEntryActions';
import { searchLocal, searchRemote, afcdToEntry } from '../lib/foodSources/searchCascade';
import type { AfcdFoodRow } from '../lib/foodSources/afcd';
import { parseRequiredNumber } from '../lib/numericInput';
import {
  applyFormGramsEdit,
  applyFormMacroEdit,
  basisFromLoggedNumbers,
  macroStringsFromBasis,
  type FoodFormValues,
} from '../lib/foodFormRecalc';
import { checkAtwaterConsistency, formatAtwaterNote } from '../lib/atwaterCheck';
import { checkEnergyDensity, formatEnergyDensityProblem, type PendingEntry } from '../lib/pendingEntry';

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
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(!isEditing);

  // Pre-fill from the existing entry when editing.
  useEffect(() => {
    if (!isEditing || !entryId) return;
    let cancelled = false;
    (async () => {
      const db = await getDatabase();
      const existing = await foodRepo.getEntry(db, entryId);
      if (!cancelled && existing) {
        setName(existing.name);
        // The entry being edited keeps its own numbers verbatim — this is
        // an edit form, so nothing here is a derived figure to round.
        // `per100g` is derived from those numbers (basisFromLoggedNumbers)
        // so that changing grams on an ALREADY-LOGGED entry recalculates
        // exactly the way changing grams on a fresh scan does — that was
        // the owner-reported gap ("same for all logged food"). A 0 g entry
        // yields no basis and simply behaves as it always did.
        const basis = basisFromLoggedNumbers(existing.grams, {
          kcal: existing.kcal,
          protein_g: existing.protein_g,
          carbs_g: existing.carbs_g,
          fat_g: existing.fat_g,
        });
        setFields({
          grams: String(existing.grams),
          kcal: String(Math.round(existing.kcal)),
          protein_g: String(Math.round(existing.protein_g)),
          carbs_g: String(Math.round(existing.carbs_g)),
          fat_g: String(Math.round(existing.fat_g)),
          per100g: basis ?? undefined,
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
  const runLocalSearch = useCallback(async (text: string) => {
    if (isEditing) return;
    if (text.trim().length === 0) {
      setSavedResults([]);
      setAfcdResults([]);
      return;
    }
    const db = await getDatabase();
    const { savedFood, afcd } = await searchLocal(db, text.trim());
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
    setSelectedFood(null);
    setEntrySource('manual');
    setFields((prev) => (field === 'grams' ? applyFormGramsEdit(prev, value) : applyFormMacroEdit(prev, field, value)));
  };

  const applySavedFood = (food: SavedFoodRow) => {
    setSelectedFood(food);
    setEntrySource('manual'); // saved_food entries always log via logQuickAdd/manual, never re-tagged afcd/barcode
    setName(food.name);
    const grams = food.default_grams;
    const per100g = {
      kcal: food.kcal_per_100g,
      protein_g: food.protein_per_100g,
      carbs_g: food.carbs_per_100g,
      fat_g: food.fat_per_100g,
    };
    setFields({
      grams: String(grams),
      ...macroStringsFromBasis(per100g, grams),
      // The saved food's REAL per-100g values, so editing grams here
      // rescales exactly (same convention as pendingEntryFromSavedFood).
      per100g,
    });
    clearSearch();
  };

  /** Shared by AFCD and Open Food Facts taps — both hand over a PendingEntry on a 100g basis. */
  const applyPendingEntry = (entry: PendingEntry, source: 'afcd' | 'barcode') => {
    setSelectedFood(null);
    setEntrySource(source);
    setName(entry.name);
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
    setFields({
      grams: String(entry.grams),
      kcal: String(Math.round(entry.kcal)),
      protein_g: String(Math.round(entry.protein_g)),
      carbs_g: String(Math.round(entry.carbs_g)),
      fat_g: String(Math.round(entry.fat_g)),
      per100g: basis ?? undefined,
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
  const kcalField = num('kcal');
  const proteinField = num('protein_g');
  const carbsField = num('carbs_g');
  const fatField = num('fat_g');
  const atwater = checkAtwaterConsistency({
    kcal: kcalField.valid ? kcalField.value : null,
    protein_g: proteinField.valid ? proteinField.value : null,
    carbs_g: carbsField.valid ? carbsField.value : null,
    fat_g: fatField.valid ? fatField.value : null,
  });

  // PRD §6's energy rail, applied to the ABSOLUTE kcal this form collects.
  // Upstream lookups (barcode/OFF/label OCR) already run
  // `isPlausibleKcalPer100g` before anything reaches this screen, but
  // manual entry never did, and neither does a lookup result once the user
  // edits a field — these four inputs are the last word on what gets
  // written. A kJ panel typed into the kcal field (1,500 kcal for 100 g)
  // saved clean before this, with the grams sitting right beside it and
  // nothing comparing the two.
  const gramsField = num('grams');
  const densityProblem =
    kcalField.valid && gramsField.valid && (gramsField.value as number) > 0
      ? checkEnergyDensity(kcalField.value as number, gramsField.value as number)
      : null;

  const canSave =
    name.trim().length > 0 &&
    num('grams').valid &&
    (num('grams').value as number) > 0 &&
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

  const handleSave = async () => {
    if (!canSave) return;
    // canSave already guarantees every field below parsed successfully.
    const grams = num('grams').value as number;
    const kcal = num('kcal').value as number;
    const protein_g = num('protein_g').value as number;
    const carbs_g = num('carbs_g').value as number;
    const fat_g = num('fat_g').value as number;

    setSaving(true);
    try {
      const db = await getDatabase();

      if (isEditing && entryId) {
        await editFoodEntry(db, entryId, {
          date,
          name: name.trim(),
          grams,
          kcal,
          protein_g,
          carbs_g,
          fat_g,
        });
      } else if (selectedFood && !gramsChangedFromDefault(selectedFood, grams)) {
        // Fast path: unmodified quick-add-equivalent tap on a search result.
        await logQuickAdd(db, selectedFood, date);
      } else {
        await logManualEntry(db, {
          date,
          name: name.trim(),
          grams,
          kcal,
          protein_g,
          carbs_g,
          fat_g,
          confidence: 'exact',
          source: entrySource,
          saveToMyFoods,
        });
      }
      navigation.goBack();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!entryId) return;
    setSaving(true);
    try {
      const db = await getDatabase();
      await deleteFoodEntry(db, entryId);
      navigation.goBack();
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return <View style={styles.screen} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text style={styles.title}>
          {isEditing ? 'Edit entry' : 'Add food'} — {relativeDayLabel(date)}
        </Text>

        {!isEditing && (
          <>
            <TextInput
              style={styles.searchInput}
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                // Carry the typed text straight into Name as it's typed
                // (PRD §7.2: never dead-end the user) — if search comes
                // up empty, the field the user needs next is already
                // filled in rather than making them retype it.
                setSelectedFood(null);
                setEntrySource('manual');
                setName(text);
              }}
              placeholder="Search foods… e.g. sushi, rice, chicken breast"
              placeholderTextColor={colors.textTertiary}
            />

            {savedResults.length > 0 && (
              <ResultGroup
                label="My foods"
                rows={savedResults.map((food) => ({
                  key: food.id,
                  name: food.name,
                  meta: `${Math.round(food.kcal_per_100g)} kcal/100g`,
                  onPress: () => applySavedFood(food),
                }))}
              />
            )}

            {afcdResults.length > 0 && (
              <ResultGroup
                label="Generic (AFCD)"
                rows={afcdResults.map((food) => ({
                  key: food.id,
                  name: food.name,
                  meta: `${Math.round(food.kcal_per_100g)} kcal/100g`,
                  onPress: () => applyPendingEntry(afcdToEntry(food), 'afcd'),
                }))}
              />
            )}

            {(offResults.length > 0 || offStatus === 'loading' || offStatus === 'error') && (
              <ResultGroup
                label="Open Food Facts"
                loading={offStatus === 'loading'}
                errorText={offStatus === 'error' ? "Couldn't reach Open Food Facts — try again or enter manually." : undefined}
                rows={offResults.map((entry, i) => ({
                  key: entry.barcode ?? `${entry.name}-${i}`,
                  name: entry.name,
                  meta: `${Math.round(entry.kcal)} kcal/100g`,
                  onPress: () => applyPendingEntry(entry, 'barcode'),
                }))}
              />
            )}

            {showEmptyState && (
              <Text style={styles.emptyState}>
                No matches for &ldquo;{query.trim()}&rdquo; — enter it manually below.
              </Text>
            )}
          </>
        )}

        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.textInput}
          value={name}
          onChangeText={(v) => {
            setSelectedFood(null);
            setEntrySource('manual');
            setName(v);
          }}
          placeholder="e.g. Chicken breast"
          placeholderTextColor={colors.textTertiary}
        />

        <View style={styles.row}>
          <NumericField label="Grams" value={fields.grams} onChange={(v) => setField('grams', v)} />
          <NumericField label="kcal" value={fields.kcal} onChange={(v) => setField('kcal', v)} />
        </View>
        <View style={styles.row}>
          <NumericField label="Protein g" value={fields.protein_g} onChange={(v) => setField('protein_g', v)} />
          <NumericField label="Carbs g" value={fields.carbs_g} onChange={(v) => setField('carbs_g', v)} />
          <NumericField label="Fat g" value={fields.fat_g} onChange={(v) => setField('fat_g', v)} />
        </View>

        {/* Says out loud what the form is doing: with a per-100g rate known,
            changing the grams field rewrites the calories and macros below
            it (foodFormRecalc.ts). The owner's report was that the
            recalculation "doesn't calculate at all" — showing the rate it
            calculates FROM is the honest, checkable version of that claim.
            Quiet and factual, not an alert (PRD §10). */}
        {fields.per100g && (
          <Text style={styles.basisNote}>
            {Math.round(fields.per100g.kcal)} kcal/100 g — change the grams and the calories and macros recalculate.
          </Text>
        )}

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
          <View style={styles.atwaterNote}>
            <Text style={styles.atwaterNoteText} accessibilityLiveRegion="polite">
              {formatEnergyDensityProblem(densityProblem, num('grams').value as number, num('kcal').value as number)}
            </Text>
          </View>
        )}

        {atwater.status === 'mismatch' && (
          <View style={styles.atwaterNote}>
            <Text style={styles.atwaterNoteText}>{formatAtwaterNote(atwater)}</Text>
            <Pressable
              onPress={() => setField('kcal', String(Math.round(atwater.expectedKcal)))}
              accessibilityRole="button"
              accessibilityLabel={`Use the macro-derived ${Math.round(atwater.expectedKcal)} kcal instead of the stated ${Math.round(atwater.statedKcal)} kcal`}
              style={({ pressed }) => [styles.atwaterButton, pressed && styles.atwaterButtonPressed]}
            >
              <Text style={styles.atwaterButtonText}>Use {Math.round(atwater.expectedKcal)} kcal instead</Text>
            </Pressable>
          </View>
        )}

        {!isEditing && (
          <View style={styles.saveToggleRow}>
            {/* Same words as ConfirmSheet's identical control — one action,
                one vocabulary. It names the destination because Foods
                stopped being a tab on 2026-09-26 (see navigation.ts), so
                "Saved" is otherwise a place the user has never been. */}
            <View style={styles.saveToggleText}>
              <Text style={styles.label}>Save for next time</Text>
              <Text style={styles.saveToggleHint}>Log it in one tap from ＋ → Saved</Text>
            </View>
            <Switch
              value={saveToMyFoods}
              onValueChange={setSaveToMyFoods}
              trackColor={{ false: colors.border, true: colors.accent }}
            />
          </View>
        )}

        <View style={styles.actions}>
          {isEditing && (
            <Pressable
              onPress={() => void handleDelete()}
              disabled={saving}
              style={({ pressed }) => [styles.deleteButton, pressed && styles.deleteButtonPressed]}
              accessibilityRole="button"
            >
              <Text style={styles.deleteText}>Delete</Text>
            </Pressable>
          )}
          <View style={styles.actionsRight}>
            <Pressable
              onPress={() => navigation.goBack()}
              style={({ pressed }) => [styles.cancelButton, pressed && styles.cancelButtonPressed]}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSave()}
              disabled={!canSave || saving}
              style={({ pressed }) => [
                styles.saveButton,
                pressed && !(!canSave || saving) && styles.saveButtonPressed,
                (!canSave || saving) && styles.saveButtonDisabled,
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSave || saving, busy: saving }}
            >
              {saving ? (
                <View style={styles.saveLoadingRow}>
                  <ActivityIndicator size="small" color={colors.background} />
                  <Text style={styles.saveText}>Saving…</Text>
                </View>
              ) : (
                <Text style={styles.saveText}>Save</Text>
              )}
            </Pressable>
          </View>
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
        {loading && <ActivityIndicator size="small" color={colors.textTertiary} />}
      </View>
      {errorText && <Text style={styles.resultsError}>{errorText}</Text>}
      {rows.length > 0 && (
        <View style={styles.resultsBox}>
          {rows.slice(0, 6).map((row) => (
            <Pressable
              key={row.key}
              onPress={row.onPress}
              style={({ pressed }) => [styles.resultRow, pressed && styles.resultRowPressed]}
            >
              <Text style={styles.resultName}>{row.name}</Text>
              <Text style={styles.resultMeta}>{row.meta}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function NumericField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={styles.numericField}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.textInput, styles.numericTextInput]}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={colors.textTertiary}
        selectTextOnFocus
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
    padding: spacing.lg,
  },
  title: {
    ...type.h2,
    color: colors.text,
    marginBottom: spacing.lg,
  },
  searchInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  resultsGroup: {
    marginBottom: spacing.xs,
  },
  resultsGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  resultsGroupLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
  },
  resultsError: {
    ...type.small,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  emptyState: {
    ...type.body,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  resultsBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    marginBottom: spacing.md,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  resultRow: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  resultRowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  resultName: {
    ...type.body,
    color: colors.text,
  },
  resultMeta: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
  },
  label: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
    marginTop: spacing.md,
  },
  textInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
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
    ...type.small,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  atwaterNote: {
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.md,
    gap: spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  atwaterNoteText: {
    ...type.small,
    color: colors.textSecondary,
  },
  atwaterButton: {
    alignSelf: 'flex-start',
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  atwaterButtonPressed: {
    opacity: 0.6,
  },
  atwaterButtonText: {
    ...type.caption,
    color: colors.accent,
    fontWeight: '600',
  },
  saveToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  saveToggleText: {
    flex: 1,
  },
  saveToggleHint: {
    ...type.small,
    color: colors.textTertiary,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.xl,
  },
  actionsRight: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginLeft: 'auto',
  },
  cancelButton: {
    minHeight: minTouchTarget,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  cancelButtonPressed: {
    backgroundColor: colors.surface,
  },
  cancelText: {
    ...type.body,
    color: colors.textSecondary,
  },
  deleteButton: {
    minHeight: minTouchTarget,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  deleteButtonPressed: {
    backgroundColor: colors.surface,
  },
  deleteText: {
    ...type.body,
    color: colors.textSecondary,
  },
  saveButton: {
    minHeight: minTouchTarget,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  saveButtonPressed: {
    opacity: 0.85,
  },
  saveButtonDisabled: {
    opacity: 0.4,
  },
  saveLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  saveText: {
    ...type.bodyStrong,
    color: colors.background,
  },
});
