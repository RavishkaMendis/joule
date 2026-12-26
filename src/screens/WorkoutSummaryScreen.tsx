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
// Every edit here is saved as it's made (and on leaving), not only by Done.
//
// Start time and duration are editable here (a workout logged late, a phone
// left running). The duration is stored as `ended_at`; one that was never
// known reads "Not set" instead of a guess. "Save as routine" turns what was
// just done into a reusable list of exercises (supersets included).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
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
import { useToday } from '../lib/useToday';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatNumber } from '../lib/format';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import * as routineRepo from '../db/repositories/routineRepo';
import { loadSessionView, type SessionView } from '../lib/training/workoutActions';
import { computeSessionSummary } from '../lib/training/volume';
import { detectSessionPRs, type SessionPR } from '../lib/training/records';
import { formatDuration, prLabel } from '../lib/training/finishSummary';
import { defaultSessionTitle, formatSessionDate } from '../lib/training/sessionTitle';
import { combineDateAndTime, initialDuration, minutesOfDay, shiftClock, shiftDuration } from '../lib/training/sessionTime';
import type { ExerciseCategory, ExerciseType } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutSummary'>;
type Route = RouteProp<RootStackParamList, 'WorkoutSummary'>;

type ExercisePRs = { exerciseId: string; name: string; type: ExerciseType; prs: SessionPR[] };
type Fields = { name: string; note: string; startMinutes: number; duration: number | null };

export function WorkoutSummaryScreen() {
  const navigation = useNavigation<Nav>();
  const { sessionId, endedAt } = useRoute<Route>().params;
  const single = useSingleFlight();
  const today = useToday();
  const [missing, setMissing] = useState(false);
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

  /** What's typed and not yet written, and the day it belongs to. */
  const unsaved = useRef(false);
  const fields = useRef<Fields>({ name: '', note: '', startMinutes: 0, duration: null });
  fields.current = { name, note, startMinutes, duration };
  const date = useRef<string | null>(null);

  const persist = useCallback(async () => {
    if (!unsaved.current || date.current === null) return true;
    unsaved.current = false;
    const f = fields.current;
    const day = date.current;
    const ok = await runAction('save this workout', async () => {
      const db = await getDatabase();
      if (!(await workoutRepo.getSession(db, sessionId))) return;
      const startedAt = combineDateAndTime(day, f.startMinutes);
      await workoutRepo.updateSession(db, sessionId, {
        name: f.name.trim().length > 0 ? f.name.trim() : null,
        notes: f.note.trim().length > 0 ? f.note.trim() : null,
        started_at: startedAt,
        // End equal to start = finished, duration unknown.
        ended_at: startedAt + (f.duration ?? 0) * 60000,
      });
    });
    if (!ok) unsaved.current = true;
    return ok;
  }, [sessionId]);

  useEffect(() => {
    if (!unsaved.current) return;
    const t = setTimeout(() => void persist(), 400);
    return () => clearTimeout(t);
  }, [name, note, startMinutes, duration, persist]);
  useEffect(() => () => void persist(), [persist]);

  const read = useCallback(async () => {
    const db = await getDatabase();
    const v = await loadSessionView(db, sessionId);
    if (!v) {
      setMissing(true);
      return;
    }
    date.current = v.session.date;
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
      if (list.length > 0) found.push({ exerciseId: slot.exercise.id, name: slot.exercise.name, type: slot.exercise.exercise_type, prs: list });
    }
    setPrs(found);
  }, [sessionId, endedAt]);

  const load = useCallback(async () => {
    await runAction('open this workout', read);
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  if (missing) {
    return (
      <View style={[styles.screen, styles.missing]}>
        <Text style={styles.muted}>This workout is no longer here. It may have been deleted.</Text>
        <Button label="Go back" variant="secondary" onPress={() => navigation.goBack()} />
      </View>
    );
  }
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

  /** Every editor goes through here, so nothing typed is left unsaved. */
  const edited =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      unsaved.current = true;
      set(value);
    };

  const done = () =>
    void single('done', async () => {
      if (!(await persist())) return;
      haptics.success();
      navigation.popToTop();
    });

  const openRoutine = () => {
    setRoutineName(name.trim() || defaultTitle);
    setRoutineError(null);
    setRoutineOpen(true);
  };

  const saveRoutine = () =>
    void single('routine', async () => {
      const trimmed = routineName.trim();
      if (trimmed.length === 0) {
        setRoutineError('Give the routine a name.');
        return;
      }
      await runAction('save this routine', async () => {
        const saved = await routineRepo.saveRoutineFromSession(await getDatabase(), sessionId, trimmed);
        if (!saved) {
          setRoutineError('This workout has no exercises to save.');
          return;
        }
        haptics.success();
        setRoutineOpen(false);
        setRoutineSaved(saved.name);
      });
    });

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <TextInput
            style={styles.title}
            value={name}
            onChangeText={edited(setName)}
            onEndEditing={() => void persist()}
            placeholder={defaultTitle}
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Workout title"
          />
          <Text style={styles.date}>{formatSessionDate(session.date)}</Text>
        </View>

        <Card>
          <View style={styles.statsRow}>
            <StatNumber label="Duration" value={duration === null ? '—' : formatDuration(duration)} size="md" style={styles.stat} />
            <StatNumber label="Volume" value={formatNumber(summary.totalVolume)} unit="kg" size="md" style={styles.stat} />
            <StatNumber label="Sets" value={summary.workingSetCount} size="md" style={styles.stat} />
          </View>
        </Card>

        <SectionHeader title="Personal records" style={styles.sectionTight} />
        {prs.length === 0 ? (
          <Text style={styles.muted}>No new records this time.</Text>
        ) : (
          prs.map((e) => (
            <Card key={e.exerciseId} style={styles.prCard}>
              <Text style={styles.prName}>{e.name}</Text>
              {e.prs.map((p) => (
                <Text key={p.kind} style={styles.prLine}>
                  {prLabel(p, e.type)}
                </Text>
              ))}
            </Card>
          ))
        )}

        <SectionHeader title="When" style={styles.sectionTight} />
        <Card>
          <WhenEditor
            today={today}
            startMinutes={startMinutes}
            onStartChange={(d) => edited(setStartMinutes)(shiftClock(fields.current.startMinutes, d))}
            durationMinutes={duration}
            onDurationChange={(d) => edited(setDuration)(shiftDuration(fields.current.duration, d))}
          />
        </Card>

        <TextInput
          style={styles.noteInput}
          value={note}
          onChangeText={edited(setNote)}
          onEndEditing={() => void persist()}
          accessibilityLabel="Workout note"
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
              <Button label="Save routine" size="sm" onPress={saveRoutine} />
            </View>
          </Card>
        ) : (
          <Button label="Save as routine" variant="secondary" fullWidth onPress={openRoutine} />
        )}

        <Button label="Done" fullWidth onPress={done} style={styles.done} />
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
  missing: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.gutter },
});
