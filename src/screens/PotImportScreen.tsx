// ═══════════════════════════════════════════════════════════════════════
// PotImportScreen — bring a pot across from another phone.
//
// The receiving end of src/lib/potShare.ts's code format. The other phone
// shares a pot, that code arrives over any messaging app, and this screen
// turns it back into a pot on this device.
//
// Two deliberate properties:
//
//   1. NOTHING IS WRITTEN UNTIL THE USER HAS SEEN WHAT IT WOULD CREATE.
//      Decoding produces a preview (name, ingredients, total kcal/macros,
//      how much of the energy came from a scanned source) and only then
//      does an import button appear. This is the same "there is always a
//      human beat before save" rule the five logging paths follow — a
//      pasted string is an input, not an instruction.
//
//   2. A NAME COLLISION IS A QUESTION, NOT A DUPLICATE. If a pot of the
//      same name already exists, the user picks between updating that
//      pot in place (`potActions.updatePot`, which preserves how much of
//      it has already been served and never rewrites a logged entry) and
//      adding a second, separate pot. Silently creating "Dal" twice is
//      how a pot list becomes unusable.
//
// The imported pot is a fresh batch on this device: nothing served yet,
// its own id, active. See potShare.ts's header for why the sender's
// remainder deliberately cannot travel.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { resolveCaptureDate } from '../lib/dateNav';
import * as potRepo from '../db/repositories/potRepo';
import {
  computePotConfidenceSummary,
  createPot,
  formatPotConfidence,
  sumPotIngredientTotals,
  updatePot,
} from '../lib/potActions';
import { decodePotCode, type DecodedPot } from '../lib/potShare';
import type { PotRow } from '../db/types';

type Nav = NativeStackNavigationProp<RootStackParamList, 'PotImport'>;
type Route = RouteProp<RootStackParamList, 'PotImport'>;

function round(n: number): number {
  return Math.round(n);
}

export function PotImportScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  // Backfill consistency: the day FoodsScreen was showing when "+ Import"
  // was tapped. Only used for the PotLogServing handoff below — importing
  // a pot itself is not day-scoped.
  const date = resolveCaptureDate(route.params?.date);
  const [codeText, setCodeText] = useState('');
  const [decoded, setDecoded] = useState<DecodedPot | null>(null);
  const [existing, setExisting] = useState<PotRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Editing the pasted text invalidates any preview on screen — otherwise
  // the user could edit the code after reading it and then import the
  // version they read a moment ago, which is not what the box says.
  const handleChangeText = useCallback((text: string) => {
    setCodeText(text);
    setDecoded(null);
    setExisting(null);
    setError(null);
  }, []);

  const handleReadCode = useCallback(async () => {
    setError(null);
    setExisting(null);
    setDecoded(null);

    let pot: DecodedPot;
    try {
      pot = decodePotCode(codeText);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }

    try {
      const db = await getDatabase();
      // Same-name check is case- and whitespace-insensitive: "Dal " and
      // "dal" are the same batch to a person, and the whole point of the
      // question is to stop the list filling with near-duplicates.
      const wanted = pot.name.trim().toLowerCase();
      const all = await potRepo.getAllPots(db);
      setExisting(all.find((p) => p.name.trim().toLowerCase() === wanted) ?? null);
      setDecoded(pot);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [codeText]);

  const handleImport = useCallback(
    async (mode: 'new' | 'update') => {
      if (!decoded) return;
      setBusy(true);
      setError(null);
      try {
        const db = await getDatabase();
        const pot =
          mode === 'update' && existing
            ? await updatePot(db, {
                id: existing.id,
                name: decoded.name,
                ingredients: decoded.ingredients,
                totalWeightG: decoded.totalWeightG,
              })
            : await createPot(db, {
                name: decoded.name,
                totalWeightG: decoded.totalWeightG,
                ingredients: decoded.ingredients,
              });
        // Straight to the pot itself, so the next thing the user can do is
        // the thing they actually wanted: weigh a serving out of it. The
        // handoff carries the browsed day — a serving is day-scoped even
        // though the import itself is not.
        navigation.replace('PotLogServing', { potId: pot.id, date });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [decoded, existing, navigation, date]
  );

  const totals = decoded ? sumPotIngredientTotals(decoded.ingredients) : null;
  const confidence = decoded ? computePotConfidenceSummary(decoded.ingredients) : null;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Text style={styles.intro}>
          Paste a pot code someone sent you. Nothing is added to your pots until you&apos;ve seen what it contains and
          chosen to import it.
        </Text>

        <TextInput
          style={styles.codeInput}
          value={codeText}
          onChangeText={handleChangeText}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="JOULE-POT/1/…"
          placeholderTextColor={colors.textTertiary}
          accessibilityLabel="Pot code"
        />

        <Pressable
          onPress={() => void handleReadCode()}
          disabled={codeText.trim().length === 0}
          style={[styles.readButton, codeText.trim().length === 0 && styles.buttonDisabled]}
          accessibilityRole="button"
        >
          <Text style={styles.readButtonText}>Read code</Text>
        </Pressable>

        {error && <Text style={styles.errorText}>{error}</Text>}

        {decoded && totals && confidence && (
          <View style={styles.preview}>
            <Text style={styles.previewSectionLabel}>This would add</Text>
            <Text style={styles.potName}>{decoded.name}</Text>

            <Text style={styles.previewLine}>
              {decoded.ingredients.length} {decoded.ingredients.length === 1 ? 'ingredient' : 'ingredients'} ·{' '}
              {round(totals.kcal).toLocaleString()} kcal · {round(totals.protein_g)}P / {round(totals.carbs_g)}C /{' '}
              {round(totals.fat_g)}F
            </Text>

            {decoded.totalWeightG !== null ? (
              <Text style={styles.previewLine}>
                {round(decoded.totalWeightG).toLocaleString()} g cooked —{' '}
                {Math.round((totals.kcal / decoded.totalWeightG) * 100) / 100} kcal/g
              </Text>
            ) : (
              <Text style={styles.previewLine}>
                No cooked weight yet — you&apos;ll add it when you first serve a portion.
              </Text>
            )}

            {confidence.totalKcal > 0 && (
              <Text style={styles.previewLine}>{formatPotConfidence(confidence)}</Text>
            )}

            {existing && (
              <Text style={styles.collisionNote}>
                You already have a pot called “{existing.name}”. Update that one, or keep both.
              </Text>
            )}

            <View style={styles.actions}>
              <Pressable
                onPress={() => void handleImport('new')}
                disabled={busy}
                style={[styles.primaryButton, busy && styles.buttonDisabled]}
                accessibilityRole="button"
              >
                <Text style={styles.primaryButtonText}>
                  {busy ? 'Adding…' : existing ? 'Add as a separate pot' : 'Add to my pots'}
                </Text>
              </Pressable>

              {existing && (
                <Pressable
                  onPress={() => void handleImport('update')}
                  disabled={busy}
                  style={[styles.secondaryButton, busy && styles.buttonDisabled]}
                  accessibilityRole="button"
                >
                  <Text style={styles.secondaryButtonText}>Update “{existing.name}”</Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => {
                  setDecoded(null);
                  setExisting(null);
                }}
                disabled={busy}
                style={styles.secondaryButton}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryButtonText}>Cancel</Text>
              </Pressable>
            </View>

            {existing && (
              <Text style={styles.footnote}>
                Updating keeps how much of your pot has already been served, and never changes a serving you&apos;ve
                already logged — only servings from here on use the new numbers.
              </Text>
            )}
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
  },
  intro: {
    ...type.body,
    color: colors.text,
    marginBottom: spacing.lg,
  },
  codeInput: {
    ...type.caption,
    color: colors.text,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: 96,
    textAlignVertical: 'top',
  },
  readButton: {
    marginTop: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  readButtonText: {
    ...type.bodyStrong,
    color: colors.text,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  errorText: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  preview: {
    marginTop: spacing.xl,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
  },
  previewSectionLabel: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  potName: {
    ...type.h2,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  previewLine: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.xs,
  },
  collisionNote: {
    ...type.caption,
    color: colors.text,
    marginTop: spacing.md,
  },
  actions: {
    marginTop: spacing.lg,
    gap: spacing.sm,
  },
  primaryButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  primaryButtonText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  secondaryButton: {
    borderRadius: radii.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryButtonText: {
    ...type.body,
    color: colors.text,
  },
  footnote: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.md,
  },
});