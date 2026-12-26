// How much of the batch: preset fractions, what's left, or − / + steps.
// Needs no scale: calories come from the ingredients.

import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../../lib/theme';
import { formatGrams, formatKcal } from '../../lib/format';
import { describePortion, PORTION_PRESETS, stepPortion } from '../../lib/potPortion';
import { Pill } from '../ui';

type Props = {
  /** Share of the batch chosen, or null for nothing yet. */
  fraction: number | null;
  onChange: (fraction: number) => void;
  servings: number | null | undefined;
  /** Share of the batch still there. */
  left: number;
  totals: { kcal: number; protein_g: number };
  /** The screen shows the calories itself, next to its button. */
  hideEstimate?: boolean;
};

const same = (a: number | null, b: number): boolean => a !== null && Math.abs(a - b) < 0.001;

export function PortionPicker({ fraction, onChange, servings, left, totals, hideEstimate }: Props) {
  const some = left > 0.005;
  const allLabel = left > 0.999 ? 'All of it' : 'All that’s left';
  return (
    <View>
      <View style={styles.pills}>
        {servings ? <Pill label="1 serving" selected={same(fraction, 1 / servings)} onPress={() => onChange(Math.min(1, 1 / servings))} /> : null}
        {PORTION_PRESETS.map((p) => (
          <Pill key={p.label} label={p.label} selected={same(fraction, p.fraction)} onPress={() => onChange(p.fraction)} />
        ))}
        {some ? <Pill label={allLabel} selected={same(fraction, left)} onPress={() => onChange(left)} /> : null}
      </View>

      <View style={styles.stepper}>
        <StepButton icon="remove" label="Less" onPress={() => onChange(stepPortion(fraction, -1, servings))} />
        <Text style={styles.amount} accessibilityLiveRegion="polite">
          {fraction === null ? 'Choose how much' : describePortion(fraction, servings)}
        </Text>
        <StepButton icon="add" label="More" onPress={() => onChange(stepPortion(fraction, 1, servings))} />
      </View>

      {fraction !== null && !hideEstimate && (
        <Text style={styles.estimate}>
          About {formatKcal(fraction * totals.kcal)} · protein {formatGrams(fraction * totals.protein_g)}
        </Text>
      )}
      {fraction !== null && fraction > left + 0.001 && (
        <Text style={styles.note}>That’s more than what’s left. The full amount will be logged.</Text>
      )}
    </View>
  );
}

function StepButton({ icon, label, onPress }: { icon: 'add' | 'remove'; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.step, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={22} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md },
  step: {
    width: minTouchTarget,
    height: minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  amount: { ...type.h2, ...numeric, color: colors.text, flex: 1, textAlign: 'center' },
  estimate: { ...type.body, ...numeric, color: colors.textSecondary, marginTop: spacing.md },
  note: { ...type.small, color: colors.textSecondary, marginTop: spacing.sm },
});
