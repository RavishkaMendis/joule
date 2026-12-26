// ScreenHeader — a large in-content title with an optional subtitle and an
// optional right-hand action (a Pill, a small Button, an icon). For screens
// that hide the native header and draw their own.

import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';
import type { InfoId } from '../../lib/infoCopy';
import { InfoButton } from './InfoButton';

export type ScreenHeaderProps = {
  title: string;
  /** Shows an ⓘ after the title. */
  info?: InfoId;
  subtitle?: string;
  right?: ReactNode;
  style?: StyleProp<ViewStyle>;
};

export function ScreenHeader({ title, info, subtitle, right, style }: ScreenHeaderProps) {
  return (
    <View style={[styles.row, style]}>
      <View style={styles.text}>
        <View style={styles.titleRow}>
          <Text style={[type.title, styles.title]} accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
          {info ? <InfoButton id={info} /> : null}
        </View>
        {subtitle ? <Text style={[type.bodySm, styles.subtitle]}>{subtitle}</Text> : null}
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

export const screenHeaderStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.md,
    paddingBottom: spacing.cozy,
  },
  text: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  title: { color: colors.text, flexShrink: 1 },
  subtitle: { color: colors.textSecondary, marginTop: spacing.xs },
  right: { paddingBottom: spacing.xs },
});
const styles = screenHeaderStyles;
