// ═══════════════════════════════════════════════════════════════════════
// SaveTemplateSheet — R1's write side: names a group of already-logged
// entries before they're saved as a reusable meal_template. Same bottom-
// sheet shape as MealTypeSheet.tsx (grabber, title, one clear action) —
// this is a naming step, not a review step, so it stays a single field
// rather than re-showing every item (the items themselves were already
// reviewed once, at original log time, through ConfirmSheet).
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, radii, spacing, type } from '../lib/theme';
import { Button } from './ui';

type Props = {
  visible: boolean;
  /** Pre-filled from the group's own display name — the common case is saving it under the name it already has. */
  suggestedName: string;
  onSave: (name: string) => void;
  onClose: () => void;
  /** Copy overrides — the sheet is also the "rename this meal" sheet, which is the same one-field naming step. Defaults are the save-as-meal wording. */
  title?: string;
  subtitle?: string;
  placeholder?: string;
  saveLabel?: string;
};

export function SaveTemplateSheet({
  visible,
  suggestedName,
  onSave,
  onClose,
  title = 'Save as meal',
  subtitle = 'You can log the whole meal again from Saved meals.',
  placeholder = 'Meal name',
  saveLabel = 'Save',
}: Props) {
  const [name, setName] = useState(suggestedName);

  // Re-seed whenever a new group is targeted (each open is a fresh subject, not a continued edit).
  useEffect(() => {
    if (visible) setName(suggestedName);
  }, [visible, suggestedName]);

  const trimmed = name.trim();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      {/* A Modal is its own native window, so it lifts for the keyboard itself. */}
      <KeyboardAvoidingView style={styles.backdrop} behavior={MODAL_KEYBOARD_BEHAVIOR}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.grabber} />
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={placeholder}
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            accessibilityLabel={placeholder}
            maxLength={120}
            autoFocus
          />
          <Button
            label={saveLabel}
            onPress={() => trimmed.length > 0 && onSave(trimmed)}
            disabled={trimmed.length === 0}
            fullWidth
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    paddingHorizontal: spacing.gutter,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.borderStrong,
    marginBottom: spacing.md,
  },
  title: {
    ...type.h2,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  subtitle: {
    ...type.caption,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: 52,
    marginBottom: spacing.md,
  },
});
