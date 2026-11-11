// ═══════════════════════════════════════════════════════════════════════
// WorkoutSummaryScreen — what Finish leads to: duration, volume, sets, the
// PRs this workout broke, an editable title and an optional note.
//
// It reads the session fresh; nothing is stored here that the logger did not
// already store. PRs are recomputed from history every time (records.ts), so
// editing a past set and reopening this gives the right answer. A workout
// with no completed sets never gets here (the session screen offers
// "Discard workout" instead).
//
// Start time and duration are editable here (a workout logged late, a phone
// left running). The duration is stored as `ended_at`; one that was never
// known reads "Not set" instead of a guess. "Save as routine" turns what was
// just done into a reusable list of exercises (supersets included).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { Button, Card, SectionHeader, StatNumber } from '../components/ui';
import { WhenEditor } from '../components/workout/WhenEditor';
import { getDatabase } from '../lib/db';
import { todayLocalISO } from '../lib/localDate';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import * as routineRepo from '../db/repositories/routineRepo';
import { loadSessionView, type SessionView } from '../lib/training/workoutActions';
import { computeSessionSummary } from '../lib/training/volume';
import { detectSessionPRs, type SessionPR } from '../lib/training/records';
import { formatDuration, prLabel } from '../lib/training/finishSummary';
import { defaultSessionTitle, formatSessionDate } from '../lib/training/sessionTitle';
import { combineDateAndTime, initialDuration, minutesOfDay, shiftClock, shiftDuration } from '../lib/training/sessionTime';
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
  const [startMinutes, setStartMinutes] = useState(0);
  const [duration, setDuration] = useState<number | null>(null);
  const [routineOpen, setRoutineOpen] = useState(false);
  const [routineName, setRoutineName] = useState('');
  const [routineSaved, setRoutineSaved] = useState<string | null>(null);
  const [routineError, setRoutineError] = useState<string | null>(null);
  /** The editable fields are initialised once; later focus reloads must not overwrite edits. */
  const initialised = useRef(false);

  const load = useCallback(async () => {
    const db = await getDatabase();
    const v = await loadSessionView(db, sessionId);
    if (!v) return;
    setView(v);
    if (!initialised.current) {
      initialised.current = true;
      setName(v.session.name ?? '');
      setNote(v.session.notes ?? '');
      setStartMinutes(minutesOfDay(v.session.started_at));
      const lastLogged = Math.max(0, ...v.slots.flatMap((s) => s.sets.map((x) => x.row.logged_at)));
      setDuration(
        initialDuration({
          startedAt: v.session.started_at,
          endedAtStored: v.session.ended_at,
          finishTapAt: endedAt,
          lastLoggedAt: lastLogged > 0 ? lastLogged : undefined,
        })
      );
    }
    const found: ExercisePRs[] = [];
    for (const slot of v.slots) {
      if (slot.sets.length === 0) continue;
      const perfs = await workoutSessionRepo.getExercisePerformances(db, slot.exercise.id);
      const list = detectSessionPRs(perfs, sessionId);
      if (list.length > 0) found.push({ exerciseId: slot.exercise.id, name: slot.exercise.name, prs: list });
    }
    setPrs(found);
  }, [sessionId, endedAt]);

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

  const setsByCategory: Partial<Record<ExerciseCategory, number>> = {};
  for (const s of slots) {
    const n = s.sets.filter((x) => x.row.is_warmup !== 1).length;
    if (s.exercise.category && n > 0) setsByCategory[s.exercise.category] = (setsByCategory[s.exercise.category] ?? 0) + n;
  }
  const defaultTitle = defaultSessionTitle(setsByCategory, session.started_at);

  const done = async () => {
    const db = await getDatabase();
    const startedAt = combineDateAndTime(session.date, startMinutes);
    await workoutRepo.updateSession(db, sessionId, {
      name: name.trim().length > 0 ? name.trim() : null,
      notes: note.trim().length > 0 ? note.trim() : null,
      started_at: startedAt,
      ...(duration !== null ? { ended_at: startedAt + duration * 60000 } : {}),
    });
    haptics.success();
    navigation.popToTop();
  };

  const openRoutine = () => {
    setRoutineName(name.trim() || defaultTitle);
    setRoutineError(null);
    setRoutineOpen(true);
  };

  const saveRoutine = async () => {
    const trimmed = routineName.trim();
    if (trimmed.length === 0) {
      setRoutineError('Give the routine a name.');
      return;
    }
    const db = await getDatabase();
    const saved = await routineRepo.saveRoutineFromSession(db, sessionId, trimmed);
    if (!saved) {
      setRoutineError('This workout has no exercises to save.');
      return;
    }
    haptics.success();
    setRoutineOpen(false);
    setRoutineSaved(saved.name);
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <TextInput
            style={styles.title}
            value={name}
            onChangeText={setName}
            placeholder={defaultTitle}
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Workout title"
          />
          <Text style={styles.date}>{formatSessionDate(session.date)}</Text>
        </View>

        <Card>
          <View style={styles.statsRow}>
            <StatNumber label="Duration" value={duration === null ? '—' : formatDuration(duration)} size="md" style={styles.stat} />
            <StatNumber label="Volume" value={Math.round(summary.totalVolume).toLocaleString()} unit="kg" size="md" style={styles.stat} />
            <StatNumber label="Sets" value={summary.workingSetCount} size="md" style={styles.stat} />
          </View>
        </Card>

        <SectionHeader title="Personal records" style={styles.sectionTight} />
        {prs.length === 0 ? (
          <Text style={styles.muted}>No new records this time. Every logged set still counts toward the next one.</Text>
        ) : (
          prs.map((e) => (
            <Card key={e.exerciseId} style={styles.prCard}>
              <Text style={styles.prName}>{e.name}</Text>
              {e.prs.map((p) => (
                <Text key={p.kind} style={styles.prLine}>
                  {prLabel(p)}
                </Text>
              ))}
            </Card>
          ))
        )}

        <SectionHeader title="When" style={styles.sectionTight} />
        <Card>
          <WhenEditor
            today={todayLocalISO()}
            startMinutes={startMinutes}
            onStartChange={(d) => setStartMinutes((m) => shiftClock(m, d))}
            durationMinutes={duration}
            onDurationChange={(d) => setDuration((m) => shiftDuration(m, d))}
          />
        </Card>

        <TextInput
          style={styles.noteInput}
          value={note}
          onChangeText={setNote}
          placeholder="Note about this workout (optional)"
          placeholderTextColor={colors.textTertiary}
          multiline
        />

        {routineSaved ? (
          <Card>
            <Text style={styles.prLine}>Saved as the routine “{routineSaved}”. Start it any time from the Train tab.</Text>
          </Card>
        ) : routineOpen ? (
          <Card style={styles.routineCard}>
            <Text style={styles.prName}>Routine name</Text>
            <TextInput
              style={styles.routineInput}
              value={routineName}
              onChangeText={setRoutineName}
              placeholder="e.g. Push A"
              placeholderTextColor={colors.textTertiary}
              autoFocus
              accessibilityLabel="Routine name"
            />
            {routineError && <Text style={styles.muted}>{routineError}</Text>}
            <View style={styles.routineButtons}>
              <Button label="Cancel" variant="ghost" size="sm" onPress={() => setRoutineOpen(false)} />
              <Button label="Save routine" size="sm" onPress={() => void saveRoutine()} />
            </View>
          </Card>
        ) : (
          <Button label="Save as routine" variant="secondary" fullWidth onPress={openRoutine} />
        )}

        <Button label="Done" fullWidth onPress={() => void done()} style={styles.done} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, gap: spacing.md, paddingBottom: spacing.xxl },
  head: { gap: spacing.xs },
  title: { ...type.title, color: colors.text, paddingHorizontal: 0 },
  date: { ...type.bodySm, color: colors.textSecondary },
  statsRow: { flexDirection: 'row', gap: spacing.md },
  stat: { flex: 1 },
  sectionTight: { paddingTop: spacing.sm, paddingHorizontal: 0 },
  muted: { ...type.body, color: colors.textSecondary },
  prCard: { gap: spacing.xs },
  prName: { ...type.bodyStrong, color: colors.accent },
  prLine: { ...type.body, color: colors.text },
  noteInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    minHeight: 88,
    textAlignVertical: 'top',
  },
  routineCard: { gap: spacing.sm },
  routineInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  routineButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  done: { marginTop: spacing.sm },
});
