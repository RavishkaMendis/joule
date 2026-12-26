// Button — primary / secondary / ghost. >= 44dp on every size, a light haptic
// on press, and a loading state that keeps its width (the label stays laid
// out, invisible, under the spinner) so the layout does not jump on submit.
//
// A disabled or loading button swallows presses. Colour never carries a
// verdict: there is no destructive/red variant, by design.

import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'md' | 'sm';

export type ButtonProps = {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  /** Stretch to the parent's width. */
  fullWidth?: boolean;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  fullWidth = false,
  accessibilityHint,
  testID,
  style,
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={() => {
        if (inactive) return;
        haptics.tap();
        onPress?.();
      }}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        size === 'sm' ? styles.sm : styles.md,
        fullWidth && styles.fullWidth,
        variantBase[variant],
        pressed && !inactive && variantPressed[variant],
        disabled && variant !== 'ghost' && styles.disabled,
        style,
      ]}
    >
      <View style={styles.content}>
        <Text style={[type.button, { color: disabled ? colors.textTertiary : labelColor[variant] }, loading && styles.hidden]} numberOfLines={1}>
          {label}
        </Text>
        {loading ? (
          <View style={styles.spinner} pointerEvents="none">
            <ActivityIndicator size="small" color={labelColor[variant]} />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const labelColor: Record<ButtonVariant, string> = {
  primary: colors.onAccent,
  secondary: colors.text,
  ghost: colors.accent,
};

const variantBase = StyleSheet.create({
  primary: { backgroundColor: colors.accent },
  secondary: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
  },
  ghost: { backgroundColor: 'transparent' },
});

const variantPressed = StyleSheet.create({
  primary: { backgroundColor: colors.accentPressed },
  secondary: { backgroundColor: colors.surfaceRaised },
  ghost: { backgroundColor: colors.accentSubtle },
});

export const buttonStyles = StyleSheet.create({
  base: {
    borderRadius: radii.btn,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  md: { minHeight: 52 },
  sm: { minHeight: minTouchTarget, paddingHorizontal: spacing.md },
  fullWidth: { alignSelf: 'stretch' },
  // A flat neutral, not a faded accent: dark ink on a dimmed periwinkle was
  // close to unreadable, and people do need to read what they can't do yet.
  disabled: { backgroundColor: colors.surfaceRaised, borderColor: 'transparent' },
  content: { alignItems: 'center', justifyContent: 'center' },
  hidden: { opacity: 0 },
  spinner: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center' },
});
const styles = buttonStyles;
