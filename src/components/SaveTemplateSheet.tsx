// ═══════════════════════════════════════════════════════════════════════
// SaveTemplateSheet — R1's write side: names a group of already-logged
// entries before they're saved as a reusable meal_template. Same bottom-
// sheet shape as MealTypeSheet.tsx (grabber, title, one clear action) —
// this is a naming step, not a review step, so it stays a single field
// rather than re-showing every item (the items themselves were already
// reviewed once, at original log time, through ConfirmSheet).
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';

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
  subtitle = 'Log this whole meal again in one tap, any time.',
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
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close">
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.grabber} />
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={placeholder}
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            autoFocus
          />
          <Pressable
            onPress={() => trimmed.length > 0 && onSave(trimmed)}
            disabled={trimmed.length === 0}
            style={({ pressed }) => [styles.saveButton, pressed && styles.saveButtonPressed, trimmed.length === 0 && styles.saveButtonDisabled]}
            accessibilityRole="button"
            accessibilityLabel={saveLabel}
          >
            <Text style={styles.saveButtonText}>{saveLabel}</Text>
          </Pressable>
        </Pressable>
      </Pressable>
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
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xl,
    paddingHorizontal: spacing.md,
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
    marginBottom: spacing.md,
  },
  title: {
    ...type.bodyStrong,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  subtitle: {
    ...type.caption,
    color: colors.textTertiary,
    marginBottom: spacing.md,
  },
  input: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
    minHeight: minTouchTarget,
    marginBottom: spacing.md,
  },
  saveButton: {
    backgroundColor: colors.accent,
    borderRadius: radii.btn,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveButtonPressed: {
    opacity: 0.85,
  },
  saveButtonDisabled: {
    opacity: 0.4,
  },
  saveButtonText: {
    ...type.bodyStrong,
    color: colors.background,
  },
});
