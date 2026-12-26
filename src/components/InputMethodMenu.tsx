// ═══════════════════════════════════════════════════════════════════════
// InputMethodMenu — the FAB's tap target (PRD §9.1 "tap for menu").
//
// Surfaces the remaining input paths from PRD §7 (voice logging was
// removed — the owner didn't use it; see InputMethod's comment below).
// Every one of them converges on the same shared ConfirmSheet, so this
// menu only picks HOW the PendingEntry gets populated — it never writes
// to the log itself.
//
// Ordering is deliberate and follows the PRD's own priorities rather
// than alphabetical or "most technically impressive":
//   1. Meal prep  — §7.5, highest-VALUE path for someone who bulk-preps
//                   and owns a scale (task brief: "the highest-value
//                   accuracy work in the app" — a pot serving is a scale
//                   reading against a computed kcal/g, not a guess).
//                   Placed first, ahead of barcode/label/photo, so it is
//                   never buried behind a Foods-tab sub-tab again.
//   2. Barcode    — §7.2, fastest when it hits
//   3. Label OCR  — §7.3 "the workhorse in AU", always available
//   4. Meal photo — §7.4, honestly the least accurate (±25-40%)
//   5. Manual     — always works, never network-dependent
//
// AI-backed paths are marked when the Joule proxy is not configured
// rather than hidden, so the user can see the capability exists and what
// unlocks it. Barcode and manual never depend on AI.
// ═══════════════════════════════════════════════════════════════════════

import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { isAiConfigured } from '../lib/ai/transport';

export type InputMethod = 'saved' | 'meals' | 'pot' | 'barcode' | 'label' | 'photo' | 'manual';

type Props = {
  visible: boolean;
  onSelect: (method: InputMethod) => void;
  onClose: () => void;
};

type Option = {
  method: InputMethod;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  hint: string;
  /** Needs the Joule AI proxy to function (PRD §8). */
  needsAi: boolean;
};

const OPTIONS: Option[] = [
  {
    // First, and it is the fastest path in the menu when it applies: a
    // saved food is a repeat meal whose numbers are already known, which is
    // the case the 10-second test is actually about. It replaced the Foods
    // TAB (see navigation.ts's Foods doc) — the library was always empty
    // because nothing offered to fill it, so it is now offered at the
    // moment of logging, next to the other input paths, rather than parked
    // on a tab bar.
    method: 'saved',
    icon: 'bookmark-outline',
    label: 'Saved foods',
    hint: 'A food or pot you saved before',
    needsAi: false,
  },
  {
    // Saved meals used to be a row of pills on Today, every day. They live
    // here now: one tap to the menu, one to this row, then the day's date
    // and a confirm beat — same two-taps-away the owner asked for.
    method: 'meals',
    icon: 'albums-outline',
    label: 'Saved meals',
    hint: 'A whole meal you saved before',
    needsAi: false,
  },
  {
    method: 'pot',
    icon: 'restaurant-outline',
    label: 'Meal prep',
    hint: 'Log a serving from a batch, or start one',
    needsAi: false,
  },
  { method: 'barcode', icon: 'barcode-outline', label: 'Barcode', hint: 'Scan a packet', needsAi: false },
  { method: 'label', icon: 'document-text-outline', label: 'Nutrition label', hint: 'Photo of the panel', needsAi: true },
  { method: 'photo', icon: 'camera-outline', label: 'Meal photo', hint: 'Estimate from a plate', needsAi: true },
  { method: 'manual', icon: 'create-outline', label: 'Type it in', hint: 'Search or enter the numbers', needsAi: false },
];

const AI_OFF = 'AI features aren\u2019t available right now.';

export function InputMethodMenu({ visible, onSelect, onClose }: Props) {
  const aiReady = isAiConfigured();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close menu"
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.grabber} />
          {OPTIONS.map((opt) => {
            const disabled = opt.needsAi && !aiReady;
            return (
              <Pressable
                key={opt.method}
                onPress={() => {
                  haptics.selection();
                  onSelect(opt.method);
                }}
                disabled={disabled}
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed, disabled && styles.rowDisabled]}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                accessibilityLabel={opt.label}
                accessibilityHint={disabled ? AI_OFF : opt.hint}
              >
                <View style={styles.iconTile}>
                  <Ionicons name={opt.icon} size={22} color={disabled ? colors.textTertiary : colors.accent} />
                </View>
                <View style={styles.rowText}>
                  <Text style={[styles.rowLabel, disabled && styles.dimmed]}>{opt.label}</Text>
                  <Text style={styles.rowHint}>{disabled ? AI_OFF : opt.hint}</Text>
                </View>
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.md,
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: radii.btn,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowDisabled: {
    opacity: 0.55,
  },
  rowText: {
    flex: 1,
  },
  rowLabel: {
    ...type.bodyStrong,
    color: colors.text,
  },
  dimmed: {
    color: colors.textSecondary,
  },
  rowHint: {
    ...type.caption,
    color: colors.textSecondary,
  },
});
