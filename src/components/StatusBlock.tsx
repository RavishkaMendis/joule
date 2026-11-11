// ═══════════════════════════════════════════════════════════════════════
// StatusBlock — Today's headline numbers (PRD §9.1).
//
//   ┌ HeroCard ─────────────────────────┐
//   │ 1,847 / 2,240 kcal                │
//   │ 393 left                          │
//   │ ━━━━━━━━━━━━━━━━━━━━━━━           │   slim bar, clamps at full
//   │ Expenditure   2,510 ± 90 · −0.42  │
//   └───────────────────────────────────┘
//   [ manual-targets card, when it applies ]
//   [ Protein ] [ Carbs ] [ Fat ]           macro tiles, macro hues
//   [ Nutrients                       > ]   vitamins and minerals for the day
//
// The consumed/target pair is one fraction and "393 left" is its answer on
// its own line. "left"/"over" rather than "left today": this block follows
// the screen's date navigator, so "today" would be wrong on a past day.
//
// ⚠️ No red, no guilt (PRD §10). Over and under target render in the
// identical neutral tone, and the progress bar clamps at full for any
// at-or-over amount — "how full", never "how over". With no target there is
// no bar at all (not 0%, not 100%) — a missing target is data-neutral.
//
// Confidence is visible on the expenditure line: the figure is always a band
// (`± n`), and a seeding/converging estimate says so in words.
//
// Weight is NOT here: Trends owns weight, and its figure opens the only door
// to weight logging (see WeightDoor.test.tsx).
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, Text, View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import type { TDEEResult } from '../engine/types';
import type { StoredTargets } from '../lib/targetsStore';
import { MacroTiles } from './MacroTiles';
import { Card, HeroCard, ListRow, StatNumber } from './ui';

type MacroTotals = {
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
};

type Props = {
  totals: MacroTotals;
  targets: StoredTargets | null;
  /**
   * True when `targets` are the user's own hand-set numbers rather than a
   * target the weekly check-in accepted (useEngine's `targetsAreManual`).
   * A plain neutral card — a number the user chose themselves must not read
   * as one the engine measured, and equally must not be dressed up as a
   * warning (no red; this is a legitimate way to use the app).
   */
  targetsAreManual?: boolean;
  /** The last accepted (measured) target, so the manual card can say what the hand-set number is standing in front of. */
  measuredKcal?: number | null;
  /** Tapping the manual card opens Settings → Daily targets, where the measured target can be handed back. */
  onManualTargetsPress?: () => void;
  /** Opens the Nutrients screen for the day being viewed. Omitted → no row. */
  onNutrientsPress?: () => void;
  tdee: TDEEResult | null;
};

function round(n: number): number {
  return Math.round(n);
}

/** TDEE dataQuality -> plain-language label. Never implies a bare/measured number while seeding. */
function tdeeQualityLabel(quality: TDEEResult['dataQuality']): string | null {
  if (quality === 'seeding') return 'Estimated — collecting data';
  if (quality === 'converging') return 'Converging';
  return null;
}

export function StatusBlock({
  totals,
  targets,
  targetsAreManual = false,
  measuredKcal = null,
  onManualTargetsPress,
  onNutrientsPress,
  tdee,
}: Props) {
  const targetKcal = targets?.targetKcal ?? null;
  const remaining = targetKcal !== null ? targetKcal - totals.kcal : null;
  const fill = targetKcal !== null && targetKcal > 0 ? Math.min(1, Math.max(0, totals.kcal / targetKcal)) : null;
  const quality = tdee ? tdeeQualityLabel(tdee.dataQuality) : null;

  return (
    <View style={styles.container}>
      <HeroCard>
        <StatNumber
          size="hero"
          value={round(totals.kcal).toLocaleString()}
          unit={targetKcal !== null ? `/ ${round(targetKcal).toLocaleString()} kcal` : 'kcal'}
        />

        {remaining !== null && (
          <Text style={styles.remaining}>
            {remaining >= 0
              ? `${round(remaining).toLocaleString()} left`
              : `${round(Math.abs(remaining)).toLocaleString()} over`}
          </Text>
        )}

        {fill !== null && (
          // A picture of the sentence above it; hidden from assistive tech so
          // the figure is not announced twice.
          <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no">
            <View style={[styles.fill, { width: `${fill * 100}%` }]} />
          </View>
        )}

        {!targets && (
          <Text style={styles.noTargetsHint}>
            No target yet — log a few days of food and a morning weigh-in, and your first weekly check-in will set one.
          </Text>
        )}

        {tdee && (
          // Label left / figures right: the estimate, its band and the
          // direction it implies are one reading of one quantity, so they
          // stay a single right-aligned run rather than separate columns.
          <View style={styles.tdeeRow}>
            <View style={styles.tdeeLine}>
              <Text style={styles.tdeeLabel}>Expenditure</Text>
              <Text style={styles.tdeeText}>
                {round(tdee.tdee).toLocaleString()} ±{round((tdee.confidenceHigh - tdee.confidenceLow) / 2)}
                <Text style={styles.tdeeSeparator}>{'  ·  '}</Text>
                {tdee.trendKgPerWeek >= 0 ? '+' : '−'}
                {Math.abs(tdee.trendKgPerWeek).toFixed(2)} kg/wk
              </Text>
            </View>
            {quality && <Text style={styles.tdeeQuality}>{quality}</Text>}
          </View>
        )}
      </HeroCard>

      {targets !== null && targetsAreManual && (
        // Its own card, not a caption: this number is the owner's, not the
        // engine's, and the way back to the measured one must be findable.
        <Pressable
          onPress={onManualTargetsPress}
          disabled={!onManualTargetsPress}
          style={({ pressed }) => [styles.manualCard, pressed && styles.manualCardPressed]}
          accessibilityRole="button"
          accessibilityLabel="Manual targets are in effect. Open Daily targets."
        >
          <View style={styles.manualText}>
            <Text style={styles.manualTitle}>Manual targets in use</Text>
            <Text style={styles.manualBody}>
              {measuredKcal !== null && Math.round(measuredKcal) !== Math.round(targets.targetKcal)
                ? `These are your numbers, not the measured ${round(measuredKcal).toLocaleString()} kcal. Tap to review or switch back.`
                : 'These are your numbers, not a measured target. Tap to review or switch back.'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textTertiary} />
        </Pressable>
      )}

      <View style={styles.macros}>
        <MacroTiles totals={totals} targets={targets} />
      </View>

      {onNutrientsPress && (
        <Card padded={false} style={styles.nutrients}>
          <ListRow
            title="Nutrients"
            subtitle="Vitamins and minerals for this day"
            onPress={onNutrientsPress}
            left={<Ionicons name="nutrition-outline" size={22} color={colors.accent} />}
            testID="today-nutrients-row"
          />
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing.gutter,
  },
  remaining: {
    ...type.h3,
    ...numeric,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  track: {
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.borderStrong,
    marginTop: spacing.md,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
  },
  noTargetsHint: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  tdeeRow: {
    marginTop: spacing.lg,
  },
  tdeeLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  tdeeLabel: {
    ...type.caption,
    color: colors.textSecondary,
  },
  tdeeText: {
    ...type.caption,
    ...numeric,
    color: colors.text,
  },
  tdeeSeparator: {
    color: colors.textSecondary,
  },
  tdeeQuality: {
    ...type.small,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  manualCard: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.cozy,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    minHeight: minTouchTarget,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  manualCardPressed: {
    backgroundColor: colors.surfaceAlt,
  },
  manualText: {
    flex: 1,
  },
  manualTitle: {
    ...type.bodyStrong,
    color: colors.text,
  },
  manualBody: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  macros: {
    marginTop: spacing.sm,
  },
  nutrients: {
    marginTop: spacing.sm,
  },
});
