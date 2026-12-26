// The visible way out of a camera screen. iOS modals have no back button.

import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, minTouchTarget, radii, spacing } from '../../lib/theme';

/** Sits in the top-left corner of whatever positions it (a full-screen view). */
export function CaptureCloseButton() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <Pressable
      onPress={() => navigation.goBack()}
      style={[styles.button, { top: insets.top + spacing.sm }]}
      accessibilityRole="button"
      accessibilityLabel="Close"
      hitSlop={8}
    >
      <Ionicons name="close" size={24} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    left: spacing.md,
    zIndex: 1,
    width: minTouchTarget,
    height: minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.cameraScrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
