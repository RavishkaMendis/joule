// ═══════════════════════════════════════════════════════════════════════
// WorkoutExerciseHistoryScreen — one exercise's detail: personal records,
// the estimated-1RM trend, and every session it was done in.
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
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutExerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import { computeExerciseProgression, type ExerciseProgression } from '../lib/training/progression';
import { computeExerciseRecords, type ExerciseRecords } from '../lib/training/records';
import { kindOfSet } from '../lib/training/setKind';
import { formatKg } from '../lib/training/finishSummary';
import { formatSessionDate } from '../lib/training/sessionTitle';
import { OneRepMaxTrendChart } from '../components/training/OneRepMaxTrendChart';
import { TrendBadge } from '../components/training/TrendBadge';
import type { ExerciseRow } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutExerciseHistory'>;
type Route = RouteProp<RootStackParamList, 'WorkoutExerciseHistory'>;

type SessionBlock = { sessionId: string; date: string; startedAt: number; lines: string[]; volume: number };

export function WorkoutExerciseHistoryScreen() {
  const navigation = useNavigation<Nav>();
  const { exerciseId, exerciseName } = useRoute<Route>().params;
  const [exercise, setExercise] = useState<ExerciseRow | null>(null);
  const [progression, setProgression] = useState<ExerciseProgression | null>(null);
  const [records, setRecords] = useState<ExerciseRecords | null>(null);
  const [sessions, setSessions] = useState<SessionBlock[]>([]);

  const load = useCallback(async () => {
    const db = await getDatabase();
    setExercise(await workoutExerciseRepo.getExercise(db, exerciseId));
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
      const text = [`${tag}${formatKg(s.weight_kg)} × ${s.reps}`, ...segs.map((g) => `${formatKg(g.weight_kg)} × ${g.reps}`)].join(' → ');
      block.lines.push(text);
      if (kind !== 'warmup') block.volume += s.weight_kg * s.reps + segs.reduce((a, g) => a + g.weight_kg * g.reps, 0);
    }
    setSessions([...bySession.values()].sort((a, b) => (a.date === b.date ? b.startedAt - a.startedAt : b.date.localeCompare(a.date))));
  }, [exerciseId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const empty = sessions.length === 0;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.titleRow}>
        <Text style={styles.title}>{exercise?.name ?? exerciseName}</Text>
        {exercise?.is_custom === 1 && (
          <Pressable onPress={() => navigation.navigate('WorkoutExerciseForm', { exerciseId })} style={styles.editTap} accessibilityRole="button">
            <Text style={styles.editText}>Edit</Text>
          </Pressable>
        )}
      </View>
      {exercise && <Text style={styles.meta}>{[exercise.category, exercise.equipment].filter(Boolean).join(' · ')}</Text>}

      {empty ? (
        <Text style={styles.muted}>No sets logged for this exercise yet.</Text>
      ) : (
        <>
          {records && (
            <View style={styles.card}>
              <Text style={styles.section}>Records</Text>
              <Record label="Heaviest weight" value={records.heaviest ? `${formatKg(records.heaviest.weightKg)} kg × ${records.heaviest.reps}` : '—'} />
              <Record label="Best estimated 1RM" value={records.bestE1rm ? `${formatKg(Math.round(records.bestE1rm.value * 10) / 10)} kg` : '—'} />
              <Record label="Best session volume" value={records.bestSessionVolume ? `${Math.round(records.bestSessionVolume.value).toLocaleString()} kg` : '—'} />
              {records.repsAtWeight.length > 0 && (
                <>
                  <Text style={[styles.section, styles.sectionSpaced]}>Most reps at a weight</Text>
                  {records.repsAtWeight.slice(0, 6).map((r) => (
                    <Record key={r.weightKg} label={r.weightKg === 0 ? 'Bodyweight' : `${formatKg(r.weightKg)} kg`} value={`${r.reps} reps`} />
                  ))}
                </>
              )}
            </View>
          )}

          {progression && progression.history.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.section}>Estimated 1RM</Text>
              <TrendBadge progression={progression} />
              <OneRepMaxTrendChart history={progression.history} />
              <Text style={styles.footnote}>Epley estimate from your best working set each session. Sets of more than 12 reps are shown faded and never count as a record.</Text>
            </View>
          )}

          <Text style={[styles.section, styles.sectionSpaced]}>History</Text>
          {sessions.map((s) => (
            <Pressable key={s.sessionId} onPress={() => navigation.navigate('WorkoutSession', { sessionId: s.sessionId })} style={styles.session} accessibilityRole="button">
              <View style={styles.sessionHead}>
                <Text style={styles.sessionDate}>{formatSessionDate(s.date)}</Text>
                <Text style={styles.sessionVol}>{Math.round(s.volume).toLocaleString()} kg</Text>
              </View>
              {s.lines.map((l, i) => (
                <Text key={i} style={styles.line}>
                  {l}
                </Text>
              ))}
            </Pressable>
          ))}
        </>
      )}
    </ScrollView>
  );
}

function Record({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.recordRow}>
      <Text style={styles.recordLabel}>{label}</Text>
      <Text style={styles.recordValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xxl },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...type.h1, color: colors.text, flex: 1 },
  editTap: { minHeight: minTouchTarget, minWidth: minTouchTarget, justifyContent: 'center', alignItems: 'center' },
  editText: { ...type.body, color: colors.accent },
  meta: { ...type.caption, color: colors.textSecondary },
  muted: { ...type.body, color: colors.textSecondary, marginTop: spacing.md },
  card: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md, gap: spacing.xs },
  section: { ...type.sectionLabel, color: colors.textSecondary },
  sectionSpaced: { marginTop: spacing.md },
  recordRow: { flexDirection: 'row', justifyContent: 'space-between', minHeight: 28, alignItems: 'center' },
  recordLabel: { ...type.body, color: colors.textSecondary },
  recordValue: { ...type.bodyStrong, ...numeric, color: colors.text },
  footnote: { ...type.small, color: colors.textSecondary },
  session: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, gap: 2, minHeight: minTouchTarget },
  sessionHead: { flexDirection: 'row', justifyContent: 'space-between' },
  sessionDate: { ...type.caption, color: colors.textSecondary },
  sessionVol: { ...type.caption, ...numeric, color: colors.textSecondary },
  line: { ...type.body, ...numeric, color: colors.text },
});
