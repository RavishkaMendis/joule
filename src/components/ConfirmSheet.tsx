// ═══════════════════════════════════════════════════════════════════════
// ConfirmSheet — THE one shared confirmation sheet (PRD §7).
//
// "Five paths, ONE shared confirmation sheet. Every path produces the
// same intermediate object. Build the sheet once, build it well. Every
// input method is then just a different way to populate it."
//
// Implements `ConfirmSheetProps` from src/lib/pendingEntry.ts EXACTLY —
// that file is the shared contract every AI path (label OCR, meal photo,
// pot ingredients) renders this same sheet through. Do not fork it.
//
// Layout (polish-pass fix): this used to render as a bottom-anchored
// sheet capped at 90% height, which left the top third of the screen
// empty with 4-5 rows and made reviewing/editing macros feel cramped
// into the lower half. Reviewing 5 rows of macros is a task surface, not
// a quick yes/no confirmation, so it now reads as a full-height screen
// within the same `Modal` (still a `Modal` — the four capture screens
// render it directly and re-routing it to a navigation screen is out of
// scope for this pass): a pinned header (title + item count + meal
// controls), a body ScrollView that owns the remaining height, and a
// footer (Cancel / Log N) pinned to the bottom. `useSafeAreaInsets` pads
// the header's top and the footer's bottom directly, since this Modal's
// content sits outside the presenting screen's own safe-area padding.
//
// Responsibilities baked in here per the task brief:
//   - Every field editable, including `grams` — when `per100g` is known,
//     editing grams re-derives kcal/protein/carbs/fat live via
//     `scaleFromPer100g` rather than scaling stale absolute numbers
//     (this is what keeps a barcode/label-OCR edit numerically honest).
//   - Confidence is visible per row (PRD §10) using the existing
//     `colors.confidence` ladder — never red, never a pass/fail signal.
//   - `assumptions` surfaced verbatim when present (PRD §8: "Assumed
//     1 tbsp oil ≈ 14g" builds trust and catches errors).
//   - Atwater cross-check (src/lib/atwaterCheck.ts) — every row's stated
//     kcal is cross-checked live against 4·protein+4·carbs+9·fat as the
//     user edits it. On a mismatch, a neutral, factual note shows BOTH
//     figures and a "use the macro-derived kcal instead" button — never a
//     silent correction (this is the human-beat gate PRD §7 requires; the
//     app surfaces the disagreement, the user decides). This is the exact
//     class of bug the coconut-water incident was: a barcode's stated
//     kcal silently wrong by ~4x while its macros were correct the whole
//     time. Recomputed from the row's CURRENT (post-multiplier, post-edit)
//     absolute values, not a fixed per-100g basis — that's what makes it
//     catch an error that only becomes a large absolute discrepancy once
//     scaled to the quantity actually being logged.
//   - Micronutrients (src/lib/nutrients.ts): a row's `microsPer100g` is
//     written to `food_nutrient` against the new entry, and against the
//     saved food when "Save for next time" is on. Absent -> nothing is
//     written; unknown is never stored as zero.
//   - The Atwater input also carries alcohol / sugar alcohols / fibre
//     (`energyBasis`) and treats a macro the source never supplied as
//     unknown rather than 0 — see `atwaterInputForRow`.
//   - Per-row "Save for next time" toggle — writes `saved_food` on confirm
//     so the personal library grows (PRD §7.3). Rendered with the NAME,
//     not at the foot of the row — see the comment at its render site for
//     why its old position made it invisible in practice.
//   - `fallbackAction` rendered prominently so a barcode miss can offer
//     label OCR in the same flow rather than dead-ending (PRD §7.2).
//   - Confirm writes via foodRepo.addEntry (+ addSavedFood for toggled
//     rows) for `date`. foodRepo.addEntry triggers
//     intakeRepo.recomputeDay itself — this component must NOT call it
//     again.
//
// Quantity multiplier / portion fraction ("I ate 2 of these" / "I only
// ate half") — one mechanism, per `applyQuantityMultiplier` in
// pendingEntry.ts: a fraction is a multiplier below 1. ×2 is a single tap
// (PRD §9.1's 10-second test governs this sheet) reachable directly on
// every row's chip strip (½ ⅓ ¾ ×1 ×2 ×3) — no extra "expand" tap in the
// way. A row sitting at ×1 stays visually quiet: the ×1 chip is unstyled/
// low-contrast and no effective-grams readout is shown, so a normal
// one-item log with no adjustment looks exactly like the sheet did
// before this feature existed.
//
// Add missing items (PRD §7.5 — cooking oil is the single largest hidden
// variable a vision model cannot see) — a footer "+ Add item" control
// offers one-tap oil/ghee presets plus a freeform manual row, both marked
// `high` confidence (a stated quantity beats a model guess) rather than
// `low`, and never promoted to `exact` (reserved for barcode/label data).
//
// Meal grouping / naming (schema v2) — when a capture yields 2+ items,
// the sheet offers a "meal name" field pre-filled with a suggestion
// (`suggestMealName`, derived from the confirmed item list — see that
// module's header for why it derives from items rather than threading
// MealPhotoScreen's typed `textNote`: that screen is owned by a
// concurrent agent and out of scope to edit here). On confirm, every row
// in a 2+-item capture is written with a shared, freshly-generated
// `meal_group_id` and the same `meal_name`, so Today can collapse them
// into one row. A single-item capture gets neither — no meal-name field
// is shown, and its `meal_group_id` stays null — so the fast path (PRD
// §9.1's 10-second test) is completely unaffected by this feature.
//
// Meal type (breakfast/lunch/dinner/snack) is a single one-tap selector
// for the WHOLE sheet (not per-row — one capture is one meal, whichever
// number of components a photo/voice note explodes it into), defaulted
// from time-of-day via `defaultMealTypeForNow` (see mealType.ts for the
// exact hour thresholds) but always user-editable before confirming.
//
// Serving ⇄ grams unit toggle (task brief complaint #1: "It logs grams,
// not serving size, and there's no way to change it") — rendered per-row,
// only when the source resolved a `servingBasis` (today: barcode/Open
// Food Facts via servingSize.ts). `toDraft` calls `initializeServingDisplay`
// so a row with serving data DEFAULTS to serving mode showing 1 serving's
// resolved grams — the multiplier chips then already mean SERVINGS with
// zero changes to `applyQuantityMultiplier` itself, because the row's
// pinned `baseline` is one serving's worth of grams/macros rather than
// the usual 100g reference row; ×2 scales that baseline by 2, i.e. "2
// servings", via the exact same function every other row's ×2 goes
// through. Toggling units (`toggleDisplayUnit`) never touches grams,
// macros, or confidence — it only flips which label/gram-equivalent
// readout is shown next to the (unchanged) multiplier chips. This
// composes with continuous barcode scanning (BarcodeScanScreen) exactly
// like any other multi-item capture: each scanned row keeps its own
// independent serving/gram state, and the meal-grouping machinery above
// has no idea any of this exists.
// ═══════════════════════════════════════════════════════════════════════

import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { surfaceCard } from '../lib/cardStyle';
import type { ConfirmSheetProps, EntryConfidence, PendingEntry, QuickAddPreset } from '../lib/pendingEntry';
import {
  applyGramsEdit,
  applyMultiplierWithPromotion,
  blankManualEntry,
  formatServingQuantity,
  getBaseline,
  initializeServingDisplay,
  pendingEntryFromQuickAdd,
  QUICK_ADD_PRESETS,
  toggleDisplayUnit,
} from '../lib/pendingEntry';
import { getDatabase } from '../lib/db';
import * as foodRepo from '../db/repositories/foodRepo';
import * as nutrientRepo from '../db/repositories/nutrientRepo';
import { generateId } from '../lib/ids';
import { checkAtwaterConsistency, formatAtwaterNote } from '../lib/atwaterCheck';
import { suggestMealName } from '../lib/mealName';
import { defaultMealTypeForNow, MEAL_TYPES, MEAL_TYPE_LABEL } from '../lib/mealType';
import type { MealType } from '../db/types';
import { parseRequiredNumber, resolveNumericFieldText } from '../lib/numericInput';
import { inTransaction } from '../lib/transaction';
import { confidenceLabel } from '../lib/confidenceLabels';

/** Editable draft of a single row. Mirrors PendingEntry plus per-row UI-only state. */
type RowDraft = PendingEntry & {
  saveToMyFoods: boolean;
  /**
   * Confidence exactly as the source (model/lookup) reported it, before
   * any user-asserted quantity edit. Promotion (see
   * `promoteConfidenceForUserQuantity`) always applies to *this* fixed
   * value, not to `row.confidence` as it stands mid-edit — otherwise
   * every keystroke while typing a new grams value would re-promote an
   * already-promoted confidence (low → medium → high across two
   * keystrokes for one edit), which overstates a single user assertion.
   */
  originalConfidence: EntryConfidence;
};

/** One-tap multiplier options. Fractions and whole multipliers share the same control. */
const MULTIPLIER_OPTIONS: { label: string; value: number }[] = [
  { label: '½', value: 0.5 },
  { label: '⅓', value: 1 / 3 },
  { label: '¾', value: 0.75 },
  { label: '×1', value: 1 },
  { label: '×2', value: 2 },
  { label: '×3', value: 3 },
];

/**
 * Builds a row draft, resolving the initial serving/gram display via
 * `initializeServingDisplay` (task brief: "Default to 1 serving when
 * serving data exists, grams otherwise"). This is a no-op for the vast
 * majority of entries (no `servingBasis`), so every existing caller's
 * row looks exactly as it did before this feature existed.
 */
function toDraft(entry: PendingEntry): RowDraft {
  const initialized = initializeServingDisplay(entry);
  return { ...initialized, saveToMyFoods: false, originalConfidence: initialized.confidence };
}

function toPendingEntry(row: RowDraft): PendingEntry {
  return {
    name: row.name,
    grams: row.grams,
    kcal: row.kcal,
    protein_g: row.protein_g,
    carbs_g: row.carbs_g,
    fat_g: row.fat_g,
    confidence: row.confidence,
    source: row.source,
    per100g: row.per100g,
    assumptions: row.assumptions,
    rawInput: row.rawInput,
    barcode: row.barcode,
    baseline: row.baseline,
    quantityMultiplier: row.quantityMultiplier,
    servingBasis: row.servingBasis,
    displayUnit: row.displayUnit,
    microsPer100g: row.microsPer100g,
    microsSource: row.microsSource,
    energyBasis: row.energyBasis,
  };
}

/**
 * The Atwater input for one row — the current absolute kcal/macros plus
 * the energy that no macro column holds (alcohol, sugar alcohols, fibre),
 * which the source reports per 100 g and so is scaled to the row's current
 * grams. A macro the source never supplied (`energyBasis.unknownMacros`)
 * is passed as null: the row stores 0 for it, but 0 is a column default,
 * not a measurement, and checking it as one reads a bare "70 kcal" as a
 * 0P/0C/0F contradiction. Exported for tests (no renderer in this repo).
 */
export function atwaterInputForRow(row: PendingEntry): Parameters<typeof checkAtwaterConsistency>[0] {
  const basis = row.energyBasis;
  const unknown = new Set(basis?.unknownMacros ?? []);
  const scale = Number.isFinite(row.grams) && row.grams > 0 ? row.grams / 100 : 0;
  const scaled = (per100: number | undefined) => (per100 === undefined ? undefined : per100 * scale);
  return {
    kcal: row.kcal,
    protein_g: unknown.has('protein_g') ? null : row.protein_g,
    carbs_g: unknown.has('carbs_g') ? null : row.carbs_g,
    fat_g: unknown.has('fat_g') ? null : row.fat_g,
    alcohol_g: scaled(basis?.alcohol_g),
    polyols_g: scaled(basis?.polyols_g),
    fiber_g: scaled(basis?.fiber_g),
  };
}

/** The sheet register of the one shared label vocabulary — see src/lib/confidenceLabels.ts for why the noun is present here and absent in dense lists. */
const CONFIDENCE_LABEL: Record<EntryConfidence, string> = {
  exact: confidenceLabel('exact'),
  high: confidenceLabel('high'),
  medium: confidenceLabel('medium'),
  low: confidenceLabel('low'),
};

/**
 * Re-derives macros from a direct grams edit via the pure
 * `applyGramsEdit` (per100g re-derivation when known, rebase, and
 * confidence promotion anchored to the row's `originalConfidence` — see
 * that function's doc for why the anchor matters: this runs on every
 * keystroke, and promoting from the row's own current confidence each
 * time would over-promote across a multi-digit edit).
 */
function rescaleForGrams(row: RowDraft, grams: number): RowDraft {
  return { ...row, ...applyGramsEdit(row, grams, row.originalConfidence) };
}

/**
 * Applies a one-tap multiplier/fraction chip via the pure
 * `applyMultiplierWithPromotion`, anchored to the row's
 * `originalConfidence` so switching between chips (×2, then ×3, then ½)
 * is always a single promotion from the source's original rating.
 */
function applyMultiplierToRow(row: RowDraft, multiplier: number): RowDraft {
  return { ...row, ...applyMultiplierWithPromotion(row, multiplier, row.originalConfidence) };
}

/**
 * Flips a row's serving/grams display via the pure `toggleDisplayUnit`.
 * Confidence is untouched (this function's return spread does not
 * include `confidence` at all) — a unit change must never move the
 * confidence ladder (task brief: "do not let a unit change alter
 * confidence"), unlike a grams-edit or multiplier tap which are user
 * quantity ASSERTIONS. Toggling units is not an assertion about quantity,
 * it's just a different lens on the same amount.
 */
function toggleUnitForRow(row: RowDraft): RowDraft {
  return { ...row, ...toggleDisplayUnit(row) };
}

/**
 * Whether the primary action may fire. Pure, and exported, so the
 * post-commit lockout is testable without a renderer (this repo's Jest
 * config has no @testing-library/react-native — see macroProgress.test.ts).
 *
 * Three independent reasons to refuse, and `committedEver` is the one that
 * is easy to lose:
 *
 *   - `canConfirm` false — the rows do not (yet) describe a real meal.
 *   - `saving` — a save is already in flight; a second tap would run the
 *     insert loop twice.
 *   - `committedEver` — the rows ARE in `food_entry` and only the caller's
 *     bookkeeping failed. Re-firing would re-insert every row with a fresh
 *     id: a duplicated meal straight into `day_intake`, and from there into
 *     the engine, with nothing on screen looking wrong. The error copy told
 *     the owner not to do it; this makes it impossible.
 *
 * Kept as one predicate rather than three inlined copies of the same
 * boolean across `disabled`, the pressed-style guard, and
 * `accessibilityState` — three copies is three chances for them to drift,
 * and a button that is visually disabled but still fires is worse than
 * either state alone.
 */
export function canSubmitConfirm(state: {
  canConfirm: boolean;
  saving: boolean;
  committedEver: boolean;
}): boolean {
  return state.canConfirm && !state.saving && !state.committedEver;
}

export function ConfirmSheet({ entries, date, onConfirm, onCancel, fallbackAction }: ConfirmSheetProps) {
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState<RowDraft[]>(() => entries.map(toDraft));
  const [saving, setSaving] = useState(false);
  /**
   * Set when `handleConfirm` fails. Until this existed the whole confirm
   * path was a bare `try/finally` with no `catch` (and no error boundary
   * anywhere above it), so a mid-loop failure left the sheet open, said
   * nothing, and silently left the rows that HAD been written in the log —
   * the user would either tap Confirm again and duplicate them, or back
   * out believing nothing had saved. Neither is recoverable by hand.
   */
  const [saveError, setSaveError] = useState<string | null>(null);
  /**
   * True once a confirm has actually committed. Only used to relabel the
   * dismiss button: after a commit, "Cancel" reads as "discard what I just
   * logged", which is the opposite of what it now does. The failure path
   * that makes this matter is "committed, but `onConfirm` then threw" —
   * see `handleConfirm`.
   */
  const [committedEver, setCommittedEver] = useState(false);

  // Meal naming only makes sense for a multi-item capture — a single
  // barcode/label/manual entry must not demand a name (PRD §9.1's
  // 10-second test: that would add a mandatory extra field to the fast
  // path for every ordinary single-item log). `mealName` starts at the
  // derived suggestion but is fully user-editable/replaceable before
  // confirming, exactly like every other field in this sheet.
  const [mealName, setMealName] = useState<string>(() => (entries.length >= 2 ? suggestMealName(entries) : ''));
  const [mealType, setMealType] = useState<MealType>(() => defaultMealTypeForNow());

  // Keep in sync if the caller supplies a new `entries` list (e.g. a fresh
  // scan/capture while the sheet is already mounted).
  const entriesKey = useMemo(() => entries.map((e) => `${e.name}|${e.grams}|${e.source}`).join('~'), [entries]);
  const [lastEntriesKey, setLastEntriesKey] = useState(entriesKey);
  if (entriesKey !== lastEntriesKey) {
    setLastEntriesKey(entriesKey);
    setRows(entries.map(toDraft));
    setMealName(entries.length >= 2 ? suggestMealName(entries) : '');
  }

  const isMultiItem = rows.length >= 2;

  // kcal/protein/carbs/fat legitimately CAN be 0 (e.g. black coffee has
  // 0g fat) — unlike grams, they must not additionally require `> 0`, only
  // that the field is actually present (Number.isFinite, which NaN — the
  // sentinel a cleared field is stored as, see updateNumericField below —
  // always fails). Blank must block confirm rather than silently
  // confirming a fabricated 0, exactly like grams already does.
  //
  // AUDIT FIX (arithmetic audit, point 6 — "nothing upstream can hand
  // computeTDEE a NaN, negative, or absurd intake"): none of these four
  // fields may be NEGATIVE either. `parseRequiredNumber` only rejects
  // blank/non-numeric text (by design — see its own doc), so a stray
  // minus sign typed into kcal/protein/carbs/fat previously passed every
  // check here and would have been summed straight into that day's
  // `day_intake` row, silently corrupting the engine's actual input. Pot
  // ingredients already had this exact guard (potActions.ts's
  // `ingredientRowIsValid`); this closes the same gap for the food_entry
  // path everything else in the app ultimately feeds through.
  const canConfirm =
    rows.length > 0 &&
    rows.every(
      (r) =>
        r.name.trim().length > 0 &&
        Number.isFinite(r.grams) &&
        r.grams > 0 &&
        Number.isFinite(r.kcal) &&
        r.kcal >= 0 &&
        Number.isFinite(r.protein_g) &&
        r.protein_g >= 0 &&
        Number.isFinite(r.carbs_g) &&
        r.carbs_g >= 0 &&
        Number.isFinite(r.fat_g) &&
        r.fat_g >= 0
    );

  // Single source of truth for "may the primary action fire" — see
  // `canSubmitConfirm`. `handleConfirm` checks it too, so the lockout
  // holds even if a caller reaches the function another way.
  const submitEnabled = canSubmitConfirm({ canConfirm, saving, committedEver });

  const updateRow = (index: number, patch: Partial<RowDraft>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const updateGrams = (index: number, gramsText: string) => {
    // Blank/invalid text is stored as NaN, not 0 — Number('') is 0, which
    // IS Number.isFinite-true, so without this the field would silently
    // read back as a real, deliberately-entered zero the instant it's
    // cleared. NaN round-trips back to an empty string display via
    // Field's `Number.isFinite(row.grams) ? String(row.grams) : ''` below.
    const parsed = parseRequiredNumber(gramsText);
    const grams = parsed.valid ? parsed.value : NaN;
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== index) return r;
        if (!Number.isFinite(grams)) return { ...r, grams: NaN };
        return rescaleForGrams(r, grams);
      })
    );
  };

  const updateNumericField = (index: number, field: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g', text: string) => {
    // Same NaN-sentinel fix as updateGrams — a cleared kcal/macro field
    // must not silently become a real 0 (PRD §7.5: a corrupted kcal here
    // poisons kcal_per_g for every pot serving derived from it; the same
    // trap applies to any confirmed entry). 0 is still a legitimate,
    // explicitly-typed value (isBlankOrInvalidNumber only rejects blank/
    // unparseable text, never "0").
    const parsed = parseRequiredNumber(text);
    const value = parsed.valid ? parsed.value : NaN;
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, [field]: value } as RowDraft;
        // Typing a macro the source never supplied makes it a real figure:
        // from then on the cross-check may use it.
        if (field !== 'kcal' && r.energyBasis?.unknownMacros?.includes(field)) {
          next.energyBasis = {
            ...r.energyBasis,
            unknownMacros: r.energyBasis.unknownMacros.filter((m) => m !== field),
          };
        }
        return next;
      })
    );
  };

  const removeRow = (index: number) => {
    setRows((prev) => prev.filter((_, i) => i !== index));
  };

  const updateMultiplier = (index: number, multiplier: number) => {
    setRows((prev) => prev.map((r, i) => (i === index ? applyMultiplierToRow(r, multiplier) : r)));
  };

  const toggleUnit = (index: number) => {
    setRows((prev) => prev.map((r, i) => (i === index ? toggleUnitForRow(r) : r)));
  };

  const addQuickAdd = (preset: QuickAddPreset) => {
    setRows((prev) => [...prev, toDraft(pendingEntryFromQuickAdd(preset))]);
  };

  const addManualRow = () => {
    setRows((prev) => [...prev, toDraft(blankManualEntry())]);
  };

  const handleConfirm = async () => {
    if (!submitEnabled) return;
    setSaving(true);
    setSaveError(null);

    // Distinguishes "the write failed" from "the write landed but the
    // caller's own bookkeeping failed" — the two need different words,
    // because telling someone nothing saved when it did is as harmful as
    // the silent case this replaced.
    let committed = false;

    try {
      const db = await getDatabase();
      const loggedAt = Date.now();

      // A shared meal_group_id links every row of a multi-item capture so
      // Today can collapse them into one row (see mealGrouping.ts). A
      // single-item capture gets no group at all — it must render exactly
      // as a standalone entry always has, not as a one-member "group".
      // Generated once per confirm, not per row, and not hoisted above
      // this function: a group id must be fresh for every save, never
      // reused across an earlier cancelled/edited attempt in the same
      // sheet session.
      const mealGroupId = isMultiItem ? generateId('meal') : null;
      const trimmedMealName = mealName.trim();

      // ALL ROWS LAND, OR NONE DO. Neither `foodRepo.addEntry` nor the
      // `intakeRepo.recomputeDay` it calls opens a transaction of its own,
      // so without this a five-item capture failing on row 3 would leave
      // rows 1-2 permanently in the log — a half-logged meal is worse than
      // a failed save, because the day's rollup then feeds the TDEE engine
      // a total that is quietly missing a meal and is marked complete.
      // `inTransaction` is the single implementation of that idiom; see
      // its header for why it exists as a module at all.
      await inTransaction(db, async () => {
        for (const row of rows) {
          const entryId = generateId('entry');
          await foodRepo.addEntry(db, {
            id: entryId,
            date,
            logged_at: loggedAt,
            name: row.name.trim(),
            grams: row.grams,
            kcal: row.kcal,
            protein_g: row.protein_g,
            carbs_g: row.carbs_g,
            fat_g: row.fat_g,
            source: row.source,
            confidence: row.confidence,
            raw_input: row.rawInput ?? null,
            meal_type: mealType,
            meal_group_id: mealGroupId,
            meal_name: mealGroupId ? trimmedMealName || null : null,
          });
          // Micronutrients, when the source supplied any. Per-100g, so a
          // grams edit above has already been accounted for by how they are
          // read back. No micros -> nothing written (unknown, never zero).
          if (row.microsPer100g) {
            await nutrientRepo.setForEntry(db, entryId, row.microsPer100g, row.microsSource ?? 'label');
          }

          if (row.saveToMyFoods && row.grams > 0) {
            // Per-100g is multiplier-invariant: a multiplier scales grams and
            // macros together, so kcal/grams is unchanged by ×2. Safe to
            // derive from the row's current (possibly multiplied) values.
            const per100 = row.per100g ?? scaleTo100(row);
            // default_grams, however, is NOT invariant. It seeds future
            // quick-add chips, so it must be the single-serve baseline, not
            // today's multiplied amount — otherwise logging ×2 once makes
            // every later one-tap quick-add of this food silently double.
            const defaultGrams = getBaseline(row).grams || row.grams;
            const savedFoodId = generateId('food');
            await foodRepo.addSavedFood(db, {
              id: savedFoodId,
              name: row.name.trim(),
              barcode: row.barcode ?? null,
              kcal_per_100g: per100.kcal,
              protein_per_100g: per100.protein_g,
              carbs_per_100g: per100.carbs_g,
              fat_per_100g: per100.fat_g,
              default_grams: defaultGrams,
              // The originating row's own confidence (schema v3) — NOT
              // hardcoded 'exact'. A `low`-confidence meal-photo item saved
              // here must stay tagged `low` when later quick-added, per PRD
              // §10 ("Confidence always visible") — see logQuickAdd's doc in
              // foodEntryActions.ts for the full reasoning.
              confidence: row.confidence,
            });
            if (row.microsPer100g) {
              await nutrientRepo.setForSavedFood(db, savedFoodId, row.microsPer100g, row.microsSource ?? 'label');
            }
          }
        }
      });
      committed = true;
      setCommittedEver(true);

      // foodRepo.addEntry triggers intakeRepo.recomputeDay itself — do not
      // call it again here.
      const confirmed: PendingEntry[] = rows.map((row) => toPendingEntry(row));
      await onConfirm(confirmed);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setSaveError(
        committed
          ? `These entries were logged, but finishing up failed: ${message}. They're in your log — close this sheet rather than tapping Log again.`
          : `Nothing was saved — the whole meal was rolled back. ${message}`
      );
    } finally {
      setSaving(false);
    }
  };

  const itemCountLabel = rows.length === 1 ? '1 item' : `${rows.length} items`;

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
      {/*
        A Modal does NOT inherit the presenting screen's keyboard
        handling — it's a separate native window, so this needs its own
        KeyboardAvoidingView. Without it the pinned footer and the row
        being edited both sit under the keyboard: the user reported
        exactly this on the photo-review field, and every editable
        grams/macro field plus the meal-name input here has the same
        shape. `height` is correct for Android (the window resizes);
        `padding` is the iOS idiom.
      */}
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
      <View style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>Confirm entries</Text>
            <Text style={styles.itemCount}>{itemCountLabel}</Text>
          </View>

          {fallbackAction && (
            <Pressable
              onPress={fallbackAction.onPress}
              style={({ pressed }) => [styles.fallbackBanner, pressed && styles.fallbackBannerPressed]}
              accessibilityRole="button"
            >
              <Text style={styles.fallbackText}>{fallbackAction.label}</Text>
            </Pressable>
          )}

          <MealTypeSelector value={mealType} onChange={setMealType} />

          {isMultiItem && (
            <View style={styles.mealNameCard}>
              <Text style={styles.mealNameLabel}>Meal name</Text>
              <TextInput
                style={styles.mealNameInput}
                value={mealName}
                onChangeText={setMealName}
                placeholder="Name this meal"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Meal name — shown as one row on Today, expandable to its components"
              />
            </View>
          )}
        </View>

        <ScrollView
          style={styles.list}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
        >
          {rows.length === 0 && <Text style={styles.emptyText}>No items to confirm.</Text>}
          {rows.map((row, index) => (
            <EntryRow
              key={index}
              row={row}
              onChangeName={(v) => updateRow(index, { name: v })}
              onChangeGrams={(v) => updateGrams(index, v)}
              onChangeField={(field, v) => updateNumericField(index, field, v)}
              onToggleSave={(v) => updateRow(index, { saveToMyFoods: v })}
              onChangeMultiplier={(m) => updateMultiplier(index, m)}
              onToggleUnit={() => toggleUnit(index)}
              onRemove={() => removeRow(index)}
              removable={rows.length > 1}
            />
          ))}

          <AddItemFooter onAddQuickAdd={addQuickAdd} onAddManual={addManualRow} />
        </ScrollView>

        <View style={[styles.actions, { paddingBottom: insets.bottom + spacing.md }]}>
          {/*
            A failed save is a DEFECT, not a feeling — PRD §10's "no red,
            no guilt" rule governs how the app talks about the user's
            eating, and has nothing to say about whether their data landed.
            So this is stated plainly and sits directly above the button
            that produced it, rather than being smoothed over. It stays
            visible until the next attempt (cleared at the top of
            handleConfirm) so it cannot scroll away unnoticed.
          */}
          {saveError && (
            <View style={styles.saveError} accessibilityRole="alert" accessibilityLiveRegion="polite">
              <Text style={styles.saveErrorText}>{saveError}</Text>
            </View>
          )}
          <View style={styles.actionsRow}>
            <Pressable
              onPress={onCancel}
              style={({ pressed }) => [styles.cancelButton, pressed && styles.cancelButtonPressed]}
              accessibilityRole="button"
            >
              <Text style={styles.cancelText}>{committedEver ? 'Close' : 'Cancel'}</Text>
            </Pressable>
            {/* ⚠️ `committedEver` disables the primary action for good —
                see `canSubmitConfirm` for all three refusal reasons. Cancel
                is relabelled "Close" under the same condition, because once
                the rows are written it is the only correct exit. */}
            <Pressable
              onPress={() => void handleConfirm()}
              disabled={!submitEnabled}
              style={({ pressed }) => [
                styles.confirmButton,
                pressed && submitEnabled && styles.confirmButtonPressed,
                !submitEnabled && styles.confirmButtonDisabled,
              ]}
              accessibilityRole="button"
              accessibilityState={{ disabled: !submitEnabled, busy: saving }}
            >
              {saving ? (
                <View style={styles.confirmLoadingRow}>
                  <ActivityIndicator size="small" color={colors.background} />
                  <Text style={styles.confirmText}>Saving…</Text>
                </View>
              ) : (
                <Text style={styles.confirmText}>{`Log ${rows.length || ''}`.trim()}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function scaleTo100(row: RowDraft): { kcal: number; protein_g: number; carbs_g: number; fat_g: number } {
  if (!row.grams || row.grams <= 0) {
    return { kcal: row.kcal, protein_g: row.protein_g, carbs_g: row.carbs_g, fat_g: row.fat_g };
  }
  const scale = 100 / row.grams;
  return {
    kcal: row.kcal * scale,
    protein_g: row.protein_g * scale,
    carbs_g: row.carbs_g * scale,
    fat_g: row.fat_g * scale,
  };
}

type EntryRowProps = {
  row: RowDraft;
  onChangeName: (v: string) => void;
  onChangeGrams: (v: string) => void;
  onChangeField: (field: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g', v: string) => void;
  onToggleSave: (v: boolean) => void;
  onChangeMultiplier: (multiplier: number) => void;
  onToggleUnit: () => void;
  onRemove: () => void;
  removable: boolean;
};

function EntryRow({
  row,
  onChangeName,
  onChangeGrams,
  onChangeField,
  onToggleSave,
  onChangeMultiplier,
  onToggleUnit,
  onRemove,
  removable,
}: EntryRowProps) {
  const tint = colors.confidence[row.confidence];
  const activeMultiplier = row.quantityMultiplier ?? 1;
  // Atwater cross-check (src/lib/atwaterCheck.ts) — recomputed from this
  // row's CURRENT absolute kcal/macros on every render, so it stays live
  // through grams edits, multiplier taps, and direct macro edits alike.
  // Cheap (a handful of arithmetic ops), so no memoization is needed.
  const atwater = checkAtwaterConsistency(atwaterInputForRow(row));
  const baselineGrams = row.baseline?.grams;
  const isServingMode = row.displayUnit === 'serving' && !!row.servingBasis;
  // In serving mode the effective-grams readout (task brief: "Always show
  // the gram equivalent alongside... so the user is never guessing")
  // shows even at the default ×1 — 1 serving's gram equivalent is exactly
  // the thing this feature exists to make non-opaque. In grams mode the
  // existing quiet-×1 behaviour is untouched.
  const showEffectiveGrams = isServingMode ? Number.isFinite(baselineGrams) : activeMultiplier !== 1 && Number.isFinite(baselineGrams);

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <TextInput
          style={styles.nameInput}
          value={row.name}
          onChangeText={onChangeName}
          placeholder="Food name"
          placeholderTextColor={colors.textTertiary}
        />
        <View style={styles.confidenceBadge} accessibilityLabel={`${CONFIDENCE_LABEL[row.confidence]}`}>
          <Text style={[styles.confidenceText, { color: tint }]}>{CONFIDENCE_LABEL[row.confidence]}</Text>
        </View>
      </View>

      {/*
        "Save for next time" sits with the NAME, not at the bottom of the
        row (2026-09-26).

        ⚠️ This control already existed and already worked — it was simply
        never seen. It used to render last, after Grams / kcal / Protein /
        Carbs / Fat, i.e. below the fold behind the sheet's pinned
        Cancel/Log footer. The sheet is a fast confirm whose numbers are
        normally already right, so nothing ever gave the user a reason to
        scroll — a control past the last number is a control that does not
        exist in practice. That is why the owner's library held exactly one
        food despite the acquisition path being fully built.

        The name is the row's IDENTITY ("what is this thing"), and saving
        for later is an identity-level decision — it does not depend on
        today's grams. So it belongs beside the name, where the eye already
        is, and not beside the numbers. The hint names the destination out
        loud because the Foods screen is no longer a tab (see
        navigation.ts) and would otherwise be nowhere the user has ever
        been.
      */}
      <View style={styles.saveRow}>
        <View style={styles.saveText}>
          <Text style={styles.saveLabel}>Save for next time</Text>
          <Text style={styles.saveHint}>Log it in one tap from ＋ → Saved</Text>
        </View>
        <Switch
          value={row.saveToMyFoods}
          onValueChange={onToggleSave}
          trackColor={{ true: colors.accent, false: colors.border }}
        />
      </View>

      {row.assumptions && (
        <Text style={styles.assumptions}>
          {'ⓘ'} {row.assumptions}
        </Text>
      )}

      {/* Atwater cross-check note — neutral and factual (PRD §10: no red,
          no guilt), never a silent correction. Shows both the stated and
          macro-derived kcal and lets the user pick; editing kcal or any
          macro by hand makes this recompute and disappear on its own once
          the numbers agree. */}
      {atwater.status === 'mismatch' && (
        <View style={styles.atwaterNote}>
          <Text style={styles.atwaterNoteText}>{formatAtwaterNote(atwater)}</Text>
          <Pressable
            onPress={() => onChangeField('kcal', String(Math.round(atwater.expectedKcal)))}
            accessibilityRole="button"
            accessibilityLabel={`Use the macro-derived ${Math.round(atwater.expectedKcal)} kcal instead of the stated ${Math.round(atwater.statedKcal)} kcal`}
            hitSlop={4}
            style={({ pressed }) => [styles.atwaterButton, pressed && styles.atwaterButtonPressed]}
          >
            <Text style={styles.atwaterButtonText}>Use {Math.round(atwater.expectedKcal)} kcal instead</Text>
          </Pressable>
        </View>
      )}

      {/* Serving ⇄ grams unit toggle (task brief complaint #1) — only
          rendered when the source actually resolved a serving basis (OFF's
          serving_size/serving_quantity). A row with no servingBasis shows
          nothing here at all, so the ordinary grams-only flow is visually
          identical to before this feature existed. */}
      {row.servingBasis && (
        <View style={styles.unitToggleRow}>
          <Pressable
            onPress={onToggleUnit}
            accessibilityRole="button"
            accessibilityLabel={isServingMode ? 'Switch to grams' : 'Switch to servings'}
            hitSlop={4}
            style={({ pressed }) => [styles.unitToggleChip, pressed && styles.unitToggleChipPressed]}
          >
            <Text style={styles.unitToggleText}>{isServingMode ? 'Servings' : 'Grams'} ⇄</Text>
          </Pressable>
        </View>
      )}

      <View style={styles.multiplierRow}>
        {MULTIPLIER_OPTIONS.map((option) => {
          const active = Math.abs(activeMultiplier - option.value) < 1e-9;
          // A ×1 chip renders quiet (no fill, dim text) so a row nobody
          // adjusts looks the same as it always did — only an actually
          // active non-1 multiplier draws attention to itself. In serving
          // mode ×1 still means "1 serving" (the meaningful default), not
          // "no adjustment", but the visual treatment stays identical —
          // quiet is quiet regardless of what unit ×1 represents.
          const isQuietDefault = option.value === 1;
          return (
            <Pressable
              key={option.label}
              onPress={() => onChangeMultiplier(option.value)}
              accessibilityRole="button"
              accessibilityLabel={
                isServingMode
                  ? `Set quantity to ${option.label} servings`
                  : `Set quantity to ${option.label}`
              }
              hitSlop={4}
              style={({ pressed }) => [
                styles.multiplierChip,
                active && !isQuietDefault && styles.multiplierChipActive,
                pressed && styles.multiplierChipPressed,
              ]}
            >
              <Text
                style={[
                  styles.multiplierChipText,
                  active && !isQuietDefault && styles.multiplierChipTextActive,
                  isQuietDefault && !active && styles.multiplierChipTextQuiet,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
        {showEffectiveGrams && (
          <Text style={styles.effectiveGrams}>
            {isServingMode
              ? formatServingQuantity(activeMultiplier, row.grams, row.servingBasis?.label)
              : `${MULTIPLIER_OPTIONS.find((o) => Math.abs(activeMultiplier - o.value) < 1e-9)?.label ?? `×${activeMultiplier}`} = ${Math.round(row.grams)}g`}
          </Text>
        )}
      </View>

      <View style={styles.fieldRow}>
        <Field label="Grams" value={Number.isFinite(row.grams) ? String(row.grams) : ''} onChange={onChangeGrams} />
        <Field label="kcal" value={Number.isFinite(row.kcal) ? String(Math.round(row.kcal)) : ''} onChange={(v) => onChangeField('kcal', v)} last />
      </View>
      <View style={styles.fieldRow}>
        <Field
          label="Protein g"
          value={Number.isFinite(row.protein_g) ? String(Math.round(row.protein_g)) : ''}
          onChange={(v) => onChangeField('protein_g', v)}
        />
        <Field
          label="Carbs g"
          value={Number.isFinite(row.carbs_g) ? String(Math.round(row.carbs_g)) : ''}
          onChange={(v) => onChangeField('carbs_g', v)}
        />
        <Field
          label="Fat g"
          value={Number.isFinite(row.fat_g) ? String(Math.round(row.fat_g)) : ''}
          onChange={(v) => onChangeField('fat_g', v)}
          last
        />
      </View>

      {/* The "Save for next time" control is no longer here — see its
          comment beside the name field above for why it moved. */}
      {removable && (
        <Pressable
          onPress={onRemove}
          accessibilityRole="button"
          hitSlop={8}
          style={({ pressed }) => [styles.removeButton, pressed && styles.removeButtonPressed]}
        >
          <Text style={styles.removeText}>Remove</Text>
        </Pressable>
      )}
    </View>
  );
}

function Field({
  label,
  value,
  onChange,
  last,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Suppresses the internal divider on the grid's rightmost cell. */
  last?: boolean;
}) {
  /**
   * What the user has typed so far, held only while this field has focus.
   *
   * `value` above is DERIVED from the row's number — and the row's number
   * is a real `number`, not the text that produced it. Feeding that derived
   * string straight back into the TextInput is what made decimals
   * impossible to type: `Number('45.')` is a perfectly valid 45, so the
   * moment the user typed the decimal point the row rescaled and the field
   * re-rendered as "45" — the point vanished, and the next digit turned
   * "45.5" into "455". From the user's side the numbers "don't calculate at
   * all"; from here it's the display round-tripping through a rounded
   * number mid-keystroke. Same class of trap `numericInput.ts` documents,
   * one layer up.
   *
   * So while typing, show exactly what was typed. The parent's handler
   * still runs on every keystroke (the recalculation is live — that part
   * was always correct), it's only the echoed-back display that's held
   * back.
   *
   * ⚠️ Blur alone was NOT enough, and this comment used to claim it was.
   * Tapping a Pressable does not blur a TextInput on React Native, so the
   * multiplier chips and the Atwater "use N kcal instead" button all fire
   * while this field still holds its draft — and the sheet then contradicts
   * itself: the macros double, the grams box still reads the old weight,
   * and Confirm stores the doubled row while the user is looking at the
   * number they typed. The draft is therefore dropped whenever the row
   * stops holding the number it spells, whoever moved it —
   * `resolveNumericFieldText` decides that, and it is pure and tested.
   * On blur the draft is dropped unconditionally, as before.
   */
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <View style={[styles.field, !last && styles.fieldDivider]}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={styles.fieldInput}
        value={resolveNumericFieldText(draft, value)}
        onChangeText={(v) => {
          setDraft(v);
          onChange(v);
        }}
        onBlur={() => setDraft(null)}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={colors.textTertiary}
      />
    </View>
  );
}

/**
 * Footer control for adding an item the model missed — PRD §7.5's
 * emphatic case is cooking oil ("three tablespoons of ghee is ~360 kcal
 * no vision model will ever see"). One-tap presets cover the common
 * cases with sensible gram defaults; "Add custom item" drops in a blank
 * row for anything else, edited like any other row afterwards.
 */
function AddItemFooter({
  onAddQuickAdd,
  onAddManual,
}: {
  onAddQuickAdd: (preset: QuickAddPreset) => void;
  onAddManual: () => void;
}) {
  return (
    <View style={styles.addItemSection}>
      <Text style={styles.addItemLabel}>Missed something?</Text>
      <View style={styles.quickAddRow}>
        {QUICK_ADD_PRESETS.map((preset) => (
          <Pressable
            key={preset.id}
            onPress={() => onAddQuickAdd(preset)}
            accessibilityRole="button"
            accessibilityLabel={`Add ${preset.label}`}
            style={({ pressed }) => [styles.quickAddChip, pressed && styles.quickAddChipPressed]}
          >
            <Text style={styles.quickAddChipText}>+ {preset.label}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable
        onPress={onAddManual}
        accessibilityRole="button"
        style={({ pressed }) => [styles.addCustomButton, pressed && styles.addCustomButtonPressed]}
      >
        <Text style={styles.addCustomText}>+ Add custom item</Text>
      </Pressable>
    </View>
  );
}

/**
 * One-tap meal-type selector for the whole sheet (breakfast/lunch/dinner/
 * snack — PRD's "meal type, chosen at log time"). Defaults from time of
 * day (see mealType.ts's defaultMealTypeForNow) but is always a plain,
 * quiet row of chips — never a mandatory field or a modal, so it never
 * threatens the 10-second test for a repeat single-item log.
 */
function MealTypeSelector({ value, onChange }: { value: MealType; onChange: (t: MealType) => void }) {
  return (
    <View style={styles.mealTypeRow}>
      {MEAL_TYPES.map((t) => {
        const active = t === value;
        return (
          <Pressable
            key={t}
            onPress={() => onChange(t)}
            accessibilityRole="button"
            accessibilityLabel={`Set meal type to ${MEAL_TYPE_LABEL[t]}`}
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.mealTypeChip,
              active && styles.mealTypeChipActive,
              pressed && styles.mealTypeChipPressed,
            ]}
          >
            <Text style={[styles.mealTypeChipText, active && styles.mealTypeChipTextActive]}>
              {MEAL_TYPE_LABEL[t]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  /** Lets the KeyboardAvoidingView fill the Modal so the footer lifts with the keyboard. */
  flex: {
    flex: 1,
  },
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  title: {
    ...type.h1,
    color: colors.text,
  },
  itemCount: {
    ...type.caption,
    ...numeric,
    color: colors.textTertiary,
  },
  fallbackBanner: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  fallbackBannerPressed: {
    backgroundColor: colors.border,
  },
  fallbackText: {
    ...type.body,
    color: colors.accent,
  },
  mealTypeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginBottom: spacing.md,
  },
  mealTypeChip: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: 'transparent',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  mealTypeChipActive: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.accent,
  },
  mealTypeChipPressed: {
    backgroundColor: colors.surface,
  },
  mealTypeChipText: {
    ...type.caption,
    color: colors.textSecondary,
  },
  // Selected = accent BORDER + text-brightness fill, never accent text.
  // design/Confirm.dc.html draws both this row and the multiplier row this
  // way, and the same rule holds on Today: the accent colour marks the
  // one active control, it does not colour the label of whatever happens
  // to be selected — otherwise "selected" and "tappable link" read alike.
  mealTypeChipTextActive: {
    color: colors.text,
    fontWeight: '600',
  },
  // design/Confirm.dc.html: the meal name is a `surface` card with the
  // 11px uppercase label INSIDE it, not a label floating above a field.
  // It is the one thing on this sheet that names a group of rows, so it
  // takes the same card treatment the entry cards below it take — same
  // surface step, distinguished by position and by the label rather than
  // by a second elevation.
  mealNameCard: {
    ...surfaceCard,
    marginBottom: spacing.md,
  },
  mealNameLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.xs,
  },
  mealNameInput: {
    ...type.bodyStrong,
    color: colors.text,
    // No fill of its own: the card provides the surface step, and the
    // artboard draws the name as plain text on it rather than as a
    // second nested field.
    paddingVertical: spacing.xs,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },
  emptyText: {
    ...type.body,
    color: colors.textTertiary,
    paddingVertical: spacing.lg,
  },
  // The shared primitive, not a hand-rolled copy of it — this was
  // byte-identical to `surfaceCard` while `mealNameCard` below already
  // spread it, so one "correct" edit to `surfaceCard` would have moved
  // only half this sheet's cards.
  card: {
    ...surfaceCard,
    marginBottom: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  nameInput: {
    ...type.bodyStrong,
    color: colors.text,
    flex: 1,
    paddingVertical: spacing.xs,
  },
  confidenceBadge: {
    alignItems: 'flex-end',
  },
  // Outline pill: a neutral (non-tinted) border always, text colour carries
  // the confidence tier — so a low-confidence badge is never mistaken for
  // an alert (a coloured border would read as a status light).
  confidenceText: {
    ...type.small,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  assumptions: {
    ...type.small,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    fontStyle: 'italic',
  },
  atwaterNote: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    padding: spacing.sm,
    marginTop: spacing.sm,
    gap: spacing.xs,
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
  unitToggleRow: {
    flexDirection: 'row',
    marginTop: spacing.sm,
  },
  unitToggleChip: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  unitToggleChipPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  unitToggleText: {
    ...type.caption,
    color: colors.accent,
    fontWeight: '600',
  },
  multiplierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.sm,
  },
  multiplierChip: {
    minWidth: minTouchTarget,
    minHeight: minTouchTarget,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  multiplierChipActive: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  multiplierChipPressed: {
    backgroundColor: colors.surface,
  },
  multiplierChipText: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  multiplierChipTextActive: {
    color: colors.text,
    fontWeight: '600',
  },
  multiplierChipTextQuiet: {
    color: colors.textTertiary,
  },
  effectiveGrams: {
    ...type.small,
    ...numeric,
    color: colors.textSecondary,
    marginLeft: spacing.xs,
  },
  // "Mini stat grid" (Confirm.dc.html): the row reads as one grouped card
  // with internal hairline dividers between cells, not floating chips —
  // the grouping is what signals "these numbers are derived from the same
  // item," matching the mock.
  fieldRow: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    marginTop: spacing.sm,
    overflow: 'hidden',
  },
  field: {
    flex: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  fieldDivider: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  fieldLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.xs,
  },
  fieldInput: {
    ...type.body,
    ...numeric,
    color: colors.text,
    padding: 0,
  },
  // Sits directly under the name/confidence header, above the numbers.
  // `marginTop: spacing.xs` (not `md`) so it groups visually with the name
  // it belongs to rather than floating between the name and the macros.
  saveRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.xs,
    minHeight: minTouchTarget * 0.8,
  },
  saveText: {
    flex: 1,
  },
  saveLabel: {
    ...type.body,
    color: colors.text,
  },
  // Names the destination rather than describing the feature. The Foods
  // screen stopped being a tab on 2026-09-26, so "Saved" is a place the
  // user has never been — saying where it lives is the whole point of
  // this line (and the same reason InputMethodMenu's Saved row exists).
  saveHint: {
    ...type.small,
    color: colors.textTertiary,
  },
  removeButton: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    marginTop: spacing.xs,
    borderRadius: radii.sm,
  },
  removeButtonPressed: {
    backgroundColor: colors.surface,
  },
  removeText: {
    ...type.caption,
    color: colors.textSecondary,
  },
  addItemSection: {
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  addItemLabel: {
    ...type.caption,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  quickAddRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  quickAddChip: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
  },
  quickAddChipPressed: {
    backgroundColor: colors.border,
  },
  quickAddChipText: {
    ...type.caption,
    color: colors.text,
  },
  addCustomButton: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  addCustomButtonPressed: {
    opacity: 0.6,
  },
  addCustomText: {
    ...type.body,
    color: colors.accent,
  },
  // Column, not row: the save-error banner above is full-width and the
  // two buttons below it keep the old right-aligned row (actionsRow).
  actions: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  // Neutral chrome, not an alarm colour — see the render site for why this
  // is stated plainly rather than styled as a warning. A hairline box and
  // full-strength body text is already louder than anything else in the
  // sheet, which is the right amount for "your food is not in the log".
  saveError: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.textSecondary,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  saveErrorText: {
    ...type.caption,
    color: colors.text,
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
  confirmButton: {
    minHeight: minTouchTarget,
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
    borderRadius: radii.sm,
  },
  confirmButtonPressed: {
    opacity: 0.85,
  },
  confirmButtonDisabled: {
    opacity: 0.4,
  },
  confirmText: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.background,
  },
  confirmLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
});
