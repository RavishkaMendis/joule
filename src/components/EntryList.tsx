// ═══════════════════════════════════════════════════════════════════════
// EntryList — today's logged items (PRD §9.1): tap to edit, swipe to
// delete, small source icon per row so exactness is visible at a glance.
//
// Meal grouping (schema v2): entries sharing a meal_group_id (e.g. the
// five rows a meal-photo capture produces) collapse into ONE row showing
// the meal name and total kcal, expandable to reveal its components.
// Ungrouped entries render exactly as every entry always has — a single
// row, no expand affordance, no visual change from before this feature
// existed.
//
// Editing/deleting: tapping a standalone entry (or an expanded
// component row) still calls `onEdit`/`onDelete` per-entry exactly as
// before. Deleting an unexpanded GROUP row calls `onDeleteGroup`, which
// TodayScreen wires to foodRepo.deleteGroup — that already triggers
// intakeRepo.recomputeDay for every affected date, so this component
// never calls it directly (same rule as before: no manual recompute
// here).
//
// Sectioning (this task): rows are bucketed into Breakfast / Lunch /
// Dinner / Snack / Unsorted via mealSections.ts's pure
// `groupEntriesBySection`, which sits ON TOP of the existing
// `groupEntriesByMeal` collapse above — a meal-photo group is still ONE
// row, now living in exactly one section. A section with nothing in it
// is simply not rendered: PRD §10 bans guilt/nagging, and an empty
// "Dinner" header sitting there at 9am reads as a checklist waiting to
// be completed even with zero styling applied to it — the safest way to
// guarantee it never nags is to not show it until it has something to
// say. Nothing is ever silently dropped this way: the same rule already
// governs the whole list (an empty DAY still renders the empty state
// below), and every entry always belongs to some section — Unsorted for
// null meal_type — so "no sections rendered" only ever means "no
// entries", never "entries got hidden".
//
// Reassigning meal type (task requirement — "everything editable
// forever" applies here too): long-press a row (standalone entry or a
// collapsed group's header) to open MealTypeSheet. This is deliberately
// NOT a tap — tap already means "edit" — and deliberately not on the
// logging fast path the 10-second test governs. Reassigning a GROUP
// moves every member together (via onChangeMealType's entryIds array),
// since a meal-photo capture is one row and must stay in one section.
// ═══════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Swipeable from 'react-native-gesture-handler/Swipeable';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { formatGrams, formatKcal, formatNumber } from '../lib/format';
import * as haptics from '../lib/haptics';
import { confidenceStripe } from '../lib/cardStyle';
import { confidenceRank, formatPhotoScale } from '../lib/confidenceLabels';
import type { EntryConfidence, FoodEntryRow, MealType } from '../db/types';
import { type MealGroup } from '../lib/mealGrouping';
import { groupEntriesBySection, type MealSection } from '../lib/mealSections';
import { groupDisplayLabel } from '../lib/mealGroupActions';
import { SourceIcon, SOURCE_LABEL } from './SourceIcon';
import { Button, Card } from './ui';
import { MealTypeSheet } from './MealTypeSheet';

// Worst-case (least confident) tier wins for a collapsed group's stripe —
// a group is only as trustworthy as its least-certain component, and
// showing the group's best tier would hide that from the collapsed view.
function worstConfidence(members: FoodEntryRow[]): EntryConfidence {
  // `confidenceRank` (lower is more trustworthy) rather than a local rank
  // table — this file used to carry its own copy, so reordering one of the
  // two would have silently changed which tier a collapsed group reports.
  return members.reduce<EntryConfidence>(
    (worst, m) => (confidenceRank(m.confidence) > confidenceRank(worst) ? m.confidence : worst),
    'exact'
  );
}

/** Medium and low figures are estimates: marked with "≈" as well as the stripe, so it is never shade alone. */
export function isEstimate(confidence: EntryConfidence): boolean {
  return confidence === 'medium' || confidence === 'low';
}

export function rowKcalText(kcal: number, confidence: EntryConfidence): string {
  return `${isEstimate(confidence) ? '≈' : ''}${formatNumber(kcal)}`;
}

function rowKcalSpoken(kcal: number, confidence: EntryConfidence): string {
  return `${formatNumber(kcal)} calories${isEstimate(confidence) ? ', estimate' : ''}`;
}

const macroLine = (m: { protein_g: number; carbs_g: number; fat_g: number }) =>
  `P${formatNumber(m.protein_g)} C${formatNumber(m.carbs_g)} F${formatNumber(m.fat_g)}`;

/** A supplement logged as food has no weight: show none rather than "0 g". */
const gramsPrefix = (grams: number) => (grams > 0 ? `${formatGrams(grams)} · ` : '');

const entryLabel = (e: FoodEntryRow) =>
  `${e.name}, ${e.grams > 0 ? `${formatGrams(e.grams)}, ` : ''}${rowKcalSpoken(e.kcal, e.confidence)}, ${SOURCE_LABEL[e.source]}`;

/** The leading confidence stripe (design/Main.dc.html) — a 3px rounded bar, fill = confidence tier. The one confidence signal per row; SourceIcon stays neutral so the two don't duplicate each other. */
function ConfidenceStripe({ confidence }: { confidence: EntryConfidence }) {
  return <View style={[confidenceStripe, { backgroundColor: colors.confidence[confidence] }]} />;
}

/**
 * "×1.25 from photo" — shown on a pot serving whose grams were nudged by a
 * serving photo (FoodEntryRow.photo_scale; see the serving-photo section of
 * PotLogServingScreen).
 *
 * The confidence stripe is deliberately NOT moved for one of these: the
 * ladder means "how good is the pot's per-gram basis", and a photo
 * adjustment doesn't change that basis — it reports how this one serving
 * sat against it. So the stripe stays where it was and this badge carries
 * the difference instead. Without it a nudged serving would look exactly
 * like a plain weighed one, and the one number that isn't a scale reading
 * would be the one number with nothing marking it.
 *
 * `null` for every entry that never had one, which is every entry from
 * every other source and every pre-v9 row — nothing renders.
 */
function PhotoScaleBadge({ scale }: { scale: number | null }) {
  if (scale === null) return null;
  return (
    <Text style={styles.photoScaleBadge} numberOfLines={1}>
      {formatPhotoScale(scale)} from photo
    </Text>
  );
}

type Props = {
  entries: FoodEntryRow[];
  /** Wording of the empty state: "today" only when the day on screen is today. */
  isToday?: boolean;
  onEdit: (entry: FoodEntryRow) => void;
  onDelete: (entry: FoodEntryRow) => void;
  /** Deletes every entry in a meal group at once (the collapsed row's swipe-to-delete action). */
  onDeleteGroup: (mealGroupId: string) => void;
  /** Reassigns meal_type for every id in `entryIds` at once — a single entry (standalone row) or every member of a collapsed group (whole-row reassignment, see file header). */
  onChangeMealType: (entryIds: string[], mealType: MealType) => void;
  /**
   * R1 — "save this meal as a template" (competitive gap). Only offered on
   * a GROUPED row: a standalone single-item entry is already one tap away
   * via a quick-add/saved-food chip, so a template would just duplicate
   * that. Optional so callers that don't yet support templates render
   * exactly as before (no swipe action added).
   */
  onSaveGroupAsTemplate?: (group: MealGroup) => void;
  /**
   * "Save to my foods" for a single logged entry — the library's other write
   * door. Rendered as a visible bookmark on the row (and a swipe action), not
   * swipe alone: swipe-only on grouped rows was the door the owner never found.
   */
  onSaveEntryToFoods?: (entry: FoodEntryRow) => void;
  /** Rename a meal group (a name stamped from its biggest item reads wrongly for a ten-item plate). */
  onRenameGroup?: (group: MealGroup) => void;
};

/** What MealTypeSheet is currently open for — cleared once a selection is made or the sheet is dismissed. */
type SheetTarget = {
  entryIds: string[];
  subjectLabel: string;
  currentMealType: MealType | null;
};

export function EntryList({
  entries,
  isToday = true,
  onEdit,
  onDelete,
  onDeleteGroup,
  onChangeMealType,
  onSaveGroupAsTemplate,
  onSaveEntryToFoods,
  onRenameGroup,
}: Props) {
  const [sheetTarget, setSheetTarget] = useState<SheetTarget | null>(null);

  if (entries.length === 0) {
    return (
      <Card style={styles.emptyCard}>
        <Text style={styles.emptyText}>{isToday ? 'Nothing logged yet today.' : 'Nothing logged on this day.'}</Text>
        <Text style={styles.emptySubtext}>Tap + to log a meal or pick a saved food.</Text>
      </Card>
    );
  }

  const sections = groupEntriesBySection(entries);

  return (
    <View style={styles.container}>
      {sections.map((section) => (
        <SectionBlock
          key={section.mealType ?? 'unsorted'}
          section={section}
          onEdit={onEdit}
          onDelete={onDelete}
          onDeleteGroup={onDeleteGroup}
          onRequestReassign={setSheetTarget}
          onSaveGroupAsTemplate={onSaveGroupAsTemplate}
          onSaveEntryToFoods={onSaveEntryToFoods}
          onRenameGroup={onRenameGroup}
        />
      ))}

      <MealTypeSheet
        visible={sheetTarget !== null}
        subjectLabel={sheetTarget?.subjectLabel ?? ''}
        currentMealType={sheetTarget?.currentMealType ?? null}
        onSelect={(mealType) => {
          if (sheetTarget) onChangeMealType(sheetTarget.entryIds, mealType);
          setSheetTarget(null);
        }}
        onClose={() => setSheetTarget(null)}
      />
    </View>
  );
}

function SectionBlock({
  section,
  onEdit,
  onDelete,
  onDeleteGroup,
  onRequestReassign,
  onSaveGroupAsTemplate,
  onSaveEntryToFoods,
  onRenameGroup,
}: {
  section: MealSection;
  onEdit: (entry: FoodEntryRow) => void;
  onDelete: (entry: FoodEntryRow) => void;
  onDeleteGroup: (mealGroupId: string) => void;
  onRequestReassign: (target: SheetTarget) => void;
  onSaveGroupAsTemplate?: (group: MealGroup) => void;
  onSaveEntryToFoods?: (entry: FoodEntryRow) => void;
  onRenameGroup?: (group: MealGroup) => void;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle} accessibilityRole="header">
          {section.label}
        </Text>
        <Text style={styles.sectionKcal}>{formatKcal(section.totals.kcal)}</Text>
      </View>
      <Card padded={false}>
        {section.groups.map((group, index) => (
        <View key={group.key} style={index > 0 ? styles.rowDivider : undefined}>
          {/* A meal with one item left is just that item. */}
          {group.mealGroupId === null || group.members.length === 1 ? (
            <StandaloneRow
              entry={group.members[0]}
              onEdit={onEdit}
              onDelete={onDelete}
              // No weight means no per-100 g rate to save.
              onSaveToFoods={
                onSaveEntryToFoods && group.members[0].grams > 0 ? () => onSaveEntryToFoods(group.members[0]) : undefined
              }
              onLongPress={() =>
                onRequestReassign({
                  entryIds: [group.members[0].id],
                  subjectLabel: group.members[0].name,
                  currentMealType: group.members[0].meal_type,
                })
              }
            />
          ) : (
            <GroupedRow
              group={group}
              onEdit={onEdit}
              onDeleteGroup={() => onDeleteGroup(group.mealGroupId as string)}
              onChangeMeal={() =>
                onRequestReassign({
                  entryIds: group.members.map((m) => m.id),
                  subjectLabel: groupDisplayLabel(group),
                  currentMealType: group.members[0].meal_type,
                })
              }
              onSaveAsTemplate={
                onSaveGroupAsTemplate && group.members.some((m) => m.grams > 0)
                  ? () => onSaveGroupAsTemplate(group)
                  : undefined
              }
              onRename={onRenameGroup ? () => onRenameGroup(group) : undefined}
            />
          )}
        </View>
      ))}
      </Card>
    </View>
  );
}

function StandaloneRow({
  entry,
  onEdit,
  onDelete,
  onSaveToFoods,
  onLongPress,
}: {
  entry: FoodEntryRow;
  onEdit: (entry: FoodEntryRow) => void;
  onDelete: (entry: FoodEntryRow) => void;
  /** "Save to my foods" — undefined renders neither the swipe action nor the bookmark. */
  onSaveToFoods?: () => void;
  /** Opens MealTypeSheet for this entry — never fires alongside onPress (RN treats tap vs. long-press as mutually exclusive gestures). */
  onLongPress: () => void;
}) {
  return (
    <Swipeable
      renderRightActions={() => (
        <>
          {onSaveToFoods && (
            <Pressable
              onPress={onSaveToFoods}
              style={styles.saveTemplateAction}
              accessibilityRole="button"
              accessibilityLabel={`Save ${entry.name} to Saved foods`}
            >
              <Text style={styles.saveTemplateText}>Save</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => onDelete(entry)}
            style={styles.deleteAction}
            accessibilityRole="button"
            accessibilityLabel={`Delete ${entry.name}`}
          >
            <Text style={styles.deleteText}>Delete</Text>
          </Pressable>
        </>
      )}
    >
      <View style={styles.rowOuter}>
        <Pressable
          onPress={() => onEdit(entry)}
          onLongPress={onLongPress}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
          accessibilityRole="button"
          accessibilityLabel={entryLabel(entry)}
          accessibilityHint="Opens it to edit. Long press to change meal."
        >
          <ConfidenceStripe confidence={entry.confidence} />
          <SourceIcon source={entry.source} confidence={entry.confidence} />
          <View style={styles.rowMiddle}>
            <View style={styles.rowNameLine}>
              <Text style={styles.rowName} numberOfLines={1}>
                {entry.name}
              </Text>
              <PhotoScaleBadge scale={entry.photo_scale} />
            </View>
            <Text style={styles.rowMacros}>
              {gramsPrefix(entry.grams)}
              {macroLine(entry)}
            </Text>
          </View>
          <Text style={styles.rowKcal}>{rowKcalText(entry.kcal, entry.confidence)}</Text>
        </Pressable>
        {onSaveToFoods && (
          <Pressable
            onPress={onSaveToFoods}
            style={styles.bookmark}
            accessibilityRole="button"
            accessibilityLabel={`Save ${entry.name} to Saved foods`}
          >
            <Ionicons name="bookmark-outline" size={18} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>
    </Swipeable>
  );
}

function GroupedRow({
  group,
  onEdit,
  onDeleteGroup,
  onChangeMeal,
  onSaveAsTemplate,
  onRename,
}: {
  group: MealGroup;
  onEdit: (entry: FoodEntryRow) => void;
  onDeleteGroup: () => void;
  /** Opens MealTypeSheet for the WHOLE group — reassigns every member together, since the group renders as one row and must stay in one section. */
  onChangeMeal: () => void;
  /** R1 — swipe action alongside Delete. Undefined when the caller doesn't wire template support (renders Delete only, unchanged from before this feature existed). */
  onSaveAsTemplate?: () => void;
  /** Opens the rename sheet. Undefined hides the control. */
  onRename?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const label = groupDisplayLabel(group);

  return (
    <View>
      <Swipeable
        renderRightActions={() => (
          <>
            {onSaveAsTemplate && (
              <Pressable
                onPress={onSaveAsTemplate}
                style={styles.saveTemplateAction}
                accessibilityRole="button"
                accessibilityLabel={`Save ${label} as a meal`}
              >
                <Text style={styles.saveTemplateText}>Save</Text>
              </Pressable>
            )}
            <Pressable
              onPress={onDeleteGroup}
              style={styles.deleteAction}
              accessibilityRole="button"
              accessibilityLabel={`Delete ${label} (${group.members.length} items)`}
            >
              <Text style={styles.deleteText}>Delete</Text>
            </Pressable>
          </>
        )}
      >
        <View style={styles.rowOuter}>
          <Pressable
            onPress={() => {
              haptics.selection();
              setExpanded((v) => !v);
            }}
            onLongPress={onChangeMeal}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            accessibilityLabel={`${label}, ${rowKcalSpoken(group.totals.kcal, worstConfidence(group.members))}, ${group.members.length} items`}
            accessibilityHint="Shows the items. Long press to change meal."
          >
            <ConfidenceStripe confidence={worstConfidence(group.members)} />
            <View style={styles.groupIconStack}>
              <Ionicons name={expanded ? 'chevron-down' : 'chevron-forward'} size={18} color={colors.textTertiary} />
            </View>
            <View style={styles.rowMiddle}>
              <Text style={styles.rowName} numberOfLines={1}>
                {label}
              </Text>
              <Text style={styles.rowMacros}>
                {group.members.length} items · {macroLine(group.totals)}
              </Text>
            </View>
            <Text style={styles.rowKcal}>{rowKcalText(group.totals.kcal, worstConfidence(group.members))}</Text>
          </Pressable>
          {onSaveAsTemplate && (
            <Pressable
              onPress={onSaveAsTemplate}
              style={styles.bookmark}
              accessibilityRole="button"
              accessibilityLabel={`Save ${label} as a meal`}
            >
              <Ionicons name="bookmark-outline" size={18} color={colors.textSecondary} />
            </Pressable>
          )}
        </View>
      </Swipeable>

      {expanded && (
        <View style={styles.componentsContainer}>
          {group.members.map((member) => (
            <Pressable
              key={member.id}
              onPress={() => onEdit(member)}
              style={({ pressed }) => [styles.componentRow, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel={entryLabel(member)}
            >
              <ConfidenceStripe confidence={member.confidence} />
              <SourceIcon source={member.source} confidence={member.confidence} />
              <View style={styles.rowMiddle}>
                <View style={styles.rowNameLine}>
                  <Text style={styles.rowName} numberOfLines={1}>
                    {member.name}
                  </Text>
                  <PhotoScaleBadge scale={member.photo_scale} />
                </View>
                <Text style={styles.rowMacros}>
                  {gramsPrefix(member.grams)}
                  {macroLine(member)}
                </Text>
              </View>
              <Text style={styles.rowKcalSmall}>{rowKcalText(member.kcal, member.confidence)}</Text>
            </Pressable>
          ))}
          <View style={styles.groupActions}>
            <Button label="Change meal" variant="ghost" size="sm" onPress={onChangeMeal} />
            {onSaveAsTemplate && <Button label="Save as meal" variant="ghost" size="sm" onPress={onSaveAsTemplate} />}
            {onRename && <Button label="Rename" variant="ghost" size="sm" onPress={onRename} />}
            <Button label="Delete meal" variant="ghost" size="sm" onPress={onDeleteGroup} />
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing.gutter,
  },
  // Sections read as quiet grouping, not a checklist — same neutral tone
  // whether the subtotal is over or under any target (PRD §10: no red,
  // no guilt). A section only renders once it has a group in it (see
  // mealSections.ts), so there is never an empty header to word this
  // defensively for.
  section: {
    marginBottom: spacing.lg,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    paddingHorizontal: spacing.xs,
    paddingBottom: spacing.sm,
  },
  sectionTitle: {
    ...type.sectionLabel,
    color: colors.textSecondary,
  },
  sectionKcal: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  emptyCard: {
    marginHorizontal: spacing.gutter,
  },
  emptyText: {
    ...type.bodyStrong,
    color: colors.text,
  },
  emptySubtext: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  rowOuter: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: colors.surface,
  },
  bookmark: {
    minWidth: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60,
    paddingVertical: spacing.cozy,
    paddingHorizontal: spacing.md,
    gap: spacing.cozy,
    backgroundColor: colors.surface,
  },
  rowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  rowPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  rowMiddle: {
    flex: 1,
  },
  // Name + badge share a line. `flexShrink` on the name (below) lets a long
  // dish name truncate rather than pushing the badge off the row; the badge
  // is one short fixed phrase and RN's default flexShrink: 0 keeps it whole.
  rowNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rowName: {
    ...type.label,
    fontSize: 15,
    color: colors.text,
    flexShrink: 1,
  },
  photoScaleBadge: {
    ...type.small,
    ...numeric,
    color: colors.textSecondary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 1,
  },
  rowMacros: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
    marginTop: 2,
  },
  rowKcal: {
    ...type.figureSm,
    color: colors.text,
  },
  rowKcalSmall: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  deleteAction: {
    backgroundColor: colors.surfaceAlt,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  deleteText: {
    ...type.label,
    color: colors.text,
  },
  // Same neutral chrome as deleteAction — this is a save, not a warning,
  // so it gets no accent/color treatment distinguishing it; the label
  // alone (and its position ahead of Delete) is enough.
  saveTemplateAction: {
    backgroundColor: colors.surfaceAlt,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    marginRight: spacing.xs,
  },
  saveTemplateText: {
    ...type.label,
    color: colors.textSecondary,
  },
  groupActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  groupIconStack: {
    alignItems: 'center',
    minWidth: 28,
  },
  componentsContainer: {
    backgroundColor: colors.surfaceAlt,
    paddingLeft: spacing.md,
  },
  componentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingVertical: spacing.sm,
    paddingRight: spacing.md,
    paddingLeft: spacing.sm,
    gap: spacing.cozy,
  },
});
