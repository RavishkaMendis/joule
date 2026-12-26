// ═══════════════════════════════════════════════════════════════════════
// MealTemplateEditScreen — edit or delete one saved meal (Foods -> Meals ->
// Edit): rename it, change any item's grams or per-100 g macros, drop items,
// or add one — from the saved-food library, or typed by hand.
//
// Writes `meal_template`/`template_item` only (mealTemplateActions.
// updateTemplate). Meals already logged from it are snapshots and stay as
// they were eaten. Plain pushed route -> SCREEN_KEYBOARD_BEHAVIOR.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { FoodBasisFields } from '../components/FoodBasisFields';
import { Button, Card, ListRow, SectionHeader } from '../components/ui';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { formatGrams, formatKcal, formatNumber } from '../lib/format';
import * as foodRepo from '../db/repositories/foodRepo';
import type { SavedFoodRow } from '../db/types';
import {
  deleteTemplate,
  draftFromTemplateItem,
  getTemplateForEdit,
  templateTotals,
  updateTemplate,
  validateTemplateDraft,
  type TemplateItemDraft,
} from '../lib/mealTemplateActions';
import { basisKeepingExact, textsFromBasis, type FoodBasisTexts } from '../lib/savedFoodActions';

let nextKey = 0;
const newKey = () => `new-${nextKey++}`;

type Nav = NativeStackNavigationProp<RootStackParamList, 'MealTemplateEdit'>;
type Route = RouteProp<RootStackParamList, 'MealTemplateEdit'>;

/** An item while it is being edited: its stored identity/provenance plus the raw text fields. */
type EditableItem = { key: string; base: TemplateItemDraft; texts: FoodBasisTexts };

function toDraft(item: EditableItem): TemplateItemDraft {
  // Untouched fields keep their exact stored values (NaN for a new blank row).
  const b = basisKeepingExact(item.texts, item.base);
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
  const singleFlight = useSingleFlight();
  // "Add item" picker: closed (null) or open with a search query and its saved-food matches.
  const [picker, setPicker] = useState<{ query: string; results: SavedFoodRow[] } | null>(null);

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

  const handleSave = useCallback(
    () =>
      singleFlight('save', async () => {
        if (name === null || problem) return;
        setSaving(true);
        const ok = await runAction('save this meal', async () =>
          updateTemplate(await getDatabase(), templateId, name, items.map(toDraft))
        );
        setSaving(false);
        if (ok) navigation.goBack();
      }),
    [singleFlight, name, problem, templateId, items, navigation]
  );

  const searchFoods = useCallback(async (query: string) => {
    const db = await getDatabase();
    const results = (await foodRepo.searchSavedFood(db, query.trim())).slice(0, 8);
    setPicker({ query, results });
  }, []);

  const openPicker = useCallback(() => void searchFoods(''), [searchFoods]);

  const addSavedFood = useCallback((food: SavedFoodRow) => {
    // A new item has no stored id (updateTemplate mints one). Provenance is
    // carried over so a low-confidence food is not laundered into `exact`.
    const base: TemplateItemDraft = {
      id: null,
      name: food.name,
      grams: food.default_grams,
      kcal_per_100g: food.kcal_per_100g,
      protein_per_100g: food.protein_per_100g,
      carbs_per_100g: food.carbs_per_100g,
      fat_per_100g: food.fat_per_100g,
      confidence: food.confidence ?? 'high',
      source: 'manual',
    };
    setItems((prev) => [...prev, { key: newKey(), base, texts: textsFromBasis(base) }]);
    setPicker(null);
  }, []);

  const addManualItem = useCallback(() => {
    const base: TemplateItemDraft = {
      id: null,
      name: '',
      grams: NaN,
      kcal_per_100g: NaN,
      protein_per_100g: NaN,
      carbs_per_100g: NaN,
      fat_per_100g: NaN,
      confidence: 'high',
      source: 'manual',
    };
    // Blank fields, never 0: validateFoodBasis refuses until each is filled.
    setItems((prev) => [...prev, { key: newKey(), base, texts: { name: '', grams: '', kcal: '', protein: '', carbs: '', fat: '' } }]);
    setPicker(null);
  }, []);

  const handleDelete = useCallback(() => {
    Alert.alert('Delete this saved meal?', 'Meals you already logged from it stay in your log, unchanged.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        onPress: () =>
          void singleFlight('delete', async () => {
            const ok = await runAction('delete this meal', async () => deleteTemplate(await getDatabase(), templateId));
            if (ok) navigation.goBack();
          }),
      },
    ]);
  }, [singleFlight, templateId, navigation]);

  if (name === null) return <View style={styles.screen} />;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>Meal name</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} accessibilityLabel="Meal name" maxLength={120} placeholder="Meal name" placeholderTextColor={colors.textTertiary} />

        {items.map((item, index) => (
          <Card key={item.key} style={styles.itemCard}>
            <View style={styles.itemHeader}>
              <Text style={styles.itemTitle}>Item {index + 1}</Text>
              {items.length > 1 && (
                <Button
                  label="Remove"
                  variant="ghost"
                  size="sm"
                  onPress={() => setItems((prev) => prev.filter((p) => p.key !== item.key))}
                  accessibilityHint={`Remove ${item.texts.name || `item ${index + 1}`}`}
                />
              )}
            </View>
            <FoodBasisFields
              value={item.texts}
              gramsLabel="Grams in this meal"
              onChange={(next) => setItems((prev) => prev.map((p) => (p.key === item.key ? { ...p, texts: next } : p)))}
            />
          </Card>
        ))}

        {picker ? (
          <Card style={styles.itemCard}>
            <Text style={styles.itemTitle}>Add an item</Text>
            <TextInput
              style={[styles.input, styles.pickerSearch]}
              value={picker.query}
              onChangeText={(t) => void searchFoods(t)}
              accessibilityLabel="Search saved foods"
              placeholder="Search saved foods"
              placeholderTextColor={colors.textTertiary}
              returnKeyType="search"
              autoFocus
            />
            {picker.results.length === 0 ? (
              <Text style={styles.note}>No saved foods match.</Text>
            ) : (
              <View style={styles.pickerList}>
                {picker.results.map((food, i) => (
                  <ListRow
                    key={food.id}
                    title={food.name}
                    subtitle={`${formatNumber(food.kcal_per_100g)} kcal per 100 g`}
                    value={formatGrams(food.default_grams)}
                    divider={i < picker.results.length - 1}
                    onPress={() => addSavedFood(food)}
                    accessibilityHint={`Add ${food.name} to this meal`}
                  />
                ))}
              </View>
            )}
            <View style={styles.pickerActions}>
              <Button label="Enter manually" variant="secondary" size="sm" onPress={addManualItem} style={styles.flex} />
              <Button label="Cancel" variant="ghost" size="sm" onPress={() => setPicker(null)} />
            </View>
          </Card>
        ) : (
          <Button label="Add item" variant="secondary" onPress={openPicker} fullWidth style={styles.addButton} />
        )}

        <SectionHeader title="Whole meal" />
        <Text style={styles.total}>
          {formatKcal(totals.kcal)} · P{formatNumber(totals.protein_g)} C{formatNumber(totals.carbs_g)} F{formatNumber(totals.fat_g)}
        </Text>
        <Text style={styles.note}>Meals you’ve already logged don’t change.</Text>
        {problem && <Text style={styles.problem}>{problem}</Text>}

        <View style={styles.actions}>
          <Button label="Save" onPress={() => void handleSave()} loading={saving} disabled={problem !== null} fullWidth />
          <Button label="Delete saved meal" variant="ghost" onPress={handleDelete} fullWidth />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, paddingBottom: 96 },
  flex: { flex: 1 },
  label: { ...type.caption, color: colors.textSecondary, marginBottom: spacing.xs },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: minTouchTarget,
  },
  itemCard: { marginTop: spacing.md },
  itemHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemTitle: { ...type.sectionLabel, color: colors.textTertiary },
  pickerSearch: { backgroundColor: colors.surfaceAlt, marginTop: spacing.sm },
  pickerList: { marginTop: spacing.sm, marginHorizontal: -spacing.md },
  pickerActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  addButton: { marginTop: spacing.md },
  total: { ...type.figure, ...numeric, color: colors.text, paddingHorizontal: spacing.xs },
  note: { ...type.caption, color: colors.textSecondary, marginTop: spacing.sm, paddingHorizontal: spacing.xs },
  problem: { ...type.caption, color: colors.text, marginTop: spacing.md, paddingHorizontal: spacing.xs },
  actions: { marginTop: spacing.xl, gap: spacing.sm },
});
