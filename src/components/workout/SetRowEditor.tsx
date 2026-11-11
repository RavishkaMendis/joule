// ═══════════════════════════════════════════════════════════════════════
// SetRowEditor — one row of the set table:  SET · PREVIOUS · kg · REPS · ✓
//
//   - Tapping the set badge cycles normal -> W -> D -> F (parent decides what
//     that writes; a completed row is saved, a draft row just changes label).
//   - PREVIOUS shows last time's weight x reps for this set number. Tapping
//     it copies those numbers into the two fields.
//   - A field left empty falls back to its greyed placeholder when the row is
//     ticked (see resolveDraftNumbers), so a repeat workout is: tick, tick,
//     tick.
//   - A ticked row shows a filled check. Its fields stay editable, saved on
//     blur, so a mistyped weight is fixed in place (everything editable
//     forever).
//
// No red anywhere: a missed or failed set is neutral data.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../../lib/theme';
import type { SetKind } from '../../lib/training/setKind';

export type SetRowProps = {
  badge: string;
  kind: SetKind;
  /** A drop segment row: indented, with an arrow instead of a number. */
  isSegment?: boolean;
  completed: boolean;
  previousLabel: string | null;
  kg: string;
  reps: string;
  placeholderKg: string;
  placeholderReps: string;
  onPressBadge?: () => void;
  onPressPrevious?: () => void;
  /** Fires on every keystroke. */
  onChange: (kg: string, reps: string) => void;
  /** Fires when a field loses focus — the moment a completed row is saved. */
  onCommit: (kg: string, reps: string) => void;
  onToggle: () => void;
  onDelete: () => void;
};

export function SetRowEditor(props: SetRowProps) {
  const [kg, setKg] = useState(props.kg);
  const [reps, setReps] = useState(props.reps);

  // Re-sync when the parent changes the values (Previous tapped, reload).
  useEffect(() => setKg(props.kg), [props.kg]);
  useEffect(() => setReps(props.reps), [props.reps]);

  const badgeStyle =
    props.kind === 'warmup' ? styles.badgeWarm : props.kind === 'drop' ? styles.badgeDrop : props.kind === 'failure' ? styles.badgeFail : null;

  return (
    <View style={[styles.row, props.completed && styles.rowDone, props.isSegment && styles.rowSegment]}>
      {props.isSegment ? (
        <View style={styles.badgeCell}>
          <Text style={styles.segmentArrow}>↳ D</Text>
        </View>
      ) : (
        <Pressable
          onPress={props.onPressBadge}
          style={styles.badgeCell}
          accessibilityRole="button"
          accessibilityLabel={`Set type, currently ${props.kind === 'normal' ? 'normal' : props.kind}. Tap to change.`}
          hitSlop={4}
        >
          <Text style={[styles.badgeText, badgeStyle]}>{props.badge}</Text>
        </Pressable>
      )}

      <Pressable
        onPress={props.onPressPrevious}
        disabled={!props.previousLabel}
        style={styles.prevCell}
        accessibilityRole="button"
        accessibilityLabel={props.previousLabel ? `Previous ${props.previousLabel}. Tap to use.` : 'No previous set'}
      >
        <Text style={styles.prevText} numberOfLines={1}>
          {props.previousLabel ?? '—'}
        </Text>
      </Pressable>

      <TextInput
        style={[styles.input, props.completed && styles.inputDone]}
        value={kg}
        onChangeText={(t) => {
          setKg(t);
          props.onChange(t, reps);
        }}
        onEndEditing={() => props.onCommit(kg, reps)}
        placeholder={props.placeholderKg}
        placeholderTextColor={colors.textTertiary}
        keyboardType="decimal-pad"
        selectTextOnFocus
        accessibilityLabel="Weight in kilograms"
      />
      <TextInput
        style={[styles.input, props.completed && styles.inputDone]}
        value={reps}
        onChangeText={(t) => {
          setReps(t);
          props.onChange(kg, t);
        }}
        onEndEditing={() => props.onCommit(kg, reps)}
        placeholder={props.placeholderReps}
        placeholderTextColor={colors.textTertiary}
        keyboardType="number-pad"
        selectTextOnFocus
        accessibilityLabel="Reps"
      />

      <Pressable
        onPress={props.onToggle}
        disabled={props.completed}
        style={[styles.check, props.completed && styles.checkDone]}
        accessibilityRole="button"
        accessibilityLabel={props.completed ? 'Set completed' : 'Complete set'}
      >
        <Ionicons name="checkmark" size={20} color={props.completed ? colors.background : colors.textSecondary} />
      </Pressable>

      <Pressable onPress={props.onDelete} style={styles.remove} hitSlop={8} accessibilityRole="button" accessibilityLabel="Delete set">
        <Ionicons name="close" size={16} color={colors.textTertiary} />
      </Pressable>
    </View>
  );
}

export function SetTableHeader() {
  return (
    <View style={styles.headerRow}>
      <Text style={[styles.headerText, styles.badgeCell]}>SET</Text>
      <Text style={[styles.headerText, styles.prevCell]}>PREVIOUS</Text>
      <Text style={[styles.headerText, styles.headerInput]}>KG</Text>
      <Text style={[styles.headerText, styles.headerInput]}>REPS</Text>
      <Text style={[styles.headerText, styles.checkHeader]}>✓</Text>
      <View style={styles.remove} />
    </View>
  );
}

const ROW_HEIGHT = minTouchTarget + 4;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: ROW_HEIGHT,
    paddingVertical: 2,
    borderRadius: radii.sm,
  },
  rowDone: { backgroundColor: colors.surfaceAlt },
  rowSegment: { paddingLeft: spacing.sm },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingBottom: spacing.xs },
  headerText: { ...type.sectionLabel, color: colors.textSecondary, textAlign: 'center' },
  badgeCell: { width: 40, alignItems: 'center', justifyContent: 'center', minHeight: ROW_HEIGHT },
  badgeText: { ...type.bodyStrong, ...numeric, color: colors.text },
  // Kind badges differ by weight of tone, never by a red/green verdict.
  badgeWarm: { color: colors.textSecondary },
  badgeDrop: { color: colors.accent },
  badgeFail: { color: colors.accent },
  segmentArrow: { ...type.caption, color: colors.accent },
  prevCell: { flex: 1.2, alignItems: 'center', justifyContent: 'center', minHeight: ROW_HEIGHT },
  prevText: { ...type.caption, ...numeric, color: colors.textSecondary, textAlign: 'center' },
  input: {
    flex: 1,
    minHeight: ROW_HEIGHT - 8,
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    color: colors.text,
    textAlign: 'center',
    ...type.bodyStrong,
    ...numeric,
    paddingVertical: 0,
  },
  inputDone: { backgroundColor: colors.surfaceAlt },
  headerInput: { flex: 1 },
  check: {
    width: 44,
    height: ROW_HEIGHT - 8,
    borderRadius: radii.btn,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkDone: { backgroundColor: colors.accent },
  checkHeader: { width: 44 },
  remove: { width: 24, alignItems: 'center', justifyContent: 'center' },
});
