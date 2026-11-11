// ═══════════════════════════════════════════════════════════════════════
// WorkoutExercisePickerScreen — search the library, filter by muscle group,
// and pick an exercise for the session. "Create exercise" is the first thing
// on the screen, not something that appears only after a failed search.
//
// Picking adds the exercise to the session itself (workoutSessionRepo.addSlot)
// and goes back; nothing travels back through route params.
//
// Custom rows carry an Edit link (name, muscle, equipment, hide/delete —
// see WorkoutExerciseFormScreen). Hidden exercises sit behind a quiet
// "Hidden" toggle so they can be brought back.
//
// Registered `presentation: 'modal'`, hence MODAL_KEYBOARD_BEHAVIOR.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as exerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import type { ExerciseCategory, ExerciseRow } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutExercisePicker'>;
type Route = RouteProp<RootStackParamList, 'WorkoutExercisePicker'>;

const MUSCLES: ExerciseCategory[] = ['chest', 'back', 'shoulders', 'arms', 'legs', 'core'];

export function WorkoutExercisePickerScreen() {
  const navigation = useNavigation<Nav>();
  const { sessionId } = useRoute<Route>().params;

  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<ExerciseCategory | null>(null);
  const [all, setAll] = useState<ExerciseRow[]>([]);
  const [hidden, setHidden] = useState<ExerciseRow[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);

  const load = useCallback(async () => {
    const db = await getDatabase();
    setAll(await exerciseRepo.searchExercises(db, ''));
    setHidden(await exerciseRepo.listArchivedExercises(db));
    setRecentIds(await workoutRepo.getRecentlyUsedExerciseIds(db, 6));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const pick = async (exerciseId: string) => {
    const db = await getDatabase();
    await workoutSessionRepo.addSlot(db, sessionId, exerciseId);
    navigation.goBack();
  };

  const q = query.trim().toLowerCase();
  const filtered = all.filter((e) => (!q || e.name.toLowerCase().includes(q)) && (!muscle || e.category === muscle));
  const recents = q || muscle ? [] : recentIds.map((id) => all.find((e) => e.id === id)).filter((e): e is ExerciseRow => !!e);

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <Pressable
        onPress={() => navigation.navigate('WorkoutExerciseForm', { sessionId })}
        style={styles.create}
        accessibilityRole="button"
      >
        <Text style={styles.createText}>+ Create exercise</Text>
      </Pressable>

      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search exercises"
        placeholderTextColor={colors.textTertiary}
      />

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
          {MUSCLES.map((m) => {
            const on = muscle === m;
            return (
              <Pressable key={m} onPress={() => setMuscle(on ? null : m)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="button" accessibilityState={{ selected: on }}>
                <Text style={[styles.chipText, on && styles.chipTextOn]}>{m.charAt(0).toUpperCase() + m.slice(1)}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(e) => e.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          recents.length > 0 ? (
            <View>
              <Text style={styles.section}>Recent</Text>
              {recents.map((e) => (
                <Row key={`r-${e.id}`} exercise={e} onPick={() => void pick(e.id)} onEdit={() => navigation.navigate('WorkoutExerciseForm', { exerciseId: e.id })} />
              ))}
              <Text style={styles.section}>All exercises</Text>
            </View>
          ) : null
        }
        renderItem={({ item }) => (
          <Row exercise={item} onPick={() => void pick(item.id)} onEdit={() => navigation.navigate('WorkoutExerciseForm', { exerciseId: item.id })} />
        )}
        ListEmptyComponent={
          <Text style={styles.empty}>No matches. Use "Create exercise" above to add it.</Text>
        }
        ListFooterComponent={
          hidden.length > 0 ? (
            <View>
              <Pressable onPress={() => setShowHidden((v) => !v)} style={styles.hiddenToggle} accessibilityRole="button">
                <Text style={styles.hiddenToggleText}>{showHidden ? 'Hide the hidden list' : `Hidden exercises (${hidden.length})`}</Text>
              </Pressable>
              {showHidden &&
                hidden.map((e) => (
                  <View key={e.id} style={styles.row}>
                    <Text style={[styles.rowName, styles.rowHiddenName]}>{e.name}</Text>
                    <Pressable
                      onPress={() => {
                        void (async () => {
                          const db = await getDatabase();
                          await exerciseRepo.setExerciseArchived(db, e.id, false);
                          await load();
                        })();
                      }}
                      style={styles.edit}
                      accessibilityRole="button"
                    >
                      <Text style={styles.editText}>Show again</Text>
                    </Pressable>
                  </View>
                ))}
            </View>
          ) : null
        }
      />
    </KeyboardAvoidingView>
  );
}

function Row({ exercise, onPick, onEdit }: { exercise: ExerciseRow; onPick: () => void; onEdit: () => void }) {
  return (
    <View style={styles.row}>
      <Pressable onPress={onPick} style={styles.rowMain} accessibilityRole="button">
        <Text style={styles.rowName}>{exercise.name}</Text>
        <Text style={styles.rowMeta}>
          {[exercise.category, exercise.equipment, exercise.is_custom === 1 ? 'custom' : null].filter(Boolean).join(' · ')}
        </Text>
      </Pressable>
      {exercise.is_custom === 1 && (
        <Pressable onPress={onEdit} style={styles.edit} accessibilityRole="button" accessibilityLabel={`Edit ${exercise.name}`}>
          <Text style={styles.editText}>Edit</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, padding: spacing.md, gap: spacing.sm },
  create: {
    minHeight: minTouchTarget + 4,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createText: { ...type.bodyStrong, color: colors.background },
  search: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    minHeight: minTouchTarget,
  },
  chips: { gap: spacing.sm, paddingVertical: spacing.xs },
  chip: { minHeight: minTouchTarget - 8, paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.surface, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.accent },
  chipText: { ...type.caption, color: colors.text },
  chipTextOn: { color: colors.background, fontWeight: '600' },
  list: { paddingBottom: spacing.xxl },
  section: { ...type.sectionLabel, color: colors.textSecondary, marginTop: spacing.md, marginBottom: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    minHeight: minTouchTarget + 8,
  },
  rowMain: { flex: 1, justifyContent: 'center', minHeight: minTouchTarget + 8 },
  rowName: { ...type.body, color: colors.text },
  rowHiddenName: { flex: 1, color: colors.textSecondary },
  rowMeta: { ...type.caption, color: colors.textSecondary },
  edit: { minHeight: minTouchTarget, minWidth: minTouchTarget, justifyContent: 'center', alignItems: 'center' },
  editText: { ...type.caption, color: colors.accent },
  empty: { ...type.body, color: colors.textSecondary, paddingVertical: spacing.md },
  hiddenToggle: { minHeight: minTouchTarget, justifyContent: 'center', marginTop: spacing.md },
  hiddenToggleText: { ...type.caption, color: colors.textSecondary },
});
