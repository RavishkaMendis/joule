// ═══════════════════════════════════════════════════════════════════════
// SavedFoodEditScreen — edit or delete one saved food (Foods tab -> Edit).
//
// Writes `saved_food` only (src/lib/savedFoodActions.ts). Entries already
// logged from this food keep the grams and macros they were logged with —
// the screen says so, because "I fixed the calories, did my past days
// change?" is the first thing anyone wonders. Plain pushed route, so
// SCREEN_KEYBOARD_BEHAVIOR (CLAUDE.md: the route decides, not the screen).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as foodRepo from '../db/repositories/foodRepo';
import { FoodBasisFields } from '../components/FoodBasisFields';
import { Button, Card } from '../components/ui';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import {
  basisFromTexts,
  basisKeepingExact,
  deleteSavedFoodById,
  textsFromBasis,
  updateSavedFoodDetails,
  validateFoodBasis,
  type FoodBasisTexts,
} from '../lib/savedFoodActions';

type Nav = NativeStackNavigationProp<RootStackParamList, 'SavedFoodEdit'>;
type Route = RouteProp<RootStackParamList, 'SavedFoodEdit'>;

export function SavedFoodEditScreen() {
  const navigation = useNavigation<Nav>();
  const { savedFoodId } = useRoute<Route>().params;
  const [texts, setTexts] = useState<FoodBasisTexts | null>(null);
  const [saving, setSaving] = useState(false);
  const [original, setOriginal] = useState<Parameters<typeof textsFromBasis>[0] | null>(null);
  const singleFlight = useSingleFlight();

  useEffect(() => {
    void (async () => {
      const db = await getDatabase();
      const food = await foodRepo.getSavedFood(db, savedFoodId);
      if (!food) {
        navigation.goBack();
        return;
      }
      const basis = { ...food, grams: food.default_grams };
      setOriginal(basis);
      setTexts(textsFromBasis(basis));
    })();
  }, [savedFoodId, navigation]);

  const problem = texts ? validateFoodBasis(basisFromTexts(texts)) : null;

  const handleSave = useCallback(
    () =>
      singleFlight('save', async () => {
        if (!texts || !original || problem) return;
        const b = basisKeepingExact(texts, original);
        setSaving(true);
        const ok = await runAction('save this food', async () =>
          updateSavedFoodDetails(await getDatabase(), savedFoodId, {
            name: b.name,
            default_grams: b.grams,
            kcal_per_100g: b.kcal_per_100g,
            protein_per_100g: b.protein_per_100g,
            carbs_per_100g: b.carbs_per_100g,
            fat_per_100g: b.fat_per_100g,
          })
        );
        setSaving(false);
        if (ok) navigation.goBack();
      }),
    [singleFlight, texts, original, problem, savedFoodId, navigation]
  );

  const handleDelete = useCallback(() => {
    Alert.alert('Delete this saved food?', 'Food you already logged from it stays in your log, unchanged.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        onPress: () =>
          void singleFlight('delete', async () => {
            const ok = await runAction('delete this food', async () =>
              deleteSavedFoodById(await getDatabase(), savedFoodId)
            );
            if (ok) navigation.goBack();
          }),
      },
    ]);
  }, [singleFlight, savedFoodId, navigation]);

  if (!texts) return <View style={styles.screen} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Card>
          <FoodBasisFields value={texts} onChange={setTexts} gramsLabel="Default serving (g)" />
        </Card>
        <Text style={styles.note}>Food you’ve already logged doesn’t change.</Text>
        {problem && <Text style={styles.problem}>{problem}</Text>}
        <View style={styles.actions}>
          <Button label="Save" onPress={() => void handleSave()} loading={saving} disabled={problem !== null} fullWidth />
          <Button label="Delete saved food" variant="ghost" onPress={handleDelete} fullWidth />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, paddingBottom: 96 },
  note: { ...type.caption, color: colors.textSecondary, marginTop: spacing.md, paddingHorizontal: spacing.xs },
  problem: { ...type.caption, color: colors.text, marginTop: spacing.md, paddingHorizontal: spacing.xs },
  actions: { marginTop: spacing.xl, gap: spacing.sm },
});
