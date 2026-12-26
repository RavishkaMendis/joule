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
//                            for Training stats
//   Recent workouts          readable date, the owner's title (or a derived
//                            one), volume and sets, a page at a time
//
// A workout left unfinished shows as "Resume workout", and starting another
// asks what to do with it first.
//
// A session with nothing logged is shown as such, with a Discard button (and
// long-press delete on any row): abandoned empties are never bulk-deleted,
// the owner removes them.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View, type AlertButton } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import { listRowStyles } from '../components/ui/ListRow';
import { WhenEditor } from '../components/workout/WhenEditor';
import { RoutineEditor } from '../components/workout/RoutineEditor';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useToday } from '../lib/useToday';
import { formatNumber } from '../lib/format';
import { formatDuration, durationMinutes } from '../lib/training/finishSummary';
import * as haptics from '../lib/haptics';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import * as routineRepo from '../db/repositories/routineRepo';
import type { RoutineSummary } from '../db/repositories/routineRepo';
import type { WorkoutSessionRow, ExerciseCategory } from '../db/types';
import type { Database } from '../db/database';
import { finishSession, startNewSession, startOrReuseSession } from '../lib/training/workoutActions';
import { computeSessionSummary, type SessionSummary } from '../lib/training/volume';
import { computeWeekSummary, weekStartISO, type WeekSummary } from '../lib/training/weekSummary';
import { formatSessionDate, sessionDisplayTitle } from '../lib/training/sessionTitle';
import { combineDateAndTime, minutesOfDay, shiftClock } from '../lib/training/sessionTime';
import { todayLocalISO } from '../lib/localDate';
import { supersetLayout } from '../lib/training/supersets';
import { addDaysISO } from '../engine/date';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type Item = { session: WorkoutSessionRow; summary: SessionSummary; title: string };

const PAGE = 20;
const TWELVE_HOURS = 12 * 60 * 60 * 1000;

type Unfinished = { id: string; title: string; sets: number; startedAt: number };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
  const single = useSingleFlight();
  const today = useToday();
  const [items, setItems] = useState<Item[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [loaded, setLoaded] = useState(false);
  const [unfinished, setUnfinished] = useState<Unfinished | null>(null);
  const [routines, setRoutines] = useState<RoutineSummary[]>([]);
  const [editing, setEditing] = useState<RoutineSummary | null>(null);
  const [week, setWeek] = useState<WeekSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const [pastOpen, setPastOpen] = useState(false);
  /** null = yesterday, so it follows the clock until the owner picks a day. */
  const [chosenPastDate, setPastDate] = useState<string | null>(null);
  const pastDate = chosenPastDate ?? addDaysISO(today, -1);
  const [pastMinutes, setPastMinutes] = useState(() => minutesOfDay(Date.now()));

  const read = useCallback(async () => {
    const db = await getDatabase();
    const found = await workoutRepo.listSessions(db, limit + 1);
    const sessions = found.slice(0, limit);
    const open = await workoutSessionRepo.findUnfinishedSession(db);
    const ids = sessions.map((s) => s.id);
    const cats = await workoutSessionRepo.getSetsByCategoryForSessions(db, open ? [...ids, open.id] : ids);
    const { sets, segments } = await workoutRepo.getSetsAndSegmentsForSessions(db, ids);
    const byParent: Record<string, { weight_kg: number; reps: number }[]> = {};
    for (const seg of segments) (byParent[seg.workout_set_id] ??= []).push({ weight_kg: seg.weight_kg, reps: seg.reps });
    const bySession = new Map<string, typeof sets>();
    for (const s of sets) {
      const bucket = bySession.get(s.session_id);
      if (bucket) bucket.push(s);
      else bySession.set(s.session_id, [s]);
    }
    const titleOf = (session: WorkoutSessionRow) =>
      sessionDisplayTitle(session.name, (cats[session.id] ?? {}) as Partial<Record<ExerciseCategory, number>>, session.started_at);
    setItems(
      sessions.map((session) => ({
        session,
        title: titleOf(session),
        summary: computeSessionSummary(
          (bySession.get(session.id) ?? []).map((s) => ({
            exercise_id: s.exercise_id,
            weight_kg: s.weight_kg,
            reps: s.reps,
            is_warmup: s.is_warmup,
            segments: byParent[s.id] ?? [],
          }))
        ),
      }))
    );
    setHasMore(found.length > limit);
    setUnfinished(open ? { id: open.id, title: titleOf(open), sets: open.set_count, startedAt: open.started_at } : null);
    setRoutines(await routineRepo.listRoutines(db));
    setWeek(computeWeekSummary(await workoutSessionRepo.getWeekSets(db, weekStartISO(today)), today));
    setLoaded(true);
  }, [limit, today]);

  const load = useCallback(async () => {
    await runAction('load your workouts', read);
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const open = (sessionId: string) => navigation.navigate('WorkoutSession', { sessionId });

  /** Create a workout and open it, ignoring taps that arrive while one is being made. */
  const create = (what: string, make: (db: Database) => Promise<WorkoutSessionRow>) =>
    void single('start', async () => {
      setBusy(true);
      await runAction(what, async () => open((await make(await getDatabase())).id));
      setBusy(false);
    });

  const finishThatOne = (sessionId: string) =>
    void single('start', () =>
      runAction('finish that workout', async () => {
        const db = await getDatabase();
        if ((await workoutSessionRepo.countSetsInSession(db, sessionId)) === 0) {
          // Nothing to summarise: open it, where it can be discarded.
          open(sessionId);
          return;
        }
        await finishSession(db, sessionId);
        navigation.navigate('WorkoutSummary', { sessionId });
      })
    );

  /** Starting another workout while one is unfinished asks first. */
  const startGuarded = (go: () => void) =>
    void single('ask', async () => {
      let current: workoutSessionRepo.UnfinishedSession | null = null;
      const ok = await runAction('start a workout', async () => {
        current = await workoutSessionRepo.findUnfinishedSession(await getDatabase());
      });
      if (!ok) return;
      const found = current as workoutSessionRepo.UnfinishedSession | null;
      if (!found) {
        go();
        return;
      }
      const buttons: AlertButton[] = [
        { text: 'Resume', onPress: () => open(found.id) },
        { text: 'Finish that one', onPress: () => finishThatOne(found.id) },
        { text: 'Start new', onPress: go },
      ];
      // Android shows three buttons at most; tapping outside cancels there.
      if (Platform.OS === 'ios') buttons.push({ text: 'Cancel', style: 'cancel' });
      Alert.alert('You have an unfinished workout', 'What would you like to do?', buttons, { cancelable: true });
    });

  const start = () => startGuarded(() => create('start a workout', (db) => startOrReuseSession(db, todayLocalISO())));

  const repeat = (sourceId: string) =>
    startGuarded(() => {
      setRepeatOpen(false);
      create('repeat that workout', (db) => workoutSessionRepo.repeatSession(db, sourceId, todayLocalISO(), Date.now()));
    });

  const startRoutine = (routineId: string) =>
    startGuarded(() => {
      haptics.tap();
      create('start that routine', (db) => routineRepo.startSessionFromRoutine(db, routineId, todayLocalISO(), Date.now()));
    });

  const startPast = () => {
    setPastOpen(false);
    create('log that workout', (db) => startNewSession(db, pastDate, combineDateAndTime(pastDate, pastMinutes)));
  };

  const deleteRoutine = (r: RoutineSummary) =>
    void single(`routine:${r.id}`, () =>
      runAction('delete that routine', async () => {
        const undo = await routineRepo.deleteRoutineWithUndo(await getDatabase(), r.id);
        await load();
        showToast(`Deleted ${r.name}`, {
          actionLabel: 'Undo',
          onAction: async () => {
            await runAction('bring that routine back', undo);
            await load();
          },
        });
      })
    );

  const routineMenu = (r: RoutineSummary) => {
    haptics.selection();
    Alert.alert(
      r.name,
      'Workouts you already started from this routine are not affected.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete routine', onPress: () => deleteRoutine(r) },
        { text: 'Edit routine', onPress: () => setEditing(r) },
      ],
      { cancelable: true }
    );
  };

  const confirmDelete = (item: Item) => {
    const empty = item.summary.workingSetCount + item.summary.warmupSetCount === 0;
    Alert.alert(
      empty ? 'Discard this workout?' : 'Delete this workout?',
      empty ? 'Nothing was logged in it.' : 'This deletes the workout and every set in it. You can’t undo this.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: empty ? 'Discard' : 'Delete',
          onPress: () =>
            void single(`delete:${item.session.id}`, () =>
              runAction('delete that workout', async () => {
                await workoutRepo.deleteSession(await getDatabase(), item.session.id);
                await load();
              })
            ),
        },
      ]
    );
  };

  const repeatable = items.filter((i) => i.summary.workingSetCount + i.summary.warmupSetCount > 0).slice(0, 6);
  const running = unfinished && Date.now() - unfinished.startedAt < TWELVE_HOURS;

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader
          title="Train"
          right={<Button label="Training stats" variant="ghost" size="sm" onPress={() => navigation.navigate('WorkoutDashboard')} />}
          style={styles.header}
        />

        {unfinished ? (
          <Card style={styles.resume}>
            <Text style={styles.weekMain}>{unfinished.title}</Text>
            <Text style={styles.muted}>
              {running ? `${formatDuration(durationMinutes(unfinished.startedAt, Date.now()))} · ` : ''}
              {plural(unfinished.sets, 'set')} logged
            </Text>
            <Button label="Resume workout" fullWidth onPress={() => open(unfinished.id)} />
          </Card>
        ) : null}
        <Button
          label={busy ? 'Starting…' : unfinished ? 'Start a new workout' : 'Start workout'}
          variant={unfinished ? 'secondary' : 'primary'}
          fullWidth
          disabled={busy}
          onPress={start}
          style={styles.start}
        />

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
                subtitle={`${formatSessionDate(i.session.date)} · ${plural(i.summary.exerciseCount, 'exercise')}`}
                divider={idx < repeatable.length - 1}
                onPress={() => repeat(i.session.id)}
              />
            ))}
          </Card>
        )}

        {pastOpen && (
          <Card style={styles.inline}>
            <WhenEditor
              today={today}
              date={pastDate}
              onDateChange={(d) => {
                const next = addDaysISO(pastDate, d);
                if (next <= today) setPastDate(next);
              }}
              startMinutes={pastMinutes}
              onStartChange={(d) => setPastMinutes((m) => shiftClock(m, d))}
            />
            <Button label="Start logging" fullWidth disabled={busy} onPress={startPast} style={styles.pastStart} />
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
                onPress={() => startRoutine(r.id)}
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
            <SectionHeader title="This week" action={{ label: 'Training stats', onPress: () => navigation.navigate('WorkoutDashboard') }} />
            <Card>
              <Text style={styles.weekMain}>
                {plural(week.sessions, 'workout')} · {plural(week.totalSets, 'set')}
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
        {!loaded ? (
          <Text style={styles.muted}>Loading…</Text>
        ) : items.length === 0 ? (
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
                      {empty ? ' · Nothing logged' : ` · ${plural(item.summary.workingSetCount, 'set')} · ${plural(item.summary.exerciseCount, 'exercise')}`}
                    </Text>
                  </View>
                  {empty ? (
                    <Pressable onPress={() => confirmDelete(item)} style={styles.menuTap} hitSlop={8} accessibilityRole="button" accessibilityLabel="Discard empty workout">
                      <Text style={styles.discardText}>Discard</Text>
                    </Pressable>
                  ) : (
                    <Text style={[type.figureSm, styles.volume]}>
                      {formatNumber(item.summary.totalVolume)}
                      <Text style={type.statUnit}> kg</Text>
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </Card>
        )}
        {hasMore && <Button label="Show more" variant="ghost" fullWidth onPress={() => setLimit((n) => n + PAGE)} />}
      </ScrollView>
      <RoutineEditor
        routine={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          showToast('Routine saved');
          void load();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  // ScreenHeader pads its own sides; the scroll content already has the gutter.
  header: { paddingHorizontal: 0, alignItems: 'center' },
  resume: { gap: spacing.sm, marginBottom: spacing.sm },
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
