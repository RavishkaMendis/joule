// ═══════════════════════════════════════════════════════════════════════
// StatusBlock — Today's headline numbers (PRD §9.1).
//
//   ┌ HeroCard ─────────────────────────┐
//   │ 1,847 / 2,240 kcal                │
//   │ 393 left                          │
//   │ ━━━━━━━━━━━━━━━━━━━━━━━           │   slim bar, clamps at full
//   │ Daily burn    2,510 ± 90 · −0.42  │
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
import { Card, HeroCard, InfoButton, ListRow, StatNumber } from './ui';
import { formatNumber, formatSigned } from '../lib/format';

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

/** Data quality -> plain-language label. Never implies a measured number while it is still an estimate. */
function burnQualityLabel(quality: TDEEResult['dataQuality']): string | null {
  if (quality === 'seeding') return 'First estimate';
  if (quality === 'converging') return 'Still learning';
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
  const quality = tdee ? burnQualityLabel(tdee.dataQuality) : null;
  // With fewer than two weigh-ins the trend is exactly 0: say nothing rather than "+0.00".
  const hasTrend = tdee !== null && Math.abs(tdee.trendKgPerWeek) >= 0.005;

  return (
    <View style={styles.container}>
      <HeroCard>
        <StatNumber
          size="hero"
          value={formatNumber(totals.kcal)}
          unit={targetKcal !== null ? `/ ${formatNumber(targetKcal)} kcal` : 'kcal'}
        />

        {remaining !== null && (
          <Text style={styles.remaining}>
            {remaining >= 0
              ? `${formatNumber(remaining)} left`
              : `${formatNumber(Math.abs(remaining))} over`}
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
            No target yet. Log a few days of food and weigh in, and your first weekly check-in will set one.
          </Text>
        )}

        {tdee && (
          // Label left / figures right: the estimate, its band and the
          // direction it implies are one reading of one quantity, so they
          // stay a single right-aligned run rather than separate columns.
          <View style={styles.tdeeRow}>
            <View style={styles.tdeeLine}>
              <View style={styles.tdeeName}>
                <Text style={styles.tdeeLabel}>Daily burn</Text>
                <InfoButton id="dailyBurn" />
              </View>
              <Text style={styles.tdeeText}>
                {formatNumber(tdee.tdee)} ±{formatNumber((tdee.confidenceHigh - tdee.confidenceLow) / 2)} kcal
                {hasTrend && (
                  <>
                    <Text style={styles.tdeeSeparator}>{'  ·  '}</Text>
                    {formatSigned(tdee.trendKgPerWeek, 2)} kg/wk
                  </>
                )}
              </Text>
            </View>
            {quality && (
              <View style={styles.tdeeName}>
                <Text style={styles.tdeeQuality}>{quality}</Text>
                {tdee.dataQuality === 'seeding' && <InfoButton id="firstEstimate" />}
              </View>
            )}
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
          accessibilityLabel="Using your own targets. Open Daily targets."
        >
          <View style={styles.manualText}>
            <Text style={styles.manualTitle}>Using your own targets</Text>
            <Text style={styles.manualBody}>
              {measuredKcal !== null && Math.round(measuredKcal) !== Math.round(targets.targetKcal)
                ? `Joule’s own target is ${formatNumber(measuredKcal)} kcal. Tap to review or switch back.`
                : 'You set these. Tap to review or switch back.'}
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
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.md,
  },
  tdeeName: {
    flexDirection: 'row',
    alignItems: 'center',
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
