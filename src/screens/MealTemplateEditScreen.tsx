// ═══════════════════════════════════════════════════════════════════════
// MealTemplateEditScreen — edit or delete one saved meal (Foods -> Meals ->
// Edit): rename it, change any item's grams or per-100 g macros, drop items.
//
// Writes `meal_template`/`template_item` only (mealTemplateActions.
// updateTemplate). Meals already logged from it are snapshots and stay as
// they were eaten. Plain pushed route -> SCREEN_KEYBOARD_BEHAVIOR.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { FoodBasisFields } from '../components/FoodBasisFields';
import {
  deleteTemplate,
  draftFromTemplateItem,
  getTemplateForEdit,
  templateTotals,
  updateTemplate,
  validateTemplateDraft,
  type TemplateItemDraft,
} from '../lib/mealTemplateActions';
import { basisFromTexts, textsFromBasis, type FoodBasisTexts } from '../lib/savedFoodActions';

type Nav = NativeStackNavigationProp<RootStackParamList, 'MealTemplateEdit'>;
type Route = RouteProp<RootStackParamList, 'MealTemplateEdit'>;

/** An item while it is being edited: its stored identity/provenance plus the raw text fields. */
type EditableItem = { key: string; base: TemplateItemDraft; texts: FoodBasisTexts };

function toDraft(item: EditableItem): TemplateItemDraft {
  const b = basisFromTexts(item.texts);
  return {
    ...item.base,
    name: b.name,
    grams: b.grams,
    kcal_per_100g: b.kcal_per_100g,
    protein_per_100g: b.protein_per_100g,
    carbs_per_100g: b.carbs_per_100g,
    fat_per_100g: b.fat_per_100g,
  };
}

export function MealTemplateEditScreen() {
  const navigation = useNavigation<Nav>();
  const { templateId } = useRoute<Route>().params;
  const [name, setName] = useState<string | null>(null);
  const [items, setItems] = useState<EditableItem[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const db = await getDatabase();
      const loaded = await getTemplateForEdit(db, templateId);
      if (!loaded) {
        navigation.goBack();
        return;
      }
      setName(loaded.template.name);
      setItems(
        loaded.items.map((row) => {
          const base = draftFromTemplateItem(row);
          return { key: row.id, base, texts: textsFromBasis(base) };
        })
      );
    })();
  }, [templateId, navigation]);

  const drafts = items.map(toDraft);
  const problem = name === null ? null : validateTemplateDraft(name, drafts);
  const totals = templateTotals(drafts.filter((d) => Number.isFinite(d.grams) && Number.isFinite(d.kcal_per_100g)));

  const handleSave = useCallback(async () => {
    if (name === null || problem) return;
    setSaving(true);
    try {
      const db = await getDatabase();
      await updateTemplate(db, templateId, name, items.map(toDraft));
      navigation.goBack();
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [name, problem, templateId, items, navigation]);

  const handleDelete = useCallback(() => {
    Alert.alert('Delete this saved meal?', 'Meals you already logged from it stay in your log, unchanged.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        onPress: () => {
          void (async () => {
            const db = await getDatabase();
            await deleteTemplate(db, templateId);
            navigation.goBack();
          })();
        },
      },
    ]);
  }, [templateId, navigation]);

  if (name === null) return <View style={styles.screen} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Meal name</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} placeholder="Meal name" placeholderTextColor={colors.textTertiary} />

        {items.map((item, index) => (
          <View key={item.key} style={styles.itemCard}>
            <View style={styles.itemHeader}>
              <Text style={styles.itemTitle}>Item {index + 1}</Text>
              {items.length > 1 && (
                <Pressable
                  onPress={() => setItems((prev) => prev.filter((p) => p.key !== item.key))}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.texts.name || `item ${index + 1}`}`}
                >
                  <Text style={styles.removeText}>Remove</Text>
                </Pressable>
              )}
            </View>
            <FoodBasisFields
              value={item.texts}
              gramsLabel="Grams in this meal"
              onChange={(next) => setItems((prev) => prev.map((p) => (p.key === item.key ? { ...p, texts: next } : p)))}
            />
          </View>
        ))}

        <Text style={styles.total}>
          Whole meal: {Math.round(totals.kcal)} kcal · P{Math.round(totals.protein_g)} C{Math.round(totals.carbs_g)} F{Math.round(totals.fat_g)}
        </Text>
        <Text style={styles.note}>Changes apply the next time you log this meal. Anything you already logged keeps the numbers it was logged with.</Text>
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
          <Text style={styles.secondaryText}>Delete saved meal</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingBottom: 96 },
  label: { ...type.caption, color: colors.textSecondary, marginBottom: spacing.xs },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: minTouchTarget,
  },
  itemCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  itemHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { ...type.sectionLabel, color: colors.textSecondary },
  removeText: { ...type.body, color: colors.accent },
  total: { ...type.bodyStrong, ...numeric, color: colors.text, marginTop: spacing.xl },
  note: { ...type.caption, color: colors.textSecondary, marginTop: spacing.sm },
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
