// ═══════════════════════════════════════════════════════════════════════
// VesselsScreen — the saved dish/bowl/tub tare weights, managed from
// Settings (task brief: "add another option in the settings to add dish
// weights as well so then we can automatically remove them from the
// finished pot weight").
//
// ⚠️ This screen invents NO storage. `pot_container` is already exactly
// "a named tare weight with use_count/last_used" — the serving-weigh flow
// has offered these rows since container mode existed (see
// potActions.computeNetServingGrams and its `'container'` mode). A vessel
// IS a container; this screen is only a place to manage them without
// having to be mid-serve on a pot, which is where they used to be
// creatable and nowhere else.
//
// Every function below is a thin call into src/lib/potActions.ts's
// existing container functions — the same ones the serving flow uses, so
// the two can never disagree about what a saved vessel is. No new
// repository code, no new table, no `kind` column.
//
// PRD §10 / CLAUDE.md ("no guilt, no red"): removing a container just happens,
// with Undo; nothing here is scored, ranked or counted.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { getDatabase } from '../lib/db';
import type { PotContainerRow } from '../db/types';
import {
  containerTareProblem,
  deleteContainer,
  getContainers,
  renameContainer,
  restoreContainer,
  saveContainer,
} from '../lib/potActions';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatGrams } from '../lib/format';
import { parseRequiredNumber } from '../lib/numericInput';
import { Button, Card, SectionHeader } from '../components/ui';

export function VesselsScreen() {
  const insets = useSafeAreaInsets();

  const [vessels, setVessels] = useState<PotContainerRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const once = useSingleFlight();
  const [problem, setProblem] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newTare, setNewTare] = useState('');

  /** Which row is mid-rename, and its draft text. Only one at a time. */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const reload = useCallback(async () => {
    await runAction('load your containers', async () => {
      const db = await getDatabase();
      setVessels(await getContainers(db));
      setLoaded(true);
    });
  }, []);

  // useFocusEffect rather than useEffect: this screen is pushed from
  // Settings and can be returned to after a rename/delete elsewhere.
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  const handleSave = useCallback(
    () =>
      once('save', async () => {
        const name = newName.trim();
        const parsed = parseRequiredNumber(newTare);
        // Say what's missing rather than sit disabled.
        const why =
          name.length === 0
            ? 'Give the container a name.'
            : !parsed.valid
              ? 'Enter what it weighs empty, in grams.'
              : containerTareProblem(parsed.value);
        setProblem(why);
        if (why !== null || !parsed.valid) return;

        await runAction('save this container', async () => {
          await saveContainer(await getDatabase(), name, parsed.value);
          setNewName('');
          setNewTare('');
          await reload();
          showToast('Container saved');
        });
      }),
    [newName, newTare, reload, once]
  );

  const handleRenameCommit = useCallback(
    // Submit and blur both fire; only one of them should write.
    (id: string) =>
      once(`rename:${id}`, async () => {
        const name = renameDraft.trim();
        setRenamingId(null);
        if (name.length === 0) return;
        await runAction('rename that container', async () => {
          await renameContainer(await getDatabase(), id, name);
          await reload();
        });
      }),
    [renameDraft, reload, once]
  );

  const handleRemove = useCallback(
    (vessel: PotContainerRow) =>
      once(`remove:${vessel.id}`, async () => {
        await runAction('remove that container', async () => {
          await deleteContainer(await getDatabase(), vessel.id);
          await reload();
          showToast(`Removed ${vessel.name}`, {
            actionLabel: 'Undo',
            onAction: async () => {
              await runAction('bring that container back', async () => {
                await restoreContainer(await getDatabase(), vessel);
                await reload();
              });
            },
          });
        });
      }),
    [reload, once]
  );

  return (
    // Non-modal screen -> SCREEN_KEYBOARD_BEHAVIOR (see src/lib/keyboardBehavior.ts).
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <FlatList
        data={vessels}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={<SectionHeader title="Saved containers" info="containers" />}
        renderItem={({ item }) => {
          const renaming = renamingId === item.id;
          return (
            <Card padded={false} style={styles.rowCard}>
              <View style={styles.row}>
                {renaming ? (
                  <TextInput
                    style={[styles.input, styles.rowNameInput]}
                    value={renameDraft}
                    onChangeText={setRenameDraft}
                    autoFocus
                    returnKeyType="done"
                    maxLength={60}
                    onSubmitEditing={() => void handleRenameCommit(item.id)}
                    onBlur={() => void handleRenameCommit(item.id)}
                    accessibilityLabel={`Rename ${item.name}`}
                  />
                ) : (
                  <Pressable
                    style={({ pressed }) => [styles.rowNamePress, pressed && styles.pressed]}
                    onPress={() => {
                      setRenamingId(item.id);
                      setRenameDraft(item.name);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Rename ${item.name}`}
                  >
                    <Text style={styles.rowName}>{item.name}</Text>
                    <Ionicons name="pencil" size={14} color={colors.textSecondary} />
                  </Pressable>
                )}
                <Text style={styles.rowTare}>{formatGrams(item.tare_g)}</Text>
                <Button label="Remove" variant="ghost" size="sm" onPress={() => void handleRemove(item)} accessibilityHint={`Remove ${item.name}`} />
              </View>
            </Card>
          );
        }}
        ListEmptyComponent={
          // Only after the first load, so "you have none" never flashes before the answer is in.
          loaded ? (
            <Text style={styles.emptyText}>
              No containers yet. Add the bowl or pot you usually weigh food in.
            </Text>
          ) : null
        }
      />

      <View style={[styles.addCard, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.addTitle}>Add a container</Text>
        <TextInput
          style={styles.input}
          value={newName}
          onChangeText={setNewName}
          placeholder="e.g. Large glass bowl"
          placeholderTextColor={colors.textTertiary}
          maxLength={60}
          accessibilityLabel="Container name"
        />
        <View style={styles.addRow}>
          <TextInput
            style={[styles.input, styles.tareInput]}
            value={newTare}
            onChangeText={setNewTare}
            keyboardType="decimal-pad"
            placeholder="empty weight"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel="Empty container weight in grams"
          />
          <Text style={styles.unit}>g</Text>
          <Button label="Save" onPress={() => void handleSave()} />
        </View>
        {problem && (
          <Text style={styles.emptyText} accessibilityLiveRegion="polite">
            {problem}
          </Text>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: spacing.gutter },
  rowCard: { marginBottom: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    gap: spacing.sm,
  },
  rowNamePress: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: minTouchTarget },
  rowName: { ...type.label, color: colors.text },
  rowNameInput: { flex: 1, marginBottom: 0 },
  rowTare: { ...type.figureSm, color: colors.textSecondary },
  emptyText: { ...type.bodySm, color: colors.textSecondary, marginTop: spacing.sm },
  addCard: {
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  addTitle: { ...type.sectionLabel, color: colors.textTertiary, marginBottom: spacing.sm },
  input: {
    minHeight: minTouchTarget,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.md,
    ...type.body,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  tareInput: { flex: 1, marginBottom: 0 },
  unit: { ...type.body, color: colors.textSecondary },
  pressed: { opacity: 0.6 },
});
