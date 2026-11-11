// ═══════════════════════════════════════════════════════════════════════
// WorkoutHomeScreen — the Train tab root.
//
//   Start workout            one tap, straight into the logger (reuses
//                            today's untouched empty session if there is one)
//   Repeat a past workout    pick a recent session; the new one opens with
//                            the same exercises and last time's numbers as
//                            placeholders, nothing pre-ticked
//   This week                sessions, working sets per muscle group
//   Recent workouts          readable date, the owner's title (or a derived
//                            one), volume and sets
//
// Pre-built programs are gone from this screen and from the app. Sessions
// that were started from one are ordinary sessions and appear here like any
// other.
//
// A session with nothing logged is shown as such, with a Discard button (and
// long-press delete on any row): abandoned empties are never bulk-deleted,
// the owner removes them.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import type { WorkoutSessionRow, ExerciseCategory } from '../db/types';
import { startOrReuseSession } from '../lib/training/workoutActions';
import { computeSessionSummary, type SessionSummary } from '../lib/training/volume';
import { computeWeekSummary, weekStartISO, type WeekSummary } from '../lib/training/weekSummary';
import { formatSessionDate, sessionDisplayTitle } from '../lib/training/sessionTitle';
import { todayLocalISO } from '../lib/localDate';

type Nav = NativeStackNavigationProp<RootStackParamList>;

type Item = { session: WorkoutSessionRow; summary: SessionSummary; title: string };

const HISTORY_LIMIT = 40;

export function WorkoutHomeScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<Item[]>([]);
  const [week, setWeek] = useState<WeekSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [repeatOpen, setRepeatOpen] = useState(false);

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
    const today = todayLocalISO();
    setWeek(computeWeekSummary(await workoutSessionRepo.getWeekSets(db, weekStartISO(today)), today));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const start = async () => {
    setBusy(true);
    try {
      const db = await getDatabase();
      const session = await startOrReuseSession(db, todayLocalISO());
      navigation.navigate('WorkoutSession', { sessionId: session.id });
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
      navigation.navigate('WorkoutSession', { sessionId: session.id });
    } finally {
      setBusy(false);
    }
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

  const header = (
    <View>
      <Pressable onPress={() => void start()} disabled={busy} style={styles.start} accessibilityRole="button">
        <Text style={styles.startText}>{busy ? 'Starting…' : 'Start workout'}</Text>
      </Pressable>

      {repeatable.length > 0 && (
        <>
          <Pressable onPress={() => setRepeatOpen((v) => !v)} style={styles.repeat} accessibilityRole="button" accessibilityState={{ expanded: repeatOpen }}>
            <Text style={styles.repeatText}>Repeat a past workout</Text>
          </Pressable>
          {repeatOpen && (
            <View style={styles.repeatList}>
              {repeatable.map((i) => (
                <Pressable key={i.session.id} onPress={() => void repeat(i.session.id)} style={styles.repeatRow} accessibilityRole="button">
                  <Text style={styles.rowTitle}>{i.title}</Text>
                  <Text style={styles.rowDate}>
                    {formatSessionDate(i.session.date)} · {i.summary.exerciseCount} {i.summary.exerciseCount === 1 ? 'exercise' : 'exercises'}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}

      {week && (
        <View style={styles.week}>
          <Text style={styles.sectionLabel}>This week</Text>
          <Text style={styles.weekMain}>
            {week.sessions} {week.sessions === 1 ? 'workout' : 'workouts'} · {week.totalSets} sets
          </Text>
          {week.setsByCategory.length > 0 && (
            <View style={styles.weekChips}>
              {week.setsByCategory.map((c) => (
                <View key={c.category} style={styles.weekChip}>
                  <Text style={styles.weekChipText}>
                    {c.category.charAt(0).toUpperCase() + c.category.slice(1)} {c.sets}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}

      <Text style={[styles.sectionLabel, styles.recentLabel]}>Recent workouts</Text>
    </View>
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + spacing.md }]}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>Train</Text>
        <Pressable onPress={() => navigation.navigate('WorkoutDashboard')} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.link}>Progress</Text>
        </Pressable>
      </View>
      <FlatList
        data={items}
        keyExtractor={(i) => i.session.id}
        ListHeaderComponent={header}
        ListEmptyComponent={<Text style={styles.empty}>No workouts yet. Tap Start workout, add an exercise and tick off your sets.</Text>}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => {
          const empty = item.summary.workingSetCount + item.summary.warmupSetCount === 0;
          return (
            <Pressable
              onPress={() => navigation.navigate('WorkoutSession', { sessionId: item.session.id })}
              onLongPress={() => confirmDelete(item)}
              style={styles.row}
              accessibilityRole="button"
            >
              <View style={styles.rowMain}>
                <Text style={styles.rowDate}>{formatSessionDate(item.session.date)}</Text>
                <Text style={styles.rowTitle}>{item.title}</Text>
              </View>
              {empty ? (
                <Pressable onPress={() => confirmDelete(item)} style={styles.discard} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.discardText}>Nothing logged · Discard</Text>
                </Pressable>
              ) : (
                <View style={styles.rowStats}>
                  <Text style={styles.statMain}>{Math.round(item.summary.totalVolume).toLocaleString()} kg</Text>
                  <Text style={styles.statSub}>
                    {item.summary.workingSetCount} sets · {item.summary.exerciseCount} exercises
                  </Text>
                </View>
              )}
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, paddingHorizontal: spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  title: { ...type.h1, color: colors.text },
  link: { ...type.body, color: colors.accent },
  list: { paddingBottom: spacing.xxl },
  start: {
    minHeight: 64,
    borderRadius: radii.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startText: { ...type.h2, color: colors.background },
  repeat: {
    minHeight: minTouchTarget + 4,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  repeatText: { ...type.bodyStrong, color: colors.text },
  repeatList: { backgroundColor: colors.surface, borderRadius: radii.md, marginTop: spacing.xs },
  repeatRow: { minHeight: minTouchTarget + 8, justifyContent: 'center', paddingHorizontal: spacing.md },
  week: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md, marginTop: spacing.md, gap: spacing.xs },
  sectionLabel: { ...type.sectionLabel, color: colors.textSecondary },
  recentLabel: { marginTop: spacing.lg, marginBottom: spacing.xs },
  weekMain: { ...type.bodyStrong, ...numeric, color: colors.text },
  weekChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  weekChip: { backgroundColor: colors.surfaceAlt, borderRadius: radii.pill, paddingHorizontal: spacing.sm, paddingVertical: 4 },
  weekChipText: { ...type.caption, ...numeric, color: colors.text },
  empty: { ...type.body, color: colors.textSecondary, marginTop: spacing.md },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    minHeight: minTouchTarget + 8,
    gap: spacing.md,
  },
  rowMain: { flex: 1 },
  rowDate: { ...type.caption, color: colors.textSecondary },
  rowTitle: { ...type.bodyStrong, color: colors.text },
  rowStats: { alignItems: 'flex-end' },
  statMain: { ...type.body, ...numeric, color: colors.text },
  statSub: { ...type.small, ...numeric, color: colors.textSecondary },
  discard: { minHeight: minTouchTarget, justifyContent: 'center' },
  discardText: { ...type.caption, color: colors.textSecondary },
});
