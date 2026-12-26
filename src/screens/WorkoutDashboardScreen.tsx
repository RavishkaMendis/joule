// ═══════════════════════════════════════════════════════════════════════
// WorkoutDashboardScreen — strength-training analytics ("Progress" from
// the Train tab). A dedicated screen rather than folding this into
// WorkoutHomeScreen: PRD §10's 10-second test says the FIRST thing the
// Train tab shows must stay "Start workout" plus recent history, one tap
// away with nothing analytical in front of it — exactly the same reason
// Today and Trends are separate tabs on the nutrition side rather than one
// screen. A "Progress" button on WorkoutHomeScreen (kept there, in the
// file this task owns) is the one extra tap to get here.
//
// Reads are a handful of whole-table queries (sessions, exercises, sets,
// segments, recent weeks) so the cost doesn't grow with a query per workout.
//
// The 4 weeks / 12 weeks / all time choice applies ONLY to the two cards
// directly under it (totals and volume over time). The weekly grid is always
// the last 8 weeks, the calendar pages by month, and exercise progress and
// muscle balance are always all time: "first vs latest" and "what's been
// neglected" are whole-history questions.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, spacing, type } from '../lib/theme';
import { ScreenHeader, SectionHeader } from '../components/ui';
import { runAction } from '../lib/runAction';
import { useToday } from '../lib/useToday';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import { computeWeeklyMuscleSets, weeklyWindowStart } from '../lib/training/weeklyMuscleSets';
import type { WeekSet } from '../lib/training/weekSummary';
import { WeeklyMuscleSetsGrid } from '../components/training/WeeklyMuscleSetsGrid';
import { TrainingCalendar } from '../components/training/TrainingCalendar';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutExerciseRepo from '../db/repositories/workoutExerciseRepo';
import type { ExerciseRow, WorkoutSessionRow } from '../db/types';
import type { WorkoutSetWithDate } from '../db/repositories/workoutRepo';
import type { SetSegmentForVolume } from '../lib/training/volume';
import { DASHBOARD_WINDOW_OPTIONS, windowStartDate, isWithinWindow, type DashboardWindow } from '../lib/training/dashboardWindow';
import { computeHeadlineStats } from '../lib/training/dashboardStats';
import { buildSessionVolumeSeries } from '../lib/training/sessionVolumeSeries';
import { computeMuscleGroupBalance } from '../lib/training/muscleGroupBalance';
import { selectTopExercises } from '../lib/training/exerciseSelection';
import { computeExerciseProgression } from '../lib/training/progression';
import { SegmentedControl } from '../components/SegmentedControl';
import { DashboardHeadlineStats } from '../components/training/DashboardHeadlineStats';
import { SessionVolumeChart } from '../components/training/SessionVolumeChart';
import { MuscleGroupBalanceChart } from '../components/training/MuscleGroupBalanceChart';
import { ExerciseProgressionPanel, type ExerciseProgressionItem } from '../components/training/ExerciseProgressionPanel';

const MAX_PROGRESSION_EXERCISES = 6;

type DashboardData = {
  sessions: WorkoutSessionRow[];
  sets: WorkoutSetWithDate[];
  exercisesById: Map<string, ExerciseRow>;
  /** Drop/myo-rep/partials segments (schema v7), keyed by parent workout_set.id — see file header. */
  segmentsBySetId: Record<string, SetSegmentForVolume[]>;
  /** Sets from the last 8 weeks joined to their muscle group, for the weekly grid. */
  weekSets: WeekSet[];
};

const EMPTY_DATA: DashboardData = { sessions: [], sets: [], exercisesById: new Map(), segmentsBySetId: {}, weekSets: [] };

export function WorkoutDashboardScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [selectedWindow, setSelectedWindow] = useState<DashboardWindow>('12w');
  const [data, setData] = useState<DashboardData>(EMPTY_DATA);
  const [loaded, setLoaded] = useState(false);
  const today = useToday();

  const read = useCallback(async () => {
    const db = await getDatabase();
    const [sessions, exercises, sets, segments, weekSets] = await Promise.all([
      workoutRepo.listSessions(db),
      workoutExerciseRepo.listExercises(db),
      workoutRepo.getAllSetsWithDate(db),
      workoutRepo.getAllSegments(db),
      workoutSessionRepo.getWeekSets(db, weeklyWindowStart(today)),
    ]);
    const exercisesById = new Map(exercises.map((e) => [e.id, e]));

    const segmentsBySetId: Record<string, SetSegmentForVolume[]> = {};
    for (const segment of segments) {
      (segmentsBySetId[segment.workout_set_id] ??= []).push({ weight_kg: segment.weight_kg, reps: segment.reps });
    }

    setData({ sessions, sets, exercisesById, segmentsBySetId, weekSets });
    setLoaded(true);
  }, [today]);

  const load = useCallback(async () => {
    await runAction('load your training stats', read);
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const derived = useMemo(() => {
    const todayISO = today;
    const windowStart = windowStartDate(selectedWindow, todayISO);

    // A workout with nothing in it (started and abandoned) isn't a workout to average over.
    const setSessionIds = new Set(data.sets.map((x) => x.session_id));
    const logged = data.sessions.filter((s) => setSessionIds.has(s.id));
    const sessionsInWindow = logged.filter((s) => isWithinWindow(s.date, windowStart, todayISO));
    const sessionIdsInWindow = new Set(sessionsInWindow.map((s) => s.id));
    const setsInWindow = data.sets.filter((s) => sessionIdsInWindow.has(s.session_id));

    const headlineStats = computeHeadlineStats(
      data.sets.map((s) => ({
        sessionId: s.session_id,
        weight_kg: s.weight_kg,
        reps: s.reps,
        is_warmup: s.is_warmup,
        segments: data.segmentsBySetId[s.id] ?? [],
      })),
      logged,
      windowStart,
      todayISO
    );

    const volumeSeries = buildSessionVolumeSeries(
      sessionsInWindow.map((s) => ({ id: s.id, date: s.date, name: s.name })),
      setsInWindow.map((s) => ({
        sessionId: s.session_id,
        weight_kg: s.weight_kg,
        reps: s.reps,
        is_warmup: s.is_warmup,
        segments: data.segmentsBySetId[s.id] ?? [],
      }))
    );

    // Muscle-group balance and exercise progression: full history, not window-scoped — see file header.
    const muscleBalance = computeMuscleGroupBalance(
      data.sets.map((s) => ({
        weight_kg: s.weight_kg,
        reps: s.reps,
        is_warmup: s.is_warmup,
        segments: data.segmentsBySetId[s.id] ?? [],
        category: data.exercisesById.get(s.exercise_id)?.category ?? null,
      }))
    );

    const setsByExerciseId = new Map<string, WorkoutSetWithDate[]>();
    for (const s of data.sets) {
      const bucket = setsByExerciseId.get(s.exercise_id);
      if (bucket) bucket.push(s);
      else setsByExerciseId.set(s.exercise_id, [s]);
    }

    const topExerciseIds = selectTopExercises(
      data.sets.map((s) => ({ exerciseId: s.exercise_id, sessionId: s.session_id, is_warmup: s.is_warmup })),
      MAX_PROGRESSION_EXERCISES
    );

    const progressionItems: ExerciseProgressionItem[] = topExerciseIds.map((exerciseId) => ({
      exerciseId,
      exerciseName: data.exercisesById.get(exerciseId)?.name ?? 'Unknown exercise',
      exerciseType: data.exercisesById.get(exerciseId)?.exercise_type ?? 'weight_reps',
      progression: computeExerciseProgression(setsByExerciseId.get(exerciseId) ?? []),
    }));

    const weeklyGrid = computeWeeklyMuscleSets(data.weekSets, todayISO);

    // Days with at least one logged set, and the latest workout on each (a calendar tap opens it).
    const trainedDays = new Set<string>();
    const latestOnDay = new Map<string, WorkoutSessionRow>();
    for (const sess of logged) {
      trainedDays.add(sess.date);
      const cur = latestOnDay.get(sess.date);
      if (!cur || sess.started_at > cur.started_at) latestOnDay.set(sess.date, sess);
    }

    return { headlineStats, volumeSeries, muscleBalance, progressionItems, weeklyGrid, trainedDays, latestOnDay };
  }, [data, selectedWindow, today]);

  const windowLabel = DASHBOARD_WINDOW_OPTIONS.find((o) => o.value === selectedWindow)?.label ?? '';

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <ScreenHeader title="Training stats" />

        {!loaded ? (
          <Text style={styles.loading}>Loading…</Text>
        ) : (
          <>
            {/* The range applies to these two cards, and only these. */}
            <SegmentedControl
              options={DASHBOARD_WINDOW_OPTIONS}
              value={selectedWindow}
              onChange={setSelectedWindow}
              style={styles.windowSelector}
            />
            <DashboardHeadlineStats stats={derived.headlineStats} windowLabel={windowLabel} />
            <SessionVolumeChart series={derived.volumeSeries} />

            <SectionHeader title="Recent weeks" style={styles.sectionHeading} />
            <View style={styles.block}>
              <WeeklyMuscleSetsGrid grid={derived.weeklyGrid} />
            </View>
            <View style={styles.block}>
              <TrainingCalendar
                trained={derived.trainedDays}
                todayISO={today}
                onDayPress={(date) => {
                  const sess = derived.latestOnDay.get(date);
                  if (sess) navigation.navigate('WorkoutSession', { sessionId: sess.id });
                }}
              />
            </View>

            <SectionHeader title="All time" style={styles.sectionHeading} />
            <ExerciseProgressionPanel items={derived.progressionItems} />
            <MuscleGroupBalanceChart balance={derived.muscleBalance} />
          </>
        )}

        <View style={styles.bottomPadding} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
  },
  block: {
    paddingHorizontal: spacing.gutter,
    marginBottom: spacing.md,
  },
  // The control's own layout was `marginHorizontal: lg, marginBottom: md`
  // when it was WindowSelector; it now lives at the call site, where the
  // screen's rhythm belongs. `minHeight` is intentionally NOT carried over:
  // the old pill was `minTouchTarget * 0.6` (26.4dp) with no hitSlop, under
  // the 44dp floor theme.ts documents. It is 44 now.
  windowSelector: {
    marginHorizontal: spacing.gutter,
    marginBottom: spacing.md,
  },
  loading: {
    ...type.body,
    color: colors.textSecondary,
    paddingHorizontal: spacing.gutter,
  },
  sectionHeading: { paddingHorizontal: spacing.gutter + spacing.xs },
  bottomPadding: {
    height: 48,
  },
});
