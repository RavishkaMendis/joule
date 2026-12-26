// ═══════════════════════════════════════════════════════════════════════
// IngredientSearchModal — "build a pot from saved-food/AFCD/OFF search"
// (task brief, meal-prep workflow: "A Sri Lankan curry is mostly generic
// ingredients plus packaged goods, so all three routes matter" — this is
// the third route, alongside the ingredients photo and barcode scan).
//
// Reuses the FULL three-tier food lookup cascade
// (src/lib/foodSources/searchCascade.ts: saved_food -> bundled AFCD ->
// Open Food Facts text search) exactly as FoodEntryScreen's own search
// does — no new lookup logic, same debounce/cancellation/typed-miss
// handling for tier 3. Grouped by source (PRD §10 "Confidence always
// visible") so the user can see where each candidate number came from
// before picking one, mirroring FoodEntryScreen's ResultGroup treatment.
//
// Selecting a result does not immediately add an ingredient row: the
// user still has to say how many RAW grams of it went into the pot (PRD
// §7.5's raw-vs-cooked rule applies here too — a saved-food/AFCD/OFF hit
// is a per-100g basis, not a serving), so this modal has a second small
// step for that before handing back a finished (name, grams, macros,
// confidence) tuple. All the calling screen (PotCreateScreen) does with
// the result is turn it into one more editable ingredient row, exactly
// like a manually typed one.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, numeric, radii, spacing, type } from '../../lib/theme';
import { MODAL_KEYBOARD_BEHAVIOR } from '../../lib/keyboardBehavior';
import { Button, ListRow } from '../ui';
import { getDatabase } from '../../lib/db';
import { searchLocal, searchRemote } from '../../lib/foodSources/searchCascade';
import type { SavedFoodRow } from '../../db/types';
import type { AfcdFoodRow } from '../../lib/foodSources/afcd';
import { scaleFromPer100g, type EntryConfidence, type PendingEntry } from '../../lib/pendingEntry';
import { parseRequiredNumber } from '../../lib/numericInput';

type Per100g = NonNullable<PendingEntry['per100g']>;

/** How long to wait after the last keystroke before hitting Open Food Facts's network — same budget FoodEntryScreen uses (PRD §9.1's 10-second test must never feel like it's blocking typing). */
const OFF_SEARCH_DEBOUNCE_MS = 350;

/** Remote search status, surfaced in the UI so a slow/failed network call is visible rather than a silent gap where results should be. */
type RemoteStatus = 'idle' | 'loading' | 'ok' | 'error';

/** What this modal hands back — the calling screen turns it into a `PotIngredient`/`IngredientDraft` row. */
export type IngredientSearchResult = {
  name: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  confidence: EntryConfidence;
  /**
   * The per-100g basis these macros were scaled from (BUG FIX, task brief
   * #1: this used to be discarded here, so a search-hit ingredient row
   * had no basis left to rescale a later grams edit from). Always present
   * — every result in this modal (saved/AFCD/OFF) has a resolved
   * per-100g figure by construction.
   */
  per100g: Per100g;
};

type ResultRow = { key: string; name: string; per100g: Per100g; confidence: EntryConfidence; sourceLabel: 'Saved' | 'Australian food database' | 'Open Food Facts' };

function fromSavedFood(row: SavedFoodRow): ResultRow {
  return {
    key: `saved_${row.id}`,
    name: row.name,
    per100g: {
      kcal: row.kcal_per_100g,
      protein_g: row.protein_per_100g,
      carbs_g: row.carbs_per_100g,
      fat_g: row.fat_per_100g,
    },
    // A saved food's own numbers are whatever the user previously
    // confirmed — treated as ground truth, same as any other manual
    // entry in this app (foodEntryActions.ts's LEGACY_SAVED_FOOD_CONFIDENCE/logManualEntry default to 'exact'/'high').
    confidence: 'exact',
    sourceLabel: 'Saved',
  };
}

function fromAfcd(row: AfcdFoodRow): ResultRow {
  return {
    key: `afcd_${row.id}`,
    name: row.name,
    per100g: {
      kcal: row.kcal_per_100g,
      protein_g: row.protein_per_100g,
      carbs_g: row.carbs_per_100g,
      fat_g: row.fat_per_100g,
    },
    confidence: 'exact', // afcdRowToPendingEntry's own convention (src/lib/foodSources/afcd.ts)
    sourceLabel: 'Australian food database',
  };
}

/** Tier 3: an Open Food Facts search hit already carries its own honestly-assessed confidence (openFoodFacts.ts's `confidenceFor` — 'exact' only when the panel is complete, 'medium'/'low' otherwise) and per-100g basis (already through the kJ/kcal rail). */
function fromOff(entry: PendingEntry): ResultRow {
  return {
    key: entry.barcode ?? `off_${entry.name}`,
    name: entry.name,
    per100g: entry.per100g ?? { kcal: entry.kcal, protein_g: entry.protein_g, carbs_g: entry.carbs_g, fat_g: entry.fat_g },
    confidence: entry.confidence,
    sourceLabel: 'Open Food Facts',
  };
}

type Props = {
  visible: boolean;
  /** Whether this pot's weights are raw ingredients or the cooked dish. */
  basis: 'raw' | 'cooked';
  onClose: () => void;
  onPick: (result: IngredientSearchResult) => void;
  /**
   * BUG FIX (task brief #2: "Searching 'chicken' didn't let me find
   * chicken thighs... and I couldn't manually add"): PRD §7.2's "never
   * dead-end the user" applies to this modal too. Called with whatever
   * text the user had typed when they give up on search results —
   * PotCreateScreen turns it into a new manually-editable ingredient row
   * (its pre-existing "+ Add ingredient manually" row, prefilled with
   * this name) so the search text isn't thrown away and retyped, exactly
   * how FoodEntryScreen's own search->manual-entry carries the typed text
   * into the Name field rather than discarding it.
   */
  onManualEntry: (name: string) => void;
};

export function IngredientSearchModal({ visible, basis, onClose, onPick, onManualEntry }: Props) {
  const [query, setQuery] = useState('');
  const [savedResults, setSavedResults] = useState<ResultRow[]>([]);
  const [afcdResults, setAfcdResults] = useState<ResultRow[]>([]);
  const [offResults, setOffResults] = useState<ResultRow[]>([]);
  const [offStatus, setOffStatus] = useState<RemoteStatus>('idle');
  const [selected, setSelected] = useState<ResultRow | null>(null);
  const [gramsText, setGramsText] = useState('');

  // Tier 1 + 2: saved_food + AFCD, local and effectively instant — run on
  // every keystroke with no debounce, same as FoodEntryScreen.
  const localRequestId = useRef(0);
  const runLocalSearch = useCallback(async (q: string) => {
    const requestId = ++localRequestId.current;
    if (q.trim().length === 0) {
      setSavedResults([]);
      setAfcdResults([]);
      return;
    }
    try {
      const db = await getDatabase();
      const local = await searchLocal(db, q);
      // A slow earlier keystroke must not overwrite a newer one.
      if (localRequestId.current !== requestId) return;
      setSavedResults(local.savedFood.map(fromSavedFood));
      setAfcdResults(local.afcd.map(fromAfcd));
    } catch (e) {
      console.error('[IngredientSearchModal] local search', e);
    }
  }, []);

  // Tier 3: Open Food Facts, debounced and cancellable — the requestId
  // guard discards any response that arrives after a newer query has
  // superseded it, and a network failure resolves to a typed miss (empty
  // results + `offStatus: 'error'`) rather than throwing (searchRemote /
  // searchOpenFoodFacts never throw).
  const offRequestId = useRef(0);
  useEffect(() => {
    const text = query.trim();
    if (!visible || text.length === 0) {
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
          setOffResults(result.results.map(fromOff));
          setOffStatus('ok');
        } else {
          setOffResults([]);
          setOffStatus('error');
        }
      });
    }, OFF_SEARCH_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [query, visible]);

  const runSearch = useCallback(
    (q: string) => {
      setQuery(q);
      void runLocalSearch(q);
    },
    [runLocalSearch]
  );

  const reset = useCallback(() => {
    setQuery('');
    setSavedResults([]);
    setAfcdResults([]);
    setOffResults([]);
    setOffStatus('idle');
    setSelected(null);
    setGramsText('');
  }, []);

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleManualEntry = () => {
    const typed = query.trim();
    reset();
    onManualEntry(typed);
  };

  const parsedGrams = parseRequiredNumber(gramsText);
  const canAdd = selected !== null && parsedGrams.valid && parsedGrams.value > 0;

  const handleAdd = () => {
    if (!selected || !parsedGrams.valid) return;
    const grams = parsedGrams.value;
    const macros = scaleFromPer100g(selected.per100g, grams);
    onPick({ name: selected.name, grams, ...macros, confidence: selected.confidence, per100g: selected.per100g });
    reset();
  };

  // Real empty state (PRD §7.2 "never dead-end the user"): only once every
  // tier has definitively finished, never while OFF is still loading —
  // same rule FoodEntryScreen's own search uses.
  const hasAnyResults = savedResults.length > 0 || afcdResults.length > 0 || offResults.length > 0;
  const showEmptyState = query.trim().length > 0 && !hasAnyResults && offStatus !== 'loading';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={handleClose} transparent statusBarTranslucent>
      {/* A Modal is its own native window, so the app-level keyboard setting never
          reaches it: without this the grams field (autoFocus, bottom sheet) sits
          under the keypad. See src/lib/keyboardBehavior.ts. */}
      <KeyboardAvoidingView style={styles.backdrop} behavior={MODAL_KEYBOARD_BEHAVIOR}>
        <View style={styles.sheet}>
          <View style={styles.grabber} />
          {selected ? (
            <>
              <Text style={styles.title}>{selected.name}</Text>
              <Text style={styles.hint}>
                {basis === 'cooked' ? 'Grams of this in the pot, cooked' : 'RAW grams that went in, before cooking'}
              </Text>
              <View style={styles.gramsRow}>
                <TextInput
                  style={styles.gramsInput}
                  value={gramsText}
                  onChangeText={setGramsText}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.textTertiary}
                  autoFocus
                  accessibilityLabel={basis === 'cooked' ? 'Cooked grams' : 'Raw grams'}
                />
                <Text style={styles.unit}>g</Text>
              </View>
              {parsedGrams.valid && parsedGrams.value > 0 && (
                <Text style={styles.estimate}>
                  ≈ {Math.round(scaleFromPer100g(selected.per100g, parsedGrams.value).kcal)} kcal
                </Text>
              )}
              <View style={styles.actions}>
                <Button label="Back to search" variant="ghost" onPress={() => setSelected(null)} />
                <Button label="Add ingredient" onPress={handleAdd} disabled={!canAdd} style={styles.addButton} />
              </View>
            </>
          ) : (
            <>
              <Text style={styles.title}>Find an ingredient</Text>
              <TextInput
                style={styles.searchInput}
                value={query}
                onChangeText={runSearch}
                placeholder="e.g. rice, lentils, chicken breast…"
                placeholderTextColor={colors.textTertiary}
                autoFocus
                accessibilityLabel="Search foods"
              />
              <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
                {savedResults.length > 0 && <ResultGroup label="Saved" rows={savedResults} onPick={setSelected} />}
                {afcdResults.length > 0 && <ResultGroup label="Australian food database" rows={afcdResults} onPick={setSelected} />}
                {(offResults.length > 0 || offStatus === 'loading' || offStatus === 'error') && (
                  <ResultGroup
                    label="Open Food Facts"
                    rows={offResults}
                    onPick={setSelected}
                    loading={offStatus === 'loading'}
                    errorText={offStatus === 'error' ? "Couldn’t reach Open Food Facts. Check your connection." : undefined}
                  />
                )}
                {showEmptyState && <Text style={styles.emptyText}>No matches. Try a shorter word.</Text>}
              </ScrollView>
              {/* PRD §7.2 "never dead-end the user" — always available once
                  something's typed, not just on a total miss: the right
                  match might legitimately not be in saved/AFCD/OFF at all
                  (a homemade spice mix, a local butcher's cut), and the
                  user shouldn't have to cancel out and retype the name. */}
              {query.trim().length > 0 && (
                <Button
                  label={`Add “${query.trim()}” by hand`}
                  variant="secondary"
                  size="sm"
                  onPress={handleManualEntry}
                  fullWidth
                />
              )}
              <Button label="Cancel" variant="ghost" onPress={handleClose} fullWidth />
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * One labelled group of search results (PRD §10 "Confidence always
 * visible" applied to search: grouping by source is what lets the user
 * see whether a candidate came from their own saved foods, the bundled
 * generic database, or a crowd-sourced OFF product) — same treatment as
 * FoodEntryScreen's own ResultGroup.
 */
function ResultGroup({
  label,
  rows,
  onPick,
  loading,
  errorText,
}: {
  label: string;
  rows: ResultRow[];
  onPick: (row: ResultRow) => void;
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
      {rows.slice(0, 6).map((row) => (
        <ListRow
          key={row.key}
          title={row.name}
          subtitle={`${Math.round(row.per100g.kcal)} kcal/100g`}
          divider
          onPress={() => onPick(row)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  resultsGroup: {
    marginBottom: spacing.sm,
  },
  resultsGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  resultsGroupLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
  },
  resultsError: {
    ...type.small,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  sheet: {
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    maxHeight: '80%',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.borderStrong,
    marginBottom: spacing.md,
  },
  addButton: { minWidth: 160 },
  title: {
    ...type.h2,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  hint: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  searchInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    marginBottom: spacing.sm,
  },
  list: {
    marginBottom: spacing.sm,
  },
  emptyText: {
    ...type.body,
    color: colors.textSecondary,
    paddingVertical: spacing.md,
  },
  gramsRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  gramsInput: {
    ...type.display,
    ...numeric,
    color: colors.text,
    borderBottomWidth: 2,
    borderBottomColor: colors.accent,
    minWidth: 120,
    paddingVertical: spacing.xs,
  },
  unit: {
    ...type.h2,
    color: colors.textSecondary,
  },
  estimate: {
    ...type.body,
    ...numeric,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
});
