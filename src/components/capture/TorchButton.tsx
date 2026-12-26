import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget } from '../../lib/theme';

export function TorchButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Pressable
      onPress={onToggle}
      style={styles.button}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Torch"
      hitSlop={8}
    >
      <Ionicons name={on ? 'flashlight' : 'flashlight-outline'} size={24} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minWidth: minTouchTarget,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
