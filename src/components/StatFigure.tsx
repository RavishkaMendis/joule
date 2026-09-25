// ═══════════════════════════════════════════════════════════════════════
// StatFigure — the app's one "big figure with a small qualifier" primitive.
//
// The idea already existed three times, at three scales, hand-rolled:
//
//   StatusBlock            hero/64    + h2/20    (/ 2,240)
//   WeeklyCheckInScreen    display/40 + body/16  (kcal)
//   DashboardHeadlineStats h2/20      + small/11 (label)
//
// ...which is why the same relationship read as three different things on
// three screens. This names it once.
//
// ── Why the accessibility label is a pure export and not a prop ────────
//
// `2,510 ± 90 kcal` and `2,510 kcal` are the same pixels to a sighted user
// only if they fail to see the qualifier — but they are the same STRING to
// a caller who forgets to pass one. The range is not a decoration here: it
// is PRD §4.5's "always report TDEE as a range", and CLAUDE.md lists it
// under the rules that are algorithmic rather than aesthetic. A screen
// reader announcing `2,510` with no band is the same failure as a chart
// drawn without one.
//
// So the label is DERIVED, never supplied: there is no call site at which
// the unit can be dropped, because no call site builds the string. It is
// exported because the repo's Jest setup has no renderer (no
// @testing-library/react-native — see macroProgress.test.ts's note), and a
// pure function is testable where JSX is not.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { colors, numeric, spacing, type } from '../lib/theme';

/**
 * How loud the figure is. Deliberately a small closed set rather than a
 * free `fontSize`, so "how big is this number" is a decision made once per
 * context rather than re-litigated at each call site.
 *
 *   hero    — Today's consumed calories. The only 64px text in the app.
 *   display — a screen's headline figure where Today is not competing
 *             (Trends' expenditure, the check-in's new target).
 *   figure  — a panel header figure. One step above the 16px panel title,
 *             which is the relationship `chartCard.subtitle` had inverted.
 *   support — a secondary figure beneath a headline one (`8 working sets`
 *             under `12,340 kg total volume`). Still a figure, so still
 *             well above `statUnit` — the unit qualifies, this counts.
 */
export type StatScale = 'hero' | 'display' | 'figure' | 'support';

export type StatFigureProps = {
  /** Pre-formatted. Passing a raw number here would drop its thousands separators. */
  value: string;
  /** The qualifier: `± 90 kcal`, `kg/wk`, `/ 2,240`. Always announced with the value. */
  unit?: string;
  /** What the figure IS (`Expenditure`, `New target`). Announced first. */
  label?: string;
  /** Box Box puts the label under its stat tiles; the check-in puts it over the figure. */
  labelPosition?: 'above' | 'below';
  scale?: StatScale;
  /**
   * Draws on `colors.text` with `colors.background` text. Adds no palette
   * entry — it reuses two colours the design-invariant sweeps already
   * cover — so it is a composition change, never a colour change.
   */
  inverted?: boolean;
  align?: 'left' | 'center';
};

/**
 * Expands the range marker for speech. `±` is read inconsistently across
 * screen readers (often skipped entirely, which is precisely the failure
 * this file exists to prevent), so it is spelled out.
 *
 * Only `±` is expanded. Every other symbol in a real unit string — `%`,
 * `/`, `kg` — is read acceptably by VoiceOver and TalkBack, and a blind
 * find-and-replace risks mangling `/ 2,240` into nonsense.
 */
export function speakableUnit(unit: string): string {
  return unit.replace(/±/g, 'plus or minus');
}

/**
 * The one place a figure's spoken form is built. Order is label, value,
 * unit — so it reads as "Expenditure, 2,510 plus or minus 90 kcal", which
 * is a sentence a person can act on rather than a number they must
 * mentally attach a caveat to.
 */
export function statAccessibilityLabel(args: {
  value: string;
  unit?: string;
  label?: string;
}): string {
  const parts = [args.label, args.value, args.unit ? speakableUnit(args.unit) : undefined];
  return parts.filter((p): p is string => Boolean(p && p.trim())).join(', ');
}

export function StatFigure({
  value,
  unit,
  label,
  labelPosition = 'below',
  scale = 'figure',
  inverted = false,
  align = 'left',
}: StatFigureProps) {
  const centered = align === 'center';
  const figureStyle = [statFigureStyles[scale], inverted && styles.invertedText];
  const unitStyle = [styles.unit, inverted && styles.invertedUnit];
  const labelStyle = (position: 'above' | 'below') => [
    position === 'above' ? styles.labelAbove : styles.labelBelow,
    inverted && styles.invertedUnit,
    centered && styles.centeredText,
  ];

  return (
    <View
      style={centered && styles.centered}
      accessible
      accessibilityRole="text"
      accessibilityLabel={statAccessibilityLabel({ value, unit, label })}
    >
      {label && labelPosition === 'above' && <Text style={labelStyle('above')}>{label}</Text>}
      {/* Baseline-aligned so the qualifier sits on the figure's foot rather
          than its centre — the whole point of the pairing is that the eye
          reads one number, not a row of two different things. */}
      <View style={[styles.row, centered && styles.centered]}>
        <Text style={figureStyle} accessibilityElementsHidden importantForAccessibility="no">
          {value}
        </Text>
        {unit && (
          <Text style={unitStyle} accessibilityElementsHidden importantForAccessibility="no">
            {unit}
          </Text>
        )}
      </View>
      {label && labelPosition === 'below' && <Text style={labelStyle('below')}>{label}</Text>}
    </View>
  );
}

/**
 * Exported so designInvariants.test.ts can assert the UNIT's colour, not
 * merely that some legible colour exists in the palette. Asserting
 * `contrastRatio(colors.textSecondary, ...)` alone would keep passing
 * after someone repointed this style at `textTertiary` — the palette
 * constant and the rendered style are two different things, and only one
 * of them reaches the screen.
 */
export const statTextStyles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  centered: {
    alignItems: 'center',
  },
  hero: {
    ...type.hero,
    ...numeric,
    color: colors.text,
  },
  display: {
    ...type.display,
    ...numeric,
    color: colors.text,
  },
  figure: {
    ...type.h2,
    ...numeric,
    color: colors.text,
  },
  support: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.text,
  },
  // `numeric` on the unit too: most qualifiers carry digits (`± 90 kcal`,
  // `/ 2,240`), and a band that changes width as it narrows would jitter
  // against the figure it qualifies. On a unitless qualifier it is a no-op.
  unit: {
    ...type.statUnit,
    ...numeric,
    color: colors.textSecondary,
    marginLeft: spacing.sm,
  },
  /**
   * The label is a MARKER, not read text — it names the figure, and the
   * app already has one convention for markers (`type.sectionLabel` at
   * `colors.textTertiary`, theme.ts:162-164), used by every card header in
   * the app. Deliberately NOT the `textSecondary` the unit uses: that
   * would make StatFigure's label the only section label in the app at a
   * different tone, and would flatten the ladder this primitive is for —
   * figure brightest, unit next, marker dimmest.
   *
   * ⚠️ Recorded deviation, not an oversight: `textTertiary` at 11px is
   * 3.41:1 on `colors.surface`, under the 4.5:1 WCAG AA floor. That is
   * pre-existing and app-wide, so fixing it only here would trade a
   * legibility gain on one component for an inconsistency across all of
   * them. The unit is the different case — it qualifies a figure the user
   * is reading, so it is `textSecondary` (6.94:1) and asserted as such.
   */
  labelAbove: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.xs,
  },
  labelBelow: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  centeredText: {
    textAlign: 'center',
  },
  // Only ever applied on the inverted card, where the surface is
  // `colors.text` — so the figure must step DOWN to `colors.background`
  // rather than up. Same two palette members, swapped.
  invertedText: {
    color: colors.background,
  },
  invertedUnit: {
    color: colors.background,
    opacity: 0.62,
  },
});

const styles = statTextStyles;

/**
 * Scale → style, as a lookup rather than a chained ternary at the JSX site.
 * `StatScale` is a closed set, so this is exhaustive by construction; adding
 * a scale without adding it here is a compile error on the index, not a
 * silently-missing style.
 *
 * Exported so designInvariants.test.ts can assert the unit stays smaller
 * than every scale it is actually paired with. Asserting against a
 * hand-copied list of font sizes in the test would be a parallel
 * definition — it would keep passing after someone repointed a scale here,
 * which is the exact drift the assertion exists to catch.
 */
export const statFigureStyles: Record<StatScale, { fontSize: number }> = {
  hero: styles.hero,
  display: styles.display,
  figure: styles.figure,
  support: styles.support,
};
