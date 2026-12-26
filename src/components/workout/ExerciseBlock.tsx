// ═══════════════════════════════════════════════════════════════════════
// ExerciseBlock — one exercise card in the active session: title (opens the
// exercise's history), a "⋯" menu (note, move, superset, remove), the set
// table, and "Add set".
//
// Purely presentational: rows arrive already built (lib/training/
// sessionRows.ts) and every action is a callback, so the screen owns the
// state and this file owns only layout. A superset is drawn by the SCREEN
// (a shared rail around adjacent blocks); this card only carries its A1/A2
// label.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card } from '../ui';
import { colors, fonts, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';
import type { RowItem } from '../../lib/training/sessionRows';
import type { ExerciseType } from '../../db/types';
import { SetRowEditor, SetTableHeader } from './SetRowEditor';

type Props = {
  name: string;
  meta: string;
  exerciseType: ExerciseType;
  note: string | null;
  rows: RowItem[];
  /** "A1", "A2"... when this exercise is part of a superset. */
  supersetLabel: string | null;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Offer "Superset with next exercise". */
  canLinkNext: boolean;
  onOpenHistory: () => void;
  onKindPress: (row: Extract<RowItem, { type: 'set' }>) => void;
  onPreviousPress: (row: RowItem) => void;
  onChange: (row: RowItem, kg: string, reps: string) => void;
  onCommit: (row: RowItem, kg: string, reps: string) => void;
  onToggle: (row: RowItem) => void;
  onDelete: (row: RowItem) => void;
  onAddSet: () => void;
  onAddDrop: (item: Extract<RowItem, { type: 'addDrop' }>) => void;
  onMove: (direction: -1 | 1) => void;
  onLinkNext: () => void;
  onUnlink: () => void;
  onRemove: () => void;
  onNoteCommit: (note: string) => void;
};

export function ExerciseBlock(props: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(!!props.note);
  const [noteText, setNoteText] = useState(props.note ?? '');
  useEffect(() => setNoteText(props.note ?? ''), [props.note]);
  /** Typed and not saved yet; also saved if the screen is left mid-sentence. */
  const unsavedNote = useRef<string | null>(null);
  const commitNote = useRef(props.onNoteCommit);
  commitNote.current = props.onNoteCommit;
  const saveNote = () => {
    if (unsavedNote.current === null) return;
    commitNote.current(unsavedNote.current);
    unsavedNote.current = null;
  };
  useEffect(
    () => () => {
      if (unsavedNote.current !== null) commitNote.current(unsavedNote.current);
    },
    []
  );

  return (
    <Card style={styles.card}>
      <View style={styles.titleRow}>
        <Pressable onPress={props.onOpenHistory} style={styles.titleTap} accessibilityRole="button" accessibilityLabel={`${props.name} history`}>
          <View style={styles.titleLine}>
            {props.supersetLabel ? (
              <View style={styles.labelChip}>
                <Text style={styles.labelChipText}>{props.supersetLabel}</Text>
              </View>
            ) : null}
            <Text style={styles.title} numberOfLines={2}>
              {props.name}
            </Text>
          </View>
          {props.meta.length > 0 && <Text style={styles.meta}>{props.meta}</Text>}
        </Pressable>
        <Pressable
          onPress={() => {
            haptics.selection();
            setMenuOpen((v) => !v);
          }}
          style={styles.menuButton}
          accessibilityRole="button"
          accessibilityLabel="Exercise options"
          accessibilityState={{ expanded: menuOpen }}
          hitSlop={6}
        >
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.textSecondary} />
        </Pressable>
      </View>

      {menuOpen && (
        <View style={styles.menu}>
          <MenuItem label={noteOpen ? 'Hide note' : 'Add note'} onPress={() => setNoteOpen((v) => !v)} />
          {props.canMoveUp && <MenuItem label="Move up" onPress={() => props.onMove(-1)} />}
          {props.canMoveDown && <MenuItem label="Move down" onPress={() => props.onMove(1)} />}
          {props.canLinkNext && (
            <MenuItem
              label="Superset with next exercise"
              onPress={() => {
                setMenuOpen(false);
                props.onLinkNext();
              }}
            />
          )}
          {props.supersetLabel && (
            <MenuItem
              label="Remove from superset"
              onPress={() => {
                setMenuOpen(false);
                props.onUnlink();
              }}
            />
          )}
          <MenuItem
            label="Remove exercise"
            onPress={() => {
              setMenuOpen(false);
              props.onRemove();
            }}
          />
        </View>
      )}

      {noteOpen && (
        <TextInput
          style={styles.note}
          value={noteText}
          onChangeText={(t) => {
            unsavedNote.current = t;
            setNoteText(t);
          }}
          onEndEditing={saveNote}
          accessibilityLabel={`Note for ${props.name}`}
          placeholder="Note for this exercise (seat height, tempo, how it felt)"
          placeholderTextColor={colors.textTertiary}
          multiline
        />
      )}

      <View style={styles.table}>
        <SetTableHeader exerciseType={props.exerciseType} />

        {props.rows.map((row) => {
          if (row.type === 'addDrop') {
            return (
              <Pressable key={row.key} onPress={() => props.onAddDrop(row)} style={styles.addDrop} accessibilityRole="button">
                <Ionicons name="add" size={16} color={colors.accent} />
                <Text style={styles.addDropText}>Add drop</Text>
              </Pressable>
            );
          }
          const isSet = row.type === 'set';
          return (
            <SetRowEditor
              key={row.key}
              badge={isSet ? row.badge : ''}
              kind={isSet ? row.kind : 'drop'}
              isSegment={!isSet}
              exerciseType={props.exerciseType}
              completed={row.completed}
              previousLabel={row.previousText}
              kg={row.kg}
              reps={row.reps}
              placeholderKg={row.placeholderKg === null ? '' : String(row.placeholderKg)}
              placeholderReps={row.placeholderReps === null ? '' : String(row.placeholderReps)}
              onPressBadge={isSet ? () => props.onKindPress(row) : undefined}
              onPressPrevious={() => props.onPreviousPress(row)}
              onChange={(kg, reps) => props.onChange(row, kg, reps)}
              onCommit={(kg, reps) => props.onCommit(row, kg, reps)}
              onToggle={() => props.onToggle(row)}
              onDelete={() => props.onDelete(row)}
            />
          );
        })}
      </View>

      <Button label="Add set" variant="secondary" size="sm" fullWidth onPress={props.onAddSet} style={styles.addSet} />
    </Card>
  );
}

function MenuItem({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]} accessibilityRole="button">
      <Text style={styles.menuItemText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  titleTap: { flex: 1, minHeight: minTouchTarget, justifyContent: 'center' },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...type.h2, color: colors.text, flexShrink: 1 },
  labelChip: {
    minWidth: 30,
    minHeight: 24,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    backgroundColor: colors.accentSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labelChipText: { ...type.caption, fontFamily: fonts.semibold, color: colors.accent },
  meta: { ...type.caption, color: colors.textSecondary, marginTop: 2 },
  menuButton: { width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  menu: { backgroundColor: colors.surfaceAlt, borderRadius: radii.md, paddingVertical: spacing.xs, overflow: 'hidden' },
  menuItem: { minHeight: minTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.md },
  menuItemPressed: { backgroundColor: colors.surfaceRaised },
  menuItemText: { ...type.label, color: colors.text },
  note: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    padding: spacing.cozy,
    minHeight: minTouchTarget + 8,
    textAlignVertical: 'top',
  },
  table: { gap: spacing.xs },
  addDrop: { minHeight: minTouchTarget, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingLeft: spacing.xl },
  addDropText: { ...type.label, color: colors.accent },
  addSet: { marginTop: spacing.xs },
});
