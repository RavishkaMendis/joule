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
//   - Adjacent exercises can be a SUPERSET (schema v13 `superset_group`),
//     drawn as one rail with A1/A2 labels.
//   - Typed-but-unticked rows are written to `workout_session_draft` as you
//     type, so killing the app does not lose them. They are still drafts:
//     restoring them restores text boxes, never sets.
//
// There is no rest timer (removed at the owner's request — do not
// resurrect it as a default). Sessions that were started from a program
// before programs were removed render exactly like any other: they are just
// sets.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, radii, spacing, type } from '../lib/theme';
import { Button, Card, SectionHeader, StatNumber } from '../components/ui';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatNumber } from '../lib/format';
import * as haptics from '../lib/haptics';
import { getDatabase } from '../lib/db';
import { generateId } from '../lib/ids';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import * as workoutDraftRepo from '../db/repositories/workoutDraftRepo';
import * as workoutActions from '../lib/training/workoutActions';
import type { SessionView } from '../lib/training/workoutActions';
import { computeSessionSummary } from '../lib/training/volume';
import { buildRows, type DraftRow, type RowItem } from '../lib/training/sessionRows';
import { dropPlaceholder, parseEdit, resolveDraftNumbers } from '../lib/training/draftRows';
import { fieldsForKind, nextKind } from '../lib/training/setKind';
import { seedDraftsFromPrevious } from '../lib/training/previousSets';
import { detectSessionPRs } from '../lib/training/records';
import { durationMinutes, finishDecision, formatDuration, formatKg, prLabel } from '../lib/training/finishSummary';
import { defaultSessionTitle, formatSessionDate } from '../lib/training/sessionTitle';
import { canLinkWithNext, supersetLayout } from '../lib/training/supersets';
import { hasTypedText, parseDrafts, sanitizeDrafts, serializeDrafts, type DraftMap } from '../lib/training/draftPersistence';
import { storedDurationMinutes } from '../lib/training/sessionTime';
import { ExerciseBlock } from '../components/workout/ExerciseBlock';
import type { ExerciseCategory, ExerciseType } from '../db/types';
import type { Database } from '../db/database';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutSession'>;
type Route = RouteProp<RootStackParamList, 'WorkoutSession'>;

const TWELVE_HOURS = 12 * 60 * 60 * 1000;
const setIdFor = (draftKey: string) => `set-${draftKey}`;
const segmentIdFor = (draftKey: string) => `segment-${draftKey}`;
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 350));

export function WorkoutSessionScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { sessionId } = route.params;

  /** undefined = still loading, null = this workout no longer exists. */
  const [view, setView] = useState<SessionView | null | undefined>(undefined);
  const single = useSingleFlight();
  const [drafts, setDrafts] = useState<DraftMap>({});
  const [nameDraft, setNameDraft] = useState('');
  const [banner, setBanner] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Exercises whose placeholder rows have already been created in this screen's lifetime. */
  const seeded = useRef<Set<string>>(new Set());
  /** False until the saved drafts have been read, and again once the workout is finished or deleted — nothing may be written then. */
  const draftsReady = useRef(false);
  const latestDrafts = useRef<DraftMap>({});

  /** The title as typed, until it has been saved. */
  const pendingName = useRef<string | null>(null);

  const read = useCallback(async () => {
    const db = await getDatabase();
    const next = await workoutActions.loadSessionView(db, sessionId);
    if (!next) {
      setView(null);
      return;
    }
    setView(next);
    // Not while there is unsaved typing: the summary screen may have renamed it.
    if (pendingName.current === null) setNameDraft(next.session.name ?? '');

    // First load only: bring back rows typed before the app was killed.
    let restored: DraftMap = {};
    if (!draftsReady.current) {
      const setIds = new Map(next.slots.map((sl) => [sl.exercise.id, new Set(sl.sets.map((x) => x.row.id))]));
      restored = sanitizeDrafts(parseDrafts(await workoutDraftRepo.getDraftPayload(db, sessionId)), setIds);
      // A row ticked just before the app was killed is already a set: don't show it twice.
      for (const slot of next.slots) {
        const rows = restored[slot.exercise.id];
        if (!rows) continue;
        const ids = new Set(slot.sets.flatMap((x) => [x.row.id, ...x.segments.map((g) => g.id)]));
        restored[slot.exercise.id] = rows.filter((r) => !ids.has(setIdFor(r.key)) && !ids.has(segmentIdFor(r.key)));
      }
    }

    setDrafts((current) => {
      const copy = { ...restored, ...current };
      for (const id of Object.keys(restored)) seeded.current.add(id);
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
    draftsReady.current = true;
  }, [sessionId]);

  const load = useCallback(async () => {
    await runAction('open this workout', read);
  }, [read]);

  const persistName = useCallback(async () => {
    const value = pendingName.current;
    if (value === null) return;
    pendingName.current = null;
    await runAction('save the title', async () => {
      const db = await getDatabase();
      if (await workoutRepo.getSession(db, sessionId)) {
        await workoutRepo.updateSession(db, sessionId, { name: value.trim().length > 0 ? value.trim() : null });
      }
    });
  }, [sessionId]);
  // Leaving with the keyboard open may never fire "end editing".
  useEffect(() => () => void persistName(), [persistName]);

  const persistDrafts = useCallback(
    async (map: DraftMap) => {
      try {
        const db = await getDatabase();
        await workoutDraftRepo.saveDraftPayload(db, sessionId, serializeDrafts(map));
      } catch {
        // A draft that could not be saved is not worth interrupting a set for.
      }
    },
    [sessionId]
  );

  // Save as you type (debounced), and once more on the way out.
  useEffect(() => {
    latestDrafts.current = drafts;
    if (!draftsReady.current) return;
    const t = setTimeout(() => void persistDrafts(drafts), 400);
    return () => clearTimeout(t);
  }, [drafts, persistDrafts]);
  useEffect(
    () => () => {
      if (draftsReady.current) void persistDrafts(latestDrafts.current);
    },
    [persistDrafts]
  );

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  if (view === undefined) return <View style={styles.screen} />;
  if (view === null) {
    return (
      <View style={[styles.screen, styles.missing]}>
        <Text style={styles.missingText}>This workout is no longer here. It may have been deleted.</Text>
        <Button label="Go back" variant="secondary" onPress={() => navigation.goBack()} />
      </View>
    );
  }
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
    return buildRows(slot.sets, slot.previous, drafts[exerciseId] ?? [], slot.exercise.exercise_type);
  };

  const handleToggle = (exerciseId: string, row: RowItem) => {
    if (row.type === 'addDrop' || row.completed || !row.draftKey) return;
    const draftKey = row.draftKey;
    // One tick per row at a time: a second tap must not log the set again.
    void single(`tick:${draftKey}`, () =>
      runAction('save that set', async () => {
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
          await workoutActions.logSegment(db, row.parentSetId, nums.weightKg, nums.reps, segmentIdFor(draftKey));
        } else {
          const f = fieldsForKind(row.kind);
          warmup = f.is_warmup === 1;
          await workoutActions.logSet(db, {
            id: setIdFor(draftKey),
            sessionId,
            exerciseId,
            weightKg: nums.weightKg,
            reps: nums.reps,
            isWarmup: warmup,
            setType: f.set_type,
          });
        }
        removeDraft(exerciseId, draftKey);
        haptics.tap();
        if (!warmup) {
          const after = detectSessionPRs(await workoutSessionRepo.getExercisePerformances(db, exerciseId), sessionId);
          const fresh = after.filter((p) => !before.some((b) => b.kind === p.kind && b.value === p.value));
          if (fresh.length > 0) {
            haptics.success();
            const exercise = slots.find((s) => s.exercise.id === exerciseId)?.exercise;
            setBanner(`New record on ${exercise?.name ?? ''} · ${prLabel(fresh[0], exercise?.exercise_type)}`);
          }
        }
        await load();
      })
    );
  };

  /** Run one change to the workout; taps that arrive while it runs are ignored. */
  const change = (key: string, what: string, action: (db: Database) => Promise<unknown>) =>
    void single(key, () =>
      runAction(what, async () => {
        await action(await getDatabase());
        await load();
      })
    );

  const handleKind = (exerciseId: string, row: Extract<RowItem, { type: 'set' }>) => {
    const next = nextKind(row.kind);
    haptics.selection();
    const setId = row.setId;
    if (row.completed && setId) {
      setBanner(null);
      change(`kind:${setId}`, 'change the set type', (db) => workoutActions.changeSetKind(db, setId, next));
    } else if (row.draftKey) {
      patchDraft(exerciseId, row.draftKey, { kind: next });
    }
  };

  const handlePrevious = (exerciseId: string, row: RowItem) => {
    if (row.type !== 'set' || !row.previous) return;
    const previous = row.previous;
    const setId = row.setId;
    if (row.draftKey) {
      patchDraft(exerciseId, row.draftKey, { kgText: formatKg(previous.weightKg), repsText: String(previous.reps) });
    } else if (setId) {
      // This overwrites a set that was really done, so it can be undone.
      change(`previous:${setId}`, 'change that set', async (db) => {
        const old = await workoutRepo.getSet(db, setId);
        if (!old || (old.weight_kg === previous.weightKg && old.reps === previous.reps)) return;
        await workoutRepo.updateSet(db, setId, { weight_kg: previous.weightKg, reps: previous.reps });
        showToast('Set changed to last time’s numbers', {
          actionLabel: 'Undo',
          onAction: () => change(`undo:${setId}`, 'undo that', (d) => workoutRepo.updateSet(d, setId, { weight_kg: old.weight_kg, reps: old.reps })),
        });
      });
    }
  };

  const handleChange = (exerciseId: string, row: RowItem, kg: string, reps: string) => {
    if (row.type !== 'addDrop' && row.draftKey) patchDraft(exerciseId, row.draftKey, { kgText: kg, repsText: reps });
  };

  const handleCommit = (exerciseType: ExerciseType, row: RowItem, kg: string, reps: string) => {
    if (row.type === 'addDrop' || !row.completed) return;
    const edit = parseEdit(kg, reps, exerciseType);
    if (!edit) return;
    setBanner(null);
    void runAction('save that change', async () => {
      const db = await getDatabase();
      const patch = { weight_kg: edit.weightKg, reps: edit.reps };
      // The row may have just been deleted (the field flushes as it goes).
      if (row.type === 'set' && row.setId && (await workoutRepo.getSet(db, row.setId))) {
        await workoutRepo.updateSet(db, row.setId, patch);
      }
      if (row.type === 'segment' && row.segmentId) {
        const segments = await workoutRepo.getSegmentsForSet(db, row.parentSetId);
        if (segments.some((x) => x.id === row.segmentId)) await workoutRepo.updateSetSegment(db, row.segmentId, patch);
      }
      await load();
    });
  };

  const handleDelete = (exerciseId: string, row: RowItem) => {
    if (row.type === 'addDrop') return;
    if (row.draftKey) {
      removeDraft(exerciseId, row.draftKey);
      return;
    }
    setBanner(null);
    change(`delete:${row.key}`, 'delete that set', async (db) => {
      const undo =
        row.type === 'set'
          ? await workoutActions.removeSetWithUndo(db, row.setId!)
          : await workoutActions.removeSegmentWithUndo(db, row.parentSetId, row.segmentId!);
      showToast('Set deleted', { actionLabel: 'Undo', onAction: () => change(`undo:${row.key}`, 'bring that set back', () => undo()) });
    });
  };

  const addRow = (exerciseId: string) => {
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

  // Adding is instant, so the guard holds briefly to swallow a double tap.
  const handleAddSet = (exerciseId: string) =>
    void single(`add:${exerciseId}`, async () => {
      addRow(exerciseId);
      await pause();
    });

  const handleAddDrop = (exerciseId: string, item: Extract<RowItem, { type: 'addDrop' }>) =>
    void single(`drop:${item.setId}`, async () => {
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
      await pause();
    });

  const handleMove = (exerciseId: string, direction: -1 | 1) =>
    change('slots', 'move that exercise', (db) => workoutSessionRepo.moveSlot(db, sessionId, exerciseId, direction));

  const handleLink = (exerciseId: string) => {
    haptics.selection();
    change('slots', 'make that superset', (db) => workoutSessionRepo.linkWithNext(db, sessionId, exerciseId));
  };

  const handleUnlink = (exerciseId: string) =>
    change('slots', 'change that superset', (db) => workoutSessionRepo.unlinkSuperset(db, sessionId, exerciseId));

  const handleRemove = (exerciseId: string, name: string, setCount: number) => {
    const doRemove = () =>
      change('slots', 'remove that exercise', async (db) => {
        await workoutSessionRepo.removeSlot(db, sessionId, exerciseId);
        seeded.current.delete(exerciseId);
        setBanner(null);
        setDrafts((d) => {
          const copy = { ...d };
          delete copy[exerciseId];
          return copy;
        });
      });
    if (setCount === 0) {
      doRemove();
      return;
    }
    Alert.alert(`Remove ${name}?`, `This deletes its ${setCount} logged ${setCount === 1 ? 'set' : 'sets'} from this workout.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', onPress: doRemove },
    ]);
  };

  const completedSetCount = slots.reduce((n, s) => n + s.sets.length, 0);

  const discard = () =>
    void single('delete', () =>
      runAction('delete this workout', async () => {
        draftsReady.current = false;
        pendingName.current = null;
        const db = await getDatabase();
        await workoutRepo.deleteSession(db, sessionId);
        navigation.goBack();
      })
    );

  const finish = () =>
    void single('finish', () =>
      runAction('finish this workout', async () => {
        Keyboard.dismiss();
        await persistName();
        const db = await getDatabase();
        // Written now, not on the summary's Done, so leaving the summary still counts as finished.
        await workoutActions.finishSession(db, sessionId);
        // Finishing ends the drafts: stop saving and clear what was stored.
        draftsReady.current = false;
        await workoutDraftRepo.clearDraftPayload(db, sessionId);
        setDrafts({});
        navigation.navigate('WorkoutSummary', { sessionId });
      })
    );

  const handleFinish = () => {
    if (finishDecision(completedSetCount) === 'discard') {
      Alert.alert('Nothing logged yet', 'A workout with no completed sets isn’t saved. Keep logging, or discard it.', [
        { text: 'Keep logging', style: 'cancel' },
        { text: 'Discard workout', onPress: discard },
      ]);
      return;
    }
    if (hasTypedText(drafts)) {
      Alert.alert('Some sets aren’t ticked', 'Rows you typed in but didn’t tick are not saved.', [
        { text: 'Keep logging', style: 'cancel' },
        { text: 'Finish anyway', onPress: finish },
      ]);
    } else {
      finish();
    }
  };

  const handleDeleteSession = () => {
    Alert.alert('Delete workout?', 'This deletes the whole workout and every set logged in it. You can’t undo this.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', onPress: discard },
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
  // By the clock, not the date: a workout that runs past midnight is still running.
  const live = session.ended_at === null && now - session.started_at >= 0 && now - session.started_at < TWELVE_HOURS;
  const storedMinutes = storedDurationMinutes(session.started_at, session.ended_at);
  const setsByCategory: Partial<Record<ExerciseCategory, number>> = {};
  for (const s of slots) {
    const cat = s.exercise.category;
    const n = s.sets.filter((x) => x.row.is_warmup !== 1).length;
    if (cat && n > 0) setsByCategory[cat] = (setsByCategory[cat] ?? 0) + n;
  }
  const defaultTitle = defaultSessionTitle(setsByCategory, session.started_at);

  const groups = slots.map((s) => s.group);
  const layout = supersetLayout(groups);

  const renderBlock = (slot: (typeof slots)[number], i: number) => {
    const id = slot.exercise.id;
    return (
      <ExerciseBlock
        key={id}
        name={slot.exercise.name}
        meta={[slot.exercise.category, ...(slot.exercise.secondary_muscles ? [`+ ${slot.exercise.secondary_muscles.split(',').join(', ')}`] : []), slot.exercise.equipment]
          .filter(Boolean)
          .join(' · ')}
        exerciseType={slot.exercise.exercise_type}
        note={slot.note}
        rows={rowsFor(id)}
        supersetLabel={layout[i].label}
        canMoveUp={i > 0}
        canMoveDown={i < slots.length - 1}
        canLinkNext={canLinkWithNext(groups, i)}
        onOpenHistory={() => navigation.navigate('WorkoutExerciseHistory', { exerciseId: id, exerciseName: slot.exercise.name })}
        onKindPress={(row) => handleKind(id, row)}
        onPreviousPress={(row) => handlePrevious(id, row)}
        onChange={(row, kg, reps) => handleChange(id, row, kg, reps)}
        onCommit={(row, kg, reps) => handleCommit(slot.exercise.exercise_type, row, kg, reps)}
        onToggle={(row) => handleToggle(id, row)}
        onDelete={(row) => handleDelete(id, row)}
        onAddSet={() => handleAddSet(id)}
        onAddDrop={(item) => handleAddDrop(id, item)}
        onMove={(d) => handleMove(id, d)}
        onLinkNext={() => handleLink(id)}
        onUnlink={() => handleUnlink(id)}
        onRemove={() => handleRemove(id, slot.exercise.name, slot.sets.length)}
        onNoteCommit={(note) => {
          void runAction('save that note', async () => {
            const db = await getDatabase();
            // Not if the exercise (or the whole workout) has just been removed.
            const stillThere = (await workoutSessionRepo.listSlots(db, sessionId)).some((x) => x.exercise_id === id);
            if (stillThere) await workoutSessionRepo.setSlotNote(db, sessionId, id, note);
          });
        }}
      />
    );
  };

  // Adjacent slots of one superset share a rail; everything else stands alone.
  const body: ReactNode[] = [];
  for (let i = 0; i < slots.length; i++) {
    if (layout[i].role === 'first') {
      const run: number[] = [i];
      while (i + 1 < slots.length && layout[i + 1].role !== 'first' && layout[i + 1].role !== 'none') run.push(++i);
      body.push(
        <View key={`group:${run[0]}`} style={styles.supersetRail} accessibilityLabel={`Superset ${layout[run[0]].letter}`}>
          <Text style={styles.supersetLabel}>Superset {layout[run[0]].letter}</Text>
          {run.map((k) => renderBlock(slots[k], k))}
        </View>
      );
    } else {
      body.push(renderBlock(slots[i], i));
    }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <TextInput
            style={styles.nameInput}
            value={nameDraft}
            onChangeText={(t) => {
              pendingName.current = t;
              setNameDraft(t);
            }}
            onEndEditing={() => void persistName()}
            placeholder={defaultTitle}
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Workout title"
          />
          <Text style={styles.dateLabel}>{formatSessionDate(session.date)}</Text>
        </View>

        <Card style={styles.statsCard}>
          <View style={styles.statsRow}>
            {storedMinutes !== null ? (
              <StatNumber label="Duration" value={formatDuration(storedMinutes)} size="md" style={styles.stat} />
            ) : live ? (
              <StatNumber label="Elapsed" value={formatDuration(durationMinutes(session.started_at, now))} size="md" style={styles.stat} />
            ) : null}
            <StatNumber label="Sets" value={summary.workingSetCount} size="md" style={styles.stat} />
            <StatNumber label="Volume" value={formatNumber(summary.totalVolume)} unit="kg" size="md" style={styles.stat} />
          </View>
        </Card>

        {banner && (
          <Pressable onPress={() => setBanner(null)} accessibilityRole="button" accessibilityHint="Dismiss">
            <Card style={styles.banner}>
              <Text style={styles.bannerText}>{banner}</Text>
            </Card>
          </Pressable>
        )}
        {notice && <Text style={styles.notice}>{notice}</Text>}

        {slots.length > 0 ? (
          <SectionHeader title="Exercises" info="setTypes" style={styles.exercisesHeader} />
        ) : (
          <Text style={styles.notice}>Add an exercise to start logging.</Text>
        )}
        {body}

        <Button label="Add exercise" variant="secondary" fullWidth onPress={() => navigation.navigate('WorkoutExercisePicker', { sessionId })} />
        <Button label="Finish workout" fullWidth onPress={handleFinish} style={styles.finish} />
        <Button label="Delete workout" variant="ghost" size="sm" fullWidth onPress={handleDeleteSession} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: spacing.gutter, gap: spacing.md, paddingBottom: spacing.xxl },
  head: { gap: spacing.xs },
  nameInput: { ...type.title, color: colors.text, paddingVertical: spacing.xs, paddingHorizontal: 0 },
  dateLabel: { ...type.bodySm, color: colors.textSecondary },
  statsCard: { paddingVertical: spacing.cozy },
  statsRow: { flexDirection: 'row', gap: spacing.md },
  stat: { flex: 1 },
  banner: { backgroundColor: colors.accentSubtle, borderColor: colors.accent },
  bannerText: { ...type.bodyStrong, color: colors.accent },
  notice: { ...type.caption, color: colors.textSecondary },
  supersetRail: {
    gap: spacing.sm,
    borderLeftWidth: 3,
    borderLeftColor: colors.accent,
    paddingLeft: spacing.sm,
    borderRadius: radii.sm,
  },
  supersetLabel: { ...type.sectionLabel, color: colors.accent },
  finish: { marginTop: spacing.sm },
  exercisesHeader: { paddingTop: 0, paddingBottom: 0, paddingHorizontal: 0 },
  missing: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.gutter },
  missingText: { ...type.body, color: colors.textSecondary, textAlign: 'center' },
});
