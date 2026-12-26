// ═══════════════════════════════════════════════════════════════════════
// MealTypeSheet — reassigns an entry's (or a whole meal group's) meal
// type after the fact (PRD §10: "everything editable forever" applies to
// meal_type exactly as it does to grams or kcal).
//
// Opened via LONG-PRESS on an EntryList row, never a tap — tap is already
// spoken for (edit) and this is deliberately not on the fast path (task
// brief: "keep it cheap — this is not the fast path", and the 10-second
// test governs the tap-to-log flow, which this never touches). Picking a
// meal type here fires one callback and closes; there is no separate
// "confirm" step because unlike logging a meal, mis-tagging a meal type
// has no nutritional consequence to double-check.
// ═══════════════════════════════════════════════════════════════════════

import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fonts, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { MEAL_TYPES, MEAL_TYPE_LABEL } from '../lib/mealType';
import type { MealType } from '../db/types';

type Props = {
  visible: boolean;
  /** The entry/group name shown as the sheet's title, so it's unambiguous which row is being reassigned. */
  subjectLabel: string;
  /** Null when the subject is currently Unsorted — no option renders as selected in that case. */
  currentMealType: MealType | null;
  onSelect: (mealType: MealType) => void;
  onClose: () => void;
};

export function MealTypeSheet({ visible, subjectLabel, currentMealType, onSelect, onClose }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.grabber} />
          <Text style={styles.title} numberOfLines={1}>
            {subjectLabel}
          </Text>
          <Text style={styles.subtitle}>Move to…</Text>
          {MEAL_TYPES.map((mealType) => {
            const selected = mealType === currentMealType;
            return (
              <Pressable
                key={mealType}
                onPress={() => {
                  haptics.selection();
                  onSelect(mealType);
                }}
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={MEAL_TYPE_LABEL[mealType]}
              >
                <Text style={[styles.rowLabel, selected && styles.rowLabelSelected]}>
                  {MEAL_TYPE_LABEL[mealType]}
                </Text>
                {selected && <Ionicons name="checkmark" size={20} color={colors.accent} />}
              </Pressable>
            );
          })}
        </View>
      </View>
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
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.md,
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  rowLabel: {
    ...type.body,
    color: colors.text,
  },
  rowLabelSelected: {
    color: colors.accent,
    fontFamily: fonts.semibold,
  },
});
