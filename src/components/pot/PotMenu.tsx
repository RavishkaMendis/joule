// PotMenu — the pot's ⋯ button and the list it opens. The list is inline, not
// a Modal: the serving screen is itself a sheet, and iOS will not reliably
// present a second sheet while a menu sheet is still closing.

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, spacing, type } from '../../lib/theme';
import { Card, ListRow } from '../ui';

export type PotMenuItem = { label: string; onPress: () => void };

export function PotTitleBar({ title, items }: { title: string; items: PotMenuItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <View style={styles.row}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Pressable
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel="Pot options"
          accessibilityState={{ expanded: open }}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.accent} />
        </Pressable>
      </View>
      {open && (
        <Card padded={false} raised style={styles.menu}>
          {items.map((item, i) => (
            <ListRow
              key={item.label}
              title={item.label}
              chevron={false}
              divider={i < items.length - 1}
              onPress={() => {
                setOpen(false);
                item.onPress();
              }}
            />
          ))}
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...type.h1, color: colors.text, flex: 1 },
  button: { width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  menu: { marginTop: spacing.xs, marginBottom: spacing.sm },
});
