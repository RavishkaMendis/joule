// ═══════════════════════════════════════════════════════════════════════
// TargetsScreen — the user's own daily calorie/macro targets, editable
// any time (Settings -> Daily targets).
//
// Why a screen and not just the weekly check-in: the check-in is where
// the app's MEASURED target is reviewed and accepted, and it stays the
// only thing that writes `app_target_snapshot` (PRD §5, §9.3). This
// screen writes the separate override layer instead
// (src/lib/targetOverrideStore.ts) — the numbers the user wants for a
// while because they know something the formula doesn't, without waiting
// a week or having their next check-in silently overwrite them.
//
// Three things it deliberately does NOT do:
//
//   - It does not touch the engine. `computeTDEE` reads intake and
//     weights; a number typed here changes no measurement and is never
//     fed back into the TDEE estimate.
//   - It does not pretend a hand-set number is a measured one. Whenever
//     an override is live the measured target is shown right next to it,
//     and `StatusBlock` marks the live numbers plainly on Today.
//   - It does not silently drop the override at the next check-in — see
//     WeeklyCheckInScreen, which surfaces the choice instead.
//
// ── CALORIES ANCHOR, CARBS ABSORB (the owner's report) ─────────────────
//
// This screen used to offer FOUR independent number fields and would
// happily save 2,000 kcal alongside 400 g of protein. The owner's words:
// "right now I can add what ever calories I want in settings and then add
// what ever macros I want. that's not the science based method yea?"
//
// They were right, and it is not the app's own method either —
// `computeTargets` (src/engine/targets.ts) has always allocated in a
// fixed order (protein from body weight → fat floor → carbs as the
// remainder). So the screen now does the same thing and shows its work:
// THREE editable numbers, with carbohydrate rendered as a read-only
// figure derived by src/lib/targetMath.ts. Change calories and only carbs
// move; that is what "the remainder" means.
//
// Protein and fat remain editable because they genuinely are independent
// requirements — protein is a per-kilogram-of-bodyweight figure and fat
// has a hormonal floor — so overriding either is a real decision rather
// than an arithmetic one. Each says whether it is still the formula's
// number, and offers a one-tap way back.
//
// ── AND THE LAYOUT NOW SAYS THE SAME THING (2026-09-26) ────────────────
//
// For all that the arithmetic above was right, the screen DREW it wrong:
// protein, fat and carbs were three `flex: 1` columns, which states that
// they are three peer numbers of equal standing. Carbs are not a peer —
// they are the output of the other two against the calorie anchor — so the
// columns were contradicting the module they were rendering.
//
// Now: two fields you set (protein, fat), then carbs full width beneath
// them at a larger size, carrying the equation that produced it
// (`describeCarbDerivation`). One row of inputs, one row of output. The
// dependency is visible before a single caption is read, which is the
// point — a layout that needs prose to explain it is the thing the owner
// was describing as unpolished.
//
// The one thing it does say out loud is where a hand-set calorie target
// sits relative to the two rails `computeTargets` applies to its own
// output (PRD §5's absolute floor and 25%-of-TDEE deficit cap). Those
// rails govern the app's recommendation, not the user's decision, so this
// never blocks a save — it just states the fact rather than letting a
// number pass unremarked.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { useEngine } from '../lib/useEngine';
import { getAcceptedTargets, type StoredTargets } from '../lib/targetsStore';
import { clearTargetOverride, setTargetOverride } from '../lib/targetOverrideStore';
import { setProteinOverride } from '../lib/profileActions';
import {
  absoluteCalorieFloor,
  derivedProteinAndFat,
  FAT_FLOOR_G_PER_KG,
  MAX_DEFICIT_FRACTION,
  PROTEIN_G_PER_KG,
} from '../engine/targets';
import {
  deriveCarbsG,
  describeCarbDerivation,
  fatGToFit,
  isOverFunded,
  kcalToFit,
  overFundedKcal,
} from '../lib/targetMath';
import { parseRequiredNumber } from '../lib/numericInput';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Targets'>;

function round(n: number): number {
  return Math.round(n);
}

export function TargetsScreen() {
  const navigation = useNavigation<Nav>();
  const engine = useEngine();

  /** The accepted (measured) snapshot, shown for comparison and restored by "Reset". Read separately from useEngine, which deliberately exposes only the effective target. */
  const [measured, setMeasured] = useState<StoredTargets | null>(null);
  const [kcalText, setKcalText] = useState('');
  const [proteinText, setProteinText] = useState('');
  const [fatText, setFatText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Whether the user's protein figure is also fed into Joule's OWN recommendations (`user_profile.protein_override`). */
  const [proteinOverrideOn, setProteinOverrideOn] = useState(false);
  const [proteinOverrideBusy, setProteinOverrideBusy] = useState(false);
  const [proteinOverrideError, setProteinOverrideError] = useState<string | null>(null);

  const loadMeasured = useCallback(async () => {
    const db = await getDatabase();
    setMeasured(await getAcceptedTargets(db));
  }, []);

  useEffect(() => {
    void loadMeasured();
  }, [loadMeasured]);

  // Seed the fields from whatever is live, exactly once. Guarded by a ref
  // rather than depending on the field state itself, so refreshing the
  // engine (after a save) can never clobber what the user is mid-typing.
  //
  // Carbs are not seeded: they are derived from the other three on every
  // render, so there is no fourth field that could go stale.
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || engine.loading) return;
    const live = engine.targets;
    if (live) {
      setKcalText(String(round(live.targetKcal)));
      setProteinText(String(round(live.proteinG)));
      setFatText(String(round(live.fatG)));
    }
    // Deliberately seeded from the PROFILE, not from the fields: this is
    // the column `computeTargets` reads as `protein_override`, and it is
    // genuinely null for anyone who never turned it on.
    setProteinOverrideOn(engine.profile?.protein_override != null);
    seeded.current = true;
  }, [engine.loading, engine.targets, engine.profile]);

  const parsedKcal = parseRequiredNumber(kcalText);
  const parsedProtein = parseRequiredNumber(proteinText);
  const parsedFat = parseRequiredNumber(fatText);

  // `parseRequiredNumber` rejects blank/invalid text but accepts a
  // negative number, which is meaningless for these — a negative target
  // would render as a nonsense "remaining" figure on Today and a negative
  // macro bar. Protein and fat may legitimately be 0; calories may not.
  const kcalOk = parsedKcal.valid && parsedKcal.value > 0;
  const proteinOk = parsedProtein.valid && parsedProtein.value >= 0;
  const fatOk = parsedFat.valid && parsedFat.value >= 0;
  const macrosOk = kcalOk && proteinOk && fatOk;
  const canSave = macrosOk && !busy;

  const kcalValue = kcalOk ? (parsedKcal.value as number) : 0;
  const proteinValue = proteinOk ? (parsedProtein.value as number) : 0;
  const fatValue = fatOk ? (parsedFat.value as number) : 0;

  // ─── The derived figure: this screen's whole point ───
  const carbsG = macrosOk ? deriveCarbsG(kcalValue, proteinValue, fatValue) : null;
  const overFunded = macrosOk && isOverFunded(kcalValue, proteinValue, fatValue);
  const shortfallKcal = overFunded ? overFundedKcal(kcalValue, proteinValue, fatValue) : 0;
  const offeredFatG = overFunded ? fatGToFit(kcalValue, proteinValue) : 0;
  const offeredKcal = overFunded ? kcalToFit(proteinValue, fatValue) : 0;
  // A target that over-funds on protein ALONE cannot be repaired by
  // lowering fat — `fatGToFit` returns 0 and the problem survives it. The
  // offer is only worth showing when it would actually fix something;
  // otherwise the honest fix is the calorie one.
  const fatOfferWorks = overFunded && !isOverFunded(kcalValue, proteinValue, offeredFatG);

  // ─── The formula's own numbers, for the "is this still the formula?" captions ───
  const smoothedWeightKg = engine.tdee?.smoothedWeightKg ?? null;
  const goal = engine.profile?.goal ?? null;
  const formula =
    smoothedWeightKg !== null && goal !== null ? derivedProteinAndFat(smoothedWeightKg, goal) : null;
  const formulaProteinG = formula ? round(formula.proteinG) : null;
  const formulaFatG = formula ? round(formula.fatG) : null;
  const proteinIsFormula = formulaProteinG !== null && proteinOk && round(proteinValue) === formulaProteinG;
  const fatIsFormula = formulaFatG !== null && fatOk && round(fatValue) === formulaFatG;

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      const db = await getDatabase();
      await setTargetOverride(db, {
        targetKcal: kcalValue,
        proteinG: proteinValue,
        // Carbs are saved as the DERIVED figure, never a typed one — the
        // stored override must always be internally consistent, since
        // every other screen reads it as a plain set of four numbers.
        carbsG: deriveCarbsG(kcalValue, proteinValue, fatValue),
        fatG: fatValue,
      });
      await engine.refresh();
      navigation.goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [canSave, kcalValue, proteinValue, fatValue, engine, navigation]);

  const handleReset = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const db = await getDatabase();
      await clearTargetOverride(db);
      const restored = await getAcceptedTargets(db);
      if (restored) {
        setKcalText(String(round(restored.targetKcal)));
        setProteinText(String(round(restored.proteinG)));
        setFatText(String(round(restored.fatG)));
      }
      setMeasured(restored);
      await engine.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [engine]);

  // ─── `protein_override`: a PROFILE write, not a targets write ───
  //
  // Applied immediately rather than folded into "Save these targets",
  // because the two layers are genuinely different things: the override
  // layer is "what Joule uses today", this column is "what Joule will
  // RECOMMEND at the next check-in". Folding them together would mean
  // anyone who only wanted the second one would silently freeze all four
  // of their numbers as a manual override on the way past.
  const handleToggleProteinOverride = useCallback(
    async (next: boolean) => {
      if (next && !proteinOk) {
        setProteinOverrideError('Enter a protein target above first — that is the number that would be used.');
        return;
      }

      setProteinOverrideBusy(true);
      setProteinOverrideError(null);
      try {
        const db = await getDatabase();
        // Read-modify-write lives in profileActions, not here — see that
        // module's header for why a partial write to this row is a trap.
        await setProteinOverride(db, next ? proteinValue : null);
        setProteinOverrideOn(next);
        await engine.refresh();
      } catch (e) {
        setProteinOverrideError(e instanceof Error ? e.message : String(e));
      } finally {
        setProteinOverrideBusy(false);
      }
    },
    [proteinOk, proteinValue, engine]
  );

  // ─── The honest notes. Neither of these blocks a save. ───
  //
  // ⚠️ These are the CALORIES FIELD's caption, not a list at the bottom of
  // the screen. Both are statements about a floor — the absolute one Joule
  // applies to its own targets, and the 25%-of-TDEE deficit cap — so they
  // are properties of the number in that field. Rendered four hundred
  // pixels lower, between the validation hint and the error slot, the same
  // two sentences read as a footnote to the screen instead of a note about
  // the figure above them. Neither blocks a save: this screen states facts
  // about the owner's numbers, it never corrects them.
  const kcalNotes: string[] = [];
  if (kcalOk) {
    const sex = engine.profile?.sex ?? 'male';
    const floor = absoluteCalorieFloor(sex);
    if (kcalValue < floor) {
      kcalNotes.push(
        `Below the ${floor.toLocaleString()} kcal floor Joule applies to its own computed targets. Saved exactly as you set it — just worth knowing.`
      );
    }
    const tdee = engine.tdee?.tdee ?? null;
    if (tdee !== null && kcalValue < tdee * (1 - MAX_DEFICIT_FRACTION)) {
      kcalNotes.push(
        `More than a ${Math.round(MAX_DEFICIT_FRACTION * 100)}% deficit from your measured TDEE of ${round(tdee).toLocaleString()} kcal — the cap Joule applies to its own targets. Saved as you set it.`
      );
    }
  }
  const kcalCaption = kcalNotes.length > 0 ? kcalNotes.join(' ') : undefined;

  // The old "your macros add up to a different number" note is gone, and
  // cannot come back: with carbs derived from the calorie anchor, the
  // three macros sum to the target exactly, by construction. The only
  // case where that stops being true is the over-funded one below, which
  // gets its own block precisely because it is the sole exception.

  const measuredLine = measured
    ? `Joule's measured target is ${round(measured.targetKcal).toLocaleString()} kcal — ${round(measured.proteinG)}P / ${round(
        measured.carbsG
      )}C / ${round(measured.fatG)}F.`
    : "Joule hasn't measured a target yet — that comes from a weekly check-in with a few days of logs behind it.";

  if (engine.loading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>
          {engine.targetsAreManual
            ? 'These are your own numbers — Joule is using them instead of its measured target.'
            : 'These are the targets Joule is using right now. Change any of them and yours take over until you reset them.'}
        </Text>

        <Text style={styles.measuredLine}>{measuredLine}</Text>

        <View style={styles.fieldGroup}>
          <Field
            label="Calories (kcal)"
            value={kcalText}
            onChange={setKcalText}
            valid={kcalOk}
            caption={kcalCaption}
          />
        </View>

        {/* ── MACROS, IN DEPENDENCY ORDER ──────────────────────────────
            Two fields you set, then one full-width result computed from
            them. This was three `flex: 1` columns, which drew protein, fat
            and carbs as three peer numbers of equal standing — the exact
            opposite of what this screen's arithmetic does, and of what its
            own header says ("calories anchor, carbs absorb"). Protein and
            fat really are the two independent requirements, so they stay a
            matched pair; carbs are the OUTPUT of those two against the
            calorie anchor, so they get the width and the equation. The
            layout now says the same thing the maths does. */}
        <Text style={styles.sectionTitle}>Macros</Text>
        <Text style={styles.sectionNote}>
          Protein and fat are yours to set — carbs are whatever the calories have left.
        </Text>
        <View style={styles.macroRow}>
          <Field
            label="Protein (g)"
            value={proteinText}
            onChange={setProteinText}
            valid={proteinOk}
            caption={proteinCaption({ formulaProteinG, proteinIsFormula, goal, proteinOk })}
            onUseFormula={
              formulaProteinG !== null && proteinOk && !proteinIsFormula
                ? () => setProteinText(String(formulaProteinG))
                : undefined
            }
          />
          <Field
            label="Fat (g)"
            value={fatText}
            onChange={setFatText}
            valid={fatOk}
            caption={fatCaption({ formulaFatG, fatIsFormula, fatOk })}
            onUseFormula={
              formulaFatG !== null && fatOk && !fatIsFormula ? () => setFatText(String(formulaFatG)) : undefined
            }
          />
        </View>
        <DerivedCarbsField
          kcal={kcalValue}
          protein={proteinValue}
          fat={fatValue}
          carbsG={carbsG}
          showDerivation={macrosOk}
        />

        {overFunded && (
          <View style={styles.overFundedBlock}>
            <Text style={styles.overFundedTitle}>
              Protein and fat alone come to {round(kcalValue + shortfallKcal).toLocaleString()} kcal —{' '}
              {round(shortfallKcal).toLocaleString()} kcal more than your target.
            </Text>
            <Text style={styles.overFundedBody}>
              Carbs are held at 0, so these three macros add up to more than the calories above. Joule won&apos;t move a
              number you typed — pick a fix, or save it as it is.
            </Text>
            {fatOfferWorks && (
              <Pressable
                onPress={() => setFatText(String(round(offeredFatG)))}
                style={styles.fixButton}
                accessibilityRole="button"
              >
                <Text style={styles.fixText}>Lower fat to {round(offeredFatG)} g</Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => setKcalText(String(round(offeredKcal)))}
              style={styles.fixButton}
              accessibilityRole="button"
            >
              <Text style={styles.fixText}>Raise calories to {round(offeredKcal).toLocaleString()}</Text>
            </Pressable>
          </View>
        )}

        {error && <Text style={styles.note}>{error}</Text>}

        {!canSave && !busy && (
          <Text style={styles.validationHint}>
            Calories need a number above zero; protein and fat need zero or more. Carbs are worked out for you.
          </Text>
        )}

        <View style={styles.actions}>
          <Pressable
            onPress={() => void handleSave()}
            disabled={!canSave}
            style={[styles.saveButton, !canSave && styles.saveButtonDisabled]}
            accessibilityRole="button"
          >
            <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save these targets'}</Text>
          </Pressable>
        </View>

        {engine.targetsAreManual && (
          <View style={styles.resetBlock}>
            <Pressable
              onPress={() => void handleReset()}
              disabled={busy}
              style={styles.resetButton}
              accessibilityRole="button"
            >
              <Text style={styles.resetText}>Reset to measured target</Text>
            </Pressable>
            <Text style={styles.resetHint}>
              Drops your numbers and puts Joule&apos;s measured target back in charge. Nothing else changes — your log,
              weight history, and TDEE estimate are untouched.
            </Text>
          </View>
        )}

        <View style={styles.overrideBlock}>
          <View style={styles.overrideRow}>
            <View style={styles.overrideLabelCol}>
              <Text style={styles.overrideTitle}>Use this protein target in Joule&apos;s own recommendations too</Text>
              <Text style={styles.overrideHint}>
                Without this, the protein above only applies to the target you set here — Joule&apos;s own weekly
                recommendation keeps deriving protein from your body weight and goal.
              </Text>
            </View>
            <Switch
              value={proteinOverrideOn}
              onValueChange={(next) => void handleToggleProteinOverride(next)}
              disabled={proteinOverrideBusy}
              trackColor={{ false: colors.surfaceAlt, true: colors.accent }}
              thumbColor={colors.text}
            />
          </View>
          {proteinOverrideError && <Text style={styles.note}>{proteinOverrideError}</Text>}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function proteinCaption({
  formulaProteinG,
  proteinIsFormula,
  goal,
  proteinOk,
}: {
  formulaProteinG: number | null;
  proteinIsFormula: boolean;
  goal: 'cut' | 'maintain' | 'gain' | null;
  proteinOk: boolean;
}): string | undefined {
  if (!proteinOk) return undefined;
  if (formulaProteinG === null || goal === null) return undefined;
  if (proteinIsFormula) {
    return `The formula · ${PROTEIN_G_PER_KG[goal]} g/kg.`;
  }
  return `Your own number. The formula says ${formulaProteinG} g.`;
}

function fatCaption({
  formulaFatG,
  fatIsFormula,
  fatOk,
}: {
  formulaFatG: number | null;
  fatIsFormula: boolean;
  fatOk: boolean;
}): string | undefined {
  if (!fatOk) return undefined;
  if (formulaFatG === null) return undefined;
  if (fatIsFormula) {
    return `The floor · ${FAT_FLOOR_G_PER_KG} g/kg.`;
  }
  return `Your own number. The floor is ${formulaFatG} g.`;
}

/**
 * The read-only carbohydrate figure — the screen's OUTPUT row.
 *
 * Deliberately NOT styled as a disabled input: it is not a field the user
 * is being prevented from editing, it is a result. So it is full width
 * (the two fields above it share a row; this one does not), its figure is
 * set a step larger than the inputs', and it carries the equation that
 * produced it rather than a "Worked out for you" label. `type.h2` for the
 * value is the whole input→output relationship in one token, and it is an
 * existing step on the scale — no new size was invented for it.
 *
 * The equation is the honest replacement for that label. "Worked out for
 * you" asked the user to take the number on trust; `2,240 − 4×165 − 9×62 =
 * 1,022 kcal → 256 g` lets them check it, and it is what makes the
 * dependency visible at all — an over-funded target prints a NEGATIVE
 * remainder, which is why the carbs beside it are 0.
 */
function DerivedCarbsField({
  kcal,
  protein,
  fat,
  carbsG,
  showDerivation,
}: {
  kcal: number;
  protein: number;
  fat: number;
  carbsG: number | null;
  /** False while a field is blank or mid-typing — there is no honest arithmetic to show yet. */
  showDerivation: boolean;
}) {
  return (
    <View style={styles.derivedField}>
      <Text style={styles.label}>Carbs (g)</Text>
      <View style={styles.derivedBox}>
        <Text style={styles.derivedValue}>{carbsG === null ? '—' : String(round(carbsG))}</Text>
      </View>
      {showDerivation && (
        <Text style={styles.derivedCaption}>{describeCarbDerivation(kcal, protein, fat)}</Text>
      )}
    </View>
  );
}

function Field({
  label,
  value,
  onChange,
  valid,
  caption,
  onUseFormula,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  valid: boolean;
  caption?: string;
  onUseFormula?: () => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={[styles.input, numeric, !valid && value.trim().length > 0 && styles.inputInvalid]}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={colors.textTertiary}
      />
      {caption !== undefined && <Text style={styles.fieldCaption}>{caption}</Text>}
      {onUseFormula && (
        <Pressable onPress={onUseFormula} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.fieldLink}>Use the formula</Text>
        </Pressable>
      )}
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
    paddingBottom: spacing.xxl,
  },
  loadingText: {
    ...type.caption,
    color: colors.textTertiary,
    padding: spacing.lg,
  },
  intro: {
    ...type.body,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  measuredLine: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  sectionTitle: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  fieldGroup: {
    marginTop: spacing.sm,
  },
  sectionNote: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  macroRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    // The captions under each field are different lengths, so the two
    // columns are top-aligned rather than stretched to a shared height.
    alignItems: 'flex-start',
  },
  // The output row: full width, below the pair of inputs, separated by the
  // same `md` step the two columns use so it reads as the next line of one
  // operation rather than as a new section.
  derivedField: {
    marginTop: spacing.md,
  },
  field: {
    flex: 1,
  },
  label: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  inputInvalid: {
    // Neutral, not alarming — an unparseable field is "not a number yet",
    // not a mistake to be scolded for (PRD §10: no red, no guilt). The
    // border simply goes brighter than the resting state.
    borderColor: colors.textSecondary,
  },
  fieldCaption: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  fieldLink: {
    ...type.caption,
    color: colors.accent,
    marginTop: spacing.xs,
  },
  derivedBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    // Matches the inputs' height so the row reads as one line of controls,
    // without a border that would imply it is editable.
    borderWidth: 1,
    borderColor: 'transparent',
  },
  derivedValue: {
    // A step above the inputs' `type.body`, because this figure is the
    // result of the two above it and the size relationship is the cheapest
    // way to say so. `numeric` for tabular figures, so the number does not
    // shift sideways as it is recalculated on each keystroke.
    ...type.h2,
    ...numeric,
    color: colors.text,
  },
  derivedCaption: {
    ...type.caption,
    ...numeric,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  overFundedBlock: {
    marginTop: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
  },
  overFundedTitle: {
    ...type.bodyStrong,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  overFundedBody: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  fixButton: {
    paddingVertical: spacing.sm,
  },
  fixText: {
    ...type.body,
    color: colors.accent,
  },
  note: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  validationHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.md,
  },
  actions: {
    marginTop: spacing.xl,
  },
  saveButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  saveButtonDisabled: {
    // Same neutral degradation the rest of the app uses for a disabled
    // primary action — no red.
    backgroundColor: colors.surfaceAlt,
  },
  saveText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  resetBlock: {
    marginTop: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
  },
  resetButton: {
    paddingVertical: spacing.sm,
  },
  resetText: {
    ...type.body,
    color: colors.accent,
  },
  resetHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  overrideBlock: {
    marginTop: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
  },
  overrideRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  overrideLabelCol: {
    flex: 1,
  },
  overrideTitle: {
    ...type.body,
    color: colors.text,
  },
  overrideHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
});
