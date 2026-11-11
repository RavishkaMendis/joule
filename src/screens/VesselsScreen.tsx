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
// PRD §10 / CLAUDE.md ("no guilt, no red"): deleting a vessel is a plain
// confirmation, not a warning; nothing here is scored, ranked or counted.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { getDatabase } from '../lib/db';
import type { PotContainerRow } from '../db/types';
import { deleteContainer, getContainers, renameContainer, saveContainer } from '../lib/potActions';
import { parseRequiredNumber } from '../lib/numericInput';
import { Button, Card } from '../components/ui';

/** A tare weight outside this range is a typo, not a vessel (see `handleSave`). */
const MIN_TARE_G = 5;
const MAX_TARE_G = 10_000;

export function VesselsScreen() {
  const insets = useSafeAreaInsets();

  const [vessels, setVessels] = useState<PotContainerRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const [newName, setNewName] = useState('');
  const [newTare, setNewTare] = useState('');

  /** Which row is mid-rename, and its draft text. Only one at a time. */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const reload = useCallback(async () => {
    const db = await getDatabase();
    setVessels(await getContainers(db));
    setLoaded(true);
  }, []);

  // useFocusEffect rather than useEffect: this screen is pushed from
  // Settings and can be returned to after a rename/delete elsewhere.
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  const handleSave = useCallback(async () => {
    const name = newName.trim();
    const parsed = parseRequiredNumber(newTare);
    if (name.length === 0 || !parsed.valid || parsed.value === null) return;
    // A vessel heavier than 10 kg or lighter than 5 g is a mis-typed digit —
    // refuse it here rather than letting it silently subtract a nonsense tare
    // from every future weighing. Range chosen to cover a ramekin through a
    // large stock pot; both ends are far outside any real dish.
    if (parsed.value < MIN_TARE_G || parsed.value > MAX_TARE_G) {
      Alert.alert(
        'That weight looks wrong',
        `A dish or vessel is usually between ${MIN_TARE_G} g and ${MAX_TARE_G} g. Check the number and try again.`
      );
      return;
    }

    setBusy(true);
    try {
      const db = await getDatabase();
      await saveContainer(db, name, parsed.value);
      setNewName('');
      setNewTare('');
      await reload();
    } finally {
      setBusy(false);
    }
  }, [newName, newTare, reload]);

  const handleRenameCommit = useCallback(
    async (id: string) => {
      const name = renameDraft.trim();
      setRenamingId(null);
      if (name.length === 0) return;
      setBusy(true);
      try {
        const db = await getDatabase();
        await renameContainer(db, id, name);
        await reload();
      } finally {
        setBusy(false);
      }
    },
    [renameDraft, reload]
  );

  const handleDelete = useCallback(
    (vessel: PotContainerRow) => {
      Alert.alert(
        `Remove “${vessel.name}”?`,
        'Pot servings you already logged keep their weights — only the saved shortcut goes away.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            onPress: () => {
              void (async () => {
                setBusy(true);
                try {
                  const db = await getDatabase();
                  await deleteContainer(db, vessel.id);
                  await reload();
                } finally {
                  setBusy(false);
                }
              })();
            },
          },
        ]
      );
    },
    [reload]
  );

  const canSave =
    !busy && newName.trim().length > 0 && parseRequiredNumber(newTare).valid;

  return (
    // Non-modal screen -> SCREEN_KEYBOARD_BEHAVIOR (see src/lib/keyboardBehavior.ts).
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <FlatList
        data={vessels}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <View>
            <Text style={styles.subtitle}>
              Weigh a dish or bowl empty, once. When you weigh a finished pot in it, Joule subtracts this number for
              you — so the scale reading does not have to be a sum you do in your head at the counter.
            </Text>
            {/* The pot's own cooked weight is the NET food weight; stating the subtraction is the whole feature. */}
            <Card raised style={styles.exampleCard}>
              <Text style={styles.exampleText}>Scale reads 2,530 g − Vessel 680 g = Cooked food 1,850 g</Text>
            </Card>
          </View>
        }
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
                  </Pressable>
                )}
                <Text style={styles.rowTare}>{item.tare_g.toFixed(0)} g</Text>
                <Button label="Remove" variant="ghost" size="sm" disabled={busy} onPress={() => handleDelete(item)} accessibilityHint={`Remove ${item.name}`} />
              </View>
            </Card>
          );
        }}
        ListEmptyComponent={
          // Only after the first load, so "you have none" never flashes before the answer is in.
          loaded ? (
            <Text style={styles.emptyText}>
              No saved vessels yet. Add the bowl or tub you usually weigh a finished pot in.
            </Text>
          ) : null
        }
      />

      <View style={[styles.addCard, { paddingBottom: insets.bottom + spacing.md }]}>
        <Text style={styles.addTitle}>Add a vessel</Text>
        <TextInput
          style={styles.input}
          value={newName}
          onChangeText={setNewName}
          placeholder="e.g. Large glass bowl"
          placeholderTextColor={colors.textTertiary}
          maxLength={60}
          accessibilityLabel="Vessel name"
        />
        <View style={styles.addRow}>
          <TextInput
            style={[styles.input, styles.tareInput]}
            value={newTare}
            onChangeText={setNewTare}
            keyboardType="decimal-pad"
            placeholder="empty weight"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel="Empty vessel weight in grams"
          />
          <Text style={styles.unit}>g</Text>
          <Button label="Save vessel" onPress={() => void handleSave()} disabled={!canSave} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: spacing.gutter },
  subtitle: { ...type.body, color: colors.textSecondary, marginTop: spacing.md, marginBottom: spacing.md },
  exampleCard: { marginBottom: spacing.md },
  exampleText: { ...type.body, ...numeric, color: colors.text, textAlign: 'center' },
  rowCard: { marginBottom: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    gap: spacing.sm,
  },
  rowNamePress: { flex: 1, minHeight: minTouchTarget, justifyContent: 'center' },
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
