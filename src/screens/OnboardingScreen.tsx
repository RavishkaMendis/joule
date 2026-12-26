// ═══════════════════════════════════════════════════════════════════════
// OnboardingScreen — PRD §9.5. First run only; everything here is editable
// later in Settings → Your details.
//
// Only writes user_profile, the first weight reading and (when there is no
// target yet) a provisional target, via src/lib/onboardingActions.ts. The
// steps are listed there so the screen before this one can count them.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, radii, spacing, type, minTouchTarget } from '../lib/theme';
import { Button, Card, InfoButton } from '../components/ui';
import { getDatabase } from '../lib/db';
import { todayLocalISO } from '../lib/localDate';
import { completeOnboarding, ONBOARDING_STEPS, type OnboardingStep } from '../lib/onboardingActions';
import { ACTIVITY_OPTIONS, GOAL_OPTIONS, SEX_OPTIONS } from '../lib/profileLabels';
import type { UserProfile } from '../engine/types';
import type { InfoId } from '../lib/infoCopy';
import { parseRequiredNumber } from '../lib/numericInput';
import {
  birthYearProblem,
  heightProblem,
  isUnderweight,
  rateProblem,
  UNDERWEIGHT_CUT_MESSAGE,
  weightProblem,
  type Problem,
} from '../lib/profileLimits';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Onboarding'>;

export type StepValues = {
  heightCm: string;
  birthYear: string;
  currentWeightKg: string;
  goal: UserProfile['goal'];
  rateKgPerWeek: string;
};

function stepProblem(step: OnboardingStep, values: StepValues): Problem {
  switch (step) {
    case 'height':
      return heightProblem(values.heightCm);
    case 'birthYear':
      return birthYearProblem(values.birthYear);
    case 'weight':
      return weightProblem(values.currentWeightKg);
    case 'goal': {
      const weight = parseRequiredNumber(values.currentWeightKg);
      const height = parseRequiredNumber(values.heightCm);
      return values.goal === 'cut' && weight.valid && height.valid && isUnderweight(weight.value, height.value)
        ? UNDERWEIGHT_CUT_MESSAGE
        : null;
    }
    case 'rate':
      // Maintain has no rate, and its step is skipped.
      return values.goal === 'maintain' ? null : rateProblem(values.rateKgPerWeek);
    default:
      return null;
  }
}

/**
 * Whether a step's answer can be accepted, and what to say under the field if
 * not. Shared with Your details, so the two can never disagree.
 */
export function validateOnboardingStep(step: OnboardingStep, values: StepValues): { blocked: boolean; message: string | null } {
  const message = stepProblem(step, values);
  return { blocked: message !== null, message };
}

export function OnboardingScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const singleFlight = useSingleFlight();
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [showValidation, setShowValidation] = useState(false);

  const [heightCm, setHeightCm] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [sex, setSex] = useState<UserProfile['sex']>('male');
  const [currentWeightKg, setCurrentWeightKg] = useState('');
  const [goal, setGoal] = useState<UserProfile['goal']>('cut');
  const [rateKgPerWeek, setRateKgPerWeek] = useState('0.5');
  const [activitySeed, setActivitySeed] = useState<UserProfile['activity_seed']>('sedentary');

  const step = ONBOARDING_STEPS[index];
  const values: StepValues = { heightCm, birthYear, currentWeightKg, goal, rateKgPerWeek };
  const validation = validateOnboardingStep(step, values);
  const rateIndex = ONBOARDING_STEPS.indexOf('rate');

  // A new step starts quiet: messages appear once the person tries to move on.
  const goToIndex = (next: number) => {
    setShowValidation(false);
    // Maintain has no rate, so that step is skipped in both directions.
    const target = next === rateIndex && goal === 'maintain' ? next + (next > index ? 1 : -1) : next;
    setIndex(Math.min(Math.max(target, 0), ONBOARDING_STEPS.length - 1));
  };

  const next = () => {
    if (validation.blocked) {
      setShowValidation(true);
      return;
    }
    goToIndex(index + 1);
  };
  const back = () => goToIndex(index - 1);

  // Android's back button goes back a step instead of throwing the answers away.
  useEffect(() => {
    if (index === 0) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const previous = index - 1;
      setShowValidation(false);
      setIndex(previous === rateIndex && goal === 'maintain' ? previous - 1 : previous);
      return true;
    });
    return () => sub.remove();
  }, [index, goal, rateIndex]);

  const handleFinish = async () => {
    // Every answer is checked again: a wrong height here skews every estimate
    // after it, and an earlier answer may have changed a later one.
    const failing = ONBOARDING_STEPS.findIndex((s) => validateOnboardingStep(s, values).blocked);
    if (failing >= 0) {
      setIndex(failing);
      setShowValidation(true);
      return;
    }

    await singleFlight('finish', async () => {
      setSaving(true);
      const ok = await runAction('save your details', async () => {
        const db = await getDatabase();
        await completeOnboarding(
          db,
          {
            height_cm: parseRequiredNumber(heightCm).value ?? 0,
            birth_year: parseRequiredNumber(birthYear).value ?? 0,
            sex,
            currentWeightKg: parseRequiredNumber(currentWeightKg).value ?? 0,
            goal,
            rateKgPerWeek: goal === 'maintain' ? 0 : parseRequiredNumber(rateKgPerWeek).value ?? 0,
            activity_seed: activitySeed,
          },
          todayLocalISO()
        );
      });
      setSaving(false);
      if (!ok) return;
      // On first launch there may be nothing behind this screen, where
      // goBack() would do nothing and it would appear to hang.
      if (navigation.canGoBack()) {
        navigation.goBack();
      } else {
        navigation.reset({ index: 0, routes: [{ name: 'Tabs' }] });
      }
    });
  };

  const message = <ValidationMessage show={showValidation} message={validation.message} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View
          style={styles.progressTrack}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`Step ${index + 1} of ${ONBOARDING_STEPS.length}`}
        >
          <View style={[styles.progressFill, { width: `${((index + 1) / ONBOARDING_STEPS.length) * 100}%` }]} />
        </View>

        {step === 'height' && (
          <StepShell title="Height">
            <NumberInput label="Height in centimetres" unit="cm" value={heightCm} onChange={setHeightCm} placeholder="170" keyboardType="decimal-pad" onSubmit={next} />
            {message}
          </StepShell>
        )}

        {step === 'birthYear' && (
          <StepShell title="Birth year">
            <NumberInput label="Birth year" value={birthYear} onChange={setBirthYear} placeholder="1995" keyboardType="number-pad" onSubmit={next} />
            {message}
          </StepShell>
        )}

        {step === 'sex' && (
          <StepShell title="Sex" info="aboutYou">
            <ChoiceRow options={SEX_OPTIONS} selected={sex} onSelect={setSex} />
          </StepShell>
        )}

        {step === 'weight' && (
          <StepShell title="Current weight">
            <NumberInput label="Current weight in kilograms" unit="kg" value={currentWeightKg} onChange={setCurrentWeightKg} placeholder="70.0" keyboardType="decimal-pad" onSubmit={next} />
            {message}
          </StepShell>
        )}

        {step === 'goal' && (
          <StepShell title="Goal">
            <ChoiceRow options={GOAL_OPTIONS} selected={goal} onSelect={setGoal} />
            {message}
          </StepShell>
        )}

        {step === 'rate' && (
          <StepShell title="Weekly change" info="targetRate">
            <Text style={styles.hint}>
              {goal === 'gain' ? 'How much weight would you like to gain per week?' : 'How much weight would you like to lose per week?'}
            </Text>
            <NumberInput label="Kilograms per week" unit="kg a week" value={rateKgPerWeek} onChange={setRateKgPerWeek} placeholder="0.5" keyboardType="decimal-pad" onSubmit={next} />
            {message}
          </StepShell>
        )}

        {step === 'activity' && (
          <StepShell title="Activity level" info="activityLevel">
            <ChoiceColumn options={ACTIVITY_OPTIONS} selected={activitySeed} onSelect={setActivitySeed} />
          </StepShell>
        )}

        {step === 'ready' && (
          <StepShell title="Ready to start">
            <Card>
              <Text style={styles.expectationText}>
                For the first couple of weeks you’ll see a range rather than one number. It narrows as you log food
                and weigh in. Expect about six weeks for a number you can lean on.
              </Text>
              <Text style={styles.expectationSubtext}>General guidance, not medical advice.</Text>
            </Card>
          </StepShell>
        )}

        <View style={styles.navRow}>
          {index > 0 ? <Button label="Back" variant="ghost" onPress={back} /> : null}
          <View style={styles.navSpacer} />
          {step !== 'ready' ? (
            <Button label="Next" onPress={next} style={styles.nextButton} />
          ) : (
            <Button label="Start using Joule" onPress={() => void handleFinish()} loading={saving} style={styles.nextButton} />
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function NumberInput({
  label,
  unit,
  value,
  onChange,
  placeholder,
  keyboardType,
  onSubmit,
}: {
  label: string;
  unit?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  keyboardType: 'decimal-pad' | 'number-pad';
  onSubmit: () => void;
}) {
  return (
    <View style={styles.inputRow}>
      <TextInput
        style={styles.bigInput}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboardType}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        accessibilityLabel={label}
        selectTextOnFocus
        autoFocus
        returnKeyType="next"
        onSubmitEditing={onSubmit}
      />
      {unit ? (
        <Text style={styles.unitLabel} numberOfLines={1}>
          {unit}
        </Text>
      ) : null}
    </View>
  );
}

/** Shown under the field once the person has tried to move on. Neutral, never red. */
function ValidationMessage({ show, message }: { show: boolean; message: string | null }) {
  if (!show || !message) return null;
  return (
    <Text style={styles.validationMessage} accessibilityLiveRegion="polite">
      {message}
    </Text>
  );
}

function StepShell({ title, info, children }: { title: string; info?: InfoId; children: React.ReactNode }) {
  return (
    <View style={styles.stepShell}>
      <View style={styles.titleRow}>
        <Text style={styles.stepTitle} accessibilityRole="header">
          {title}
        </Text>
        {info ? <InfoButton id={info} /> : null}
      </View>
      {children}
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
            <Text style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>{opt.label}</Text>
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
            style={[styles.choiceRowItem, active && styles.choiceRowItemActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.choiceRowItemText, active && styles.choiceChipTextActive]}>{opt.label}</Text>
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
    flexGrow: 1,
    paddingHorizontal: spacing.gutter,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
    marginBottom: spacing.xl,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
  stepShell: {
    marginBottom: spacing.xl,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  stepTitle: {
    ...type.title,
    color: colors.text,
    flexShrink: 1,
  },
  hint: {
    ...type.body,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  validationMessage: {
    ...type.body,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  bigInput: {
    ...type.display,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minWidth: 120,
    flexShrink: 1,
  },
  unitLabel: {
    ...type.h2,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  choiceRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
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
  choiceChipActive: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accent,
  },
  choiceChipText: {
    ...type.body,
    color: colors.textSecondary,
  },
  choiceChipTextActive: {
    color: colors.text,
  },
  choiceColumn: {
    gap: spacing.sm,
  },
  choiceRowItem: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  choiceRowItemActive: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accent,
  },
  choiceRowItemText: {
    ...type.body,
    color: colors.textSecondary,
  },
  expectationText: {
    ...type.body,
    color: colors.text,
  },
  expectationSubtext: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.sm,
  },
  choiceDetail: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  navSpacer: {
    flex: 1,
  },
  nextButton: {
    minWidth: 140,
  },
});
