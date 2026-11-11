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
//   - Swipe left to delete a set; the ✕ stays as the accessible fallback
//     (a swipe is invisible to a screen reader).
//   - The columns follow the exercise's type: bodyweight and duration hide
//     the weight field, duration labels reps as seconds.
//
// No red anywhere: a missed or failed set is neutral data.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { colors, fonts, numeric, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';
import type { SetKind } from '../../lib/training/setKind';
import { columnsFor, type SetColumns } from '../../lib/training/exerciseType';
import type { ExerciseType } from '../../db/types';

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
  exerciseType?: ExerciseType;
  onPressBadge?: () => void;
  onPressPrevious?: () => void;
  /** Fires on every keystroke. */
  onChange: (kg: string, reps: string) => void;
  /** Fires when a field loses focus — the moment a completed row is saved. */
  onCommit: (kg: string, reps: string) => void;
  onToggle: () => void;
  onDelete: () => void;
};

const ROW_HEIGHT = 56;
const FIELD_HEIGHT = 48;

export function SetRowEditor(props: SetRowProps) {
  const [kg, setKg] = useState(props.kg);
  const [reps, setReps] = useState(props.reps);
  const swipeRef = useRef<Swipeable>(null);
  const cols = columnsFor(props.exerciseType ?? 'weight_reps');

  // Re-sync when the parent changes the values (Previous tapped, reload).
  useEffect(() => setKg(props.kg), [props.kg]);
  useEffect(() => setReps(props.reps), [props.reps]);

  const badgeTone =
    props.kind === 'warmup' ? styles.badgeWarm : props.kind === 'normal' ? null : styles.badgeMark;

  const row = (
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
          <View style={[styles.badge, props.kind !== 'normal' && styles.badgeFilled]}>
            <Text style={[styles.badgeText, badgeTone]}>{props.badge}</Text>
          </View>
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

      {cols.showWeight ? (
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
          accessibilityLabel={props.exerciseType === 'weighted_bodyweight' ? 'Added weight in kilograms' : 'Weight in kilograms'}
        />
      ) : null}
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
        accessibilityLabel={props.exerciseType === 'duration' ? 'Seconds' : 'Reps'}
      />

      <Pressable
        onPress={props.onToggle}
        disabled={props.completed}
        style={[styles.check, props.completed && styles.checkDone]}
        accessibilityRole="button"
        accessibilityLabel={props.completed ? 'Set completed' : 'Complete set'}
      >
        <Ionicons name="checkmark" size={24} color={props.completed ? colors.onAccent : colors.textSecondary} />
      </Pressable>

      <Pressable onPress={props.onDelete} style={styles.remove} hitSlop={10} accessibilityRole="button" accessibilityLabel="Delete set">
        <Ionicons name="close" size={18} color={colors.textTertiary} />
      </Pressable>
    </View>
  );

  return (
    <Swipeable
      ref={swipeRef}
      friction={2}
      overshootRight={false}
      rightThreshold={64}
      renderRightActions={() => (
        <View style={styles.swipeAction} accessible={false}>
          <Ionicons name="trash-outline" size={20} color={colors.text} />
          <Text style={styles.swipeText}>Delete</Text>
        </View>
      )}
      onSwipeableOpen={(direction) => {
        if (direction !== 'right') return;
        haptics.tap();
        props.onDelete();
        swipeRef.current?.close();
      }}
    >
      {row}
    </Swipeable>
  );
}

export function SetTableHeader({ exerciseType = 'weight_reps' }: { exerciseType?: ExerciseType }) {
  const cols: SetColumns = columnsFor(exerciseType);
  return (
    <View style={styles.headerRow}>
      <Text style={[styles.headerText, styles.badgeCell]}>SET</Text>
      <Text style={[styles.headerText, styles.prevCell]}>PREVIOUS</Text>
      {cols.showWeight ? <Text style={[styles.headerText, styles.headerInput]}>{cols.weightLabel}</Text> : null}
      <Text style={[styles.headerText, styles.headerInput]}>{cols.repsLabel}</Text>
      <Text style={[styles.headerText, styles.checkHeader]}>✓</Text>
      <View style={styles.remove} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: ROW_HEIGHT,
    paddingVertical: 2,
    borderRadius: radii.btn,
    backgroundColor: colors.surface,
  },
  rowDone: { backgroundColor: colors.accentSubtle },
  rowSegment: { paddingLeft: spacing.sm },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingBottom: spacing.xs },
  headerText: { ...type.sectionLabel, color: colors.textSecondary, textAlign: 'center' },
  badgeCell: { width: 40, alignItems: 'center', justifyContent: 'center', minHeight: ROW_HEIGHT },
  badge: { minWidth: 30, height: 30, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  badgeFilled: { backgroundColor: colors.surfaceRaised },
  badgeText: { ...type.bodyStrong, ...numeric, color: colors.text },
  // Kind badges differ by tone and fill, never by a red/green verdict.
  badgeWarm: { color: colors.textSecondary },
  badgeMark: { color: colors.accent },
  segmentArrow: { ...type.caption, fontFamily: fonts.medium, color: colors.accent },
  prevCell: { flex: 1.2, alignItems: 'center', justifyContent: 'center', minHeight: ROW_HEIGHT },
  prevText: { ...type.caption, ...numeric, color: colors.textSecondary, textAlign: 'center' },
  input: {
    flex: 1,
    height: FIELD_HEIGHT,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    color: colors.text,
    textAlign: 'center',
    ...type.figureSm,
    paddingVertical: 0,
  },
  inputDone: { backgroundColor: 'transparent' },
  headerInput: { flex: 1 },
  check: {
    width: 48,
    height: FIELD_HEIGHT,
    borderRadius: radii.btn,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkDone: { backgroundColor: colors.accent },
  checkHeader: { width: 48 },
  remove: { width: 28, alignItems: 'center', justifyContent: 'center' },
  swipeAction: {
    width: 96,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radii.btn,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    marginLeft: spacing.xs,
  },
  swipeText: { ...type.caption, fontFamily: fonts.medium, color: colors.text },
});
