// ListRow — title, optional subtitle, optional right-hand value, optional
// chevron. Pressable only when `onPress` is given (a read-only row is a
// plain View, so it is not announced as a button). >= 56dp tall.
// Rows are meant to sit inside a Card with `padded={false}`; `divider`
// draws the hairline between rows.

import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, numeric, spacing, type } from '../../lib/theme';

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /** Right-aligned value text, e.g. "2,150 kcal". */
  value?: string;
  /** Custom right-hand content, shown instead of `value`. */
  right?: ReactNode;
  /** Leading content (an icon, a macro dot). */
  left?: ReactNode;
  /** Show a chevron. Defaults to true when the row is pressable. */
  chevron?: boolean;
  divider?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function ListRow({
  title,
  subtitle,
  value,
  right,
  left,
  chevron,
  divider = false,
  onPress,
  disabled = false,
  accessibilityHint,
  testID,
  style,
}: ListRowProps) {
  const pressable = onPress !== undefined;
  const showChevron = chevron ?? pressable;

  const content = (
    <>
      {left ? <View style={styles.left}>{left}</View> : null}
      <View style={styles.main}>
        <Text style={[type.label, styles.title]} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={[type.caption, styles.subtitle]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ?? (value ? <Text style={[type.bodySm, styles.value]}>{value}</Text> : null)}
      {showChevron ? (
        <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} style={styles.chevron} />
      ) : null}
    </>
  );

  const rowStyle = [styles.row, divider && styles.divider];

  if (!pressable) {
    return (
      <View testID={testID} style={[rowStyle, style]}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [rowStyle, pressed && styles.pressed, disabled && styles.disabled, style]}
    >
      {content}
    </Pressable>
  );
}

export const listRowStyles = StyleSheet.create({
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.cozy,
    paddingHorizontal: spacing.md,
    gap: spacing.cozy,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.surfaceAlt },
  disabled: { opacity: 0.4 },
  left: { alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1 },
  title: { color: colors.text },
  subtitle: { color: colors.textSecondary, marginTop: 2 },
  value: { color: colors.textSecondary, ...numeric },
  chevron: { marginLeft: -spacing.xs },
});
const styles = listRowStyles;
