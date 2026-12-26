// InfoButton — the ⓘ. One look, one behaviour, everywhere: tap it and a small
// sheet explains the thing beside it. Text lives in src/lib/infoCopy.ts; do not
// pass prose in from a screen. See that file for what may and may not be hidden.

import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import { INFO, type InfoId } from '../../lib/infoCopy';
import * as haptics from '../../lib/haptics';
import { Button } from './Button';

export type InfoButtonProps = { id: InfoId; style?: StyleProp<ViewStyle>; testID?: string };

export function InfoButton({ id, style, testID }: InfoButtonProps) {
  const [open, setOpen] = useState(false);
  const topic = INFO[id];
  return (
    <>
      <Pressable
        testID={testID}
        onPress={() => {
          haptics.tap();
          setOpen(true);
        }}
        style={({ pressed }) => [styles.button, pressed && styles.pressed, style]}
        accessibilityRole="button"
        accessibilityLabel={`About ${topic.title}`}
      >
        <Ionicons name="information-circle-outline" size={20} color={colors.textSecondary} />
      </Pressable>
      <InfoSheet id={id} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function InfoSheet({ id, visible, onClose }: { id: InfoId; visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const topic = INFO[id];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {/* The backdrop is a SIBLING of the sheet, not its parent: an accessible
          Pressable wrapping the sheet hides everything inside it from
          screen readers. */}
      <View style={styles.root}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <View style={styles.grabber} />
          <ScrollView style={styles.scroll} bounces={false}>
            <Text style={styles.title} accessibilityRole="header">
              {topic.title}
            </Text>
            {topic.body.map((line) => (
              <Text key={line} style={styles.line}>
                {line}
              </Text>
            ))}
          </ScrollView>
          <Button label="Got it" variant="secondary" fullWidth onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Negative margins keep the 44dp target from pushing the title around.
  button: {
    width: minTouchTarget,
    height: minTouchTarget,
    marginVertical: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.gutter,
    maxHeight: '80%',
    gap: spacing.md,
  },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: radii.pill, backgroundColor: colors.borderStrong },
  scroll: { flexGrow: 0 },
  title: { ...type.h2, color: colors.text, marginBottom: spacing.sm },
  line: { ...type.body, color: colors.textSecondary, marginBottom: spacing.cozy },
});
