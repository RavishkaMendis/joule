// ═══════════════════════════════════════════════════════════════════════
// ExerciseBlock — one exercise card in the active session: title (opens the
// exercise's history), a "⋯" menu (note, move, remove), the set table, and
// "+ Add set".
//
// Purely presentational: rows arrive already built (lib/training/
// sessionRows.ts) and every action is a callback, so the screen owns the
// state and this file owns only layout.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import type { RowItem } from '../../lib/training/sessionRows';
import { SetRowEditor, SetTableHeader } from './SetRowEditor';

type Props = {
  name: string;
  meta: string;
  note: string | null;
  rows: RowItem[];
  canMoveUp: boolean;
  canMoveDown: boolean;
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
  onRemove: () => void;
  onNoteCommit: (note: string) => void;
};

export function ExerciseBlock(props: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(!!props.note);
  const [noteText, setNoteText] = useState(props.note ?? '');
  useEffect(() => setNoteText(props.note ?? ''), [props.note]);

  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <Pressable onPress={props.onOpenHistory} style={styles.titleTap} accessibilityRole="button" accessibilityLabel={`${props.name} history`}>
          <Text style={styles.title} numberOfLines={2}>
            {props.name}
          </Text>
          {props.meta.length > 0 && <Text style={styles.meta}>{props.meta}</Text>}
        </Pressable>
        <Pressable onPress={() => setMenuOpen((v) => !v)} style={styles.menuButton} accessibilityRole="button" accessibilityLabel="Exercise options" hitSlop={6}>
          <Text style={styles.menuGlyph}>⋯</Text>
        </Pressable>
      </View>

      {menuOpen && (
        <View style={styles.menu}>
          <MenuItem label={noteOpen ? 'Hide note' : 'Add note'} onPress={() => setNoteOpen((v) => !v)} />
          {props.canMoveUp && <MenuItem label="Move up" onPress={() => props.onMove(-1)} />}
          {props.canMoveDown && <MenuItem label="Move down" onPress={() => props.onMove(1)} />}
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
          onChangeText={setNoteText}
          onEndEditing={() => props.onNoteCommit(noteText)}
          placeholder="Note for this exercise (seat height, tempo, how it felt)"
          placeholderTextColor={colors.textTertiary}
          multiline
        />
      )}

      <SetTableHeader />

      {props.rows.map((row) => {
        if (row.type === 'addDrop') {
          return (
            <Pressable key={row.key} onPress={() => props.onAddDrop(row)} style={styles.addDrop} accessibilityRole="button">
              <Text style={styles.addDropText}>+ Add drop</Text>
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

      <Pressable onPress={props.onAddSet} style={styles.addSet} accessibilityRole="button">
        <Text style={styles.addSetText}>+ Add set</Text>
      </Pressable>
    </View>
  );
}

function MenuItem({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.menuItem} accessibilityRole="button">
      <Text style={styles.menuItemText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  titleTap: { flex: 1, minHeight: minTouchTarget - 8, justifyContent: 'center' },
  title: { ...type.h2, color: colors.accent },
  meta: { ...type.caption, color: colors.textSecondary },
  menuButton: { width: minTouchTarget, height: minTouchTarget - 8, alignItems: 'center', justifyContent: 'center' },
  menuGlyph: { ...type.h1, color: colors.textSecondary, lineHeight: 28 },
  menu: { backgroundColor: colors.surfaceAlt, borderRadius: radii.md, paddingVertical: spacing.xs },
  menuItem: { minHeight: minTouchTarget, justifyContent: 'center', paddingHorizontal: spacing.md },
  menuItemText: { ...type.body, color: colors.text },
  note: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    padding: spacing.sm,
    minHeight: minTouchTarget,
    textAlignVertical: 'top',
  },
  addDrop: { minHeight: minTouchTarget - 8, justifyContent: 'center', paddingLeft: spacing.xl },
  addDropText: { ...type.caption, color: colors.accent },
  addSet: {
    marginTop: spacing.xs,
    minHeight: minTouchTarget,
    borderRadius: radii.btn,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addSetText: { ...type.bodyStrong, color: colors.text },
});
