// ═══════════════════════════════════════════════════════════════════════
// FoodBasisFields — the name / grams / per-100 g macro fields shared by the
// saved-food editor and each item of the saved-meal editor, so the two
// cannot drift into different ideas of what "edit a food" means.
//
// Macros are per 100 g because that is what the library stores; a live line
// underneath states what the numbers come to at the chosen grams, so nobody
// has to do the scaling in their head.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, numeric, radii, spacing, type, minTouchTarget } from '../lib/theme';
import { formatGrams, formatNumber } from '../lib/format';
import { basisFromTexts, type FoodBasisTexts } from '../lib/savedFoodActions';

type Props = {
  value: FoodBasisTexts;
  onChange: (next: FoodBasisTexts) => void;
  gramsLabel: string;
};

export function FoodBasisFields({ value, onChange, gramsLabel }: Props) {
  const set = (key: keyof FoodBasisTexts) => (text: string) => onChange({ ...value, [key]: text });
  const b = basisFromTexts(value);
  const f = b.grams / 100;
  const preview = [b.kcal_per_100g, b.protein_per_100g, b.carbs_per_100g, b.fat_per_100g].every(Number.isFinite) && Number.isFinite(f)
    ? `At ${formatGrams(b.grams)}: ${formatNumber(b.kcal_per_100g * f)} kcal · P${Math.round(b.protein_per_100g * f)} C${Math.round(b.carbs_per_100g * f)} F${Math.round(b.fat_per_100g * f)}`
    : null;

  return (
    <View>
      <Text style={styles.label}>Name</Text>
      <TextInput style={styles.input} value={value.name} onChangeText={set('name')} accessibilityLabel="Name" maxLength={120} placeholder="Name" placeholderTextColor={colors.textTertiary} />

      <Text style={styles.label}>{gramsLabel}</Text>
      <TextInput style={[styles.input, numeric]} value={value.grams} onChangeText={set('grams')} accessibilityLabel={gramsLabel} keyboardType="decimal-pad" selectTextOnFocus />

      <Text style={styles.sectionLabel}>Per 100 g</Text>
      <View style={styles.grid}>
        <Field label="kcal" value={value.kcal} onChangeText={set('kcal')} />
        <Field label="Protein g" value={value.protein} onChangeText={set('protein')} />
        <Field label="Carbs g" value={value.carbs} onChangeText={set('carbs')} />
        <Field label="Fat g" value={value.fat} onChangeText={set('fat')} />
      </View>
      {preview && <Text style={styles.preview}>{preview}</Text>}
    </View>
  );
}

function Field({ label, value, onChangeText }: { label: string; value: string; onChangeText: (t: string) => void }) {
  return (
    <View style={styles.gridCell}>
      <Text style={styles.cellLabel}>{label}</Text>
      <TextInput style={[styles.input, numeric]} value={value} onChangeText={onChangeText} accessibilityLabel={`${label} per 100 g`} keyboardType="decimal-pad" selectTextOnFocus />
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: colors.textSecondary, marginBottom: spacing.xs, marginTop: spacing.md },
  sectionLabel: { ...type.sectionLabel, color: colors.textSecondary, marginTop: spacing.lg, marginBottom: spacing.xs },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.md,
    minHeight: minTouchTarget,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  gridCell: { width: '48%' },
  cellLabel: { ...type.caption, color: colors.textSecondary, marginBottom: spacing.xs },
  preview: { ...type.caption, ...numeric, color: colors.textSecondary, marginTop: spacing.sm },
});
