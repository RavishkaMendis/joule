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
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, macroColors, numeric, radii, spacing, type } from '../lib/theme';
import { Button, InfoButton, ScreenHeader } from '../components/ui';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { showToast } from '../lib/toast';
import { inTransaction } from '../lib/transaction';
import { formatKcal, formatNumber } from '../lib/format';
import { getDatabase } from '../lib/db';
import { useEngine } from '../lib/useEngine';
import { getAcceptedTargets, type StoredTargets } from '../lib/targetsStore';
import { clearTargetOverride, getTargetOverride, setTargetOverride } from '../lib/targetOverrideStore';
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
  const singleFlight = useSingleFlight();
  /** Whether the user's protein figure is also fed into Joule's OWN recommendations (`user_profile.protein_override`). */
  const [proteinOverrideOn, setProteinOverrideOn] = useState(false);
  const [proteinOverrideError, setProteinOverrideError] = useState<string | null>(null);

  const loadMeasured = useCallback(async () => {
    try {
      const db = await getDatabase();
      setMeasured(await getAcceptedTargets(db));
    } catch (e) {
      // The comparison line is extra; the fields still work without it.
      console.error('[targets] load', e);
    }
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
    if (seeded.current || engine.loading || engine.error) return;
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
  }, [engine.loading, engine.error, engine.targets, engine.profile]);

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

  const save = () =>
    void singleFlight('write', async () => {
      // Saving the numbers already in use would silently turn Joule's own
      // target into a fixed one of yours.
      const live = engine.targets;
      if (
        live &&
        !engine.targetsAreManual &&
        round(live.targetKcal) === round(kcalValue) &&
        round(live.proteinG) === round(proteinValue) &&
        round(live.fatG) === round(fatValue)
      ) {
        navigation.goBack();
        return;
      }

      setBusy(true);
      const ok = await runAction('save your targets', async () => {
        const db = await getDatabase();
        await getTargetOverride(db); // creates its table before the transaction
        await inTransaction(db, async () => {
          await setTargetOverride(db, {
            targetKcal: kcalValue,
            proteinG: proteinValue,
            // Carbs are saved as the derived figure, never a typed one.
            carbsG: deriveCarbsG(kcalValue, proteinValue, fatValue),
            fatG: fatValue,
          });
          // With the switch on, the check-in should use the protein on screen.
          if (proteinOverrideOn && proteinValue > 0) await setProteinOverride(db, proteinValue);
        });
      });
      setBusy(false);
      if (!ok) return;
      await engine.refresh();
      navigation.goBack();
      showToast('Targets saved');
    });

  const handleSave = () => {
    if (!canSave) return;
    const floor = absoluteCalorieFloor(engine.profile?.sex ?? 'male');
    if (kcalValue >= floor) {
      save();
      return;
    }
    Alert.alert(
      'Below the safe minimum',
      `The safe minimum for you is ${formatKcal(floor)} a day. Eating less than that isn’t advised without medical supervision.`,
      [
        { text: 'Change it', style: 'cancel' },
        { text: `Save ${formatKcal(kcalValue)} anyway`, onPress: save },
      ]
    );
  };

  const fillFields = (t: { targetKcal: number; proteinG: number; fatG: number }) => {
    setKcalText(String(round(t.targetKcal)));
    setProteinText(String(round(t.proteinG)));
    setFatText(String(round(t.fatG)));
  };

  /** Drops the person's own numbers, with Undo. */
  const reset = () =>
    void singleFlight('write', async () => {
      setBusy(true);
      await runAction('reset your targets', async () => {
        const db = await getDatabase();
        const previous = await getTargetOverride(db);
        await clearTargetOverride(db);
        const restored = await getAcceptedTargets(db);
        if (restored) fillFields(restored);
        setMeasured(restored);
        await engine.refresh();
        if (!previous) return;
        showToast('Your numbers were removed', {
          actionLabel: 'Undo',
          onAction: async () => {
            await runAction('undo that', async () => {
              await setTargetOverride(db, previous, previous.updatedAt);
              fillFields(previous);
              await engine.refresh();
            });
          },
        });
      });
      setBusy(false);
    });

  // ─── `protein_override`: a PROFILE write, not a targets write ───
  //
  // Applied immediately: the override layer is "what Joule uses today", this
  // column is "what the next check-in will recommend".
  const handleToggleProteinOverride = (next: boolean) => {
    if (next && !(proteinOk && proteinValue > 0)) {
      setProteinOverrideError('Enter a protein target above first.');
      return;
    }
    void singleFlight('protein', async () => {
      setProteinOverrideError(null);
      setProteinOverrideOn(next);
      const ok = await runAction('change that setting', async () => {
        const db = await getDatabase();
        await setProteinOverride(db, next ? proteinValue : null);
        await engine.refresh();
      });
      if (!ok) setProteinOverrideOn(!next);
    });
  };

  // ─── Notes under the calories field. The safe minimum also asks before saving. ───
  const kcalNotes: string[] = [];
  if (kcalOk) {
    const floor = absoluteCalorieFloor(engine.profile?.sex ?? 'male');
    if (kcalValue < floor) kcalNotes.push(`Below the safe minimum of ${formatKcal(floor)}.`);
    const tdee = engine.tdee?.tdee ?? null;
    if (tdee !== null && kcalValue < tdee * (1 - MAX_DEFICIT_FRACTION)) {
      kcalNotes.push(
        `More than ${Math.round(MAX_DEFICIT_FRACTION * 100)}% below your daily burn of ${formatKcal(tdee)}.`
      );
    }
  }
  const kcalCaption = kcalNotes.length > 0 ? kcalNotes.join(' ') : undefined;

  const measuredLine = measured
    ? `Joule’s own target: ${formatKcal(measured.targetKcal)}, with ${formatNumber(measured.proteinG)} g protein, ${formatNumber(
        measured.carbsG
      )} g carbs and ${formatNumber(measured.fatG)} g fat.`
    : 'Joule has no target of its own yet. It comes with your first weekly check-in.';

  if (engine.error) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>Couldn’t load your targets.</Text>
        <Button label="Try again" onPress={() => void engine.refresh()} style={styles.retry} />
      </View>
    );
  }

  // Only the first load: refreshing after a change must not blank the form.
  if (engine.loading && !seeded.current) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ScreenHeader
          title="Daily targets"
          subtitle={
            engine.targetsAreManual
              ? 'Joule is using your own numbers.'
              : 'Change any number and yours take over until you reset them.'
          }
          style={styles.header}
        />

        {engine.detailsProblem ? (
          <View style={styles.detailsBlock}>
            <Text style={styles.note}>Check your details. {engine.detailsProblem}</Text>
            <Button label="Open Your details" variant="secondary" size="sm" onPress={() => navigation.navigate('Profile')} />
          </View>
        ) : null}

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

        {/* Two fields you set, then carbs full width, computed from them. */}
        <Text style={styles.sectionTitle}>Macros</Text>
        <Text style={styles.sectionNote}>Carbs are the calories left after protein and fat.</Text>
        <View style={styles.macroRow}>
          <Field
            label="Protein (g)"
            dot={macroColors.protein}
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
            dot={macroColors.fat}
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
              Carbs are set to 0, so your macros add up to more than your calories. Pick a fix, or save it as it is.
            </Text>
            {fatOfferWorks && (
              <Button
                label={`Lower fat to ${round(offeredFatG)} g`}
                variant="secondary"
                size="sm"
                onPress={() => setFatText(String(round(offeredFatG)))}
                style={styles.fixButton}
              />
            )}
            <Button
              label={`Raise calories to ${round(offeredKcal).toLocaleString()}`}
              variant="secondary"
              size="sm"
              onPress={() => setKcalText(String(round(offeredKcal)))}
              style={styles.fixButton}
            />
          </View>
        )}

        {!canSave && !busy && (
          <Text style={styles.validationHint}>
            Enter calories above zero, and a number for protein and fat.
          </Text>
        )}

        <View style={styles.actions}>
          <Button label="Save these targets" onPress={handleSave} loading={busy} disabled={!canSave} fullWidth />
        </View>

        {engine.targetsAreManual && (
          <View style={styles.resetBlock}>
            <Button
              label={measured ? 'Reset to Joule’s target' : 'Remove my numbers'}
              variant="secondary"
              onPress={reset}
              disabled={busy}
              fullWidth
            />
            {measured ? null : <Text style={styles.resetHint}>You’ll have no target until your next check-in.</Text>}
          </View>
        )}

        <View style={styles.overrideBlock}>
          <View style={styles.overrideRow}>
            <View style={styles.overrideLabelCol}>
              <Text style={styles.overrideTitle}>Use this protein in weekly check-ins</Text>
              <InfoButton id="keepProtein" />
            </View>
            <Switch
              value={proteinOverrideOn}
              onValueChange={handleToggleProteinOverride}
              accessibilityLabel="Use this protein in weekly check-ins"
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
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
    return `Suggested: ${PROTEIN_G_PER_KG[goal]} g per kg you weigh.`;
  }
  return `Suggested: ${formulaProteinG} g.`;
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
    return `Suggested minimum: ${FAT_FLOOR_G_PER_KG} g per kg you weigh.`;
  }
  return `Suggested minimum: ${formulaFatG} g.`;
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
      <View style={styles.labelRow}>
        <View style={[styles.dot, { backgroundColor: macroColors.carbs }]} />
        <Text style={styles.label}>Carbs (g)</Text>
      </View>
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
  dot,
  value,
  onChange,
  valid,
  caption,
  onUseFormula,
}: {
  label: string;
  /** Macro colour for a leading dot — DATA colour, never a verdict. */
  dot?: string;
  value: string;
  onChange: (v: string) => void;
  valid: boolean;
  caption?: string;
  onUseFormula?: () => void;
}) {
  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
        <Text style={styles.label}>{label}</Text>
      </View>
      <TextInput
        style={[styles.input, numeric, !valid && value.trim().length > 0 && styles.inputInvalid]}
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={colors.textTertiary}
        accessibilityLabel={label}
      />
      {caption !== undefined && <Text style={styles.fieldCaption}>{caption}</Text>}
      {onUseFormula && (
        <Button label="Use suggested" variant="secondary" size="sm" onPress={onUseFormula} style={styles.formulaButton} />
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
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xxl,
  },
  header: { paddingHorizontal: 0 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginBottom: spacing.xs },
  dot: { width: 8, height: 8, borderRadius: 4 },
  loadingText: {
    ...type.caption,
    color: colors.textTertiary,
    padding: spacing.gutter,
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
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 52,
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
  formulaButton: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
  },
  retry: { marginHorizontal: spacing.gutter },
  detailsBlock: {
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  derivedBox: {
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    justifyContent: 'center',
    minHeight: 52,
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
    borderRadius: radii.lg,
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
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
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
  resetBlock: {
    marginTop: spacing.xl,
  },
  resetHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  overrideBlock: {
    marginTop: spacing.xl,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
  },
  overrideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  overrideLabelCol: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  overrideTitle: {
    ...type.body,
    color: colors.text,
    flexShrink: 1,
  },
});
