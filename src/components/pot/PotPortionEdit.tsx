// Editing a portion that's already in the food log. It is changed as a portion:
// there may be no weight at all, so a grams box would mean nothing. Calories
// and macros scale with the share, and the pot gets the difference back.

import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { FoodEntryRow, MealType, PotRow } from '../../db/types';
import * as foodRepo from '../../db/repositories/foodRepo';
import * as potRepo from '../../db/repositories/potRepo';
import { getDatabase } from '../../lib/db';
import { deleteFoodEntry } from '../../lib/foodEntryActions';
import { MEAL_TYPES, MEAL_TYPE_LABEL } from '../../lib/mealType';
import { runAction } from '../../lib/runAction';
import { colors, spacing, type } from '../../lib/theme';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { Button, Pill } from '../ui';
import { PortionPicker } from './PortionPicker';

export function PotPortionEdit({ entry }: { entry: FoodEntryRow }) {
  const navigation = useNavigation();
  const once = useSingleFlight();
  const was = entry.pot_fraction as number;
  const [pot, setPot] = useState<PotRow | null>(null);
  const [fraction, setFraction] = useState(was);
  const [mealType, setMealType] = useState<MealType | null>(entry.meal_type ?? null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    void runAction('open that pot', async () => {
      if (entry.pot_id) setPot(await potRepo.getPot(await getDatabase(), entry.pot_id));
    });
  }, [entry.pot_id]);

  const ratio = fraction / was;
  const write = (what: string, action: () => Promise<unknown>) =>
    once('write', async () => {
      setProblem(null);
      if (await runAction(what, action)) navigation.goBack();
      else setProblem(`Couldn’t ${what}. Please try again.`);
    });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.name} accessibilityRole="header">
        {entry.name}
      </Text>
      <PortionPicker
        fraction={fraction}
        onChange={setFraction}
        servings={pot?.servings}
        // What this entry already holds counts as available to it.
        left={pot ? Math.min(1, potRepo.potFractionLeft(pot) + was) : 1}
        totals={{ kcal: entry.kcal / was, protein_g: entry.protein_g / was }}
      />
      <Text style={styles.label}>Meal</Text>
      <View style={styles.meals}>
        {MEAL_TYPES.map((t) => (
          <Pill key={t} label={MEAL_TYPE_LABEL[t]} selected={t === mealType} onPress={() => setMealType(t === mealType ? null : t)} />
        ))}
      </View>
      {problem && <Text style={styles.problem}>{problem}</Text>}
      <Button
        label="Save"
        fullWidth
        style={styles.button}
        onPress={() =>
          void write('save that change', async () =>
            foodRepo.updateEntry(await getDatabase(), entry.id, {
              pot_fraction: fraction,
              grams: entry.grams * ratio,
              kcal: entry.kcal * ratio,
              protein_g: entry.protein_g * ratio,
              carbs_g: entry.carbs_g * ratio,
              fat_g: entry.fat_g * ratio,
              meal_type: mealType,
            })
          )
        }
      />
      <Button
        label="Delete from food log"
        variant="ghost"
        fullWidth
        onPress={() => void write('delete that', async () => deleteFoodEntry(await getDatabase(), entry.id))}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg },
  name: { ...type.h1, color: colors.text, marginBottom: spacing.md },
  label: { ...type.sectionLabel, color: colors.textTertiary, marginTop: spacing.lg, marginBottom: spacing.sm },
  meals: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  problem: { ...type.bodySm, color: colors.textSecondary, marginTop: spacing.md },
  button: { marginTop: spacing.lg, marginBottom: spacing.sm },
});
