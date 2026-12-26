// ═══════════════════════════════════════════════════════════════════════
// WeeklyCheckInScreen — PRD §9.3. The weekly moment where a new target is
// offered, with one sentence saying why it moved.
//
//  - One of the two writers of the accepted target (the other is Your
//    details). Every write goes through src/lib/checkInActions.ts, each in
//    one transaction.
//  - Close writes nothing. Nothing is ever auto-accepted.
//  - "Keep" only exists when there is a current target to keep.
//  - Underweight with a lose-weight goal: maintenance is offered, never a cut.
//  - The daily burn is shown as a range.
//
// Date semantics (audited when Today gained a date switcher/back-fill —
// see TodayScreen.tsx): this screen deliberately takes NO date parameter
// and always computes off todayLocalISO(), regardless of which past day
// Today's UI happens to be showing when the user navigates here. This is
// a considered choice, not an oversight:
//   - PRD §5 frames the check-in as a real weekly EVENT ("fires Sunday
//     morning"), not a per-page snapshot of an arbitrary historical week.
//   - computeTDEE/computeTargets read the accumulated history up to
//     `today` regardless of which day Today's UI is scrolled to — "the
//     week ending on the day I'm currently browsing" isn't a question
//     the engine even answers differently, since targets are date-
//     independent between check-ins (PRD §5: "recalculated only at the
//     weekly check-in").
// To keep this unambiguous rather than silently surprising, TodayScreen
// only shows the banner/entry point to this screen while viewing today
// (see its `checkInDue` gating) — a user browsing a past day never sees
// a path into this screen that could be misread as "reviewing that past
// day's week."
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { Button, Card, HeroCard, InfoButton, StatNumber } from '../components/ui';
import { useToday } from '../lib/useToday';
import { addDaysISO } from '../engine/date';
import * as intakeRepo from '../db/repositories/intakeRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import * as profileRepo from '../db/repositories/profileRepo';
import { computeTDEE } from '../engine/tdee';
import type { TDEEResult, UserProfile } from '../engine/types';
import type { TargetResult } from '../engine/targets';
import { getAcceptedTargets, type StoredTargets } from '../lib/targetsStore';
import { getTargetOverride, type TargetOverride } from '../lib/targetOverrideStore';
import {
  acceptCheckIn,
  adjustCheckInRate,
  keepCurrentTargets,
  overrideChoiceLabels,
  type OverrideChoice,
} from '../lib/checkInActions';
import { getLastCheckIn, type CheckInHistoryEntry } from '../lib/checkInHistory';
import {
  adherenceLabel,
  checkInDataNote,
  checkInTargets,
  explainTargetChange,
  weekLabelFromDaysOfData,
} from '../lib/checkInLogic';
import { parseRequiredNumber } from '../lib/numericInput';
import { rateProblem, UNDERWEIGHT_CUT_MESSAGE } from '../lib/profileLimits';
import { expectedWeeklyChangeKg, rateSize, signedRateForGoal } from '../lib/goalRate';
import { formatKcal, formatNumber, formatSigned } from '../lib/format';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import {
  ENGINE_HISTORY_WINDOW_DAYS,
  filterIntakeForEngine,
  storedDetailsProblem,
  toDayIntake,
  toUserProfile,
  toWeightLog,
} from '../lib/engineInput';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WeeklyCheckIn'>;

const ADHERENCE_WINDOW_DAYS = 7;

type ReadyState = {
  kind: 'ready';
  tdee: TDEEResult;
  previousTargets: StoredTargets | null;
  previousCheckIn: CheckInHistoryEntry | null;
  newTargets: TargetResult;
  underweightHold: boolean;
  profile: UserProfile;
  loggedDaysInLast7: number;
  lastWeighInISO: string;
  /** The user's own numbers, when set: the target offered here is then not in effect unless chosen. */
  override: TargetOverride | null;
};

type LoadState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'details'; message: string }
  | { kind: 'noWeight' }
  | ReadyState;

async function loadCheckIn(today: string): Promise<LoadState> {
  const db = await getDatabase();
  const startDate = addDaysISO(today, -ENGINE_HISTORY_WINDOW_DAYS);
  const weekStartDate = addDaysISO(today, -(ADHERENCE_WINDOW_DAYS - 1));

  const [intakeRows, weightRows, profileRow, previousTargets, previousCheckIn, override] = await Promise.all([
    intakeRepo.getRange(db, startDate, today),
    weightRepo.getRange(db, startDate, today),
    profileRepo.getProfile(db),
    getAcceptedTargets(db),
    getLastCheckIn(db),
    getTargetOverride(db),
  ]);

  if (!profileRow) return { kind: 'details', message: 'Joule needs your details before it can set a target.' };
  const profile = toUserProfile(profileRow);
  const weights = weightRows.map(toWeightLog);
  if (weights.length === 0) return { kind: 'noWeight' };
  const problem = storedDetailsProblem(profile, weights[weights.length - 1].weight_kg);
  if (problem) return { kind: 'details', message: problem };

  // Today's half-finished log never reaches the engine (engineInput.ts).
  const tdee = computeTDEE(filterIntakeForEngine(intakeRows.map(toDayIntake), today), weights, profile);
  const plan = checkInTargets(tdee, profile);
  const loggedDaysInLast7 = intakeRows.filter(
    (r) => r.date >= weekStartDate && ((r.kcal ?? 0) > 0 || r.is_complete === 0)
  ).length;

  return {
    kind: 'ready',
    tdee,
    previousTargets,
    previousCheckIn,
    newTargets: plan.targets,
    underweightHold: plan.underweightHold,
    profile,
    loggedDaysInLast7,
    lastWeighInISO: weights[weights.length - 1].date,
    override,
  };
}

export function WeeklyCheckInScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const today = useToday();
  const singleFlight = useSingleFlight();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [saving, setSaving] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [rateText, setRateText] = useState('');

  const load = useCallback(async () => {
    try {
      const next = await loadCheckIn(today);
      setState(next);
      if (next.kind === 'ready') setRateText(String(rateSize(next.profile.rate_kg_per_week)));
    } catch (e) {
      console.error('[check-in] load', e);
      setState({ kind: 'failed' });
    }
  }, [today]);

  // On focus, so a goal changed in Your details is picked up on the way back.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  // Every button shares one guard: the first tap wins, whichever it was.
  const write = (what: string, done: string, action: () => Promise<unknown>) =>
    void singleFlight('write', async () => {
      setSaving(true);
      const ok = await runAction(what, action);
      // Close first: this screen is a native modal and would cover the toast.
      if (!ok) {
        setSaving(false);
        return;
      }
      navigation.goBack();
      showToast(done);
    });

  const frame = (children: React.ReactNode) => (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <View style={[styles.topBar, { paddingTop: insets.top + spacing.xs }]}>
        <Pressable
          onPress={() => navigation.goBack()}
          style={styles.close}
          accessibilityRole="button"
          accessibilityLabel="Close without changing anything"
        >
          <Ionicons name="close" size={26} color={colors.textSecondary} />
        </Pressable>
      </View>
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );

  const notice = (message: string, action?: { label: string; onPress: () => void }) =>
    frame(
      <>
        <Text style={styles.weekLabel} accessibilityRole="header">
          Weekly check-in
        </Text>
        <Text style={styles.explanation}>{message}</Text>
        {action ? (
          <View style={styles.actions}>
            <Button label={action.label} onPress={action.onPress} fullWidth />
          </View>
        ) : null}
      </>
    );

  if (state.kind === 'loading') return notice('Loading…');
  if (state.kind === 'failed') {
    return notice('Couldn’t load your check-in.', { label: 'Try again', onPress: () => void load() });
  }
  if (state.kind === 'details') {
    return notice(`Check your details. ${state.message}`, {
      label: 'Open Your details',
      onPress: () => navigation.navigate('Profile'),
    });
  }
  if (state.kind === 'noWeight') {
    return notice('Add a weigh-in first, so there is something to work from.', {
      label: 'Log your weight',
      onPress: () => navigation.navigate('WeightEntry'),
    });
  }

  const { tdee, previousTargets, previousCheckIn, newTargets, underweightHold, profile, override } = state;
  const targetDelta = previousTargets ? newTargets.targetKcal - previousTargets.targetKcal : null;
  const weekLabel = weekLabelFromDaysOfData(tdee.daysOfData);
  const goalRate = profile.rate_kg_per_week;

  const explanation = underweightHold
    ? `${UNDERWEIGHT_CUT_MESSAGE} This target is for staying where you are.`
    : explainTargetChange({
        previousTdee: previousCheckIn?.tdee ?? null,
        newTdee: tdee,
        previousTargetKcal: previousTargets?.targetKcal ?? null,
        newTargets,
        goalRateKgPerWeek: goalRate,
        previousGoalRateKgPerWeek: previousCheckIn?.goalRateKgPerWeek ?? null,
      });
  const dataNote = checkInDataNote({
    loggedDaysInLast7: state.loggedDaysInLast7,
    lastWeighInISO: state.lastWeighInISO,
    todayISO: today,
  });

  const accept = (overrideChoice?: OverrideChoice) =>
    write('save your target', 'Check-in saved', async () =>
      acceptCheckIn(await getDatabase(), {
        newTargets,
        tdee,
        goalRateKgPerWeek: goalRate,
        weekLabel,
        overrideChoice,
      })
    );

  const keep = () =>
    write('keep your target', 'Target kept', async () =>
      keepCurrentTargets(await getDatabase(), { tdee, goalRateKgPerWeek: goalRate, weekLabel })
    );

  const rateError = rateProblem(rateText);
  const parsedRate = parseRequiredNumber(rateText);
  const ratePreview =
    !rateError && parsedRate.valid
      ? checkInTargets(tdee, { ...profile, rate_kg_per_week: signedRateForGoal(profile.goal, parsedRate.value) }).targets
      : null;
  const saveRate = () => {
    if (rateError || !parsedRate.valid) return;
    write('save your new rate', 'Weekly rate saved', async () =>
      adjustCheckInRate(await getDatabase(), { rateSizeKg: parsedRate.value, tdee, weekLabel })
    );
  };
  const canChangeRate = profile.goal !== 'maintain' && !underweightHold;

  return frame(
    <>
      <Text style={styles.weekLabel} accessibilityRole="header">
        {weekLabel}
      </Text>
      <Text style={styles.weekSub}>Your weekly check-in</Text>

      <Card style={styles.statsCard}>
        <Row
          label="Daily burn"
          info={<InfoButton id="dailyBurn" />}
          value={`${formatNumber(tdee.tdee)} ±${formatNumber((tdee.confidenceHigh - tdee.confidenceLow) / 2)}`}
          sub={previousCheckIn ? `was ${formatNumber(previousCheckIn.tdee.tdee)}` : undefined}
        />
        <Row
          label="Weight trend"
          value={`${formatSigned(tdee.trendKgPerWeek, 2)} kg a week`}
          sub={`goal ${formatSigned(expectedWeeklyChangeKg(profile.goal, goalRate), 2)}`}
        />
        <Row label="Logged" value={adherenceLabel(state.loggedDaysInLast7, ADHERENCE_WINDOW_DAYS)} last />
      </Card>
      {dataNote ? <Text style={styles.note}>{dataNote}</Text> : null}

      {/* Emphasis comes from size and inversion, never colour: a cut and a
          gain look identical, and a rising target is not a failure. */}
      <HeroCard style={styles.hero}>
        <StatNumber label="New target" value={formatNumber(newTargets.targetKcal)} unit="kcal" size="hero" />
        {targetDelta !== null ? (
          <Text style={styles.heroDelta}>{`${formatSigned(targetDelta)} kcal change`}</Text>
        ) : null}
      </HeroCard>

      <Text style={styles.explanation}>{explanation}</Text>
      {newTargets.railReason ? (
        <View style={styles.inline}>
          <Text style={styles.note}>A limit changed this number.</Text>
          <InfoButton id="targetRate" />
        </View>
      ) : null}

      {override ? (
        <View style={styles.overrideBlock}>
          <Text style={styles.overrideNote}>
            You’re using your own numbers ({formatKcal(override.targetKcal)}). Choosing the new target replaces them.
          </Text>
        </View>
      ) : null}

      {override ? (
        <View style={styles.actions}>
          <Button
            label={overrideChoiceLabels(override, newTargets).useMeasured}
            onPress={() => accept('use_measured')}
            disabled={saving}
            fullWidth
          />
          <Button
            label={overrideChoiceLabels(override, newTargets).keepManual}
            variant="secondary"
            onPress={() => accept('keep_manual')}
            disabled={saving}
            fullWidth
          />
        </View>
      ) : !adjusting || !canChangeRate ? (
        <View style={styles.actions}>
          <Button label={`Use ${formatKcal(newTargets.targetKcal)}`} onPress={() => accept()} disabled={saving} fullWidth />
          {previousTargets && !underweightHold ? (
            <Button
              label={`Keep ${formatKcal(previousTargets.targetKcal)}`}
              variant="secondary"
              onPress={keep}
              disabled={saving}
              fullWidth
            />
          ) : null}
          {canChangeRate ? (
            <Button label="Change weekly rate" variant="ghost" onPress={() => setAdjusting(true)} disabled={saving} fullWidth />
          ) : null}
          {underweightHold ? (
            <Button label="Change my goal" variant="ghost" onPress={() => navigation.navigate('Profile')} disabled={saving} fullWidth />
          ) : null}
        </View>
      ) : (
        <View style={styles.adjustSection}>
          <Text style={styles.adjustLabel}>
            {profile.goal === 'gain' ? 'Kilograms to gain per week' : 'Kilograms to lose per week'}
          </Text>
          <TextInput
            style={styles.rateInput}
            value={rateText}
            onChangeText={setRateText}
            keyboardType="decimal-pad"
            placeholder="0.5"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={profile.goal === 'gain' ? 'Kilograms to gain per week' : 'Kilograms to lose per week'}
            selectTextOnFocus
            returnKeyType="done"
            onSubmitEditing={saveRate}
            autoFocus
          />
          <Text style={styles.note}>
            {ratePreview
              ? `Target at this rate: ${formatKcal(ratePreview.targetKcal)}.${ratePreview.railReason ? ' A limit applies.' : ''}`
              : rateError}
          </Text>
          <View style={styles.actions}>
            <Button label="Save rate and target" onPress={saveRate} loading={saving} disabled={!ratePreview} fullWidth />
            <Button label="Cancel" variant="ghost" onPress={() => setAdjusting(false)} disabled={saving} fullWidth />
          </View>
        </View>
      )}

      <View style={styles.inline}>
        <Text style={styles.footnote}>Nothing changes until you choose.</Text>
        <InfoButton id="weeklyCheckIn" />
      </View>
    </>
  );
}

function Row({
  label,
  info,
  value,
  sub,
  last,
}: {
  label: string;
  info?: React.ReactNode;
  value: string;
  sub?: string;
  last?: boolean;
}) {
  return (
    <View style={[styles.row, last && styles.rowLast]}>
      <View style={styles.inline}>
        <Text style={styles.rowLabel}>{label}</Text>
        {info}
      </View>
      <View style={styles.rowValueGroup}>
        <Text style={styles.rowValue}>{value}</Text>
        {sub && <Text style={styles.rowSub}> ({sub})</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: spacing.sm,
  },
  close: {
    width: minTouchTarget,
    height: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  note: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    flexShrink: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.gutter,
  },
  weekLabel: {
    ...type.title,
    color: colors.text,
  },
  weekSub: {
    ...type.bodySm,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  statsCard: {
    paddingBottom: spacing.xs,
  },
  hero: {
    marginTop: spacing.md,
  },
  heroDelta: {
    ...type.statUnit,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  rowLast: {
    marginBottom: spacing.sm,
  },
  rowLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
  },
  rowValueGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  rowValue: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.text,
  },
  rowSub: {
    ...type.caption,
    ...numeric,
    color: colors.textTertiary,
  },
  explanation: {
    ...type.body,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  overrideBlock: {
    marginTop: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
  },
  overrideNote: {
    ...type.caption,
    color: colors.textSecondary,
  },
  actions: {
    marginTop: spacing.xl,
    gap: spacing.sm,
  },
  adjustSection: {
    marginTop: spacing.lg,
  },
  adjustLabel: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  rateInput: {
    ...type.figure,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 56,
  },
  footnote: {
    ...type.small,
    color: colors.textTertiary,
    flexShrink: 1,
  },
});
