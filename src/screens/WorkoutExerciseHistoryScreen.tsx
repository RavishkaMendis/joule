// ═══════════════════════════════════════════════════════════════════════
// WorkoutExerciseHistoryScreen — one exercise's detail: personal records
// (including the best weight at 1 / 3 / 5 / 8 / 10 / 12 reps — tap one to open
// the workout it came from), the estimated-1RM trend, and every session it
// was done in.
//
// Records come from lib/training/records.ts (warm-ups never count; a drop
// set's segments count as lifts). The 1RM trend and its confidence labelling
// come from progression.ts / OneRepMaxTrendChart, unchanged. Tapping a
// session row opens that workout.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, spacing, type } from '../lib/theme';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutExerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import { computeExerciseProgression, type ExerciseProgression } from '../lib/training/progression';
import { computeExerciseRecords, computeRepRecords, type ExerciseRecords, type RepRecord } from '../lib/training/records';
import { kindOfSet } from '../lib/training/setKind';
import { formatLoadKg, formatNumber } from '../lib/format';
import { runAction } from '../lib/runAction';
import { formatPerformance, parseSecondaryMuscles } from '../lib/training/exerciseType';
import { formatDate } from '../lib/localDate';
import { OneRepMaxTrendChart } from '../components/training/OneRepMaxTrendChart';
import { TrendBadge } from '../components/training/TrendBadge';
import type { ExerciseRow } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutExerciseHistory'>;
type Route = RouteProp<RootStackParamList, 'WorkoutExerciseHistory'>;

const PAGE = 20;

type SessionBlock = { sessionId: string; date: string; startedAt: number; lines: string[]; volume: number };

export function WorkoutExerciseHistoryScreen() {
  const navigation = useNavigation<Nav>();
  const { exerciseId, exerciseName } = useRoute<Route>().params;
  const [exercise, setExercise] = useState<ExerciseRow | null>(null);
  const [progression, setProgression] = useState<ExerciseProgression | null>(null);
  const [records, setRecords] = useState<ExerciseRecords | null>(null);
  const [repRecords, setRepRecords] = useState<RepRecord[]>([]);
  const [sessions, setSessions] = useState<SessionBlock[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [ready, setReady] = useState(false);

  const read = useCallback(async () => {
    const db = await getDatabase();
    const ex = await workoutExerciseRepo.getExercise(db, exerciseId);
    setExercise(ex);
    const exType = ex?.exercise_type ?? 'weight_reps';
    const [sets, segments, perfs] = await Promise.all([
      workoutRepo.getSetsForExercise(db, exerciseId),
      workoutRepo.getSegmentsForExercise(db, exerciseId),
      workoutSessionRepo.getExercisePerformances(db, exerciseId),
    ]);
    setProgression(
      computeExerciseProgression(
        sets.map((h) => ({ session_id: h.session_id, date: h.date, weight_kg: h.weight_kg, reps: h.reps, is_warmup: h.is_warmup, logged_at: h.logged_at }))
      )
    );
    setRecords(computeExerciseRecords(perfs));
    setRepRecords(computeRepRecords(perfs));

    const startedBySession = new Map(perfs.map((p) => [p.sessionId, p.sessionStartedAt]));
    const bySession = new Map<string, SessionBlock>();
    for (const s of sets) {
      let block = bySession.get(s.session_id);
      if (!block) {
        block = { sessionId: s.session_id, date: s.date, startedAt: startedBySession.get(s.session_id) ?? 0, lines: [], volume: 0 };
        bySession.set(s.session_id, block);
      }
      const kind = kindOfSet(s);
      const tag = kind === 'warmup' ? 'W ' : kind === 'drop' ? 'D ' : kind === 'failure' ? 'F ' : '';
      const segs = segments.filter((g) => g.workout_set_id === s.id).sort((a, b) => a.segment_index - b.segment_index);
      const text = [`${tag}${formatPerformance(exType, s.weight_kg, s.reps)}`, ...segs.map((g) => formatPerformance(exType, g.weight_kg, g.reps))].join(', then ');
      block.lines.push(text);
      if (kind !== 'warmup') block.volume += s.weight_kg * s.reps + segs.reduce((a, g) => a + g.weight_kg * g.reps, 0);
    }
    setSessions([...bySession.values()].sort((a, b) => (a.date === b.date ? b.startedAt - a.startedAt : b.date.localeCompare(a.date))));
    setReady(true);
  }, [exerciseId]);

  const load = useCallback(async () => {
    await runAction('load this history', read);
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const empty = sessions.length === 0;
  const exType = exercise?.exercise_type ?? 'weight_reps';
  const loaded = exType === 'weight_reps' || exType === 'weighted_bodyweight';
  const secondary = parseSecondaryMuscles(exercise?.secondary_muscles ?? null);
  const open = (sessionId: string) => navigation.navigate('WorkoutSession', { sessionId });

  // For reps-only / timed exercises the record is the best single effort.
  const bestEffort = records?.repsAtWeight.find((r) => r.weightKg === 0) ?? null;

  if (ready && !exercise) {
    return (
      <View style={[styles.screen, styles.content]}>
        <Text style={styles.muted}>This exercise is no longer here.</Text>
        <Button label="Go back" variant="secondary" onPress={() => navigation.goBack()} />
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <ScreenHeader
        title={exercise?.name ?? exerciseName}
        subtitle={
          exercise
            ? [exercise.category, secondary.length > 0 ? `+ ${secondary.join(', ')}` : null, exercise.equipment].filter(Boolean).join(' · ')
            : undefined
        }
        right={
          exercise ? (
            <Button
              label={exercise.is_custom === 1 ? 'Edit' : 'Duplicate'}
              variant="ghost"
              size="sm"
              onPress={() => navigation.navigate('WorkoutExerciseForm', { exerciseId })}
            />
          ) : undefined
        }
        style={styles.header}
      />

      {!ready ? (
        <Text style={styles.muted}>Loading…</Text>
      ) : empty ? (
        <Text style={styles.muted}>No sets logged for this exercise yet.</Text>
      ) : (
        <>
          {records && (
            <Card padded={false}>
              <SectionHeader title="Records" style={styles.inCardHeader} />
              {loaded ? (
                <>
                  <Record label="Heaviest weight" value={records.heaviest ? `${formatLoadKg(records.heaviest.weightKg)} × ${records.heaviest.reps}` : '—'} onPress={records.heaviest ? () => open(records.heaviest!.sessionId) : undefined} />
                  <Record label="Best est. one-rep max" value={records.bestE1rm ? formatLoadKg(Math.round(records.bestE1rm.value * 10) / 10) : '—'} onPress={records.bestE1rm ? () => open(records.bestE1rm!.sessionId) : undefined} />
                  <Record label="Most volume in a workout" value={records.bestSessionVolume ? `${formatNumber(records.bestSessionVolume.value)} kg` : '—'} onPress={records.bestSessionVolume ? () => open(records.bestSessionVolume!.sessionId) : undefined} last />
                </>
              ) : (
                <Record
                  label={exType === 'duration' ? 'Longest effort' : 'Most reps in a set'}
                  value={bestEffort ? formatPerformance(exType, 0, bestEffort.reps) : '—'}
                  onPress={bestEffort ? () => open(bestEffort.sessionId) : undefined}
                  last
                />
              )}
            </Card>
          )}

          {loaded && repRecords.length > 0 && (
            <>
              <SectionHeader title="Best weight at a rep count" info="repRecords" />
              <Card padded={false}>
                {repRecords.map((r, i) => (
                  <ListRow
                    key={r.reps}
                    title={`${r.reps} ${r.reps === 1 ? 'rep' : 'reps'}`}
                    subtitle={`${formatDate(r.date)}${r.actualReps > r.reps ? ` · did ${r.actualReps}` : ''}`}
                    value={formatLoadKg(r.weightKg)}
                    divider={i < repRecords.length - 1}
                    onPress={() => open(r.sessionId)}
                    accessibilityHint="Opens the workout this record came from"
                  />
                ))}
              </Card>
            </>
          )}

          {loaded && records && records.repsAtWeight.length > 0 && (
            <>
              <SectionHeader title="Most reps at a weight" />
              <Card padded={false}>
                {records.repsAtWeight.slice(0, 6).map((r, i, arr) => (
                  <ListRow
                    key={r.weightKg}
                    title={r.weightKg === 0 ? 'Bodyweight' : formatLoadKg(r.weightKg)}
                    value={`${r.reps} reps`}
                    divider={i < arr.length - 1}
                    onPress={() => open(r.sessionId)}
                  />
                ))}
              </Card>
            </>
          )}

          {loaded && progression && progression.history.length > 0 && (
            <>
              <SectionHeader title="Est. one-rep max" info="estimatedOneRepMax" />
              <Card>
                <TrendBadge progression={progression} />
                <OneRepMaxTrendChart history={progression.history} />
              </Card>
            </>
          )}

          <SectionHeader title="History" />
          <Card padded={false}>
            {sessions.slice(0, shown).map((s, i) => (
              <Pressable
                key={s.sessionId}
                onPress={() => open(s.sessionId)}
                accessibilityRole="button"
                accessibilityLabel={`${formatDate(s.date)}, ${s.lines.join(', ')}`}
                style={({ pressed }) => [styles.session, i < Math.min(shown, sessions.length) - 1 && styles.sessionDivider, pressed && styles.sessionPressed]}
              >
                <View style={styles.sessionHead}>
                  <Text style={styles.sessionDate}>{formatDate(s.date)}</Text>
                  {loaded ? <Text style={styles.sessionVol}>{formatNumber(s.volume)} kg</Text> : null}
                </View>
                {s.lines.map((l, k) => (
                  <Text key={k} style={styles.line}>
                    {l}
                  </Text>
                ))}
              </Pressable>
            ))}
          </Card>
          {sessions.length > shown && <Button label="Show more" variant="ghost" fullWidth onPress={() => setShown((n) => n + PAGE)} />}
        </>
      )}
    </ScrollView>
  );
}

function Record({ label, value, onPress, last = false }: { label: string; value: string; onPress?: () => void; last?: boolean }) {
  return <ListRow title={label} value={value} divider={!last} onPress={onPress} chevron={onPress !== undefined} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  header: { paddingHorizontal: 0 },
  inCardHeader: { paddingHorizontal: spacing.md, paddingTop: spacing.md },
  muted: { ...type.body, color: colors.textSecondary, marginTop: spacing.md },
  session: { padding: spacing.md, gap: 2, minHeight: 56 },
  sessionDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  sessionPressed: { backgroundColor: colors.surfaceAlt },
  sessionHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  sessionDate: { ...type.label, color: colors.text },
  sessionVol: { ...type.caption, ...numeric, color: colors.textSecondary },
  line: { ...type.body, ...numeric, color: colors.textSecondary },
});
