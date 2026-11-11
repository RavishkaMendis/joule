// ═══════════════════════════════════════════════════════════════════════
// WorkoutSessionScreen — the active/edit logging screen. One screen serves
// "logging live at the gym" and "fixing a session from three weeks ago"
// (everything editable forever); there is no separate read-only view.
//
// One card per exercise, each a table:  SET · PREVIOUS · kg · REPS · ✓
//
// WHERE THE ROWS COME FROM
//   - Ticked rows are real `workout_set` rows (drop segments are
//     `workout_set_segment` rows). Only ticking writes anything.
//   - Unticked rows are DRAFTS, held in this screen's state with greyed
//     placeholders from last time. A repeated workout therefore arrives as
//     placeholders, never as completed sets, and a number nobody confirmed
//     can never reach the log, a volume total or a PR.
//   - Exercises are `workout_session_exercise` slots (schema v12), so an
//     exercise exists in the session before its first set, can be reordered,
//     and carries a note.
//
// There is no rest timer (removed at the owner's request — do not
// resurrect it as a default). Sessions that were started from a program
// before programs were removed render exactly like any other: they are just
// sets.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { getDatabase } from '../lib/db';
import { generateId } from '../lib/ids';
import { todayLocalISO } from '../lib/localDate';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import * as workoutActions from '../lib/training/workoutActions';
import type { SessionView } from '../lib/training/workoutActions';
import { computeSessionSummary } from '../lib/training/volume';
import { buildRows, type DraftRow, type RowItem } from '../lib/training/sessionRows';
import { dropPlaceholder, parseNum, resolveDraftNumbers } from '../lib/training/draftRows';
import { fieldsForKind, nextKind } from '../lib/training/setKind';
import { seedDraftsFromPrevious } from '../lib/training/previousSets';
import { detectSessionPRs } from '../lib/training/records';
import { durationMinutes, finishDecision, formatDuration, formatKg, prLabel } from '../lib/training/finishSummary';
import { defaultSessionTitle, formatSessionDate } from '../lib/training/sessionTitle';
import { ExerciseBlock } from '../components/workout/ExerciseBlock';
import type { ExerciseCategory } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutSession'>;
type Route = RouteProp<RootStackParamList, 'WorkoutSession'>;

const TWELVE_HOURS = 12 * 60 * 60 * 1000;

export function WorkoutSessionScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { sessionId } = route.params;

  const [view, setView] = useState<SessionView | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftRow[]>>({});
  const [nameDraft, setNameDraft] = useState('');
  const [banner, setBanner] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Exercises whose placeholder rows have already been created in this screen's lifetime. */
  const seeded = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    const db = await getDatabase();
    const next = await workoutActions.loadSessionView(db, sessionId);
    if (!next) return;
    setView(next);
    setNameDraft((prev) => (prev === '' ? next.session.name ?? '' : prev));

    setDrafts((current) => {
      const copy = { ...current };
      for (const slot of next.slots) {
        const id = slot.exercise.id;
        if (seeded.current.has(id)) continue;
        seeded.current.add(id);
        // An exercise that already has sets (reopened or edited session)
        // gets no placeholders; an empty one starts from last time.
        if (slot.sets.length > 0) continue;
        copy[id] = seedDraftsFromPrevious(slot.previous).map((s) => ({
          key: generateId('draft'),
          kind: s.kind,
          kgText: '',
          repsText: '',
          placeholderKg: s.placeholderKg,
          placeholderReps: s.placeholderReps,
        }));
      }
      return copy;
    });
  }, [sessionId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  if (!view) return <View style={styles.screen} />;
  const { session, slots } = view;

  // ─── helpers ───
  const patchDraft = (exerciseId: string, key: string, patch: Partial<DraftRow>) =>
    setDrafts((d) => ({ ...d, [exerciseId]: (d[exerciseId] ?? []).map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  const removeDraft = (exerciseId: string, key: string) =>
    setDrafts((d) => ({ ...d, [exerciseId]: (d[exerciseId] ?? []).filter((r) => r.key !== key) }));
  const addDraft = (exerciseId: string, draft: DraftRow) =>
    setDrafts((d) => ({ ...d, [exerciseId]: [...(d[exerciseId] ?? []), draft] }));

  const rowsFor = (exerciseId: string): RowItem[] => {
    const slot = slots.find((s) => s.exercise.id === exerciseId)!;
    return buildRows(slot.sets, slot.previous, drafts[exerciseId] ?? []);
  };

  const handleToggle = async (exerciseId: string, row: RowItem) => {
    if (row.type === 'addDrop' || row.completed) return;
    const nums = resolveDraftNumbers({
      kgText: row.kg,
      repsText: row.reps,
      placeholderKg: row.placeholderKg,
      placeholderReps: row.placeholderReps,
    });
    if (!nums) {
      setNotice('Enter the reps to complete this set.');
      return;
    }
    setNotice(null);
    const db = await getDatabase();
    const before = detectSessionPRs(await workoutSessionRepo.getExercisePerformances(db, exerciseId), sessionId);
    let warmup = false;
    if (row.type === 'segment') {
      await workoutActions.logSegment(db, row.parentSetId, nums.weightKg, nums.reps);
    } else {
      const f = fieldsForKind(row.kind);
      warmup = f.is_warmup === 1;
      await workoutActions.logSet(db, {
        sessionId,
        exerciseId,
        weightKg: nums.weightKg,
        reps: nums.reps,
        isWarmup: warmup,
        setType: f.set_type,
      });
    }
    removeDraft(exerciseId, row.draftKey!);
    haptics.tap();
    if (!warmup) {
      const after = detectSessionPRs(await workoutSessionRepo.getExercisePerformances(db, exerciseId), sessionId);
      const fresh = after.filter((p) => !before.some((b) => b.kind === p.kind && b.value === p.value));
      if (fresh.length > 0) {
        haptics.success();
        const name = slots.find((s) => s.exercise.id === exerciseId)?.exercise.name ?? '';
        setBanner(`New PR on ${name} · ${prLabel(fresh[0])}`);
      }
    }
    await load();
  };

  const handleKind = async (exerciseId: string, row: Extract<RowItem, { type: 'set' }>) => {
    const next = nextKind(row.kind);
    haptics.selection();
    if (row.completed && row.setId) {
      const db = await getDatabase();
      await workoutActions.changeSetKind(db, row.setId, next);
      await load();
    } else if (row.draftKey) {
      patchDraft(exerciseId, row.draftKey, { kind: next });
    }
  };

  const handlePrevious = async (exerciseId: string, row: RowItem) => {
    if (row.type !== 'set' || !row.previous) return;
    const kg = formatKg(row.previous.weightKg);
    const reps = String(row.previous.reps);
    if (row.draftKey) {
      patchDraft(exerciseId, row.draftKey, { kgText: kg, repsText: reps });
    } else if (row.setId) {
      const db = await getDatabase();
      await workoutRepo.updateSet(db, row.setId, { weight_kg: row.previous.weightKg, reps: row.previous.reps });
      await load();
    }
  };

  const handleChange = (exerciseId: string, row: RowItem, kg: string, reps: string) => {
    if (row.type !== 'addDrop' && row.draftKey) patchDraft(exerciseId, row.draftKey, { kgText: kg, repsText: reps });
  };

  const handleCommit = async (row: RowItem, kg: string, reps: string) => {
    if (row.type === 'addDrop' || !row.completed) return;
    const w = parseNum(kg);
    const r = parseNum(reps);
    const db = await getDatabase();
    if (w !== null && w >= 0 && r !== null && Number.isInteger(r) && r > 0) {
      if (row.type === 'set' && row.setId) await workoutRepo.updateSet(db, row.setId, { weight_kg: w, reps: r });
      if (row.type === 'segment' && row.segmentId) await workoutRepo.updateSetSegment(db, row.segmentId, { weight_kg: w, reps: r });
    }
    // Invalid text reverts to the stored numbers via the reload.
    await load();
  };

  const handleDelete = async (exerciseId: string, row: RowItem) => {
    if (row.type === 'addDrop') return;
    if (row.draftKey) {
      removeDraft(exerciseId, row.draftKey);
      return;
    }
    const db = await getDatabase();
    if (row.type === 'segment' && row.segmentId) await workoutRepo.deleteSetSegment(db, row.segmentId);
    if (row.type === 'set' && row.setId) await workoutRepo.deleteSet(db, row.setId);
    await load();
  };

  const handleAddSet = (exerciseId: string) => {
    const rows = rowsFor(exerciseId).filter((r): r is Extract<RowItem, { type: 'set' }> => r.type === 'set');
    const last = rows[rows.length - 1];
    // Copy the row above: its typed value, else (draft) its placeholder.
    const kg = last ? (last.completed ? last.kg : last.kg || (last.placeholderKg === null ? '' : formatKg(last.placeholderKg))) : '';
    const reps = last ? (last.completed ? last.reps : last.reps || (last.placeholderReps === null ? '' : String(last.placeholderReps))) : '';
    addDraft(exerciseId, {
      key: generateId('draft'),
      kind: 'normal',
      kgText: kg,
      repsText: reps,
      placeholderKg: null,
      placeholderReps: null,
    });
  };

  const handleAddDrop = (exerciseId: string, item: Extract<RowItem, { type: 'addDrop' }>) => {
    const ph = dropPlaceholder(item.weightAboveKg, item.previousSegment);
    addDraft(exerciseId, {
      key: generateId('draft'),
      kind: 'drop',
      kgText: '',
      repsText: '',
      placeholderKg: ph.kg,
      placeholderReps: ph.reps,
      parentSetId: item.setId,
    });
  };

  const handleMove = async (exerciseId: string, direction: -1 | 1) => {
    const db = await getDatabase();
    await workoutSessionRepo.moveSlot(db, sessionId, exerciseId, direction);
    await load();
  };

  const handleRemove = (exerciseId: string, name: string, setCount: number) => {
    const doRemove = async () => {
      const db = await getDatabase();
      await workoutSessionRepo.removeSlot(db, sessionId, exerciseId);
      seeded.current.delete(exerciseId);
      setDrafts((d) => {
        const copy = { ...d };
        delete copy[exerciseId];
        return copy;
      });
      await load();
    };
    if (setCount === 0) {
      void doRemove();
      return;
    }
    Alert.alert(`Remove ${name}?`, `This removes its ${setCount} logged ${setCount === 1 ? 'set' : 'sets'} from this workout.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void doRemove() },
    ]);
  };

  const commitName = async () => {
    const db = await getDatabase();
    await workoutRepo.updateSession(db, sessionId, { name: nameDraft.trim().length > 0 ? nameDraft.trim() : null });
  };

  const completedSetCount = slots.reduce((n, s) => n + s.sets.length, 0);

  const discard = async () => {
    const db = await getDatabase();
    await workoutRepo.deleteSession(db, sessionId);
    navigation.goBack();
  };

  const handleFinish = () => {
    if (finishDecision(completedSetCount) === 'discard') {
      Alert.alert('Nothing logged yet', 'A workout with no completed sets is not saved. Keep logging, or discard it.', [
        { text: 'Keep logging', style: 'cancel' },
        { text: 'Discard workout', style: 'destructive', onPress: () => void discard() },
      ]);
      return;
    }
    const typedUnticked = Object.values(drafts)
      .flat()
      .some((d) => d.kgText.trim().length > 0 || d.repsText.trim().length > 0);
    const go = () => navigation.navigate('WorkoutSummary', { sessionId, endedAt: Date.now() });
    if (typedUnticked) {
      Alert.alert('Some sets are not ticked', 'Rows you typed in but did not tick are not saved.', [
        { text: 'Keep logging', style: 'cancel' },
        { text: 'Finish anyway', onPress: go },
      ]);
    } else {
      go();
    }
  };

  const handleDeleteSession = () => {
    Alert.alert('Delete workout?', 'This removes the whole workout and every set logged in it. This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void discard() },
    ]);
  };

  // ─── header numbers ───
  const allSets = slots.flatMap((s) =>
    s.sets.map((x) => ({
      exercise_id: s.exercise.id,
      weight_kg: x.row.weight_kg,
      reps: x.row.reps,
      is_warmup: x.row.is_warmup,
      segments: x.segments.map((g) => ({ weight_kg: g.weight_kg, reps: g.reps })),
    }))
  );
  const summary = computeSessionSummary(allSets);
  const live = session.date === todayLocalISO() && now - session.started_at < TWELVE_HOURS;
  const setsByCategory: Partial<Record<ExerciseCategory, number>> = {};
  for (const s of slots) {
    const cat = s.exercise.category;
    const n = s.sets.filter((x) => x.row.is_warmup !== 1).length;
    if (cat && n > 0) setsByCategory[cat] = (setsByCategory[cat] ?? 0) + n;
  }
  const defaultTitle = defaultSessionTitle(setsByCategory, session.started_at);

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <TextInput
          style={styles.nameInput}
          value={nameDraft}
          onChangeText={setNameDraft}
          onEndEditing={() => void commitName()}
          placeholder={defaultTitle}
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel="Workout title"
        />
        <Text style={styles.dateLabel}>{formatSessionDate(session.date)}</Text>

        <View style={styles.statsRow}>
          <Stat label={live ? 'Elapsed' : 'Duration'} value={formatDuration(live ? durationMinutes(session.started_at, now) : 0)} hide={!live} />
          <Stat label="Sets" value={String(summary.workingSetCount)} />
          <Stat label="Volume" value={`${Math.round(summary.totalVolume).toLocaleString()} kg`} />
        </View>

        {banner && (
          <Pressable onPress={() => setBanner(null)} style={styles.banner} accessibilityRole="button">
            <Text style={styles.bannerText}>{banner}</Text>
          </Pressable>
        )}
        {notice && <Text style={styles.notice}>{notice}</Text>}

        {slots.map((slot, i) => {
          const id = slot.exercise.id;
          return (
            <ExerciseBlock
              key={id}
              name={slot.exercise.name}
              meta={[slot.exercise.category, slot.exercise.equipment].filter(Boolean).join(' · ')}
              note={slot.note}
              rows={rowsFor(id)}
              canMoveUp={i > 0}
              canMoveDown={i < slots.length - 1}
              onOpenHistory={() => navigation.navigate('WorkoutExerciseHistory', { exerciseId: id, exerciseName: slot.exercise.name })}
              onKindPress={(row) => void handleKind(id, row)}
              onPreviousPress={(row) => void handlePrevious(id, row)}
              onChange={(row, kg, reps) => handleChange(id, row, kg, reps)}
              onCommit={(row, kg, reps) => void handleCommit(row, kg, reps)}
              onToggle={(row) => void handleToggle(id, row)}
              onDelete={(row) => void handleDelete(id, row)}
              onAddSet={() => handleAddSet(id)}
              onAddDrop={(item) => handleAddDrop(id, item)}
              onMove={(d) => void handleMove(id, d)}
              onRemove={() => handleRemove(id, slot.exercise.name, slot.sets.length)}
              onNoteCommit={(note) => {
                void (async () => {
                  const db = await getDatabase();
                  await workoutSessionRepo.setSlotNote(db, sessionId, id, note);
                })();
              }}
            />
          );
        })}

        <Pressable onPress={() => navigation.navigate('WorkoutExercisePicker', { sessionId })} style={styles.addExercise} accessibilityRole="button">
          <Text style={styles.addExerciseText}>+ Add exercise</Text>
        </Pressable>

        <Pressable onPress={handleFinish} style={styles.finish} accessibilityRole="button">
          <Text style={styles.finishText}>Finish workout</Text>
        </Pressable>

        <Pressable onPress={handleDeleteSession} style={styles.deleteSession} accessibilityRole="button">
          <Text style={styles.deleteSessionText}>Delete workout</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Stat({ label, value, hide }: { label: string; value: string; hide?: boolean }) {
  if (hide) return null;
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xxl },
  nameInput: { ...type.h1, color: colors.text, paddingVertical: spacing.xs },
  dateLabel: { ...type.caption, color: colors.textSecondary },
  statsRow: { flexDirection: 'row', gap: spacing.lg },
  stat: { gap: 2 },
  statLabel: { ...type.sectionLabel, color: colors.textSecondary },
  statValue: { ...type.bodyStrong, ...numeric, color: colors.text },
  banner: { backgroundColor: colors.surfaceAlt, borderRadius: radii.md, padding: spacing.md, borderWidth: 1, borderColor: colors.accent },
  bannerText: { ...type.bodyStrong, color: colors.accent },
  notice: { ...type.caption, color: colors.textSecondary },
  addExercise: {
    minHeight: minTouchTarget + 4,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addExerciseText: { ...type.bodyStrong, color: colors.accent },
  finish: {
    minHeight: minTouchTarget + 8,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  finishText: { ...type.bodyStrong, color: colors.background },
  deleteSession: { alignItems: 'center', paddingVertical: spacing.md },
  deleteSessionText: { ...type.caption, color: colors.textSecondary },
});
