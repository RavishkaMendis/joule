// The title row every Trends panel shares: name, ⓘ, and an optional figure.

import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { spacing } from '../../lib/theme';
import type { InfoId } from '../../lib/infoCopy';
import { InfoButton } from '../ui';
import { chartCard } from './chartCard';

export function ChartHeader({ title, info, children }: { title: string; info?: InfoId; children?: ReactNode }) {
  return (
    <View style={[chartCard.headerRow, styles.row]}>
      <View style={styles.titleRow}>
        <Text style={[chartCard.title, styles.title]} accessibilityRole="header">
          {title}
        </Text>
        {info ? <InfoButton id={info} /> : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // Wraps so a large text size pushes the figure down instead of off the card.
  row: { alignItems: 'center', flexWrap: 'wrap', columnGap: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  title: { flexShrink: 1 },
});
