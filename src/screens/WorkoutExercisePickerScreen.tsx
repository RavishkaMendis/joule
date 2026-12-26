// ═══════════════════════════════════════════════════════════════════════
// WorkoutExercisePickerScreen — search the library, filter by muscle group,
// and pick an exercise for the session. "Create exercise" is the first thing
// on the screen, not something that appears only after a failed search.
//
// Picking adds the exercise to the session itself (workoutSessionRepo.addSlot)
// and goes back; nothing travels back through route params.
//
// Each row has a quiet ⋯ that opens its actions underneath: built-in exercises
// can be duplicated into an editable custom one; custom ones can also be
// edited or hidden. Hidden exercises sit behind a "Hidden" toggle so they can
// be brought back.
//
// Registered `presentation: 'modal'`, hence MODAL_KEYBOARD_BEHAVIOR.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, fonts, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { Button, Pill, SectionHeader } from '../components/ui';
import * as haptics from '../lib/haptics';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { getDatabase } from '../lib/db';
import { generateId } from '../lib/ids';
import * as exerciseRepo from '../db/repositories/workoutExerciseRepo';
import * as workoutRepo from '../db/repositories/workoutRepo';
import * as workoutSessionRepo from '../db/repositories/workoutSessionRepo';
import type { ExerciseCategory, ExerciseRow } from '../db/types';
import { exerciseMetaLine, tagLabel } from '../lib/training/exerciseType';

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
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const single = useSingleFlight();

  const read = useCallback(async () => {
    const db = await getDatabase();
    setAll(await exerciseRepo.searchExercises(db, ''));
    setHidden(await exerciseRepo.listArchivedExercises(db));
    setRecentIds(await workoutRepo.getRecentlyUsedExerciseIds(db, 6));
  }, []);

  const load = useCallback(async () => {
    await runAction('load the exercises', read);
  }, [read]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const pick = (exerciseId: string) =>
    void single('pick', () =>
      runAction('add that exercise', async () => {
        await workoutSessionRepo.addSlot(await getDatabase(), sessionId, exerciseId);
        haptics.tap();
        navigation.goBack();
      })
    );

  const duplicate = (exerciseId: string) =>
    void single('duplicate', () =>
      runAction('duplicate that exercise', async () => {
        const copy = await exerciseRepo.duplicateExercise(await getDatabase(), exerciseId, generateId('exercise'));
        haptics.success();
        navigation.navigate('WorkoutExerciseForm', { exerciseId: copy.id, sessionId });
      })
    );

  const hide = (exerciseId: string) =>
    void single(`hide:${exerciseId}`, () =>
      runAction('hide that exercise', async () => {
        await exerciseRepo.setExerciseArchived(await getDatabase(), exerciseId, true);
        setMenuKey(null);
        await read();
      })
    );

  const q = query.trim().toLowerCase();
  const filtered = all.filter((e) => (!q || e.name.toLowerCase().includes(q)) && (!muscle || e.category === muscle));
  const recents = q || muscle ? [] : recentIds.map((id) => all.find((e) => e.id === id)).filter((e): e is ExerciseRow => !!e);

  const rowFor = (e: ExerciseRow, key: string) => (
    <Row
      key={key}
      exercise={e}
      onPick={() => pick(e.id)}
      onEdit={() => navigation.navigate('WorkoutExerciseForm', { exerciseId: e.id, sessionId })}
      onDuplicate={() => duplicate(e.id)}
      onHide={() => hide(e.id)}
      open={menuKey === key}
      onToggleMenu={() => setMenuKey((k) => (k === key ? null : key))}
    />
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search exercises"
        placeholderTextColor={colors.textTertiary}
        accessibilityLabel="Search exercises"
      />

      <Button label="Create exercise" variant="secondary" fullWidth onPress={() => navigation.navigate('WorkoutExerciseForm', { sessionId })} />

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
          {MUSCLES.map((m) => (
            <Pill key={m} label={tagLabel(m)} selected={muscle === m} onPress={() => setMuscle(muscle === m ? null : m)} />
          ))}
        </ScrollView>
      </View>

      <FlatList
        data={filtered}
        extraData={menuKey}
        keyExtractor={(e) => e.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          recents.length > 0 ? (
            <View>
              <SectionHeader title="Recent" style={styles.sectionTight} />
              {recents.map((e) => rowFor(e, `r-${e.id}`))}
              <SectionHeader title="All exercises" style={styles.sectionTight} />
            </View>
          ) : null
        }
        renderItem={({ item }) => rowFor(item, item.id)}
        ListEmptyComponent={<Text style={styles.empty}>No matches. Use “Create exercise” above to add it.</Text>}
        ListFooterComponent={
          hidden.length > 0 ? (
            <View>
              <Button
                label={showHidden ? 'Hide the hidden list' : `Hidden exercises (${hidden.length})`}
                variant="ghost"
                size="sm"
                onPress={() => setShowHidden((v) => !v)}
                style={styles.hiddenToggle}
              />
              {showHidden &&
                hidden.map((e) => (
                  <View key={e.id} style={[styles.row, styles.rowWrap]}>
                    <Text style={[styles.rowName, styles.rowHiddenName]}>{e.name}</Text>
                    <Pressable
                      onPress={() => {
                        void single(`show:${e.id}`, () =>
                          runAction('show that exercise', async () => {
                            await exerciseRepo.setExerciseArchived(await getDatabase(), e.id, false);
                            await load();
                          })
                        );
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

type RowProps = {
  exercise: ExerciseRow;
  open: boolean;
  onPick: () => void;
  onToggleMenu: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onHide: () => void;
};

function Row({ exercise, open, onPick, onToggleMenu, onEdit, onDuplicate, onHide }: RowProps) {
  const custom = exercise.is_custom === 1;
  return (
    <View style={styles.rowWrap}>
      <View style={styles.row}>
        <Pressable onPress={onPick} style={styles.rowMain} accessibilityRole="button">
          <Text style={styles.rowName}>{exercise.name}</Text>
          <Text style={styles.rowMeta}>{exerciseMetaLine({ ...exercise, secondary_muscles: null }, custom ? 'custom' : null)}</Text>
        </Pressable>
        <Pressable
          onPress={onToggleMenu}
          style={styles.edit}
          accessibilityRole="button"
          accessibilityLabel={`Options for ${exercise.name}`}
          accessibilityState={{ expanded: open }}
        >
          <Ionicons name="ellipsis-horizontal" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>
      {open && (
        <View style={styles.menu}>
          {custom && <Button label="Edit" variant="ghost" size="sm" onPress={onEdit} />}
          <Button label="Duplicate" variant="ghost" size="sm" onPress={onDuplicate} />
          {custom && <Button label="Hide" variant="ghost" size="sm" onPress={onHide} />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, padding: spacing.gutter, gap: spacing.sm },
  search: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  chips: { gap: spacing.sm, paddingVertical: spacing.xs },
  list: { paddingBottom: spacing.xxl },
  sectionTight: { paddingHorizontal: 0 },
  rowWrap: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 60 },
  menu: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.sm, paddingBottom: spacing.xs },
  rowMain: { flex: 1, justifyContent: 'center', minHeight: 60 },
  rowName: { ...type.label, fontSize: 16, color: colors.text },
  rowHiddenName: { flex: 1, color: colors.textSecondary },
  rowMeta: { ...type.caption, color: colors.textSecondary },
  edit: { minHeight: minTouchTarget, minWidth: minTouchTarget, justifyContent: 'center', alignItems: 'center', paddingLeft: spacing.sm },
  editText: { ...type.label, fontFamily: fonts.medium, color: colors.accent },
  empty: { ...type.body, color: colors.textSecondary, paddingVertical: spacing.md },
  hiddenToggle: { marginTop: spacing.md },
});
