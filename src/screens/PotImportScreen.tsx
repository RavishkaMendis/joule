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
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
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
import { Button, Card } from '../components/ui';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatGrams, formatKcal } from '../lib/format';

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
  const once = useSingleFlight();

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
      console.error('[PotImport] read', e);
      setError('Couldn’t check your pots. Please try again.');
    }
  }, [codeText]);

  const handleImport = useCallback(
    (mode: 'new' | 'update') =>
      // One tap, one pot: a double tap used to add it twice.
      once('import', async () => {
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
                  // A code with no cooked weight must not wipe yours.
                  totalWeightG: decoded.totalWeightG ?? existing.total_weight_g,
                  servings: decoded.servings,
                })
              : await createPot(db, {
                  name: decoded.name,
                  totalWeightG: decoded.totalWeightG,
                  ingredients: decoded.ingredients,
                  servings: decoded.servings,
                });
          // Straight to the pot, on the day that was being browsed.
          navigation.replace('PotLogServing', { potId: pot.id, date });
        } catch (e) {
          console.error('[PotImport] import', e);
          setError('Couldn’t add this pot. Please try again.');
        } finally {
          setBusy(false);
        }
      }),
    [decoded, existing, navigation, date, once]
  );

  const totals = decoded ? sumPotIngredientTotals(decoded.ingredients) : null;
  const confidence = decoded ? computePotConfidenceSummary(decoded.ingredients) : null;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <Text style={styles.intro}>Paste the pot code you were sent. Nothing is saved until you choose.</Text>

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

        <Button
          label="Read code"
          variant="secondary"
          onPress={() => void handleReadCode()}
          disabled={codeText.trim().length === 0}
          fullWidth
          style={styles.readButton}
        />

        {error && <Text style={styles.errorText}>{error}</Text>}

        {decoded && totals && confidence && (
          <Card raised style={styles.preview}>
            <Text style={styles.previewSectionLabel}>This would add</Text>
            <Text style={styles.potName}>{decoded.name}</Text>

            <Text style={styles.previewLine}>
              {decoded.ingredients.length} {decoded.ingredients.length === 1 ? 'ingredient' : 'ingredients'} ·{' '}
              {formatKcal(totals.kcal)} · protein {round(totals.protein_g)} g · carbs {round(totals.carbs_g)} g · fat{' '}
              {round(totals.fat_g)} g
            </Text>

            {decoded.totalWeightG !== null ? (
              <Text style={styles.previewLine}>
                {formatGrams(decoded.totalWeightG)} cooked · {(totals.kcal / decoded.totalWeightG).toFixed(2)} kcal/g
              </Text>
            ) : (
              <Text style={styles.previewLine}>
                No cooked weight. You can still log it by portion.
                {existing && existing.total_weight_g !== null
                  ? ` Updating keeps yours (${formatGrams(existing.total_weight_g)}).`
                  : ''}
              </Text>
            )}

            {confidence.totalKcal > 0 && <Text style={styles.previewLine}>{formatPotConfidence(confidence)}</Text>}

            {existing && (
              <Text style={styles.collisionNote}>
                You already have a pot called “{existing.name}”. Update that one, or keep both.
              </Text>
            )}

            <View style={styles.actions}>
              <Button
                label={existing ? 'Add as a separate pot' : 'Add to my pots'}
                onPress={() => void handleImport('new')}
                loading={busy}
                fullWidth
              />
              {existing && (
                <Button
                  label={`Update “${existing.name}”`}
                  variant="secondary"
                  onPress={() => void handleImport('update')}
                  disabled={busy}
                  fullWidth
                />
              )}
              <Button
                label="Cancel"
                variant="ghost"
                onPress={() => {
                  setDecoded(null);
                  setExisting(null);
                }}
                disabled={busy}
                fullWidth
              />
            </View>

            {existing && (
              <Text style={styles.footnote}>
                Updating keeps what you’ve already served. Past servings won’t change.
              </Text>
            )}
          </Card>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, paddingBottom: spacing.xxl },
  intro: { ...type.body, color: colors.textSecondary, marginBottom: spacing.lg },
  codeInput: {
    ...type.caption,
    color: colors.text,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    minHeight: 112,
    textAlignVertical: 'top',
  },
  readButton: { marginTop: spacing.md },
  errorText: { ...type.bodySm, color: colors.textSecondary, marginTop: spacing.md },
  preview: { marginTop: spacing.xl },
  previewSectionLabel: { ...type.sectionLabel, color: colors.textTertiary, marginBottom: spacing.sm },
  potName: { ...type.h2, color: colors.text, marginBottom: spacing.sm },
  previewLine: { ...type.bodySm, color: colors.textSecondary, marginBottom: spacing.xs },
  collisionNote: { ...type.bodySm, color: colors.text, marginTop: spacing.md },
  actions: { marginTop: spacing.lg, gap: spacing.sm },
  footnote: { ...type.caption, color: colors.textSecondary, marginTop: spacing.md },
});
