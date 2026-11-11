// Card — the app's basic container: a surface step, a radius, padding and a
// hairline. Depth is TONAL: default sits on `surface`; `raised` steps up to
// `surfaceAlt` (and gains the subtle shadow) for things that sit above other
// cards. Nest an inner tile one step above its parent.

import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { colors, radii, shadows, spacing } from '../../lib/theme';

export type CardProps = Omit<ViewProps, 'style'> & {
  children?: ReactNode;
  /** One elevation step up (surfaceAlt + soft shadow). */
  raised?: boolean;
  /** Remove the inner padding — for lists/images that run edge to edge. Default true (padded). */
  padded?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function Card({ children, raised = false, padded = true, style, ...rest }: CardProps) {
  return (
    <View
      {...rest}
      style={[styles.base, raised && styles.raised, padded && styles.padded, style]}
    >
      {children}
    </View>
  );
}

export const cardStyles = StyleSheet.create({
  base: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  raised: {
    backgroundColor: colors.surfaceAlt,
    ...shadows.raised,
  },
  padded: {
    padding: spacing.md,
  },
});
const styles = cardStyles;
