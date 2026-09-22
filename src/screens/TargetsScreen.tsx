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
// The one thing it does say out loud is where a hand-set calorie target
// sits relative to the two rails `computeTargets` applies to its own
// output (PRD §5's absolute floor and 25%-of-TDEE deficit cap). Those
// rails govern the app's recommendation, not the user's decision, so this
// never blocks a save — it just states the fact rather than letting a
// number pass unremarked.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { useEngine } from '../lib/useEngine';
import { getAcceptedTargets, type StoredTargets } from '../lib/targetsStore';
import { clearTargetOverride, setTargetOverride } from '../lib/targetOverrideStore';
import { absoluteCalorieFloor, MAX_DEFICIT_FRACTION } from '../engine/targets';
import { parseRequiredNumber } from '../lib/numericInput';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Targets'>;

/** kcal per gram, for the "P+C+F works out to…" arithmetic check below. */
const KCAL_PER_G_PROTEIN = 4;
const KCAL_PER_G_CARB = 4;
const KCAL_PER_G_FAT = 9;

/**
 * How far the stated calories may sit from what the three macros actually
 * add up to before it's worth mentioning. Real targets routinely differ a
 * little (the app's own computed targets are macro-first, with carbs
 * filling the remainder, so they can land a few kcal off), and a note
 * that fires on a 20 kcal rounding gap would be noise.
 */
const MACRO_KCAL_TOLERANCE = 100;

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
  const [carbsText, setCarbsText] = useState('');
  const [fatText, setFatText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || engine.loading) return;
    const live = engine.targets;
    if (live) {
      setKcalText(String(round(live.targetKcal)));
      setProteinText(String(round(live.proteinG)));
      setCarbsText(String(round(live.carbsG)));
      setFatText(String(round(live.fatG)));
    }
    seeded.current = true;
  }, [engine.loading, engine.targets]);

  const parsedKcal = parseRequiredNumber(kcalText);
  const parsedProtein = parseRequiredNumber(proteinText);
  const parsedCarbs = parseRequiredNumber(carbsText);
  const parsedFat = parseRequiredNumber(fatText);

  // `parseRequiredNumber` rejects blank/invalid text but accepts a
  // negative number, which is meaningless for all four of these — a
  // negative target would render as a nonsense "remaining" figure on
  // Today and a negative macro bar. Macros may legitimately be 0 (a
  // zero-fat day is a real thing); calories may not.
  const kcalOk = parsedKcal.valid && parsedKcal.value > 0;
  const proteinOk = parsedProtein.valid && parsedProtein.value >= 0;
  const carbsOk = parsedCarbs.valid && parsedCarbs.value >= 0;
  const fatOk = parsedFat.valid && parsedFat.value >= 0;
  const canSave = kcalOk && proteinOk && carbsOk && fatOk && !busy;

  const handleSave = useCallback(async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    try {
      const db = await getDatabase();
      await setTargetOverride(db, {
        targetKcal: parsedKcal.value as number,
        proteinG: parsedProtein.value as number,
        carbsG: parsedCarbs.value as number,
        fatG: parsedFat.value as number,
      });
      await engine.refresh();
      navigation.goBack();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [canSave, parsedKcal, parsedProtein, parsedCarbs, parsedFat, engine, navigation]);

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
        setCarbsText(String(round(restored.carbsG)));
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

  // ─── The honest notes. None of these blocks a save. ───
  const notes: string[] = [];

  if (kcalOk) {
    const sex = engine.profile?.sex ?? 'male';
    const floor = absoluteCalorieFloor(sex);
    if ((parsedKcal.value as number) < floor) {
      notes.push(
        `That's below the ${floor.toLocaleString()} kcal floor Joule applies to its own computed targets. Saved exactly as you set it — just worth knowing.`
      );
    }
    const tdee = engine.tdee?.tdee ?? null;
    if (tdee !== null && (parsedKcal.value as number) < tdee * (1 - MAX_DEFICIT_FRACTION)) {
      notes.push(
        `That's a deficit of more than ${Math.round(MAX_DEFICIT_FRACTION * 100)}% from your measured TDEE of ${round(tdee).toLocaleString()} kcal — the cap Joule applies to its own targets. Saved as you set it.`
      );
    }
  }

  const macroKcal =
    proteinOk && carbsOk && fatOk
      ? (parsedProtein.value as number) * KCAL_PER_G_PROTEIN +
        (parsedCarbs.value as number) * KCAL_PER_G_CARB +
        (parsedFat.value as number) * KCAL_PER_G_FAT
      : null;

  if (macroKcal !== null && kcalOk && Math.abs(macroKcal - (parsedKcal.value as number)) > MACRO_KCAL_TOLERANCE) {
    notes.push(
      `Your macros add up to about ${round(macroKcal).toLocaleString()} kcal, which is ${round(
        Math.abs(macroKcal - (parsedKcal.value as number))
      ).toLocaleString()} kcal ${macroKcal > (parsedKcal.value as number) ? 'more' : 'less'} than the calorie target above. Both are saved as you typed them.`
    );
  }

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
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.intro}>
          {engine.targetsAreManual
            ? 'These are your own numbers — Joule is using them instead of its measured target.'
            : 'These are the targets Joule is using right now. Change any of them and yours take over until you reset them.'}
        </Text>

        <Text style={styles.measuredLine}>{measuredLine}</Text>

        <View style={styles.fieldGroup}>
          <Field label="Calories (kcal)" value={kcalText} onChange={setKcalText} valid={kcalOk} />
        </View>

        <Text style={styles.sectionTitle}>Macros</Text>
        <View style={styles.macroRow}>
          <Field label="Protein (g)" value={proteinText} onChange={setProteinText} valid={proteinOk} />
          <Field label="Carbs (g)" value={carbsText} onChange={setCarbsText} valid={carbsOk} />
          <Field label="Fat (g)" value={fatText} onChange={setFatText} valid={fatOk} />
        </View>

        {notes.map((note, i) => (
          <Text key={i} style={styles.note}>
            {note}
          </Text>
        ))}

        {error && <Text style={styles.note}>{error}</Text>}

        {!canSave && !busy && (
          <Text style={styles.validationHint}>
            Every field needs a number — calories above zero, macros zero or more.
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
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  value,
  onChange,
  valid,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  valid: boolean;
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
  macroRow: {
    flexDirection: 'row',
    gap: spacing.sm,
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
});