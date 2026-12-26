// ═══════════════════════════════════════════════════════════════════════
// WorkoutExerciseFormScreen — create or edit a custom exercise: name, primary
// and secondary muscles, equipment and how a set is logged (weight & reps /
// bodyweight reps / bodyweight + weight / duration). A built-in exercise is
// read-only here but can be DUPLICATED into an editable custom copy. Reached from "Create exercise" at the top of the picker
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
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, radii, spacing, type } from '../lib/theme';
import { Button, Pill, ScreenHeader, SectionHeader } from '../components/ui';
import * as haptics from '../lib/haptics';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { getDatabase } from '../lib/db';
import { generateId } from '../lib/ids';
import * as exerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import { decideExerciseRemoval, validateExerciseName, type RemovalDecision } from '../lib/training/exerciseRules';
import { EXERCISE_TYPES, parseSecondaryMuscles, serializeSecondaryMuscles } from '../lib/training/exerciseType';
import type { ExerciseCategory, ExerciseEquipment, ExerciseRow, ExerciseType } from '../db/types';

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
  const [secondary, setSecondary] = useState<string[]>([]);
  const [equipment, setEquipment] = useState<ExerciseEquipment | null>(null);
  const [exerciseType, setExerciseType] = useState<ExerciseType>('weight_reps');
  const [error, setError] = useState<string | null>(null);
  const [removal, setRemoval] = useState<RemovalDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  /** Sets already logged: changing how it's logged would reinterpret them. */
  const [typeLocked, setTypeLocked] = useState(false);
  const single = useSingleFlight();

  useEffect(() => {
    if (!exerciseId) return;
    void runAction('open that exercise', async () => {
      const db = await getDatabase();
      const row = await exerciseRepo.getExercise(db, exerciseId);
      if (!row) {
        setMissing(true);
        return;
      }
      setExisting(row);
      setName(row.name);
      setCategory(row.category);
      setSecondary(parseSecondaryMuscles(row.secondary_muscles));
      setEquipment(row.equipment);
      setExerciseType(row.exercise_type);
      const usage = await exerciseRepo.countExerciseUsage(db, row.id);
      setTypeLocked(usage.sets > 0);
      setRemoval(decideExerciseRemoval(row.is_custom === 1, usage));
    });
  }, [exerciseId]);

  const readOnly = existing !== null && existing.is_custom !== 1;

  const toggleSecondary = (m: ExerciseCategory) => {
    setSecondary((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
  };

  /** One save or duplicate at a time. */
  const guarded = (what: string, action: () => Promise<void>) =>
    void single('save', async () => {
      setBusy(true);
      setError(null);
      await runAction(what, action);
      setBusy(false);
    });

  const save = () =>
    guarded('save this exercise', async () => {
      const db = await getDatabase();
      const check = validateExerciseName(name, await exerciseRepo.listVisibleExerciseNames(db, exerciseId));
      if (!check.ok) {
        setError(check.message);
        return;
      }
      // A muscle cannot be both primary and secondary.
      const secondaryTags = serializeSecondaryMuscles(secondary.filter((m) => m !== category));
      if (exerciseId) {
        await exerciseRepo.updateCustomExercise(db, exerciseId, {
          name: check.name,
          category,
          equipment,
          secondary_muscles: secondaryTags,
          exercise_type: exerciseType,
        });
        haptics.success();
        navigation.goBack();
        return;
      }
      const created = await exerciseRepo.addCustomExercise(db, {
        id: generateId('exercise'),
        name: check.name,
        category,
        equipment,
        secondary_muscles: secondaryTags,
        exercise_type: exerciseType,
      });
      haptics.success();
      if (sessionId) {
        await workoutSessionRepo.addSlot(db, sessionId, created.id);
        // Back to the workout that is already open, not a second copy of it.
        navigation.popTo('WorkoutSession', { sessionId });
      } else {
        navigation.goBack();
      }
    });

  const duplicate = () =>
    guarded('duplicate this exercise', async () => {
      if (!existing) return;
      const copy = await exerciseRepo.duplicateExercise(await getDatabase(), existing.id, generateId('exercise'));
      haptics.success();
      navigation.replace('WorkoutExerciseForm', { exerciseId: copy.id, sessionId });
    });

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
          onPress: () =>
            guarded(hide ? 'hide this exercise' : 'delete this exercise', async () => {
              const db = await getDatabase();
              if (hide) await exerciseRepo.setExerciseArchived(db, existing.id, true);
              else await exerciseRepo.deleteCustomExercise(db, existing.id);
              navigation.goBack();
            }),
        },
      ]
    );
  };

  if (missing) {
    return (
      <View style={[styles.screen, styles.missing]}>
        <Text style={styles.muted}>This exercise is no longer here.</Text>
        <Button label="Go back" variant="secondary" onPress={() => navigation.goBack()} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={exerciseId ? (readOnly ? 'Exercise' : 'Edit exercise') : 'Create exercise'} style={styles.header} />
        {readOnly && <Text style={styles.muted}>This is part of the built-in library, so it cannot be changed. Duplicate it to get a copy you can edit.</Text>}

        <SectionHeader title="Name" style={styles.section} />
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          editable={!readOnly}
          placeholder="e.g. Hammer-grip preacher curl"
          placeholderTextColor={colors.textTertiary}
          autoFocus={!exerciseId}
          accessibilityLabel="Exercise name"
        />

        <SectionHeader title="Primary muscle" style={styles.section} />
        <View style={styles.chips}>
          {MUSCLES.map((m) => (
            <Pill key={m} label={label(m)} selected={category === m} disabled={readOnly} onPress={() => setCategory(category === m ? null : m)} />
          ))}
        </View>

        <SectionHeader title="Secondary muscles" style={styles.section} />
        <View style={styles.chips}>
          {MUSCLES.filter((m) => m !== category).map((m) => (
            <Pill key={m} label={label(m)} selected={secondary.includes(m)} disabled={readOnly} onPress={() => toggleSecondary(m)} />
          ))}
        </View>
        <Text style={styles.hint}>Shown on the exercise. Set counts stay with the primary muscle.</Text>

        <SectionHeader title="Equipment" style={styles.section} />
        <View style={styles.chips}>
          {EQUIPMENT.map((m) => (
            <Pill key={m} label={label(m)} selected={equipment === m} disabled={readOnly} onPress={() => setEquipment(equipment === m ? null : m)} />
          ))}
        </View>

        <SectionHeader title="How you log it" style={styles.section} />
        <View style={styles.chips}>
          {EXERCISE_TYPES.map((t) => (
            <Pill key={t.value} label={t.label} selected={exerciseType === t.value} disabled={readOnly || typeLocked} onPress={() => setExerciseType(t.value)} />
          ))}
        </View>
        <Text style={styles.hint}>{EXERCISE_TYPES.find((t) => t.value === exerciseType)?.hint}</Text>
        {typeLocked && !readOnly && (
          <Text style={styles.hint}>You’ve logged sets with this, so how it’s logged can’t change. Create a new exercise instead.</Text>
        )}

        {error && <Text style={styles.muted}>{error}</Text>}

        {!readOnly && (
          <Button
            label={busy ? 'Saving…' : exerciseId ? 'Save' : sessionId ? 'Create and add to workout' : 'Create'}
            fullWidth
            disabled={busy}
            onPress={save}
            style={styles.save}
          />
        )}

        {existing && (
          <Button label="Duplicate as a custom exercise" variant="secondary" fullWidth disabled={busy} onPress={duplicate} style={styles.secondary} />
        )}

        {existing && removal && removal.action !== 'none' && (
          <View style={styles.removeBlock}>
            {removal.action === 'hide' && <Text style={styles.muted}>{removal.reason}</Text>}
            <Button label={removal.action === 'hide' ? 'Hide this exercise' : 'Delete this exercise'} variant="ghost" fullWidth onPress={remove} />
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, gap: spacing.sm, paddingBottom: spacing.xxl },
  header: { paddingHorizontal: 0 },
  section: { paddingHorizontal: 0, paddingTop: spacing.md },
  muted: { ...type.caption, color: colors.textSecondary },
  hint: { ...type.caption, color: colors.textSecondary },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 52,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  save: { marginTop: spacing.lg },
  missing: { alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.gutter },
  secondary: { marginTop: spacing.sm },
  // Not red: removing your own exercise is a legitimate choice, the confirm
  // dialog is the safeguard (no red, no guilt).
  removeBlock: { marginTop: spacing.xl, gap: spacing.sm },
});
