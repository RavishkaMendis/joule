// ═══════════════════════════════════════════════════════════════════════
// DataHealthScreen ("Check my entries") — lists logged food whose numbers
// can't all be right, with a fix worked out from protein, carbs and fat.
//
// Nothing here writes on its own: every change is a tap on a button that names
// the new number, with Undo, or a confirmed "change all". Fixes go through
// foodRepo so the day's total is rebuilt.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card, ScreenHeader } from '../components/ui';
import * as foodRepo from '../db/repositories/foodRepo';
import * as intakeRepo from '../db/repositories/intakeRepo';
import { scanFoodEntriesForDataHealth, type DataHealthCategory, type DataHealthFinding } from '../lib/dataHealth';
import { inTransaction } from '../lib/transaction';
import { formatDate } from '../lib/localDate';
import { formatKcal } from '../lib/format';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';

const CATEGORY_LABEL: Record<DataHealthCategory, string> = {
  implausible_values: 'Negative or missing number',
  implausible_density: 'Too many calories per gram',
  zero_energy_with_macros: 'No calories',
  atwater_mismatch: 'Calories don’t match',
};

export function DataHealthScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'DataHealth'>>();
  const [findings, setFindings] = useState<DataHealthFinding[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const singleFlight = useSingleFlight();

  const load = useCallback(async () => {
    try {
      const db = await getDatabase();
      const entries = await foodRepo.getEntriesInRange(db, '0001-01-01', '9999-12-31');
      setFindings(scanFoodEntriesForDataHealth(entries));
      setFailed(false);
    } catch (e) {
      console.error('[dataHealth]', e);
      setFailed(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const change = (what: string, work: () => Promise<void>) =>
    void singleFlight('change', async () => {
      setBusy(true);
      await runAction(what, work);
      await load();
      setBusy(false);
    });

  const setKcal = async (changes: { id: string; kcal: number }[]) => {
    const db = await getDatabase();
    await inTransaction(db, async () => {
      for (const c of changes) await foodRepo.applyEntryPatch(db, c.id, { kcal: c.kcal });
    });
  };

  const applyWithUndo = (targets: DataHealthFinding[], message: string) => {
    const before = targets.map((f) => ({ id: f.entry.id, kcal: f.statedKcal }));
    change('change that entry', async () => {
      await setKcal(targets.map((f) => ({ id: f.entry.id, kcal: f.suggestedKcal as number })));
      showToast(message, {
        actionLabel: 'Undo',
        onAction: () => change('undo that', () => setKcal(before)),
      });
    });
  };

  const bulk = (findings ?? []).filter((f) => f.bulkSafe && f.suggestedKcal !== null);
  const bulkNoun = `${bulk.length} ${bulk.length === 1 ? 'entry' : 'entries'}`;

  const handleChangeAll = () => {
    Alert.alert(
      `Change ${bulkNoun}?`,
      'Their calories are replaced with the figure from protein, carbs and fat. You can undo straight after, or edit any entry later.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: `Change ${bulkNoun}`, onPress: () => applyWithUndo(bulk, `Changed ${bulkNoun}`) },
      ]
    );
  };

  const handleRecompute = () =>
    change('add up your daily totals', async () => {
      const { daysTouched } = await intakeRepo.recomputeAllDays(await getDatabase());
      showToast(daysTouched === 0 ? 'Nothing logged yet' : `Added up ${daysTouched} ${daysTouched === 1 ? 'day' : 'days'} again`);
    });

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader title="Check my entries" info="dataHealth" style={styles.header} />

        {failed ? (
          <>
            <Text style={styles.status}>Couldn’t check your entries.</Text>
            <Button label="Try again" variant="secondary" onPress={() => void load()} />
          </>
        ) : findings === null ? (
          <Text style={styles.status}>Checking your food log…</Text>
        ) : findings.length === 0 ? (
          <Text style={styles.status}>Nothing looks wrong.</Text>
        ) : (
          <>
            <Text style={styles.status}>
              {findings.length} {findings.length === 1 ? 'entry' : 'entries'} to look at.
            </Text>
            {bulk.length > 1 ? (
              <Button label={`Change all ${bulk.length}`} onPress={handleChangeAll} disabled={busy} fullWidth />
            ) : null}
            {findings.map((finding) => (
              <Card key={finding.entry.id} style={styles.card}>
                <View style={styles.cardHead}>
                  <Text style={[type.bodyStrong, styles.name]}>{finding.entry.name}</Text>
                  <Text style={[type.caption, styles.quiet]}>{formatDate(finding.entry.date)}</Text>
                </View>
                <Text style={[type.label, styles.name]}>{CATEGORY_LABEL[finding.category]}</Text>
                <Text style={[type.caption, styles.quiet]}>{finding.message}</Text>
                <Text style={[type.caption, styles.name, numeric]}>Now: {formatKcal(finding.statedKcal)}</Text>
                {finding.suggestedKcal !== null ? (
                  <>
                    <Text style={[type.caption, styles.name, numeric]}>
                      From protein, carbs and fat: {formatKcal(finding.suggestedKcal)}
                    </Text>
                    <Button
                      label={`Change to ${formatKcal(finding.suggestedKcal)}`}
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onPress={() => applyWithUndo([finding], `Changed ${finding.entry.name}`)}
                    />
                  </>
                ) : null}
                <Button
                  label="Edit entry"
                  variant="ghost"
                  size="sm"
                  onPress={() => navigation.navigate('FoodEntry', { date: finding.entry.date, entryId: finding.entry.id })}
                />
              </Card>
            ))}
          </>
        )}

        <Button
          label="Add up daily totals again"
          variant="ghost"
          onPress={handleRecompute}
          disabled={busy}
          fullWidth
          accessibilityHint="Rebuilds each day’s total from the food logged on it"
          style={styles.recompute}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  header: { paddingHorizontal: 0 },
  status: { ...type.body, color: colors.text, marginBottom: spacing.cozy },
  card: { marginTop: spacing.cozy, gap: spacing.xs },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm },
  name: { color: colors.text, flexShrink: 1 },
  quiet: { color: colors.textSecondary },
  recompute: { marginTop: spacing.xl },
});
