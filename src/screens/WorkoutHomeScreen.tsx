// ═══════════════════════════════════════════════════════════════════════
// WorkoutHomeScreen — the Train tab root.
//
//   Start workout            one tap, straight into the logger (reuses
//                            today's untouched empty session if there is one)
//   Routines                 the owner's OWN saved workouts (saved from a
//                            finished workout); one tap starts one, supersets
//                            and order intact, last time's numbers as greyed
//                            placeholders. The pre-built program library
//                            stays gone.
//   Repeat a past workout    pick a recent session; the new one opens with
//                            the same exercises and last time's numbers as
//                            placeholders, nothing pre-ticked
//   Log a past workout       choose a date and start time, then log into it
//   This week                sessions, working sets per muscle group — tap
//                            for the full stats (Progress)
//   Recent workouts          readable date, the owner's title (or a derived
//                            one), volume and sets
//
// A session with nothing logged is shown as such, with a Discard button (and
// long-press delete on any row): abandoned empties are never bulk-deleted,
// the owner removes them.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import { listRowStyles } from '../components/ui/ListRow';
import { WhenEditor } from '../components/workout/WhenEditor';
import * as haptics from '../lib/haptics';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import * as routineRepo from '../db/repositories/routineRepo';
import type { RoutineSummary } from '../db/repositories/routineRepo';
import type { WorkoutSessionRow, ExerciseCategory } from '../db/types';
import { startNewSession, startOrReuseSession } from '../lib/training/workoutActions';
import { computeSessionSummary, type SessionSummary } from '../lib/training/volume';
import { computeWeekSummary, weekStartISO, type WeekSummary } from '../lib/training/weekSummary';
import { formatSessionDate, sessionDisplayTitle } from '../lib/training/sessionTitle';
import { combineDateAndTime, minutesOfDay, shiftClock } from '../lib/training/sessionTime';
import { supersetLayout } from '../lib/training/supersets';
import { addDaysISO } from '../engine/date';
import { todayLocalISO } from '../lib/localDate';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type Item = { session: WorkoutSessionRow; summary: SessionSummary; title: string };

const HISTORY_LIMIT = 40;

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Bench Press, Incline Press +3" — the first couple of names; supersets are marked with their letter. */
function routineSubtitle(r: RoutineSummary): string {
  const layout = supersetLayout(r.exercises.map((e) => e.superset_group));
  const names = r.exercises.slice(0, 3).map((e, i) => (layout[i].label ? `${layout[i].label} ${e.name}` : e.name));
  const more = r.exercises.length - names.length;
  return `${r.exercises.length} ${r.exercises.length === 1 ? 'exercise' : 'exercises'} · ${names.join(', ')}${more > 0 ? ` +${more}` : ''}`;
}

export function WorkoutHomeScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<Item[]>([]);
  const [routines, setRoutines] = useState<RoutineSummary[]>([]);
  const [week, setWeek] = useState<WeekSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [pastOpen, setPastOpen] = useState(false);
  const [pastDate, setPastDate] = useState(() => addDaysISO(todayLocalISO(), -1));
  const [pastMinutes, setPastMinutes] = useState(() => minutesOfDay(Date.now()));

  const load = useCallback(async () => {
    const db = await getDatabase();
    const sessions = await workoutRepo.listSessions(db, HISTORY_LIMIT);
    const cats = await workoutSessionRepo.getSetsByCategoryForSessions(
      db,
      sessions.map((s) => s.id)
    );
    const built: Item[] = await Promise.all(
      sessions.map(async (session) => {
        const [sets, segments] = await Promise.all([
          workoutRepo.getSetsForSession(db, session.id),
          workoutRepo.getSegmentsForSession(db, session.id),
        ]);
        const byParent: Record<string, { weight_kg: number; reps: number }[]> = {};
        for (const seg of segments) (byParent[seg.workout_set_id] ??= []).push({ weight_kg: seg.weight_kg, reps: seg.reps });
        const summary = computeSessionSummary(
          sets.map((s) => ({
            exercise_id: s.exercise_id,
            weight_kg: s.weight_kg,
            reps: s.reps,
            is_warmup: s.is_warmup,
            segments: byParent[s.id] ?? [],
          }))
        );
        const title = sessionDisplayTitle(session.name, (cats[session.id] ?? {}) as Partial<Record<ExerciseCategory, number>>, session.started_at);
        return { session, summary, title };
      })
    );
    setItems(built);
    setRoutines(await routineRepo.listRoutines(db));
    const today = todayLocalISO();
    setWeek(computeWeekSummary(await workoutSessionRepo.getWeekSets(db, weekStartISO(today)), today));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const open = (sessionId: string) => navigation.navigate('WorkoutSession', { sessionId });

  const start = async () => {
    setBusy(true);
    try {
      const db = await getDatabase();
      const session = await startOrReuseSession(db, todayLocalISO());
      open(session.id);
    } finally {
      setBusy(false);
    }
  };

  const repeat = async (sourceId: string) => {
    setBusy(true);
    try {
      const db = await getDatabase();
      const session = await workoutSessionRepo.repeatSession(db, sourceId, todayLocalISO(), Date.now());
      setRepeatOpen(false);
      open(session.id);
    } finally {
      setBusy(false);
    }
  };

  const startRoutine = async (routineId: string) => {
    setBusy(true);
    try {
      const db = await getDatabase();
      const session = await routineRepo.startSessionFromRoutine(db, routineId, todayLocalISO(), Date.now());
      haptics.tap();
      open(session.id);
    } finally {
      setBusy(false);
    }
  };

  const startPast = async () => {
    setBusy(true);
    try {
      const db = await getDatabase();
      const session = await startNewSession(db, pastDate, combineDateAndTime(pastDate, pastMinutes));
      setPastOpen(false);
      open(session.id);
    } finally {
      setBusy(false);
    }
  };

  const routineMenu = (r: RoutineSummary) => {
    haptics.selection();
    Alert.alert(r.name, 'Workouts you already started from this routine are not affected.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete routine',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            const db = await getDatabase();
            await routineRepo.deleteRoutine(db, r.id);
            await load();
          })();
        },
      },
    ]);
  };

  const confirmDelete = (item: Item) => {
    const empty = item.summary.workingSetCount + item.summary.warmupSetCount === 0;
    Alert.alert(
      empty ? 'Discard this workout?' : 'Delete this workout?',
      empty ? 'Nothing was logged in it.' : 'This removes the workout and every set in it. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: empty ? 'Discard' : 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const db = await getDatabase();
              await workoutRepo.deleteSession(db, item.session.id);
              await load();
            })();
          },
        },
      ]
    );
  };

  const repeatable = items.filter((i) => i.summary.workingSetCount + i.summary.warmupSetCount > 0).slice(0, 6);
  const today = todayLocalISO();

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader
          title="Train"
          right={<Button label="Progress" variant="ghost" size="sm" onPress={() => navigation.navigate('WorkoutDashboard')} />}
          style={styles.header}
        />

        <Button label={busy ? 'Starting…' : 'Start workout'} fullWidth disabled={busy} onPress={() => void start()} style={styles.start} />

        <View style={styles.secondaryRow}>
          {repeatable.length > 0 && (
            <Button
              label="Repeat a workout"
              variant="secondary"
              onPress={() => {
                setPastOpen(false);
                setRepeatOpen((v) => !v);
              }}
              style={styles.flex}
            />
          )}
          <Button
            label="Log a past workout"
            variant="secondary"
            onPress={() => {
              setRepeatOpen(false);
              setPastOpen((v) => !v);
            }}
            style={styles.flex}
          />
        </View>

        {repeatOpen && (
          <Card padded={false} style={styles.inline}>
            {repeatable.map((i, idx) => (
              <ListRow
                key={i.session.id}
                title={i.title}
                subtitle={`${formatSessionDate(i.session.date)} · ${i.summary.exerciseCount} ${i.summary.exerciseCount === 1 ? 'exercise' : 'exercises'}`}
                divider={idx < repeatable.length - 1}
                onPress={() => void repeat(i.session.id)}
              />
            ))}
          </Card>
        )}

        {pastOpen && (
          <Card style={styles.inline}>
            <WhenEditor
              today={today}
              date={pastDate}
              onDateChange={(d) => setPastDate((cur) => (addDaysISO(cur, d) > today ? cur : addDaysISO(cur, d)))}
              startMinutes={pastMinutes}
              onStartChange={(d) => setPastMinutes((m) => shiftClock(m, d))}
            />
            <Button label="Start logging" fullWidth disabled={busy} onPress={() => void startPast()} style={styles.pastStart} />
          </Card>
        )}

        <SectionHeader title="Routines" />
        {routines.length === 0 ? (
          <Card>
            <Text style={styles.muted}>
              No routines yet. Finish a workout and tap Save as routine to keep its exercises, order and supersets for next time.
            </Text>
          </Card>
        ) : (
          <Card padded={false}>
            {routines.map((r, idx) => (
              <ListRow
                key={r.id}
                title={r.name}
                subtitle={routineSubtitle(r)}
                divider={idx < routines.length - 1}
                onPress={() => void startRoutine(r.id)}
                accessibilityHint="Starts a workout from this routine"
                chevron={false}
                right={
                  <Pressable
                    onPress={() => routineMenu(r)}
                    hitSlop={8}
                    style={styles.menuTap}
                    accessibilityRole="button"
                    accessibilityLabel={`Options for ${r.name}`}
                  >
                    <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
                  </Pressable>
                }
              />
            ))}
          </Card>
        )}

        {week && (
          <>
            <SectionHeader title="This week" action={{ label: 'All stats', onPress: () => navigation.navigate('WorkoutDashboard') }} />
            <Card>
              <Text style={styles.weekMain}>
                {week.sessions} {week.sessions === 1 ? 'workout' : 'workouts'} · {week.totalSets} sets
              </Text>
              {week.setsByCategory.length > 0 && (
                <View style={styles.weekChips}>
                  {week.setsByCategory.map((c) => (
                    <View key={c.category} style={styles.weekChip}>
                      <Text style={styles.weekChipText}>
                        {cap(c.category)} {c.sets}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </Card>
          </>
        )}

        <SectionHeader title="Recent workouts" />
        {items.length === 0 ? (
          <Text style={styles.muted}>No workouts yet. Tap Start workout, add an exercise and tick off your sets.</Text>
        ) : (
          <Card padded={false}>
            {items.map((item, idx) => {
              const empty = item.summary.workingSetCount + item.summary.warmupSetCount === 0;
              return (
                <Pressable
                  key={item.session.id}
                  onPress={() => open(item.session.id)}
                  onLongPress={() => confirmDelete(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.title}, ${formatSessionDate(item.session.date)}`}
                  style={({ pressed }) => [listRowStyles.row, idx < items.length - 1 && listRowStyles.divider, pressed && listRowStyles.pressed]}
                >
                  <View style={listRowStyles.main}>
                    <Text style={[type.label, listRowStyles.title]} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <Text style={[type.caption, listRowStyles.subtitle]}>
                      {formatSessionDate(item.session.date)}
                      {empty ? ' · Nothing logged' : ` · ${item.summary.workingSetCount} sets · ${item.summary.exerciseCount} exercises`}
                    </Text>
                  </View>
                  {empty ? (
                    <Pressable onPress={() => confirmDelete(item)} style={styles.menuTap} hitSlop={8} accessibilityRole="button" accessibilityLabel="Discard empty workout">
                      <Text style={styles.discardText}>Discard</Text>
                    </Pressable>
                  ) : (
                    <Text style={[type.figureSm, styles.volume]}>
                      {Math.round(item.summary.totalVolume).toLocaleString()}
                      <Text style={type.statUnit}> kg</Text>
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  // ScreenHeader pads its own sides; the scroll content already has the gutter.
  header: { paddingHorizontal: 0 },
  start: { minHeight: 64, borderRadius: radii.lg },
  secondaryRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  flex: { flex: 1 },
  inline: { marginTop: spacing.sm },
  pastStart: { marginTop: spacing.md },
  muted: { ...type.body, color: colors.textSecondary },
  menuTap: { minHeight: minTouchTarget, minWidth: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  weekMain: { ...type.figureSm, color: colors.text },
  weekChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  weekChip: { backgroundColor: colors.surfaceAlt, borderRadius: radii.pill, paddingHorizontal: spacing.cozy, paddingVertical: 6 },
  weekChipText: { ...type.caption, color: colors.text },
  volume: { color: colors.text },
  discardText: { ...type.label, color: colors.accent },
});
