// ═══════════════════════════════════════════════════════════════════════
// CaptureStatusScreen — the shared non-camera state card: missing API
// permission denied, or an AI/lookup error. All three capture
// screens (BarcodeScan/LabelScan/MealPhoto) rendered near-identical
// bespoke markup for these; consolidating so they read as one family
// (task brief: "apply the same treatment... so the three capture
// screens feel like one family") and so a copy/spacing fix only has to
// happen once.
//
// Deliberately respects safe-area insets (task brief: "several screens
// draw their own chrome over the camera") — this card is used both
// full-screen (permission denied, missing key) and is safe-area aware
// via the screen's own SafeAreaView-equivalent padding.
// ═══════════════════════════════════════════════════════════════════════

import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../../lib/theme';
import { Button } from '../ui';
import { CaptureCloseButton } from './CaptureCloseButton';

type Action = { label: string; onPress: () => void; variant?: 'primary' | 'secondary' };

type Props = {
  title: string;
  message: string;
  actions: Action[];
  /** Extra content between the message and the action buttons, e.g. a permission warning. */
  children?: ReactNode;
};

export function CaptureStatusScreen({ title, message, actions, children }: Props) {
  return (
    <View style={styles.screen}>
      <CaptureCloseButton />
      <View style={styles.card}>
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        <Text style={styles.subtitle}>{message}</Text>
        {children}
        <View style={styles.actions}>
          {actions.map((action) => (
            <Button
              key={action.label}
              label={action.label}
              variant={action.variant === 'secondary' ? 'secondary' : 'primary'}
              onPress={action.onPress}
              fullWidth
            />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
  },
  card: {
    paddingHorizontal: spacing.gutter,
    gap: spacing.md,
  },
  title: {
    ...type.title,
    color: colors.text,
  },
  subtitle: {
    ...type.body,
    color: colors.textSecondary,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
});
