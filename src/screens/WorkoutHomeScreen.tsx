// ═══════════════════════════════════════════════════════════════════════
// WorkoutHomeScreen — the Train tab root: "Start workout" plus a
// chronological history of past sessions.
//
// Starting a workout immediately creates a workout_session row and
// navigates straight into WorkoutSessionScreen — there is no separate
// "new session" form to fill in first (PRD §10's 10-second test applies
// to the gym as much as the kitchen: the first tap should start logging,
// not open a form).
//
// The analytics dashboard (headline stats, volume-over-time, per-exercise
// progression, muscle-group balance) lives on its own screen
// (WorkoutDashboardScreen), reached via the "Progress" link below, rather
// than being folded into this one — the same 10-second-test reasoning:
// this screen's first job is getting a live workout started, and stacking
// several analytics panels above that button would put real distance
// between opening the Train tab and the first tap that matters.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type, minTouchTarget } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as programRepo from '../db/repositories/programRepo';
import type { WorkoutSessionRow } from '../db/types';
import { startNewSession } from '../lib/training/workoutActions';
import { startSessionFromProgramDay } from '../lib/training/programActions';
import { computeSessionSummary, type SessionSummary } from '../lib/training/volume';
import { todayLocalISO } from '../lib/localDate';
import { relativeDayLabel } from '../lib/localDate';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type SessionListItem = {
  session: WorkoutSessionRow;
  summary: SessionSummary;
};

/** A startable day of the active program, reduced to what this screen renders. */
type ProgramDayItem = {
  id: string;
  label: string;
  exerciseCount: number;
};

type ActiveProgram = {
  name: string;
  days: ProgramDayItem[];
};

const HISTORY_LIMIT = 50;

export function WorkoutHomeScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<SessionListItem[]>([]);
  const [starting, setStarting] = useState(false);
  /** The followed program, or null when none is marked active — in which case this screen renders exactly as it did before programs were promoted. */
  const [activeProgram, setActiveProgram] = useState<ActiveProgram | null>(null);

  const load = useCallback(async () => {
    const db = await getDatabase();

    // The active program and its days. `is_active` is a single flag set by
    // ProgramScreen's "Set active" (programRepo.setActiveProgram), so this
    // is a read of the user's own choice, not a guess at one.
    const programs = await programRepo.listPrograms(db);
    const active = programs.find((p) => p.is_active === 1) ?? null;
    if (active) {
      const dayRows = await programRepo.listDaysForProgram(db, active.id);
      setActiveProgram({
        name: active.name,
        days: await Promise.all(
          dayRows.map(async (day) => ({
            id: day.id,
            label: day.label,
            exerciseCount: (await programRepo.listExercisesForDay(db, day.id)).length,
          }))
        ),
      });
    } else {
      setActiveProgram(null);
    }

    const sessions = await workoutRepo.listSessions(db, HISTORY_LIMIT);
    const withSummaries = await Promise.all(
      sessions.map(async (session) => {
        const [sets, segments] = await Promise.all([
          workoutRepo.getSetsForSession(db, session.id),
          workoutRepo.getSegmentsForSession(db, session.id),
        ]);
        // Drop/myo-rep/partials segments count toward this history row's
        // volume too (schema v7) — grouped by parent set id, same
        // one-query-per-session pattern as WorkoutSessionScreen.
        const segmentsByParent: Record<string, { weight_kg: number; reps: number }[]> = {};
        for (const segment of segments) {
          (segmentsByParent[segment.workout_set_id] ??= []).push({ weight_kg: segment.weight_kg, reps: segment.reps });
        }
        const summary = computeSessionSummary(
          sets.map((s) => ({
            exercise_id: s.exercise_id,
            weight_kg: s.weight_kg,
            reps: s.reps,
            is_warmup: s.is_warmup,
            segments: segmentsByParent[s.id] ?? [],
          }))
        );
        return { session, summary };
      })
    );
    setItems(withSummaries);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const handleStart = async () => {
    setStarting(true);
    try {
      const db = await getDatabase();
      const session = await startNewSession(db, todayLocalISO());
      navigation.navigate('WorkoutSession', { sessionId: session.id });
    } finally {
      setStarting(false);
    }
  };

  /**
   * Start a day of the active program. Identical to ProgramDetailScreen's
   * handler — same `startSessionFromProgramDay`, same destination — so
   * arriving here instead of there is purely a shorter route to the same
   * session, not a second implementation of one.
   */
  const handleStartDay = async (programDayId: string) => {
    setStarting(true);
    try {
      const db = await getDatabase();
      const session = await startSessionFromProgramDay(db, programDayId, todayLocalISO());
      navigation.navigate('WorkoutSession', { sessionId: session.id });
    } finally {
      setStarting(false);
    }
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.md }]}>
      <View style={styles.header}>
        <Text style={styles.title}>Train</Text>
        <Pressable onPress={() => navigation.navigate('WorkoutDashboard')} accessibilityRole="button">
          <Text style={styles.headerLink}>Progress</Text>
        </Pressable>
      </View>

      {/* ⚠️ THE ACTIVE PROGRAM'S DAYS ARE NOW THE PRIMARY ACTION (2026-09-26).
          They used to be four taps away — a "Programs →" text link here, a
          program row, a day row, then start — and the owner's conclusion
          was that the capability did not exist at all: "the only usable
          function is actually the already set programs that have been
          created by you. but I am unable to add or edit exercises there."

          Everything they wanted was already built and wired; it was simply
          unreachable. So the fix is position, not plumbing. A day is now
          one tap from the tab root, which also honours this screen's own
          rule (see the header) better than the old layout did: the first
          tap still starts a live workout, it just starts a PROGRAMMED one.

          Nothing is inferred about which day comes next — there is no
          schedule in the schema and inventing one would be guessing. The
          user picks their day, same as ProgramDetailScreen. */}
      {activeProgram && activeProgram.days.length > 0 && (
        <View style={styles.programBlock}>
          <View style={styles.programHeader}>
            <Text style={styles.programLabel}>YOUR PROGRAM</Text>
            <Pressable onPress={() => navigation.navigate('Programs')} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.programManage}>{activeProgram.name} →</Text>
            </Pressable>
          </View>
          {activeProgram.days.map((day) => (
            <Pressable
              key={day.id}
              onPress={() => void handleStartDay(day.id)}
              disabled={starting}
              style={styles.dayBar}
              accessibilityRole="button"
              accessibilityLabel={`Start ${day.label}, ${day.exerciseCount} exercises`}
            >
              <Ionicons name="play" size={16} color={colors.background} />
              <Text style={styles.dayBarText}>{day.label}</Text>
              <Text style={styles.dayBarMeta}>
                {day.exerciseCount} {day.exerciseCount === 1 ? 'exercise' : 'exercises'}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {/* The ad-hoc path. Demoted to a quiet link once a program is active —
          it is the fallback, not the headline — and still the primary
          button for anyone who has not set a program up, so a fresh install
          behaves exactly as it always did. */}
      {activeProgram && activeProgram.days.length > 0 ? (
        <View style={styles.linkRow}>
          <Pressable onPress={() => void handleStart()} disabled={starting} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.quietLink}>{starting ? 'Starting…' : 'Start an empty session'}</Text>
          </Pressable>
          <Pressable onPress={() => navigation.navigate('Programs')} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.quietLink}>Manage programs</Text>
          </Pressable>
        </View>
      ) : (
        <>
          <Pressable
            onPress={() => void handleStart()}
            disabled={starting}
            style={styles.startBar}
            accessibilityRole="button"
          >
            <Ionicons name="add" size={20} color={colors.background} />
            <Text style={styles.startBarText}>{starting ? 'Starting…' : 'Start a session'}</Text>
          </Pressable>

          <View style={styles.linkRow}>
            <Pressable onPress={() => navigation.navigate('Programs')} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.quietLink}>Programs →</Text>
            </Pressable>
          </View>
        </>
      )}

      {items.length === 0 ? (
        <Text style={styles.emptyHint}>
          {activeProgram
            ? 'No sessions logged yet. Pick a day above to start one — sets, reps and weight, nothing else required.'
            : 'No sessions yet. Tap "Start a session" to log your first lift — sets, reps, and weight, nothing else required. Or set up a program to start from.'}
        </Text>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.session.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => navigation.navigate('WorkoutSession', { sessionId: item.session.id })}
              style={styles.sessionRow}
              accessibilityRole="button"
            >
              <View style={styles.sessionRowMain}>
                <Text style={styles.sessionDate}>{relativeDayLabel(item.session.date)}</Text>
                <Text style={styles.sessionName}>{item.session.name ?? 'Session'}</Text>
              </View>
              <View style={styles.sessionRowStats}>
                <Text style={styles.sessionStat}>{Math.round(item.summary.totalVolume).toLocaleString()} kg volume</Text>
                <Text style={styles.sessionStatSecondary}>
                  {item.summary.workingSetCount} sets · {item.summary.exerciseCount} exercises
                </Text>
              </View>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg,
  },
  title: {
    ...type.h1,
    color: colors.text,
  },
  headerLink: {
    ...type.body,
    color: colors.accent,
  },
  startBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    minHeight: minTouchTarget,
    marginBottom: spacing.lg,
  },
  startBarText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  emptyHint: {
    ...type.body,
    color: colors.textSecondary,
    marginTop: spacing.xl,
  },
  linkRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginBottom: spacing.md,
  },
  quietLink: {
    ...type.body,
    color: colors.accent,
    // A link, not a button — but still a real touch target. `hitSlop` on
    // the Pressable widens the tap; this keeps the text from being
    // vertically cramped when two of them share the row.
    minHeight: minTouchTarget * 0.6,
  },
  // ── The active program ──
  programBlock: {
    marginBottom: spacing.lg,
  },
  programHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: spacing.sm,
  },
  programLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
  },
  programManage: {
    ...type.caption,
    color: colors.accent,
  },
  // A day you can start. `surfaceAlt` rather than a filled accent bar: a
  // program usually has two to four days, and four stacked blue bars would
  // be the loudest thing in the app — the accent appears instead as the
  // play glyph and the "YOUR PROGRAM" label above, which is how the rest of
  // the app already uses it (a signifier, not a fill). The card is large
  // enough to be unmistakably the thing to tap.
  dayBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: minTouchTarget,
    marginBottom: spacing.sm,
  },
  dayBarText: {
    ...type.bodyStrong,
    color: colors.text,
    flex: 1,
  },
  dayBarMeta: {
    ...type.small,
    ...numeric,
    color: colors.textSecondary,
  },
  listContent: {
    paddingBottom: spacing.xxl,
  },
  sessionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    minHeight: minTouchTarget,
  },
  sessionRowMain: {
    flex: 1,
  },
  sessionDate: {
    ...type.caption,
    color: colors.textTertiary,
  },
  sessionName: {
    ...type.bodyStrong,
    color: colors.text,
  },
  sessionRowStats: {
    alignItems: 'flex-end',
  },
  sessionStat: {
    ...type.body,
    ...numeric,
    color: colors.text,
  },
  sessionStatSecondary: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
  },
});
