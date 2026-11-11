// ═══════════════════════════════════════════════════════════════════════
// WorkoutSummaryScreen — what Finish leads to: duration, volume, sets, the
// PRs this workout broke, an editable title and an optional note.
//
// It reads the session fresh; nothing is stored here that the logger did not
// already store. PRs are recomputed from history every time (records.ts), so
// editing a past set and reopening this gives the right answer. A workout
// with no completed sets never gets here (the session screen offers
// "Discard workout" instead).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import { loadSessionView, type SessionView } from '../lib/training/workoutActions';
import { computeSessionSummary } from '../lib/training/volume';
import { detectSessionPRs, type SessionPR } from '../lib/training/records';
import { durationMinutes, formatDuration, prLabel } from '../lib/training/finishSummary';
import { defaultSessionTitle, formatSessionDate } from '../lib/training/sessionTitle';
import type { ExerciseCategory } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutSummary'>;
type Route = RouteProp<RootStackParamList, 'WorkoutSummary'>;

type ExercisePRs = { exerciseId: string; name: string; prs: SessionPR[] };

export function WorkoutSummaryScreen() {
  const navigation = useNavigation<Nav>();
  const { sessionId, endedAt } = useRoute<Route>().params;
  const [view, setView] = useState<SessionView | null>(null);
  const [prs, setPrs] = useState<ExercisePRs[]>([]);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    const db = await getDatabase();
    const v = await loadSessionView(db, sessionId);
    if (!v) return;
    setView(v);
    setName(v.session.name ?? '');
    setNote(v.session.notes ?? '');
    const found: ExercisePRs[] = [];
    for (const slot of v.slots) {
      if (slot.sets.length === 0) continue;
      const perfs = await workoutSessionRepo.getExercisePerformances(db, slot.exercise.id);
      const list = detectSessionPRs(perfs, sessionId);
      if (list.length > 0) found.push({ exerciseId: slot.exercise.id, name: slot.exercise.name, prs: list });
    }
    setPrs(found);
  }, [sessionId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (!view) return <View style={styles.screen} />;
  const { session, slots } = view;

  const flat = slots.flatMap((s) =>
    s.sets.map((x) => ({
      exercise_id: s.exercise.id,
      weight_kg: x.row.weight_kg,
      reps: x.row.reps,
      is_warmup: x.row.is_warmup,
      segments: x.segments.map((g) => ({ weight_kg: g.weight_kg, reps: g.reps })),
    }))
  );
  const summary = computeSessionSummary(flat);
  const lastLogged = Math.max(session.started_at, ...slots.flatMap((s) => s.sets.map((x) => x.row.logged_at)));
  const minutes = durationMinutes(session.started_at, endedAt ?? lastLogged);

  const setsByCategory: Partial<Record<ExerciseCategory, number>> = {};
  for (const s of slots) {
    const n = s.sets.filter((x) => x.row.is_warmup !== 1).length;
    if (s.exercise.category && n > 0) setsByCategory[s.exercise.category] = (setsByCategory[s.exercise.category] ?? 0) + n;
  }

  const done = async () => {
    const db = await getDatabase();
    await workoutRepo.updateSession(db, sessionId, {
      name: name.trim().length > 0 ? name.trim() : null,
      notes: note.trim().length > 0 ? note.trim() : null,
    });
    navigation.popToTop();
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextInput
          style={styles.title}
          value={name}
          onChangeText={setName}
          placeholder={defaultSessionTitle(setsByCategory, session.started_at)}
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel="Workout title"
        />
        <Text style={styles.date}>{formatSessionDate(session.date)}</Text>

        <View style={styles.statsRow}>
          <Big label="Duration" value={formatDuration(minutes)} />
          <Big label="Volume" value={`${Math.round(summary.totalVolume).toLocaleString()} kg`} />
          <Big label="Sets" value={String(summary.workingSetCount)} />
        </View>

        <Text style={styles.section}>Personal records</Text>
        {prs.length === 0 ? (
          <Text style={styles.muted}>No new records this time. Every logged set still counts toward the next one.</Text>
        ) : (
          prs.map((e) => (
            <View key={e.exerciseId} style={styles.prCard}>
              <Text style={styles.prName}>{e.name}</Text>
              {e.prs.map((p) => (
                <Text key={p.kind} style={styles.prLine}>
                  {prLabel(p)}
                </Text>
              ))}
            </View>
          ))
        )}

        <TextInput
          style={styles.noteInput}
          value={note}
          onChangeText={setNote}
          placeholder="Note about this workout (optional)"
          placeholderTextColor={colors.textTertiary}
          multiline
        />

        <Pressable onPress={() => void done()} style={styles.done} accessibilityRole="button">
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Big({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.big}>
      <Text style={styles.bigLabel}>{label}</Text>
      <Text style={styles.bigValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl },
  title: { ...type.h1, color: colors.text },
  date: { ...type.caption, color: colors.textSecondary },
  statsRow: { flexDirection: 'row', gap: spacing.lg },
  big: { gap: 2 },
  bigLabel: { ...type.sectionLabel, color: colors.textSecondary },
  bigValue: { ...type.h2, ...numeric, color: colors.text },
  section: { ...type.sectionLabel, color: colors.textSecondary, marginTop: spacing.sm },
  muted: { ...type.body, color: colors.textSecondary },
  prCard: { backgroundColor: colors.surface, borderRadius: radii.md, padding: spacing.md, gap: spacing.xs },
  prName: { ...type.bodyStrong, color: colors.accent },
  prLine: { ...type.body, ...numeric, color: colors.text },
  noteInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  done: {
    minHeight: minTouchTarget + 8,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { ...type.bodyStrong, color: colors.background },
});
