// ═══════════════════════════════════════════════════════════════════════
// RoutineEditor — rename a routine and add, remove or reorder its exercises.
// A sheet over the Train tab rather than a route: it edits one small list and
// nothing else needs to navigate to it.
//
// It is a native modal (its own window), so it uses the modal keyboard
// behaviour (see lib/keyboardBehavior.ts).
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '../ui';
import { colors, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import { MODAL_KEYBOARD_BEHAVIOR } from '../../lib/keyboardBehavior';
import { getDatabase } from '../../lib/db';
import { runAction } from '../../lib/runAction';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { searchExercises } from '../../db/repositories/workoutExerciseRepo';
import { updateRoutine, type RoutineSummary } from '../../db/repositories/routineRepo';
import { supersetLayout } from '../../lib/training/supersets';
import type { ExerciseRow } from '../../db/types';

type Item = RoutineSummary['exercises'][number];

type Props = {
  /** The routine being edited; null closes the sheet. */
  routine: RoutineSummary | null;
  onClose: () => void;
  onSaved: () => void;
};

export function RoutineEditor({ routine, onClose, onSaved }: Props) {
  if (!routine) return null;
  return <Editor key={routine.id} routine={routine} onClose={onClose} onSaved={onSaved} />;
}

function Editor({ routine, onClose, onSaved }: { routine: RoutineSummary; onClose: () => void; onSaved: () => void }) {
  const insets = useSafeAreaInsets();
  const single = useSingleFlight();
  const [name, setName] = useState(routine.name);
  const [items, setItems] = useState<Item[]>(routine.exercises);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [library, setLibrary] = useState<ExerciseRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void runAction('load the exercises', async () => setLibrary(await searchExercises(await getDatabase(), '')));
  }, []);

  const layout = supersetLayout(items.map((i) => i.superset_group));
  const q = query.trim().toLowerCase();
  const matches = library.filter((e) => !items.some((i) => i.exercise_id === e.id) && (!q || e.name.toLowerCase().includes(q)));

  const move = (index: number, delta: -1 | 1) =>
    setItems((cur) => {
      const next = [...cur];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item);
      return next;
    });

  const save = () =>
    void single('save', async () => {
      if (name.trim().length === 0) {
        setMessage('Give the routine a name.');
        return;
      }
      if (items.length === 0) {
        setMessage('Add at least one exercise, or delete the routine instead.');
        return;
      }
      await runAction('save this routine', async () => {
        await updateRoutine(await getDatabase(), routine.id, name, items);
        onSaved();
      });
    });

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xl }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.title} accessibilityRole="header">
            Edit routine
          </Text>
          <TextInput style={styles.input} value={name} onChangeText={setName} accessibilityLabel="Routine name" />

          {items.map((item, i) => (
            <View key={item.exercise_id} style={styles.row}>
              <Text style={styles.rowName}>{layout[i].label ? `${layout[i].label} · ${item.name}` : item.name}</Text>
              <IconButton icon="arrow-up" label={`Move ${item.name} up`} disabled={i === 0} onPress={() => move(i, -1)} />
              <IconButton icon="arrow-down" label={`Move ${item.name} down`} disabled={i === items.length - 1} onPress={() => move(i, 1)} />
              <IconButton
                icon="close"
                label={`Remove ${item.name}`}
                onPress={() => setItems((cur) => cur.filter((x) => x.exercise_id !== item.exercise_id))}
              />
            </View>
          ))}

          <Button label={adding ? 'Done adding' : 'Add exercise'} variant="secondary" fullWidth onPress={() => setAdding((v) => !v)} />
          {adding && (
            <View>
              <TextInput
                style={styles.input}
                value={query}
                onChangeText={setQuery}
                placeholder="Search exercises"
                placeholderTextColor={colors.textSecondary}
                accessibilityLabel="Search exercises"
              />
              {matches.slice(0, 20).map((e) => (
                <Pressable
                  key={e.id}
                  style={styles.row}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${e.name}`}
                  onPress={() => setItems((cur) => [...cur, { exercise_id: e.id, name: e.name, position: cur.length, superset_group: null }])}
                >
                  <Text style={styles.rowName}>{e.name}</Text>
                  <Ionicons name="add" size={20} color={colors.accent} />
                </Pressable>
              ))}
              {matches.length > 20 && <Text style={styles.muted}>Search to see more.</Text>}
              {matches.length === 0 && <Text style={styles.muted}>No matches.</Text>}
            </View>
          )}

          {message && <Text style={styles.muted}>{message}</Text>}
          <Button label="Save routine" fullWidth onPress={save} />
          <Button label="Cancel" variant="ghost" fullWidth onPress={onClose} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function IconButton({ icon, label, onPress, disabled = false }: { icon: 'arrow-up' | 'arrow-down' | 'close'; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.icon, disabled && styles.iconOff]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Ionicons name={icon} size={20} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, gap: spacing.sm },
  title: { ...type.title, color: colors.text },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 52,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowName: { ...type.body, color: colors.text, flex: 1 },
  icon: { width: minTouchTarget, minHeight: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  iconOff: { opacity: 0.3 },
  muted: { ...type.body, color: colors.textSecondary },
});
