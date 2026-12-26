// ═══════════════════════════════════════════════════════════════════════
// Fab — Today's floating action button.
//
// PRD §9.1 originally specified "tap for menu, hold for voice," with
// hold-for-voice as a direct gesture bypassing the menu entirely (voice
// was the PRIMARY input path, and the 10-second test — "if logging a
// repeat meal takes longer than 10 seconds, the user stops within a
// fortnight" — meant routing it through a menu tap would have cost too
// much). Voice logging has since been removed (the owner didn't use it),
// so the hold gesture no longer has anywhere to go — this is now a plain
// tap-for-menu button. See InputMethodMenu.tsx for the remaining paths.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radii, shadows, spacing } from '../lib/theme';
import * as haptics from '../lib/haptics';

type Props = {
  /** Tap — opens the input-method menu. */
  onPress: () => void;
};

export function Fab({ onPress }: Props) {
  // Bottom offset accounts for the device's safe-area inset (gesture bar/
  // home indicator) so the FAB never sits flush against it on devices
  // that have one — spacing.lg alone (the previous fixed value) was fine
  // on a device with no inset but crowds the gesture bar on one that has
  // it.
  const insets = useSafeAreaInsets();
  return (
    <Pressable
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.fab, { bottom: spacing.lg + insets.bottom }, pressed && styles.fabPressed]}
      accessibilityRole="button"
      accessibilityLabel="Log food"
      accessibilityHint="Choose how to log it"
    >
      <Ionicons name="add" size={32} color={colors.onAccent} />
    </Pressable>
  );
}

const SIZE = 56;

/** Bottom padding a scrolling screen needs so its last row clears the button (add the safe-area inset). */
export const FAB_CLEARANCE = SIZE + spacing.lg * 2;

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: spacing.gutter,
    width: SIZE,
    height: SIZE,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.raised,
  },
  fabPressed: {
    backgroundColor: colors.accentPressed,
  },
});
