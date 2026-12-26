// ═══════════════════════════════════════════════════════════════════════
// ProfileScreen — Settings → Your details. Everything given at setup can be
// changed here: height, birth year, sex, weight, goal, weekly rate, activity.
//
// The rate field holds a size; the goal decides the direction (goalRate.ts).
// `protein_override` and `units` are not asked about, so `updateProfile` (a
// patch) never touches them. The weight field writes a weigh-in only when the
// person edited it: saving a prefilled old reading would invent one.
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
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, numeric, radii, spacing, type, minTouchTarget } from '../lib/theme';
import { Button, InfoButton, ScreenHeader, SectionHeader } from '../components/ui';
import { getDatabase } from '../lib/db';
import { formatDate, todayLocalISO } from '../lib/localDate';
import { formatWeightKg } from '../lib/format';
import { inTransaction } from '../lib/transaction';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { showToast } from '../lib/toast';
import { rateSize, signedRateForGoal } from '../lib/goalRate';
import * as profileRepo from '../db/repositories/profileRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import type { UserProfile } from '../engine/types';
import { parseRequiredNumber } from '../lib/numericInput';
import { ACTIVITY_OPTIONS, GOAL_OPTIONS, SEX_OPTIONS } from '../lib/profileLabels';
import { validateOnboardingStep, type StepValues } from './OnboardingScreen';
import { previewProfileRetarget, updateProfile, type ProfileRetargetPreview } from '../lib/profileActions';
import { saveAcceptedTargets } from '../lib/targetsStore';
import { weekLabelFromDaysOfData } from '../lib/checkInLogic';
import { storedDetailsProblem, toUserProfile } from '../lib/engineInput';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Profile'>;

export function ProfileScreen() {
  const navigation = useNavigation<Nav>();
  const singleFlight = useSingleFlight();

  const [status, setStatus] = useState<'loading' | 'failed' | 'missing' | 'ready'>('loading');
  const [busy, setBusy] = useState(false);
  const [showValidation, setShowValidation] = useState(false);
  /** The stored profile as it was when loaded. */
  const [stored, setStored] = useState<UserProfile | null>(null);

  const [heightCm, setHeightCm] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [sex, setSex] = useState<UserProfile['sex']>('male');
  const [currentWeightKg, setCurrentWeightKg] = useState('');
  const [goal, setGoal] = useState<UserProfile['goal']>('cut');
  const [rateKgPerWeek, setRateKgPerWeek] = useState('0.5');
  const [activitySeed, setActivitySeed] = useState<UserProfile['activity_seed']>('sedentary');
  const [weightTouched, setWeightTouched] = useState(false);
  const [latestReading, setLatestReading] = useState<{ date: string; weight_kg: number } | null>(null);

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const db = await getDatabase();
      const [row, readings] = await Promise.all([profileRepo.getProfile(db), weightRepo.getAll(db)]);
      if (!row) {
        setStatus('missing');
        return;
      }
      const profile = toUserProfile(row);
      const latest = readings.length > 0 ? readings[readings.length - 1] : null;
      setStored(profile);
      setHeightCm(String(profile.height_cm));
      setBirthYear(String(profile.birth_year));
      setSex(profile.sex);
      setGoal(profile.goal);
      setRateKgPerWeek(String(rateSize(profile.rate_kg_per_week) || 0.5));
      setActivitySeed(profile.activity_seed);
      setLatestReading(latest ? { date: latest.date, weight_kg: latest.weight_kg } : null);
      setCurrentWeightKg(latest ? String(latest.weight_kg) : '');
      setWeightTouched(false);
      // A saved value that can't be real is pointed out straight away.
      setShowValidation(storedDetailsProblem(profile, latest?.weight_kg ?? null) !== null);
      setStatus('ready');
    } catch (e) {
      console.error('[profile] load', e);
      setStatus('failed');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The same checks the setup wizard uses.
  const values: StepValues = { heightCm, birthYear, currentWeightKg, goal, rateKgPerWeek };
  const heightCheck = validateOnboardingStep('height', values);
  const birthYearCheck = validateOnboardingStep('birthYear', values);
  // With no weigh-in at all, an empty box is fine: nothing is being saved from it.
  const weightCheck =
    !weightTouched && currentWeightKg === ''
      ? { blocked: false, message: null }
      : validateOnboardingStep('weight', values);
  const goalCheck = validateOnboardingStep('goal', values);
  const rateCheck = validateOnboardingStep('rate', values);
  const canSave = [heightCheck, birthYearCheck, weightCheck, goalCheck, rateCheck].every((c) => !c.blocked);

  const applyRetarget = (preview: ProfileRetargetPreview) =>
    void singleFlight('retarget', async () => {
      const ok = await runAction('update your target', async () => {
        const db = await getDatabase();
        await saveAcceptedTargets(db, preview.targets, {
          weekLabel: weekLabelFromDaysOfData(preview.tdee.daysOfData),
        });
      });
      navigation.goBack();
      // On failure runAction has already said so; the details are saved either way.
      if (ok) showToast('Target updated');
    });

  const handleSave = () => {
    if (!canSave || !stored) {
      setShowValidation(true);
      return;
    }
    void singleFlight('save', async () => {
      setBusy(true);
      const edited: UserProfile = {
        ...stored,
        height_cm: parseRequiredNumber(heightCm).value ?? stored.height_cm,
        birth_year: parseRequiredNumber(birthYear).value ?? stored.birth_year,
        sex,
        goal,
        rate_kg_per_week: signedRateForGoal(goal, parseRequiredNumber(rateKgPerWeek).value ?? 0),
        activity_seed: activitySeed,
      };
      const weight = parseRequiredNumber(currentWeightKg);
      const today = todayLocalISO();

      const saved = await runAction('save your details', async () => {
        const db = await getDatabase();
        await inTransaction(db, async () => {
          await updateProfile(db, {
            height_cm: edited.height_cm,
            birth_year: edited.birth_year,
            sex: edited.sex,
            goal: edited.goal,
            rate_kg_per_week: edited.rate_kg_per_week,
            activity_seed: edited.activity_seed,
          });
          if (weightTouched && weight.valid) {
            const existing = await weightRepo.getByDate(db, today);
            await weightRepo.upsertWeight(db, {
              date: today,
              weight_kg: weight.value,
              confounder: existing?.confounder ?? null,
              source: 'manual',
            });
          }
        });
      });
      if (!saved) {
        setBusy(false);
        return;
      }

      // Worked out after the save, so a new weigh-in is included.
      let preview: ProfileRetargetPreview | null = null;
      try {
        preview = await previewProfileRetarget(await getDatabase(), edited, today, stored);
      } catch (e) {
        console.error('[profile] preview', e);
      }

      if (!preview || !preview.hasWeighIn || preview.changes.length === 0) {
        navigation.goBack();
        showToast('Details saved');
        return;
      }

      const offered = preview;
      Alert.alert('Details saved', offered.explanation, [
        { text: 'Wait for the next check-in', style: 'cancel', onPress: () => navigation.goBack() },
        { text: 'Update targets now', onPress: () => applyRetarget(offered) },
      ]);
    });
  };

  if (status !== 'ready') {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>
          {status === 'loading'
            ? 'Loading…'
            : status === 'failed'
              ? 'Couldn’t load your details.'
              : 'There are no saved details on this phone yet.'}
        </Text>
        {status === 'failed' ? <Button label="Try again" onPress={() => void load()} style={styles.retry} /> : null}
      </View>
    );
  }

  const weightCaption = weightTouched
    ? 'Saves as today’s weigh-in.'
    : latestReading
      ? `Last weigh-in: ${formatWeightKg(latestReading.weight_kg)} on ${formatDate(latestReading.date)}.`
      : 'No weigh-in yet. Entering one logs it for today.';

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <ScreenHeader title="Your details" style={styles.header} />

        <SectionHeader title="About you" info="aboutYou" style={styles.section} />
        <View style={styles.row}>
          <Field label="Height" unit="cm" value={heightCm} onChange={setHeightCm} keyboardType="decimal-pad" problem={showValidation ? heightCheck.message : null} />
          <Field label="Birth year" value={birthYear} onChange={setBirthYear} keyboardType="number-pad" problem={showValidation ? birthYearCheck.message : null} />
        </View>
        <Text style={styles.fieldLabel}>Sex</Text>
        <ChoiceRow options={SEX_OPTIONS} selected={sex} onSelect={setSex} />

        <SectionHeader title="Weight" style={styles.section} />
        <Field
          label="Current weight"
          unit="kg"
          value={currentWeightKg}
          onChange={(v) => {
            setWeightTouched(true);
            setCurrentWeightKg(v);
          }}
          keyboardType="decimal-pad"
          problem={showValidation ? weightCheck.message : null}
        />
        <Text style={styles.fieldCaption}>{weightCaption}</Text>

        <SectionHeader title="Goal" style={styles.section} />
        <ChoiceRow options={GOAL_OPTIONS} selected={goal} onSelect={setGoal} />
        {goalCheck.message ? <Text style={styles.validationHint}>{goalCheck.message}</Text> : null}

        {goal !== 'maintain' && (
          <View style={styles.rateBlock}>
            <Field
              label={goal === 'gain' ? 'Weight to gain' : 'Weight to lose'}
              info={<InfoButton id="targetRate" />}
              unit="kg a week"
              value={rateKgPerWeek}
              onChange={setRateKgPerWeek}
              keyboardType="decimal-pad"
              problem={showValidation ? rateCheck.message : null}
            />
          </View>
        )}

        <SectionHeader title="Activity level" info="activityLevel" style={styles.section} />
        <ChoiceColumn options={ACTIVITY_OPTIONS} selected={activitySeed} onSelect={setActivitySeed} />

        <View style={styles.actions}>
          <Button label="Save details" onPress={handleSave} loading={busy} fullWidth />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({
  label,
  info,
  unit,
  value,
  onChange,
  keyboardType,
  problem,
}: {
  label: string;
  info?: React.ReactNode;
  unit?: string;
  value: string;
  onChange: (v: string) => void;
  keyboardType: 'decimal-pad' | 'number-pad';
  /** Shown under the box. */
  problem: string | null;
}) {
  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        {info}
      </View>
      <View style={styles.inputRow}>
        <TextInput
          style={[styles.input, problem !== null && styles.inputInvalid]}
          value={value}
          onChangeText={onChange}
          keyboardType={keyboardType}
          accessibilityLabel={unit ? `${label}, ${unit}` : label}
          placeholderTextColor={colors.textTertiary}
        />
        {unit ? <Text style={styles.unitLabel}>{unit}</Text> : null}
      </View>
      {problem ? <Text style={styles.validationHint}>{problem}</Text> : null}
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
  options: { value: T; label: string; detail?: string }[];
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
            {opt.detail ? <Text style={styles.choiceDetail}>{opt.detail}</Text> : null}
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
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xxl,
  },
  header: { paddingHorizontal: 0, marginBottom: spacing.sm },
  loadingText: {
    ...type.body,
    color: colors.textSecondary,
    padding: spacing.gutter,
  },
  section: { paddingHorizontal: 0 },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  retry: { marginHorizontal: spacing.gutter },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  field: {
    flex: 1,
    minWidth: 0,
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
    minWidth: 0,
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
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  choiceRowItem: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderRadius: radii.btn,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  choiceChipActive: {
    backgroundColor: colors.accentSubtle,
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
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  actions: {
    marginTop: spacing.xxl,
  },
  choiceDetail: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
});
