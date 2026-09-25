// ═══════════════════════════════════════════════════════════════════════
// StatCard — one headline figure on a card, with optional supporting
// figures beneath it.
//
// Three call sites, one shape:
//
//   Trends          2,510 ± 90 kcal     (normal, scale `display`)
//   Train tiles     12,340 kg volume    (normal, scale `figure`)
//   Session summary 12,340 kg volume    (INVERTED, + support figures)
//   Check-in        the new target      (INVERTED)
//
// The card owns layout and surface; `StatFigure` owns the type. Supporting
// figures are `StatFigure`s too — a card that drew its own second row of
// numbers would be the fourth hand-rolled version of the same relationship
// this pair of components exists to collapse.
//
// ── The inverted variant ──────────────────────────────────────────────
//
// `statCardInverted` (src/lib/cardStyle.ts) adds no palette entry — it
// swaps `colors.text` into the surface slot and `colors.background` into
// the ink slot, both already swept by designInvariants.test.ts. Inversion
// is therefore emphasis by CONTRAST, never by colour, which is what keeps
// it clear of the banned verdict signal (PRD §10: no red, no judgement —
// a cut and a bulk must render identically).
//
// Use it at most once per screen, and never inside a list.
// ═══════════════════════════════════════════════════════════════════════

import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { radii, spacing } from '../lib/theme';
import { statCardInverted, surfaceCard } from '../lib/cardStyle';
import { StatFigure, type StatScale } from './StatFigure';

/** A secondary figure beneath the card's headline one. */
export type StatSupport = {
  value: string;
  label: string;
};

export type StatCardProps = {
  /** Pre-formatted — passing a raw number here would drop thousands separators. */
  value: string;
  unit?: string;
  label?: string;
  labelPosition?: 'above' | 'below';
  scale?: StatScale;
  /** Inverted surface. At most once per screen; never inside a list. */
  inverted?: boolean;
  /**
   * `radii.lg` instead of the default `radii.md`. For sheet-level moments
   * rather than inline panels — currently the weekly check-in, which the
   * redesign gave `radii.lg` and which should keep it. See the comment at
   * that call site; a later "consistency" pass must not flatten it.
   */
  prominent?: boolean;
  align?: 'left' | 'center';
  /** Small figures beneath the headline one (set/exercise counts, macro splits). */
  supports?: StatSupport[];
  /**
   * Layout only — margins and rhythm. Applied after the surface, so a
   * caller adds outer spacing without re-declaring the card chrome (which
   * is what `chartCard.panel` exists for on Trends).
   */
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
};

export function StatCard({
  value,
  unit,
  label,
  labelPosition,
  scale = 'figure',
  inverted = false,
  prominent = false,
  align = 'left',
  supports,
  style,
  children,
}: StatCardProps) {
  return (
    <View
      style={[
        inverted ? statCardInverted : surfaceCard,
        prominent && styles.prominent,
        style,
      ]}
    >
      <StatFigure
        value={value}
        unit={unit}
        label={label}
        labelPosition={labelPosition}
        scale={scale}
        inverted={inverted}
        align={align}
      />

      {supports && supports.length > 0 && (
        <View style={styles.supports}>
          {supports.map((support) => (
            <StatFigure
              key={support.label}
              value={support.value}
              label={support.label}
              scale="support"
              inverted={inverted}
            />
          ))}
        </View>
      )}

      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  prominent: {
    borderRadius: radii.lg,
  },
  // `marginTop: md` is the between-blocks step of the rhythm ladder, not
  // `sm`: the support figures are a distinct reading from the headline,
  // so they get the related-but-separate spacing rather than the
  // within-a-group one. Wraps, because four set/exercise counts at
  // `columnGap: lg` will not fit one phone line.
  supports: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing.lg,
    rowGap: spacing.sm,
    marginTop: spacing.md,
  },
});
