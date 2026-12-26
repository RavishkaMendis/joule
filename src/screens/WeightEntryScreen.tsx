// ═══════════════════════════════════════════════════════════════════════
// WeightEntryScreen — PRD §9.6: one number, plus an optional one-tap
// confounder chip row. Reached from Today's morning prompt (or, in the
// future, from a past-day edit) — the date is threaded through via route
// params rather than assumed to be today, so editing a past reading works
// the same way (PRD §10: everything editable forever).
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { Button, Card, ScreenHeader } from '../components/ui';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { formatDate, relativeDayLabel } from '../lib/localDate';
import { resolveCaptureDate } from '../lib/dateNav';
import * as weightRepo from '../db/repositories/weightRepo';
import { deleteWeighIn, logWeight, surprisingJumpFrom } from '../lib/weightEntryActions';
import { weightProblem } from '../lib/profileLimits';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatWeightKg } from '../lib/format';
import type { WeightLogRow } from '../db/types';
import { ConfounderChips } from '../components/ConfounderChips';
import type { Confounder } from '../engine/types';
import { parseRequiredNumber } from '../lib/numericInput';

type Nav = NativeStackNavigationProp<RootStackParamList, 'WeightEntry'>;
type Route = RouteProp<RootStackParamList, 'WeightEntry'>;

export function WeightEntryScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  // resolveCaptureDate, not a bare `?? today` — see dateNav.ts. Same
  // guarantee TodayScreen's own date controls give, applied at the route
  // param: a malformed or future-dated param can't reach a write here.
  // Latent rather than live when this was added (every caller passed an
  // already-clamped date), but React Navigation MERGES params into an
  // existing route instance, so a future refactor can bypass the caller's
  // guard silently — and there is no DB-layer backstop for the date.
  const date = resolveCaptureDate(route.params?.date);

  const [weightText, setWeightText] = useState('');
  const [confounder, setConfounder] = useState<Confounder | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [existing, setExisting] = useState<WeightLogRow | null>(null);
  const [triedSave, setTriedSave] = useState(false);
  const singleFlight = useSingleFlight();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await runAction('load that weigh-in', async () => {
        const row = await weightRepo.getByDate(await getDatabase(), date);
        if (!cancelled && row) {
          setExisting(row);
          setWeightText(String(row.weight_kg));
          setConfounder(row.confounder);
        }
      });
      if (!cancelled) setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [date]);

  const parsedWeight = parseRequiredNumber(weightText);
  const problem = weightProblem(weightText);

  const save = async (kg: number) => {
    setSaving(true);
    const ok = await runAction('save your weight', async () =>
      // An untouched reading keeps where it came from.
      logWeight(await getDatabase(), date, kg, confounder, kg === existing?.weight_kg ? existing.source : 'manual')
    );
    setSaving(false);
    if (!ok) return;
    haptics.success();
    navigation.goBack();
  };

  const handleSave = () =>
    singleFlight('save', async () => {
      setTriedSave(true);
      if (problem || !parsedWeight.valid) return;
      const kg = parsedWeight.value;
      let jumped: WeightLogRow | null = null;
      if (kg !== existing?.weight_kg) {
        await runAction('check that reading', async () => {
          jumped = await surprisingJumpFrom(await getDatabase(), date, kg);
        });
      }
      const from = jumped as WeightLogRow | null;
      if (!from) return save(kg);
      Alert.alert('Is that right?', `${formatWeightKg(kg)}, but ${formatDate(from.date)} was ${formatWeightKg(from.weight_kg)}.`, [
        { text: 'Change it', style: 'cancel' },
        { text: 'Save it', onPress: () => void singleFlight('save', () => save(kg)) },
      ]);
    });

  const handleDelete = () =>
    singleFlight('save', async () => {
      if (!existing) return;
      const ok = await runAction('delete that weigh-in', async () => deleteWeighIn(await getDatabase(), existing));
      if (ok) navigation.goBack();
    });

  if (!loaded) return <View style={styles.screen} />;

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={MODAL_KEYBOARD_BEHAVIOR}
    >
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <ScreenHeader title="Weight" subtitle={relativeDayLabel(date)} style={styles.header} />

      <Card style={styles.card}>
        <Text style={styles.cardLabel}>Weight, ideally first thing in the morning</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={weightText}
            onChangeText={setWeightText}
            keyboardType="decimal-pad"
            placeholder="0.0"
            placeholderTextColor={colors.textTertiary}
            selectTextOnFocus
            returnKeyType="done"
            autoFocus
            accessibilityLabel="Weight in kilograms"
          />
          <Text style={styles.unit}>kg</Text>
        </View>
        {triedSave && problem && (
          <Text style={styles.cardLabel} accessibilityLiveRegion="polite">
            {problem}
          </Text>
        )}
      </Card>

      <Card style={styles.card}>
        <ConfounderChips selected={confounder} onSelect={setConfounder} />
      </Card>

      <View style={styles.actions}>
        <Button label="Cancel" variant="secondary" onPress={() => navigation.goBack()} style={styles.cancelButton} />
        <Button
          label={saving ? 'Saving…' : 'Save'}
          onPress={() => void handleSave()}
          loading={saving}
          style={styles.saveButton}
        />
      </View>
      {existing && <Button label="Delete weigh-in" variant="ghost" onPress={() => void handleDelete()} fullWidth />}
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
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xl,
  },
  // ScreenHeader brings its own gutter; the screen already has one.
  header: {
    paddingHorizontal: 0,
    paddingBottom: spacing.md,
  },
  card: {
    marginBottom: spacing.sm,
  },
  cardLabel: {
    ...type.caption,
    color: colors.textSecondary,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  input: {
    ...type.display,
    ...numeric,
    color: colors.text,
    minWidth: 140,
    padding: 0,
    paddingVertical: spacing.xs,
  },
  unit: {
    ...type.h2,
    color: colors.textSecondary,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  cancelButton: {
    flex: 1,
  },
  saveButton: {
    flex: 2,
  },
});
