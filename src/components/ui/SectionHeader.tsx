// SectionHeader — the small uppercase label above a group, with an optional
// quiet action on the right ("Edit", "See all").

import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, minTouchTarget, spacing, type } from '../../lib/theme';
import type { InfoId } from '../../lib/infoCopy';
import { InfoButton } from './InfoButton';

export type SectionHeaderProps = {
  title: string;
  /** Shows an ⓘ after the title. */
  info?: InfoId;
  action?: { label: string; onPress: () => void };
  style?: StyleProp<ViewStyle>;
};

export function SectionHeader({ title, info, action, style }: SectionHeaderProps) {
  return (
    <View style={[styles.row, style]}>
      <View style={styles.titleRow}>
        <Text style={[type.sectionLabel, styles.title]} accessibilityRole="header">
          {title}
        </Text>
        {info ? <InfoButton id={info} /> : null}
      </View>
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          hitSlop={{ top: (minTouchTarget - 18) / 2, bottom: (minTouchTarget - 18) / 2, left: spacing.sm, right: spacing.sm }}
        >
          <Text style={[type.label, styles.action]}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export const sectionHeaderStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  title: { color: colors.textTertiary, flexShrink: 1 },
  action: { color: colors.accent },
});
const styles = sectionHeaderStyles;
