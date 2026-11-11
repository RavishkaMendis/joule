// ═══════════════════════════════════════════════════════════════════════
// WorkoutExerciseFormScreen — create or edit a custom exercise: name, muscle
// group, equipment. Reached from "Create exercise" at the top of the picker
// (this used to exist only as a button that appeared after typing a search
// that matched nothing, which is why it looked like the feature was not
// there).
//
// Editing a custom exercise also offers its removal, decided by
// exerciseRules.decideExerciseRemoval: delete when nothing uses it, hide
// when it has history (a delete would be refused by the foreign key and
// would erase the history). Built-in exercises are read-only.
//
// This route is registered `presentation: 'modal'`, hence
// MODAL_KEYBOARD_BEHAVIOR (see keyboardBehavior.ts).
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { generateId } from '../lib/ids';
import * as exerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import { decideExerciseRemoval, validateExerciseName, type RemovalDecision } from '../lib/training/exerciseRules';
import type { ExerciseCategory, ExerciseEquipment, ExerciseRow } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WorkoutExerciseForm'>;
type Route = RouteProp<RootStackParamList, 'WorkoutExerciseForm'>;

const MUSCLES: ExerciseCategory[] = ['chest', 'back', 'shoulders', 'arms', 'legs', 'core'];
const EQUIPMENT: ExerciseEquipment[] = ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight'];

function label(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function WorkoutExerciseFormScreen() {
  const navigation = useNavigation<Nav>();
  const params = useRoute<Route>().params;
  const exerciseId = params?.exerciseId;
  const sessionId = params?.sessionId;

  const [existing, setExisting] = useState<ExerciseRow | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ExerciseCategory | null>(null);
  const [equipment, setEquipment] = useState<ExerciseEquipment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removal, setRemoval] = useState<RemovalDecision | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!exerciseId) return;
    void (async () => {
      const db = await getDatabase();
      const row = await exerciseRepo.getExercise(db, exerciseId);
      if (!row) return;
      setExisting(row);
      setName(row.name);
      setCategory(row.category);
      setEquipment(row.equipment);
      setRemoval(decideExerciseRemoval(row.is_custom === 1, await exerciseRepo.countExerciseUsage(db, row.id)));
    })();
  }, [exerciseId]);

  const readOnly = existing !== null && existing.is_custom !== 1;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const db = await getDatabase();
      const check = validateExerciseName(name, await exerciseRepo.listVisibleExerciseNames(db, exerciseId));
      if (!check.ok) {
        setError(check.message);
        return;
      }
      if (exerciseId) {
        await exerciseRepo.updateCustomExercise(db, exerciseId, { name: check.name, category, equipment });
        navigation.goBack();
        return;
      }
      const created = await exerciseRepo.addCustomExercise(db, { id: generateId('exercise'), name: check.name, category, equipment });
      if (sessionId) {
        await workoutSessionRepo.addSlot(db, sessionId, created.id);
        navigation.navigate('WorkoutSession', { sessionId });
      } else {
        navigation.goBack();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!existing || !removal || removal.action === 'none') return;
    const hide = removal.action === 'hide';
    Alert.alert(
      hide ? `Hide "${existing.name}"?` : `Delete "${existing.name}"?`,
      hide ? removal.reason : 'Nothing uses it, so nothing else changes.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: hide ? 'Hide' : 'Delete',
          style: hide ? 'default' : 'destructive',
          onPress: () => {
            void (async () => {
              const db = await getDatabase();
              if (hide) await exerciseRepo.setExerciseArchived(db, existing.id, true);
              else await exerciseRepo.deleteCustomExercise(db, existing.id);
              navigation.goBack();
            })();
          },
        },
      ]
    );
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading}>{exerciseId ? 'Edit exercise' : 'Create exercise'}</Text>
        {readOnly && <Text style={styles.muted}>This is part of the built-in library, so it cannot be changed.</Text>}

        <Text style={styles.label}>Name</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          editable={!readOnly}
          placeholder="e.g. Hammer-grip preacher curl"
          placeholderTextColor={colors.textTertiary}
          autoFocus={!exerciseId}
        />

        <Text style={styles.label}>Primary muscle</Text>
        <Chips options={MUSCLES} value={category} onChange={setCategory} disabled={readOnly} />

        <Text style={styles.label}>Equipment</Text>
        <Chips options={EQUIPMENT} value={equipment} onChange={setEquipment} disabled={readOnly} />

        {error && <Text style={styles.error}>{error}</Text>}

        {!readOnly && (
          <Pressable onPress={() => void save()} disabled={busy} style={styles.save} accessibilityRole="button">
            <Text style={styles.saveText}>{busy ? 'Saving…' : exerciseId ? 'Save' : sessionId ? 'Create and add to workout' : 'Create'}</Text>
          </Pressable>
        )}

        {existing && removal && removal.action !== 'none' && (
          <View style={styles.removeBlock}>
            {removal.action === 'hide' && <Text style={styles.muted}>{removal.reason}</Text>}
            <Pressable onPress={remove} style={styles.removeButton} accessibilityRole="button">
              <Text style={styles.removeText}>{removal.action === 'hide' ? 'Hide this exercise' : 'Delete this exercise'}</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Chips<T extends string>({
  options,
  value,
  onChange,
  disabled,
}: {
  options: T[];
  value: T | null;
  onChange: (v: T | null) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.chips}>
      {options.map((o) => {
        const on = value === o;
        return (
          <Pressable
            key={o}
            disabled={disabled}
            onPress={() => onChange(on ? null : o)}
            style={[styles.chip, on && styles.chipOn]}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.chipText, on && styles.chipTextOn]}>{label(o)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl },
  heading: { ...type.h1, color: colors.text, marginBottom: spacing.sm },
  label: { ...type.sectionLabel, color: colors.textSecondary, marginTop: spacing.md },
  muted: { ...type.caption, color: colors.textSecondary },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    minHeight: minTouchTarget + 4,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: minTouchTarget - 4,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.accent },
  chipText: { ...type.body, color: colors.text },
  chipTextOn: { color: colors.background, fontWeight: '600' },
  error: { ...type.caption, color: colors.textSecondary },
  save: {
    minHeight: minTouchTarget + 8,
    borderRadius: radii.md,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.lg,
  },
  saveText: { ...type.bodyStrong, color: colors.background },
  removeBlock: { marginTop: spacing.xl, gap: spacing.sm },
  removeButton: { minHeight: minTouchTarget, justifyContent: 'center', alignItems: 'center' },
  // Not red: removing your own exercise is a legitimate choice, the confirm
  // dialog is the safeguard (no red, no guilt).
  removeText: { ...type.body, color: colors.textSecondary },
});
