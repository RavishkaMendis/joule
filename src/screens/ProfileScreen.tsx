// ═══════════════════════════════════════════════════════════════════════
// ProfileScreen — PRD §9.5, "All editable later in settings."
//
// ── WHY THIS SCREEN EXISTS ─────────────────────────────────────────────
//
// Settings used to offer "Edit profile / onboarding answers", which
// navigated back to OnboardingScreen — a 9-step wizard with NO prefill.
// Every field was `useState('')` or a hardcoded default, so re-entering it
// to change your training meant walking a blank wizard and, if you just
// tapped Next, silently resetting sex→male, goal→cut, rate→0.5,
// activity→sedentary, meals→3, whoCooks→both, wiping `protein_override`
// and `units`, and discarding the weight you typed if today already had a
// reading. The owner's words: "when my training changes there is no easy
// way to update what I added in onboarding. I have to go back and update
// my onboarding steps which is weird."
//
// They were right, and it was worse than weird. This is an EDIT screen:
// every field arrives filled in from `user_profile` and the latest
// `weight_log` reading, so the only thing that changes is the thing you
// touched. `OnboardingScreen` stays what it always was — the first-run
// wizard — and RestoreOfferScreen still pushes it for "start fresh".
//
// ── THREE THINGS THIS SCREEN OWES THE USER (each verified in code) ─────
//
// 1. ACTIVITY LEVEL DOES NOTHING AFTER DAY 21. `SEEDING_MAX_DAY = 9` and
//    `CONVERGING_MAX_DAY = 21` (src/engine/coldstart.ts) mean the activity
//    factor only scales the Mifflin seed during the first three weeks;
//    from day 22 the measured intake/weight trend replaces it entirely. A
//    control that silently stops mattering reads as broken the first time
//    someone changes it and watches nothing happen, so the field says so.
//
// 2. HEIGHT / BIRTH YEAR / SEX / ACTIVITY REDRAW THE EARLY TRENDS CHART.
//    `useTrendsData` re-runs `computeTDEE` at every historical cutoff
//    against the CURRENT profile, so editing these rewrites the estimated
//    (seeded) portion — roughly the first three weeks — of every past
//    point on that chart. Nothing in the codebase said so before this
//    screen. It is stated before saving, not after.
//
// 3. RATE HAS A SECOND WRITER. The weekly check-in's "Adjust rate"
//    (WeeklyCheckInScreen.tsx) sets the same `rate_kg_per_week` column.
//    Two surfaces writing one value is fine as long as each knows the
//    other exists; the field says so, so neither is a surprise.
//
// ── THE "ASK EACH TIME" STEP (owner's choice) ─────────────────────────
//
// Saving ends by offering to recompute the target now, with the number and
// the reason stated BEFORE the tap:
//
//     Save your details?
//     Goal: Lose weight → Gain weight. The target moves up 450 kcal, to
//     2,690 kcal.
//     [ Wait for the next check-in ]  [ Update targets now ]
//
// ⚠️ "Update targets now" makes this the SECOND writer of
// `app_target_snapshot`, which CLAUDE.md describes as check-in-only. That
// is a deliberate, owner-chosen amendment, recorded in CLAUDE.md and in
// useEngine.ts's header rather than left as a quiet divergence: the
// invariant exists to stop targets drifting WITHOUT THE OWNER NOTICING,
// and an explicit recompute at a moment they chose honours that. What this
// screen must never do is write `app_checkin_history` — recording one
// would make the next weekly check-in believe a check-in had happened.
// `saveAcceptedTargets` alone leaves that coherent.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, numeric, radii, spacing, type, minTouchTarget } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { todayLocalISO } from '../lib/localDate';
import { inTransaction } from '../lib/transaction';
import * as profileRepo from '../db/repositories/profileRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import type { UserProfile } from '../engine/types';
import { parseRequiredNumber } from '../lib/numericInput';
import { ACTIVITY_OPTIONS, GOAL_OPTIONS, SEX_OPTIONS } from '../lib/profileLabels';
import {
  getHouseholdPrefs,
  saveHouseholdPrefs,
  WHO_COOKS_OPTIONS,
  type WhoCooks,
} from '../lib/onboardingActions';
import { validateOnboardingStep } from './OnboardingScreen';
import { previewProfileRetarget, updateProfile, type ProfileRetargetPreview } from '../lib/profileActions';
import { saveAcceptedTargets } from '../lib/targetsStore';
import { weekLabelFromDaysOfData } from '../lib/checkInLogic';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Profile'>;

/**
 * ⚠️ The fields this screen collects are `height_cm`, `birth_year`, `sex`,
 * `goal`, `rate_kg_per_week` and `activity_seed` — and only those.
 * `protein_override` and `units` are deliberately absent from every write
 * below: nothing here asks about them, so nothing here may set them.
 * `updateProfile` patches only what it is handed, which is what keeps them
 * intact — see profileActions.ts's header for the bug that shape prevents.
 */
export function ProfileScreen() {
  const navigation = useNavigation<Nav>();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showValidation, setShowValidation] = useState(false);

  /** The stored row, re-read on every save so the patch is applied to the latest version rather than to what was on screen when it loaded. */
  const [stored, setStored] = useState<{ protein_override: number | null; units: string } | null>(null);
  /** True when the row exists at all — without one there is nothing to edit, and this screen refuses to invent the missing columns. */
  const [hasProfile, setHasProfile] = useState(true);

  const [heightCm, setHeightCm] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [sex, setSex] = useState<UserProfile['sex']>('male');
  const [currentWeightKg, setCurrentWeightKg] = useState('');
  const [goal, setGoal] = useState<UserProfile['goal']>('cut');
  const [rateKgPerWeek, setRateKgPerWeek] = useState('0.5');
  const [activitySeed, setActivitySeed] = useState<UserProfile['activity_seed']>('sedentary');
  const [mealsPerDay, setMealsPerDay] = useState('3');
  const [whoCooks, setWhoCooks] = useState<WhoCooks>('both');

  /**
   * Whether the weight field has been edited. Nothing is written to
   * `weight_log` unless it has: prefilling the field from the last reading
   * and then saving it back would fabricate a weigh-in for today out of a
   * number the owner measured three days ago, which is exactly the kind of
   * invented observation the engine must never be fed.
   */
  const [weightTouched, setWeightTouched] = useState(false);
  /** The reading the weight field was prefilled from, so the caption can say where the number came from. */
  const [latestReading, setLatestReading] = useState<{ date: string; weight_kg: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const db = await getDatabase();
      const [profile, prefs, readings] = await Promise.all([
        profileRepo.getProfile(db),
        getHouseholdPrefs(db),
        weightRepo.getAll(db),
      ]);

      if (!profile) {
        setHasProfile(false);
        return;
      }
      setHasProfile(true);
      setStored({ protein_override: profile.protein_override, units: profile.units });

      setHeightCm(String(profile.height_cm));
      setBirthYear(String(profile.birth_year));
      setSex(profile.sex as UserProfile['sex']);
      setGoal(profile.goal as UserProfile['goal']);
      setRateKgPerWeek(String(profile.rate_kg_per_week));
      setActivitySeed(profile.activity_seed as UserProfile['activity_seed']);

      if (prefs?.mealsPerDay !== null && prefs?.mealsPerDay !== undefined) {
        setMealsPerDay(String(prefs.mealsPerDay));
      }
      if (prefs) setWhoCooks(prefs.whoCooks);

      // Most recent reading wins (`getAll` is ascending). Prefilled, not
      // written — see `weightTouched`.
      const latest = readings.length > 0 ? readings[readings.length - 1] : null;
      if (latest) setLatestReading({ date: latest.date, weight_kg: latest.weight_kg });
      setCurrentWeightKg(latest ? String(latest.weight_kg) : '');
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The SAME validator the wizard uses, called through its real interface
  // rather than re-derived — the rules for what counts as an acceptable
  // height or rate are one place, and this screen reads them instead of
  // keeping a copy that could drift.
  const stepValues = { heightCm, birthYear, currentWeightKg, goal, rateKgPerWeek, mealsPerDay };
  const heightCheck = validateOnboardingStep(0, stepValues);
  const birthYearCheck = validateOnboardingStep(1, stepValues);
  const weightCheck = validateOnboardingStep(3, stepValues);
  const rateCheck = validateOnboardingStep(5, stepValues);
  const mealsCheck = validateOnboardingStep(7, stepValues);

  const canSave =
    !heightCheck.blocked && !birthYearCheck.blocked && !weightCheck.blocked && !rateCheck.blocked && !mealsCheck.blocked;

  /**
   * The profile the form currently describes — the row as stored, with the
   * six collected fields replaced. Building it this way is what makes it
   * impossible to accidentally write a defaulted `units` or a nulled
   * `protein_override`: they are carried through from `stored`, and
   * `stored` came from the database.
   */
  const editedProfile: UserProfile | null =
    stored && canSave
      ? {
          height_cm: parseRequiredNumber(heightCm).value ?? 0,
          birth_year: parseRequiredNumber(birthYear).value ?? 0,
          sex,
          goal,
          rate_kg_per_week: goal === 'maintain' ? 0 : parseRequiredNumber(rateKgPerWeek).value ?? 0,
          activity_seed: activitySeed,
          protein_override: stored.protein_override,
          units: stored.units as UserProfile['units'],
        }
      : null;

  /**
   * Accepts the previewed target. Writes `app_target_snapshot` and NOTHING
   * else — in particular never `app_checkin_history`, which would make the
   * next weekly check-in believe one had already happened and reset its
   * clock. See this file's header.
   */
  const applyRetarget = useCallback(
    async (preview: ProfileRetargetPreview) => {
      setBusy(true);
      try {
        const db = await getDatabase();
        await saveAcceptedTargets(db, preview.targets, {
          weekLabel: weekLabelFromDaysOfData(preview.tdee.daysOfData),
        });
        navigation.goBack();
      } catch (e) {
        Alert.alert(
          'Details saved, target not updated',
          `${e instanceof Error ? e.message : String(e)}\n\nYour details are saved. The target will be revisited at your next check-in.`
        );
      } finally {
        setBusy(false);
      }
    },
    [navigation]
  );

  const handleSave = useCallback(async () => {
    if (!canSave) {
      setShowValidation(true);
      return;
    }
    const mealsParsed = parseRequiredNumber(mealsPerDay);
    const weightParsed = parseRequiredNumber(currentWeightKg);
    if (!mealsParsed.valid) {
      setShowValidation(true);
      return;
    }

    setBusy(true);
    try {
      const db = await getDatabase();
      const today = todayLocalISO();

      // The preview is computed BEFORE the write so `describeProfileChanges`
      // still sees the old row — after the write, every change list would
      // be empty by construction and the dialog would explain nothing.
      const preview = editedProfile ? await previewProfileRetarget(db, editedProfile, today) : null;

      await inTransaction(db, async () => {
        if (editedProfile) {
          await updateProfile(db, {
            height_cm: editedProfile.height_cm,
            birth_year: editedProfile.birth_year,
            sex: editedProfile.sex,
            goal: editedProfile.goal,
            rate_kg_per_week: editedProfile.rate_kg_per_week,
            activity_seed: editedProfile.activity_seed,
          });
        }

        await saveHouseholdPrefs(db, { whoCooks, mealsPerDay: Math.round(mealsParsed.value) });

        // Only when the owner actually edited the field. `upsertWeight`
        // keys on `date`, so this can only ever replace TODAY's reading.
        if (weightTouched && weightParsed.valid) {
          const existingToday = await weightRepo.getByDate(db, today);
          await weightRepo.upsertWeight(db, {
            date: today,
            weight_kg: weightParsed.value,
            confounder: existingToday?.confounder ?? null,
            source: 'manual',
          });
        }
      });

      // Nothing that reaches the engine moved — a meals-per-day tweak, or
      // a save with no edits at all. Offering to recompute would be noise.
      if (!preview || preview.changes.length === 0) {
        navigation.goBack();
        return;
      }

      Alert.alert('Details saved', preview.explanation, [
        { text: 'Wait for the next check-in', style: 'cancel', onPress: () => navigation.goBack() },
        { text: 'Update targets now', onPress: () => void applyRetarget(preview) },
      ]);
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [canSave, mealsPerDay, currentWeightKg, weightTouched, editedProfile, whoCooks, navigation, applyRetarget]);

  if (loading) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>{loadError}</Text>
      </View>
    );
  }

  if (!hasProfile) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>
          There&apos;s no saved profile on this device yet, so there&apos;s nothing to edit here.
        </Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Text style={styles.intro}>
          Everything here is what you told Joule when you started. Change what&apos;s changed — nothing else moves.
        </Text>

        <Text style={styles.sectionTitle}>About you</Text>

        <View style={styles.row}>
          <Field label="Height" unit="cm" value={heightCm} onChange={setHeightCm} keyboardType="decimal-pad" invalid={showValidation && heightCheck.blocked} />
          <Field label="Birth year" value={birthYear} onChange={setBirthYear} keyboardType="number-pad" invalid={showValidation && birthYearCheck.blocked} />
        </View>
        <Text style={styles.groupNote}>
          Height, birth year and sex feed the early estimate. Changing them redraws the estimated part of your Trends
          chart — roughly the first three weeks — but never your measured history.
        </Text>

        <Text style={styles.fieldLabel}>Sex</Text>
        <ChoiceRow options={SEX_OPTIONS} selected={sex} onSelect={setSex} />

        <Text style={styles.sectionTitle}>Weight</Text>

        <Field
          label="Current weight"
          unit="kg"
          value={currentWeightKg}
          onChange={(v) => {
            setWeightTouched(true);
            setCurrentWeightKg(v);
          }}
          keyboardType="decimal-pad"
          invalid={showValidation && weightCheck.blocked}
        />
        <Text style={styles.fieldCaption}>
          {weightTouched
            ? "Saves as today's weigh-in."
            : latestReading
              ? `Your last reading: ${latestReading.weight_kg} kg on ${latestReading.date}. Edit the number to log a new weigh-in today.`
              : 'No weigh-in recorded yet. Entering one here logs it for today.'}
        </Text>

        <Text style={styles.sectionTitle}>Goal</Text>

        <ChoiceRow options={GOAL_OPTIONS} selected={goal} onSelect={setGoal} />

        {goal !== 'maintain' && (
          <View style={styles.rateBlock}>
            <Field
              label="Target rate"
              unit="kg/week"
              value={rateKgPerWeek}
              onChange={setRateKgPerWeek}
              keyboardType="decimal-pad"
              invalid={showValidation && rateCheck.blocked}
            />
            <Text style={styles.fieldCaption}>
              {goal === 'cut' ? 'How much you want to lose per week.' : 'How much you want to gain per week.'} Also
              adjustable at the weekly check-in — whichever you use last is the one that holds.
            </Text>
          </View>
        )}

        <Text style={styles.sectionTitle}>Your week</Text>

        <Text style={styles.fieldLabel}>Activity level</Text>
        <ChoiceColumn options={ACTIVITY_OPTIONS} selected={activitySeed} onSelect={setActivitySeed} />
        <Text style={styles.groupNote}>
          Only used for the first three weeks. After that Joule measures your expenditure directly from what you log and
          how your weight moves, so changing this later won&apos;t move a measured number.
        </Text>

        <View style={styles.row}>
          <Field
            label="Meals per day"
            value={mealsPerDay}
            onChange={setMealsPerDay}
            keyboardType="number-pad"
            invalid={showValidation && mealsCheck.blocked}
          />
        </View>

        <Text style={styles.fieldLabel}>Who cooks?</Text>
        <ChoiceColumn options={WHO_COOKS_OPTIONS} selected={whoCooks} onSelect={setWhoCooks} />

        {showValidation && !canSave && (
          <Text style={styles.validationHint}>
            {heightCheck.message ?? birthYearCheck.message ?? weightCheck.message ?? rateCheck.message ?? mealsCheck.message}
          </Text>
        )}

        <View style={styles.actions}>
          <Pressable
            onPress={() => void handleSave()}
            disabled={busy}
            style={[styles.saveButton, busy && styles.saveButtonDisabled]}
            accessibilityRole="button"
          >
            <Text style={styles.saveText}>{busy ? 'Saving…' : 'Save details'}</Text>
          </Pressable>
          <Text style={styles.saveHint}>
            You&apos;ll be asked whether to recalculate your calorie target now or leave it until the next check-in.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  unit,
  value,
  onChange,
  keyboardType,
  invalid,
}: {
  label: string;
  unit?: string;
  value: string;
  onChange: (v: string) => void;
  keyboardType: 'decimal-pad' | 'number-pad';
  invalid: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={styles.inputRow}>
        <TextInput
          style={[styles.input, invalid && styles.inputInvalid]}
          value={value}
          onChangeText={onChange}
          keyboardType={keyboardType}
          placeholderTextColor={colors.textTertiary}
        />
        {unit ? <Text style={styles.unitLabel}>{unit}</Text> : null}
      </View>
    </View>
  );
}

function ChoiceRow<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: { value: T; label: string }[];
  selected: T;
  onSelect: (v: T) => void;
}) {
  return (
    <View style={styles.choiceRow}>
      {options.map((opt) => {
        const active = opt.value === selected;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onSelect(opt.value)}
            style={[styles.choiceChip, active && styles.choiceChipActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.choiceChipText, active && styles.choiceTextActive]}>{opt.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ChoiceColumn<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: { value: T; label: string }[];
  selected: T;
  onSelect: (v: T) => void;
}) {
  return (
    <View style={styles.choiceColumn}>
      {options.map((opt) => {
        const active = opt.value === selected;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onSelect(opt.value)}
            style={[styles.choiceRowItem, active && styles.choiceChipActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.choiceChipText, active && styles.choiceTextActive]}>{opt.label}</Text>
          </Pressable>
        );
      })}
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
  },
  sectionTitle: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  field: {
    flex: 1,
  },
  fieldLabel: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    ...type.body,
    ...numeric,
    flex: 1,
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
    // not a mistake to be scolded for (PRD §10: no red, no guilt).
    borderColor: colors.textSecondary,
  },
  unitLabel: {
    ...type.caption,
    color: colors.textTertiary,
  },
  fieldCaption: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  groupNote: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  rateBlock: {
    marginTop: spacing.sm,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  choiceColumn: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  choiceChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  choiceRowItem: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  choiceChipActive: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.accent,
  },
  choiceChipText: {
    ...type.body,
    color: colors.textSecondary,
  },
  choiceTextActive: {
    color: colors.text,
  },
  validationHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.md,
  },
  actions: {
    marginTop: spacing.xxl,
  },
  saveButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  saveButtonDisabled: {
    backgroundColor: colors.surfaceAlt,
  },
  saveText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  saveHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.sm,
  },
});
