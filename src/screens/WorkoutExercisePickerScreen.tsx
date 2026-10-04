// ═══════════════════════════════════════════════════════════════════════
// WorkoutExercisePickerScreen — search/select from the exercise library,
// or add a custom one when the search comes up empty. Hands its selection
// back to WorkoutSessionScreen via route params rather than a prop
// callback (see navigation.ts's WorkoutSession.addExerciseId doc).
//
// ── EDITING AND DELETING A CUSTOM EXERCISE (2026-09-26) ────────────────
//
// This screen is where a custom exercise is born, so it is where it is
// managed — the alternative was a separate settings screen nobody would
// find, which is the exact failure being fixed elsewhere in this pass
// (Programs was fully built and four taps deep, so the owner concluded it
// did not exist).
//
// ⚠️ An inline editor, not `Alert.prompt`. `Alert.prompt` is iOS-only and
// this app ships Android first, so a rename built on it would be a dead
// button on the owner's own phone.
//
// The "Edit" affordance appears ONLY on rows with `is_custom = 1`. A seeded
// exercise is shared reference data — it has no editor to offer, and the
// repo would refuse the write anyway (see workoutExerciseRepo's
// `AND is_custom = 1`). Hiding the control and refusing the write are the
// same rule stated twice, which is the intent: neither is load-bearing on
// the other.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as workoutExerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutRepo from '../db/repositories/workoutRepo';
import { addCustomExercise } from '../lib/training/workoutActions';
import type { ExerciseRow } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutExercisePicker'>;
type Route = RouteProp<RootStackParamList, 'WorkoutExercisePicker'>;

export function WorkoutExercisePickerScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { sessionId } = route.params;

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ExerciseRow[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    (async () => {
      const db = await getDatabase();
      setRecentIds(await workoutRepo.getRecentlyUsedExerciseIds(db, 6));
    })();
  }, []);

  const search = useCallback(async (text: string) => {
    const db = await getDatabase();
    setResults(await workoutExerciseRepo.searchExercises(db, text));
  }, []);

  useEffect(() => {
    void search(query);
  }, [query, search]);

  const selectExercise = (exerciseId: string) => {
    navigation.navigate('WorkoutSession', { sessionId, addExerciseId: exerciseId });
  };

  const handleAddCustom = async () => {
    const name = query.trim();
    if (name.length === 0) return;
    setAdding(true);
    try {
      const db = await getDatabase();
      const exercise = await addCustomExercise(db, name);
      selectExercise(exercise.id);
    } finally {
      setAdding(false);
    }
  };

  // ─── Custom-exercise management ───
  /** The row currently open for renaming, or null. One at a time, so there is never a question of which draft a save applies to. */
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleRename = async () => {
    if (!editing) return;
    const name = editing.name.trim();
    if (name.length === 0) return;
    setBusy(true);
    setRowError(null);
    try {
      const db = await getDatabase();
      await workoutExerciseRepo.renameCustomExercise(db, editing.id, name);
      setEditing(null);
      // Re-read rather than patching local state: the list is the repo's
      // answer, and a rename can reorder it (searchExercises sorts by name).
      await search(query);
    } catch (e) {
      setRowError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Delete, but only after asking what uses it.
   *
   * `countExerciseUsage` is checked here rather than letting the repo throw,
   * because the repo's error is a developer sentence ("still referenced by
   * 1 logged set(s)") and this needs a user one. If anything references it,
   * no delete is offered at all — an offer that always fails is worse than
   * no offer.
   */
  const handleDelete = async (exercise: ExerciseRow) => {
    setRowError(null);
    const db = await getDatabase();
    const usage = await workoutExerciseRepo.countExerciseUsage(db, exercise.id);

    if (usage.sets > 0 || usage.programSlots > 0) {
      const parts: string[] = [];
      if (usage.sets > 0) parts.push(`${usage.sets} logged ${usage.sets === 1 ? 'set' : 'sets'}`);
      if (usage.programSlots > 0) {
        parts.push(`${usage.programSlots} program ${usage.programSlots === 1 ? 'slot' : 'slots'}`);
      }
      setRowError(
        `"${exercise.name}" is used by ${parts.join(' and ')}, so it can't be deleted — that would take the history with it. Rename it instead.`
      );
      return;
    }

    Alert.alert(`Delete "${exercise.name}"?`, 'Nothing is using it, so nothing else changes.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        // The platform's own destructive styling. The app's "no red" rule
        // governs how it renders the user's OWN data (a missed day is not a
        // failure); this is a system dialog confirming an irreversible
        // action, where the convention is the point.
        style: 'destructive',
        onPress: () => {
          void (async () => {
            try {
              const db2 = await getDatabase();
              await workoutExerciseRepo.deleteCustomExercise(db2, exercise.id);
              setEditing(null);
              await search(query);
            } catch (e) {
              setRowError(e instanceof Error ? e.message : String(e));
            }
          })();
        },
      },
    ]);
  };

  const recentExercises = results.filter((e) => recentIds.includes(e.id)).sort((a, b) => recentIds.indexOf(a.id) - recentIds.indexOf(b.id));
  const exactNameExists = results.some((e) => e.name.toLowerCase() === query.trim().toLowerCase());

  return (
    // MODAL_KEYBOARD_BEHAVIOR: App.tsx registers this route
    // `presentation: 'modal'`, so on Android it is a separate native
    // window that the app-level windowSoftInputMode "resize" never
    // reaches (keyboardBehavior.ts). Without it, the search field's
    // `autoFocus` raises the keyboard the moment this screen opens and
    // the "+ Add ... as a custom exercise" button below the list sits
    // under it — the search-then-add flow, which is the only way a new
    // exercise gets created, dead-ends on the last tap.
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <TextInput
        style={styles.searchInput}
        value={query}
        onChangeText={setQuery}
        placeholder="Search exercises…"
        placeholderTextColor={colors.textTertiary}
        autoFocus
      />

      {query.trim().length === 0 && recentExercises.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Recent</Text>
          {recentExercises.map((exercise) => (
            <ExerciseRowItem key={exercise.id} exercise={exercise} onPress={() => selectExercise(exercise.id)} />
          ))}
        </View>
      )}

      {rowError && <Text style={styles.rowError}>{rowError}</Text>}

      <FlatList
        data={results}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) =>
          editing?.id === item.id ? (
            <View style={styles.editRow}>
              <TextInput
                style={styles.editInput}
                value={editing.name}
                onChangeText={(name) => setEditing({ id: item.id, name })}
                autoFocus
                selectTextOnFocus
              />
              <View style={styles.editActions}>
                <Pressable onPress={() => void handleRename()} disabled={busy} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.editSave}>{busy ? 'Saving…' : 'Save'}</Text>
                </Pressable>
                <Pressable onPress={() => setEditing(null)} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.editCancel}>Cancel</Text>
                </Pressable>
                <Pressable onPress={() => void handleDelete(item)} accessibilityRole="button" hitSlop={8}>
                  <Text style={styles.editDelete}>Delete</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <ExerciseRowItem
              exercise={item}
              onPress={() => selectExercise(item.id)}
              // Only custom rows offer this — a seeded exercise is reference
              // data with no editor, and showing a control that always
              // refused would be worse than not showing one.
              onEdit={
                item.is_custom === 1
                  ? () => {
                      setRowError(null);
                      setEditing({ id: item.id, name: item.name });
                    }
                  : undefined
              }
            />
          )
        }
        ListHeaderComponent={query.trim().length > 0 ? <Text style={styles.sectionLabel}>Results</Text> : null}
        ListEmptyComponent={<Text style={styles.emptyHint}>No matches — add it as a custom exercise below.</Text>}
        contentContainerStyle={styles.listContent}
        keyboardDismissMode="on-drag"
      />

      {query.trim().length > 0 && !exactNameExists && (
        <Pressable onPress={() => void handleAddCustom()} disabled={adding} style={styles.addCustomButton} accessibilityRole="button">
          <Text style={styles.addCustomText}>{adding ? 'Adding…' : `+ Add "${query.trim()}" as a custom exercise`}</Text>
        </Pressable>
      )}
    </KeyboardAvoidingView>
  );
}

function ExerciseRowItem({
  exercise,
  onPress,
  onEdit,
}: {
  exercise: ExerciseRow;
  onPress: () => void;
  /** Present only for custom exercises — see the call site. */
  onEdit?: () => void;
}) {
  return (
    <View style={styles.rowWrap}>
      <Pressable onPress={onPress} style={styles.row} accessibilityRole="button">
        <Text style={styles.rowName}>{exercise.name}</Text>
        <Text style={styles.rowMeta}>
          {[exercise.category, exercise.equipment].filter(Boolean).join(' · ')}
        </Text>
      </Pressable>
      {onEdit && (
        // A sibling of the select-Pressable, not nested inside it: a tap
        // that lands on "Edit" must never also select the exercise and
        // navigate away mid-rename.
        <Pressable onPress={onEdit} accessibilityRole="button" hitSlop={10} style={styles.rowEdit}>
          <Text style={styles.rowEditText}>Edit</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    padding: spacing.lg,
  },
  searchInput: {
    ...type.h2,
    color: colors.text,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: spacing.sm,
    marginBottom: spacing.md,
  },
  section: {
    marginBottom: spacing.md,
  },
  sectionLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.xs,
  },
  listContent: {
    paddingBottom: spacing.xl,
  },
  rowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  row: {
    flex: 1,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  rowName: {
    ...type.body,
    color: colors.text,
  },
  rowMeta: {
    ...type.small,
    color: colors.textTertiary,
  },
  rowEdit: {
    paddingHorizontal: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  rowEditText: {
    ...type.caption,
    color: colors.accent,
  },
  // The inline editor replaces the row in place, so the list does not jump
  // and there is no doubt about which exercise is being renamed.
  editRow: {
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  editInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
  },
  editActions: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginTop: spacing.sm,
  },
  editSave: {
    ...type.bodyStrong,
    color: colors.accent,
    minHeight: minTouchTarget * 0.6,
  },
  editCancel: {
    ...type.body,
    color: colors.textSecondary,
    minHeight: minTouchTarget * 0.6,
  },
  // Deliberately NOT red, and not `accent` either. Deleting a custom
  // exercise is a legitimate thing to want; it is simply the option that
  // needs the confirmation step, which the Alert supplies. Colouring it as
  // a danger would be the app editorialising about a choice the user is
  // allowed to make (PRD §10: no red, no guilt).
  editDelete: {
    ...type.body,
    color: colors.textSecondary,
    minHeight: minTouchTarget * 0.6,
  },
  rowError: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  emptyHint: {
    ...type.body,
    color: colors.textSecondary,
    paddingVertical: spacing.md,
  },
  addCustomButton: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    alignItems: 'center',
  },
  addCustomText: {
    ...type.bodyStrong,
    color: colors.accent,
  },
});
