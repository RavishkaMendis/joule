// StatNumber — a big tabular number with its unit and label. The unit is
// always drawn (a range's band lives in it: "± 90 kcal"), always
// `textSecondary`, and always smaller than the figure. The spoken label is
// derived from label + value + unit so a screen reader can never announce a
// bare figure when a band was supplied.

import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';

export type StatNumberSize = 'hero' | 'lg' | 'md';

export type StatNumberProps = {
  value: string | number;
  unit?: string;
  label?: string;
  size?: StatNumberSize;
  align?: 'left' | 'center';
  style?: StyleProp<ViewStyle>;
};

/** `±` is read inconsistently by screen readers; expand it. Nothing else is touched. */
export function speakable(text: string): string {
  return text.replace(/±\s*/g, 'plus or minus ');
}

export function statNumberLabel({ label, value, unit }: Pick<StatNumberProps, 'label' | 'value' | 'unit'>): string {
  return [label, String(value), unit ? speakable(unit) : undefined]
    .filter((part): part is string => part !== undefined && part.trim().length > 0)
    .join(', ');
}

export function StatNumber({ value, unit, label, size = 'lg', align = 'left', style }: StatNumberProps) {
  return (
    <View
      accessible
      accessibilityLabel={statNumberLabel({ label, value, unit })}
      style={[styles.root, align === 'center' && styles.center, style]}
    >
      {label ? <Text style={[type.caption, styles.label]}>{label}</Text> : null}
      <View style={[styles.figureRow, align === 'center' && styles.center]}>
        <Text style={[figureType[size], styles.value]} numberOfLines={1} adjustsFontSizeToFit>
          {value}
        </Text>
        {unit ? <Text style={[type.statUnit, styles.unit]}>{unit}</Text> : null}
      </View>
    </View>
  );
}

export const figureType = {
  hero: type.hero,
  lg: type.figureLg,
  md: type.figure,
} as const;

export const statNumberStyles = StyleSheet.create({
  root: { alignItems: 'flex-start' },
  center: { alignItems: 'center', justifyContent: 'center' },
  label: { color: colors.textSecondary, marginBottom: spacing.xs },
  figureRow: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.xs + 2 },
  value: { color: colors.text },
  unit: { color: colors.textSecondary },
});
const styles = statNumberStyles;
