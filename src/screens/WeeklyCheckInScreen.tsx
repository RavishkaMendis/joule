// ═══════════════════════════════════════════════════════════════════════
// WeeklyCheckInScreen — PRD §9.3. Full-screen, single card, feels like an
// event. Layout follows the PRD nearly verbatim:
//
//   Week 6
//   Measured TDEE   2,510 ±190  (was 2,470)
//   Weight trend    −0.42 kg/wk  (target −0.5)
//   Logged          6/7 days
//
//   New target: 2,240 kcal  (+60)
//
//   [Accept]  [Keep current]  [Adjust rate]
//
// The new-target line renders as an inverted StatCard (see the call site) —
// the same figure and the same sentence as the PRD sketch above, with the
// emphasis carried by scale and inversion. The delta is a supporting figure
// under the card rather than the parenthesised aside it used to be.
//
// Hard requirements from the task brief:
//  - THIS is (with Settings → Your details) a screen that writes targets (via
//    src/lib/targetsStore.ts's saveAcceptedTargets). "Accept" is the only
//    button that calls it with the newly computed targets; "Keep current"
//    re-saves the EXISTING targets' numbers as a fresh snapshot (so the
//    weekLabel/acceptedAt reflect "reviewed and kept", not silently
//    ignored) — either way, still this screen making the write, never
//    Today.
//  - Always explain why the number moved, in one sentence
//    (src/lib/checkInLogic.ts's explainTargetChange — generated from the
//    real before/after numbers, not a canned string).
//  - The measured estimate is shown as a RANGE (± half-width), never a
//    bare point value — this is the screen the target decision is made
//    on, so CLAUDE.md's "always report TDEE as a range" applies here most
//    of all. Same half-width formula as StatusBlock's TDEE row.
//  - No auto-accept after N days of being ignored (PRD §14 open question)
//    — deliberately NOT implemented; noted in the UI copy below.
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

import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View, Pressable } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { StatCard } from '../components/StatCard';
import { todayLocalISO } from '../lib/localDate';
import { addDaysISO } from '../engine/date';
import * as intakeRepo from '../db/repositories/intakeRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import * as profileRepo from '../db/repositories/profileRepo';
import { computeTDEE } from '../engine/tdee';
import type { TDEEResult, UserProfile } from '../engine/types';
import { computeTargets, type TargetResult } from '../engine/targets';
import { getAcceptedTargets, saveAcceptedTargets, type StoredTargets } from '../lib/targetsStore';
import { getTargetOverride, type TargetOverride } from '../lib/targetOverrideStore';
import { acceptCheckIn, overrideChoiceLabels, type OverrideChoice } from '../lib/checkInActions';
import { getLastCheckIn, recordCheckIn, type CheckInHistoryEntry } from '../lib/checkInHistory';
import { explainTargetChange, adherenceLabel, weekLabelFromDaysOfData } from '../lib/checkInLogic';
import { parseRequiredNumber } from '../lib/numericInput';
import {
  ENGINE_HISTORY_WINDOW_DAYS,
  filterIntakeForEngine,
  toDayIntake,
  toUserProfile,
  toWeightLog,
} from '../lib/engineInput';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WeeklyCheckIn'>;

const ADHERENCE_WINDOW_DAYS = 7;




type LoadedState = {
  tdee: TDEEResult;
  previousTargets: StoredTargets | null;
  previousCheckIn: CheckInHistoryEntry | null;
  newTargets: TargetResult;
  profile: UserProfile;
  loggedDaysInLast7: number;
  /**
   * The user's hand-set targets, when they have some (targetOverrideStore.ts).
   * A check-in measures and records regardless, but an active override
   * means the number accepted here is not the number Joule will actually
   * use — which this screen has to say out loud rather than let the user
   * believe they just changed their target.
   */
  override: TargetOverride | null;
};

export function WeeklyCheckInScreen() {
  const navigation = useNavigation<Nav>();
  const [state, setState] = useState<LoadedState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [rateText, setRateText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const db = await getDatabase();
    const today = todayLocalISO();
    const startDate = addDaysISO(today, -ENGINE_HISTORY_WINDOW_DAYS);
    const weekStartDate = addDaysISO(today, -(ADHERENCE_WINDOW_DAYS - 1));

    const [intakeRows, weightRows, profileRow, previousTargets, previousCheckIn, weekIntakeRows, override] = await Promise.all([
      intakeRepo.getRange(db, startDate, today),
      weightRepo.getRange(db, startDate, today),
      profileRepo.getProfile(db),
      getAcceptedTargets(db),
      getLastCheckIn(db),
      intakeRepo.getRange(db, weekStartDate, today),
      getTargetOverride(db),
    ]);

    const profile: UserProfile = profileRow
      ? toUserProfile(profileRow)
      : {
          height_cm: 170,
          birth_year: 1995,
          sex: 'male',
          goal: 'maintain',
          rate_kg_per_week: 0,
          activity_seed: 'sedentary',
          protein_override: null,
          units: 'metric',
        };

    const intake = intakeRows.map(toDayIntake);
    const weights = weightRows.map(toWeightLog);
    // See src/lib/engineInput.ts: today's still-in-progress rollup and
    // any phantom empty rollup must not reach computeTDEE, here either —
    // a check-in run mid-day is exactly as exposed to the "today reads as
    // a complete 400 kcal day" defect as the Today screen is.
    const tdee = computeTDEE(filterIntakeForEngine(intake, today), weights, profile);
    const newTargets = computeTargets(tdee, profile);
    const loggedDaysInLast7 = weekIntakeRows.filter((r) => (r.kcal ?? 0) > 0 || r.is_complete === 0).length;

    setState({ tdee, previousTargets, previousCheckIn, newTargets, profile, loggedDaysInLast7, override });
    setRateText(String(profile.rate_kg_per_week));
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Accept (no override live) and both override choices share one path:
  // `acceptCheckIn` (src/lib/checkInActions.ts), which refuses to run with an
  // override live unless the caller names a choice. That is the point — the
  // owner's report was a plain Accept that silently left their manual number
  // in front of the one they just accepted. With an override live this
  // screen never offers a bare Accept; it offers the two outcomes by name.
  const handleAccept = useCallback(
    async (overrideChoice?: OverrideChoice) => {
      if (!state) return;
      setSaving(true);
      try {
        const db = await getDatabase();
        await acceptCheckIn(db, {
          newTargets: state.newTargets,
          tdee: state.tdee,
          goalRateKgPerWeek: state.profile.rate_kg_per_week,
          weekLabel: weekLabelFromDaysOfData(state.tdee.daysOfData),
          overrideChoice,
        });
        navigation.goBack();
      } finally {
        setSaving(false);
      }
    },
    [state, navigation]
  );

  const handleKeepCurrent = useCallback(async () => {
    if (!state) return;
    setSaving(true);
    try {
      const db = await getDatabase();
      const toKeep: TargetResult = state.previousTargets
        ? {
            targetKcal: state.previousTargets.targetKcal,
            proteinG: state.previousTargets.proteinG,
            fatG: state.previousTargets.fatG,
            carbsG: state.previousTargets.carbsG,
            railReason: state.previousTargets.railReason,
          }
        : state.newTargets;
      await saveAcceptedTargets(db, toKeep, {
        weekLabel: weekLabelFromDaysOfData(state.tdee.daysOfData),
      });
      // Still record THIS week's measured TDEE (not the kept target's
      // implied one) — "Keep current" means the target didn't change,
      // not that the measurement didn't happen, so the next check-in's
      // "was X" comparison should be against what was actually measured
      // today.
      await recordCheckIn(db, state.tdee, state.profile.rate_kg_per_week);
      navigation.goBack();
    } finally {
      setSaving(false);
    }
  }, [state, navigation]);

  // A blank field parses to 0 in JS (`Number('') === 0`), which is finite —
  // parseRequiredNumber's blank check stops a cleared input from silently
  // saving a 0 kg/wk rate instead of blocking the save, corrupting the
  // profile's goal rate. (0 itself is legitimate — see maintain's fixed
  // rate elsewhere — this only rejects BLANK/invalid text, not zero.)
  const parsedRate = parseRequiredNumber(rateText);
  const canAdjustRate = parsedRate.valid;

  const handleAdjustRate = useCallback(async () => {
    if (!state) return;
    const parsed = parseRequiredNumber(rateText);
    if (!parsed.valid) return;

    setSaving(true);
    try {
      const db = await getDatabase();
      const updatedProfile: UserProfile = { ...state.profile, rate_kg_per_week: parsed.value };
      await profileRepo.upsertProfile(db, {
        height_cm: updatedProfile.height_cm,
        birth_year: updatedProfile.birth_year,
        sex: updatedProfile.sex,
        goal: updatedProfile.goal,
        rate_kg_per_week: updatedProfile.rate_kg_per_week,
        activity_seed: updatedProfile.activity_seed,
        protein_override: updatedProfile.protein_override,
        units: updatedProfile.units,
      });
      const adjustedTargets = computeTargets(state.tdee, updatedProfile);
      await saveAcceptedTargets(db, adjustedTargets, {
        weekLabel: weekLabelFromDaysOfData(state.tdee.daysOfData),
      });
      await recordCheckIn(db, state.tdee, parsed.value);
      navigation.goBack();
    } finally {
      setSaving(false);
    }
  }, [state, rateText, navigation]);

  if (loading || !state) {
    return (
      <View style={styles.screen}>
        <Text style={styles.loadingText}>Loading…</Text>
      </View>
    );
  }

  const { tdee, previousTargets, previousCheckIn, newTargets, loggedDaysInLast7, profile, override } = state;
  const targetDelta = previousTargets ? newTargets.targetKcal - previousTargets.targetKcal : null;

  const explanation = explainTargetChange({
    // The exact TDEEResult recorded at the last accepted check-in (see
    // src/lib/checkInHistory.ts) — not reconstructed from targetKcal and
    // the CURRENT rate, which would be wrong after any "Adjust rate" in
    // between (it would use today's rate to back-solve yesterday's TDEE).
    previousTdee: previousCheckIn?.tdee ?? null,
    newTdee: tdee,
    previousTargetKcal: previousTargets?.targetKcal ?? null,
    newTargets,
    goalRateKgPerWeek: profile.rate_kg_per_week,
  });

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={styles.card}>
          <Text style={styles.weekLabel}>{weekLabelFromDaysOfData(tdee.daysOfData)}</Text>

          <Row
            label="Measured TDEE"
            value={`${Math.round(tdee.tdee).toLocaleString()} ±${Math.round((tdee.confidenceHigh - tdee.confidenceLow) / 2)}`}
            sub={previousCheckIn ? `was ${Math.round(previousCheckIn.tdee.tdee).toLocaleString()}` : undefined}
          />
          <Row
            label="Weight trend"
            value={`${tdee.trendKgPerWeek >= 0 ? '+' : '−'}${Math.abs(tdee.trendKgPerWeek).toFixed(2)} kg/wk`}
            sub={`target −${profile.rate_kg_per_week.toFixed(2)}`}
          />
          <Row label="Logged" value={adherenceLabel(loggedDaysInLast7, ADHERENCE_WINDOW_DAYS)} />

          <View style={styles.divider} />

          {/* The app's highest-trust moment — when the target moves and the
              owner decides whether to believe it — so it is the app's other
              inverted card.

              ⚠️ The drama comes from SCALE and INVERSION, never from colour.
              The obvious move is to tint this green when the target falls
              and red when it rises; that is exactly the banned verdict, and
              it would be wrong twice over here, because a cut and a bulk are
              both legitimate goals and a rising target is not a failure. A
              cut and a bulk render identically. Same for the delta figure
              below. Do not "fix" this later.

              `prominent` keeps `radii.lg`, matching the sheet-level card
              this sits inside rather than `surfaceCard`'s `radii.md` — the
              check-in is a moment, not an inline panel. A later
              "consistency" pass must not flatten it. */}
          <StatCard
            inverted
            prominent
            label="New target"
            labelPosition="above"
            value={Math.round(newTargets.targetKcal).toLocaleString()}
            unit="kcal"
            scale="display"
            supports={
              targetDelta !== null
                ? [
                    {
                      value: `${targetDelta >= 0 ? '+' : '−'}${Math.round(Math.abs(targetDelta))}`,
                      label: 'kcal change',
                    },
                  ]
                : undefined
            }
          />

          {/* "Always explain why the target moved, in one sentence"
              (PRD §9.3) — directly beneath the number it explains, and
              OUTSIDE the inverted card: the card is the figure, the sentence
              is the reasoning, and running body text in dark-on-light
              through a bright block would make the explanation shout as
              loudly as the number. */}
          <Text style={styles.explanation}>{explanation}</Text>

          {newTargets.railReason && (
            <Text style={styles.railNote}>
              A safety rail capped this number — see the explanation above for why.
            </Text>
          )}

          {override && (
            <View style={styles.overrideBlock}>
              <Text style={styles.overrideNote}>
                You&apos;re using targets you set by hand ({Math.round(override.targetKcal).toLocaleString()} kcal,{' '}
                {Math.round(override.proteinG)}P / {Math.round(override.carbsG)}C / {Math.round(override.fatG)}F). The
                measured target above only takes effect if you choose it here.
              </Text>
            </View>
          )}

          {override ? (
            <View style={styles.actions}>
              <Pressable
                onPress={() => void handleAccept('use_measured')}
                disabled={saving}
                style={[styles.primaryButton, saving && styles.buttonDisabled]}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>{overrideChoiceLabels(override, newTargets).useMeasured}</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleAccept('keep_manual')}
                disabled={saving}
                style={[styles.secondaryButton, saving && styles.buttonDisabled]}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>{overrideChoiceLabels(override, newTargets).keepManual}</Text>
              </Pressable>
            </View>
          ) : !adjusting ? (
            <View style={styles.actions}>
              <Pressable
                onPress={() => void handleAccept()}
                disabled={saving}
                style={[styles.primaryButton, saving && styles.buttonDisabled]}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>Accept</Text>
              </Pressable>
              <Pressable
                onPress={() => void handleKeepCurrent()}
                disabled={saving}
                style={[styles.secondaryButton, saving && styles.buttonDisabled]}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Keep current</Text>
              </Pressable>
              <Pressable
                onPress={() => setAdjusting(true)}
                disabled={saving}
                style={[styles.secondaryButton, saving && styles.buttonDisabled]}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Adjust rate</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.adjustSection}>
              <Text style={styles.adjustLabel}>New goal rate (kg/week, positive = losing)</Text>
              <TextInput
                style={styles.rateInput}
                value={rateText}
                onChangeText={setRateText}
                keyboardType="decimal-pad"
                placeholder="0.5"
                placeholderTextColor={colors.textTertiary}
                selectTextOnFocus
                returnKeyType="done"
                onSubmitEditing={() => void handleAdjustRate()}
                autoFocus
              />
              <View style={styles.actions}>
                <Pressable
                  onPress={() => void handleAdjustRate()}
                  disabled={saving || !canAdjustRate}
                  style={[styles.primaryButton, (saving || !canAdjustRate) && styles.buttonDisabled]}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: saving || !canAdjustRate, busy: saving }}
                >
                  <Text style={styles.primaryButtonText}>Save new rate</Text>
                </Pressable>
                <Pressable onPress={() => setAdjusting(false)} disabled={saving} style={styles.secondaryButton} accessibilityRole="button">
                  <Text style={styles.secondaryButtonText}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          )}

          <Text style={styles.footnote}>
            This check-in doesn&apos;t auto-accept if you skip it — Joule&apos;s measured target changes here, and
            only when you choose one of the options above. Your own hand-set targets, if you have any, are changed only
            from Settings → Daily targets, or by choosing the measured target here. To change your goal rate while using
            manual targets, use Settings → Your details.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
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
  loadingText: {
    ...type.body,
    color: colors.textSecondary,
    padding: spacing.lg,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  weekLabel: {
    ...type.h1,
    color: colors.text,
    marginBottom: spacing.xl,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.md,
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
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginVertical: spacing.xl,
  },
  explanation: {
    ...type.body,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  railNote: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.sm,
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
  primaryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  primaryButtonText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  secondaryButton: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  secondaryButtonText: {
    ...type.body,
    color: colors.text,
  },
  buttonDisabled: {
    opacity: 0.5,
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
    ...type.h2,
    ...numeric,
    color: colors.text,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: spacing.xs,
  },
  footnote: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.lg,
  },
});
