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
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as foodRepo from '../db/repositories/foodRepo';
import { FoodBasisFields } from '../components/FoodBasisFields';
import {
  basisFromTexts,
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

  useEffect(() => {
    void (async () => {
      const db = await getDatabase();
      const food = await foodRepo.getSavedFood(db, savedFoodId);
      if (!food) {
        navigation.goBack();
        return;
      }
      setTexts(textsFromBasis({ ...food, grams: food.default_grams }));
    })();
  }, [savedFoodId, navigation]);

  const problem = texts ? validateFoodBasis(basisFromTexts(texts)) : null;

  const handleSave = useCallback(async () => {
    if (!texts || problem) return;
    const b = basisFromTexts(texts);
    setSaving(true);
    try {
      const db = await getDatabase();
      await updateSavedFoodDetails(db, savedFoodId, {
        name: b.name,
        default_grams: b.grams,
        kcal_per_100g: b.kcal_per_100g,
        protein_per_100g: b.protein_per_100g,
        carbs_per_100g: b.carbs_per_100g,
        fat_per_100g: b.fat_per_100g,
      });
      navigation.goBack();
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [texts, problem, savedFoodId, navigation]);

  const handleDelete = useCallback(() => {
    Alert.alert('Delete this saved food?', 'Food you already logged from it stays in your log, unchanged.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        onPress: () => {
          void (async () => {
            const db = await getDatabase();
            await deleteSavedFoodById(db, savedFoodId);
            navigation.goBack();
          })();
        },
      },
    ]);
  }, [savedFoodId, navigation]);

  if (!texts) return <View style={styles.screen} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <FoodBasisFields value={texts} onChange={setTexts} gramsLabel="Default serving (g)" />
        <Text style={styles.note}>Changes apply to future servings only. Anything you already logged keeps the numbers it was logged with.</Text>
        {problem && <Text style={styles.problem}>{problem}</Text>}
        <Pressable
          onPress={() => void handleSave()}
          disabled={saving || problem !== null}
          style={[styles.primary, (saving || problem !== null) && styles.disabled]}
          accessibilityRole="button"
        >
          <Text style={styles.primaryText}>Save</Text>
        </Pressable>
        <Pressable onPress={handleDelete} style={styles.secondary} accessibilityRole="button">
          <Text style={styles.secondaryText}>Delete saved food</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: 96 },
  note: { ...type.caption, color: colors.textSecondary, marginTop: spacing.lg },
  problem: { ...type.caption, color: colors.text, marginTop: spacing.md },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radii.md,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xl,
  },
  primaryText: { ...type.bodyStrong, color: colors.background },
  secondary: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  secondaryText: { ...type.body, color: colors.text },
  disabled: { opacity: 0.4 },
});
