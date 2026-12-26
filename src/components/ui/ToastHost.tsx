// ToastHost — renders src/lib/toast.ts. Mounted once in App.tsx, above the
// navigator. A native-modal route is a separate window and covers it, so a
// modal screen should close first and toast second (which reads better anyway).

import { useEffect, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hideToast, subscribeToast, type Toast } from '../../lib/toast';
import { colors, minTouchTarget, radii, shadows, spacing, type } from '../../lib/theme';

/** Clears the tab bar and the + button. */
const BOTTOM_OFFSET = 150;

export function ToastHost() {
  const [toast, setToast] = useState<Toast | null>(null);
  const insets = useSafeAreaInsets();
  useEffect(() => subscribeToast(setToast), []);
  useEffect(() => {
    if (!toast) return;
    AccessibilityInfo.announceForAccessibility(toast.message);
    const t = setTimeout(() => hideToast(toast.id), toast.durationMs);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast) return null;
  return (
    <View style={[styles.wrap, { bottom: insets.bottom + BOTTOM_OFFSET }]} pointerEvents="box-none">
      <View style={styles.toast} accessibilityLiveRegion="polite">
        <Text style={styles.message}>{toast.message}</Text>
        {toast.actionLabel ? (
          <Pressable
            style={styles.action}
            accessibilityRole="button"
            accessibilityLabel={toast.actionLabel}
            onPress={() => {
              const { onAction, id } = toast;
              hideToast(id);
              void Promise.resolve(onAction?.()).catch((e) => console.error('[toast action]', e));
            }}
          >
            <Text style={styles.actionText}>{toast.actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: spacing.gutter, right: spacing.gutter, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: 520,
    minHeight: minTouchTarget,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    ...shadows.raised,
  },
  message: { ...type.body, color: colors.text, flexShrink: 1, paddingVertical: spacing.cozy, paddingRight: spacing.sm },
  action: { minHeight: minTouchTarget, minWidth: minTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.sm },
  actionText: { ...type.button, color: colors.accent },
});
