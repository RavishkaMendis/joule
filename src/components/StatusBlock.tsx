// ═══════════════════════════════════════════════════════════════════════
// StatusBlock — Today's headline numbers (PRD §9.1), rendered in the
// shape the design/ Main artboard specifies:
//
//   1,847 / 2,240
//   393 left
//   Protein                    142 / 165 g
//   [━━━━━━━━━━━━━━━━━━━━━ ]        (4px, protein only)
//   Carbs 180 / 220     Fat 58 / 62 (13px, 3px bars)
//   ───────────────────────────────
//   Weight              82.4 kg  >
//   Expenditure     2,510 ± 90 · −0.42 kg/wk
//
// The three figures that used to share the hero row are now deliberately
// split: the consumed/target pair stays on one baseline as a single
// fraction, and "393 left" drops to its own line as the answer to it.
// "left"/"over" rather than the artboard's "left today" because this
// block follows the screen's date navigator — while Today is browsing a
// past day, "today" would be a plain factual error.
//
// Plain large numbers, no decorative rings (PRD §9.1 explicitly rejects
// rings on this block). Protein listed first AND visually weighted (PRD
// §9.1: "the macro that matters and the one most often missed") — it
// gets its own full-width row at h2 size with a taller fill bar; carbs/fat
// share a lighter, smaller second row below it. Over/under target render
// in the identical neutral tone — there is no red "over budget" state
// anywhere in this component (PRD §10 / CLAUDE.md: "no streaks, no
// guilt, no red"). The thin fill
// bar under each macro is a comparison aid, not a ring: it clamps at
// full for any at-or-over-target amount (`computeMacroProgress`) so
// going over never draws a longer or differently-coloured bar than
// hitting the target exactly — "how full", never "how over".
//
// No target yet (fresh install, pre-first-check-in): every macro falls
// back to a bare amount with no fill bar and an em-dash target, e.g.
// "P 33 / —" — never a bar stuck at 0% or 100%, which would misread as
// "failing" or "done" against a target that does not exist (PRD §10: a
// missing target is data-neutral, not a failure state).
//
// ⚠️ THE WEIGHT ROW IS GONE (task: "Weight is also not required here
// because we have our Trends dashboard. Current weight can be displayed
// there"). It used to be the permanent second door into WeightEntryScreen,
// sharing this bottom bordered section with the expenditure line.
//
// Weight logging is NOT unreachable for this — it moved, it did not
// disappear. Trends' weight figure opens WeightHistoryScreen, which is now
// the app's only door (see that screen's header, and
// src/components/__tests__/WeightDoor.test.tsx, which pins the guarantee
// that used to be pinned here). What remains below is the expenditure line
// alone, keeping the border it shared.
// ═══════════════════════════════════════════════════════════════════════

import { Pressable, Text, View, StyleSheet } from 'react-native';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import type { TDEEResult } from '../engine/types';
import type { StoredTargets } from '../lib/targetsStore';
import { MacroTiles } from './MacroTiles';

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
   * Rendered as a plain low-emphasis line — a number the user chose
   * themselves must not read as one the engine measured, and equally must
   * not be dressed up as a warning (PRD §10: no red, no guilt; this is a
   * legitimate way to use the app, not a problem to correct).
   */
  targetsAreManual?: boolean;
  /** The last accepted (measured) target, so the manual banner can say what the hand-set number is standing in front of. */
  measuredKcal?: number | null;
  /** Tapping the manual banner opens Settings → Daily targets, where the measured target can be handed back. */
  onManualTargetsPress?: () => void;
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

export function StatusBlock({ totals, targets, targetsAreManual = false, measuredKcal = null, onManualTargetsPress, tdee }: Props) {
  const targetKcal = targets?.targetKcal ?? null;
  const remaining = targetKcal !== null ? targetKcal - totals.kcal : null;

  return (
    <View style={styles.container}>
      {/* HERO. One number, one relationship (Main artboard: "No ring, no
          decoration"). The target sits on the same baseline at h2 so the
          pair reads as a single fraction, and the remaining figure drops to
          its own line below rather than competing for the same row — it is
          the answer to the hero, not a second headline. */}
      <View style={styles.headlineRow}>
        <Text style={styles.headlineNumber}>
          {round(totals.kcal).toLocaleString()}
          {targetKcal !== null && (
            <Text style={styles.headlineTarget}> / {round(targetKcal).toLocaleString()}</Text>
          )}
        </Text>
      </View>

      {remaining !== null && (
        <Text style={styles.remaining}>
          {remaining >= 0
            ? `${round(remaining).toLocaleString()} left`
            : `${round(Math.abs(remaining)).toLocaleString()} over`}
        </Text>
      )}

      {!targets && (
        <Text style={styles.noTargetsHint}>
          No target yet — log a few days of food and a morning weigh-in, and your first weekly check-in will set one.
        </Text>
      )}

      {targets !== null && targetsAreManual && (
        // A banner, not a caption: this number is the owner's own, not the
        // engine's, and the way back to the measured one must be findable.
        // Neutral surface and a hairline accent border — the accent is
        // for links, and this is one; no red, it is a legitimate mode.
        <Pressable
          onPress={onManualTargetsPress}
          disabled={!onManualTargetsPress}
          style={({ pressed }) => [styles.manualBanner, pressed && styles.manualBannerPressed]}
          accessibilityRole="button"
          accessibilityLabel="Manual targets are in effect. Open Daily targets."
        >
          <Text style={styles.manualBannerTitle}>Manual targets in use</Text>
          <Text style={styles.manualBannerBody}>
            {measuredKcal !== null && Math.round(measuredKcal) !== Math.round(targets.targetKcal)
              ? `These are your numbers, not the measured ${round(measuredKcal).toLocaleString()} kcal. Tap to review or switch back.`
              : 'These are your numbers, not a measured target. Tap to review or switch back.'}
          </Text>
        </Pressable>
      )}

      <View style={styles.macroBlock}>
        <MacroTiles totals={totals} targets={targets} />
      </View>

      {/* The expenditure line, on its own now that the weight row above it
          is gone. Keeps the same bordered section it always shared, so the
          separation from the macro block is unchanged. */}
      <View style={styles.bottomSection}>
        {tdee && (
          <View style={styles.tdeeRow}>
            {/* Label left / figures right, per the Main artboard's
                "Expenditure  2,510 ± 90 · −0.42 kg/wk" row. The figures stay
                a single right-aligned run: they are one reading of one
                quantity (the estimate, its band, and the direction it
                implies), and splitting them across columns would invite the
                band to be read as a separate number. */}
            <View style={styles.tdeeLine}>
              <Text style={styles.tdeeLabel}>Expenditure</Text>
              <Text style={styles.tdeeText}>
                {round(tdee.tdee).toLocaleString()} ±{round((tdee.confidenceHigh - tdee.confidenceLow) / 2)}
                <Text style={styles.tdeeSeparator}>{'  ·  '}</Text>
                {tdee.trendKgPerWeek >= 0 ? '+' : '−'}
                {Math.abs(tdee.trendKgPerWeek).toFixed(2)} kg/wk
              </Text>
            </View>
            {tdeeQualityLabel(tdee.dataQuality) && (
              <Text style={styles.tdeeQuality}>{tdeeQualityLabel(tdee.dataQuality)}</Text>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // `paddingTop` is deliberately 0: TodayScreen's sectionSpacer already
  // supplies the 32px that separates this block from the date header
  // above it (Main artboard: hero sits 32px under the date bar). Carrying
  // its own top padding here as well double-counted it, which is exactly
  // the "16px everywhere" flattening the redesign brief calls out.
  container: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.lg,
  },
  headlineRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  headlineNumber: {
    ...type.hero,
    ...numeric,
    color: colors.text,
  },
  // `statUnit`, not h2. This is the same "/ 2,240" qualifier that Trends
  // renders beside its expenditure figure and the check-in renders beside
  // its new target — one relationship, so one scale. It was 20px here and
  // 16px (type.body) on the check-in, which is why the same idea read as
  // three different things across three screens.
  //
  // textSecondary, not textTertiary: at 13px the tertiary grey is 3.41:1
  // on `colors.surface` — under the 4.5:1 AA floor. A figure's qualifier is
  // read text; it may be subordinate in SIZE, never illegible. See
  // `type.statUnit` in theme.ts, which is where that rule is encoded.
  headlineTarget: {
    ...type.statUnit,
    ...numeric,
    color: colors.textSecondary,
  },
  remaining: {
    ...type.body,
    ...numeric,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  noTargetsHint: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  manualBanner: {
    marginTop: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.accent,
  },
  manualBannerPressed: {
    backgroundColor: colors.surface,
  },
  manualBannerTitle: {
    ...type.bodyStrong,
    color: colors.text,
  },
  manualBannerBody: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  // Wraps MacroTiles — the `xl` step separates the day's macro reading
  // from the hero above it, matching the gap this block used to give the
  // old macro rows.
  macroBlock: {
    marginTop: spacing.xl,
  },
  // Wraps the expenditure line — this is the section's one hairline
  // border/marginTop. Kept identical to the values it carried when the
  // weight row shared it, so removing that row changed what this section
  // contains without changing where it starts.
  bottomSection: {
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  tdeeRow: {
    marginTop: spacing.sm,
  },
  tdeeLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  tdeeLabel: {
    ...type.caption,
    color: colors.textTertiary,
  },
  tdeeText: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  tdeeSeparator: {
    color: colors.textTertiary,
  },
  tdeeQuality: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
});
