// Pill — a selectable chip (filters, meal types, confounder tags). Selected
// state is an accent wash + accent border, with the label staying `text`
// colour so selection never depends on colour alone (the border and the
// `selected` accessibility state carry it too). A selection haptic fires on
// press.

import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';
import { colors, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';

export type PillProps = {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

const HEIGHT = 40;
const SLOP = (minTouchTarget - HEIGHT) / 2;

export function Pill({ label, selected = false, onPress, disabled = false, testID, style }: PillProps) {
  return (
    <Pressable
      testID={testID}
      onPress={() => {
        haptics.selection();
        onPress?.();
      }}
      disabled={disabled}
      hitSlop={{ top: SLOP, bottom: SLOP }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      style={({ pressed }) => [
        styles.base,
        selected && styles.selected,
        pressed && !selected && styles.pressed,
        disabled && styles.disabled,
        style,
      ]}
    >
      <Text style={[type.label, styles.label]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export const pillStyles = StyleSheet.create({
  base: {
    height: HEIGHT,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  selected: {
    backgroundColor: colors.accentSubtle,
    borderColor: colors.accent,
  },
  pressed: { backgroundColor: colors.surfaceRaised },
  disabled: { opacity: 0.4 },
  label: { color: colors.text },
});
const styles = pillStyles;
