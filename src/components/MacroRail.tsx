// ═══════════════════════════════════════════════════════════════════════
// MacroRail — one macro's amount against its target, with the target
// MARKED rather than merely being the end of the bar.
//
// The problem this solves (owner: "lot of real estate wasted on the
// protein C and F could be much better used and better displayed"): the
// old display was three bare bars whose only information was "how full",
// and an empty day rendered as `0 / 241` over a blank rail — a picture of
// nothing, taking the most valuable space on the screen.
//
// A tick fixes that. Even at 0, the rail now shows the DISTANCE you are
// aiming across, and once past the target it shows where the target was —
// which is the one thing a plain clamped bar can never say.
//
// ⚠️ NO COLOUR, NO CONDITIONAL STYLE, EVER. This component reads
// `fillFraction` and `targetFraction` and nothing else — it never asks
// whether the day is over target, because it has no branch that could
// answer differently. Over and under render as the identical hue at the
// identical thickness. That is the structural guarantee behind PRD §10's
// "no red, no guilt": it is not that someone remembered not to add a red
// state, it is that the information needed to draw one is never read.
// designInvariants.test.ts pins this.
// ═══════════════════════════════════════════════════════════════════════

import { View, StyleSheet } from 'react-native';
import { colors } from '../lib/theme';
import { computeMacroRail } from '../lib/macroProgress';

type Props = {
  value: number;
  target: number | null;
  /**
   * The macro's own data hue (`macroColors.*`). Optional: omitted, the fill is
   * `colors.text` as before. It is one colour per MACRO, never per STATE — the
   * over-target rail is still the identical picture as the under-target one.
   */
  color?: string;
};

export function MacroRail({ value, target, color }: Props) {
  const { fillFraction, targetFraction } = computeMacroRail(value, target);

  return (
    // Hidden from assistive tech: the figure above already announces
    // "Protein, 168, / 200 g", and a rail is a picture of that same
    // sentence. Announcing it twice would be noise, not information.
    <View
      style={macroRailStyles.track}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <View
        style={[
          macroRailStyles.fill,
          color !== undefined && { backgroundColor: color },
          { width: `${fillFraction * 100}%` },
        ]}
      />
      {targetFraction !== null && (
        // `marginLeft: -1` centres a 2px tick on its position rather than
        // starting it there — otherwise the marker sits half a pixel to
        // the right of the thing it marks at every value.
        <View style={[macroRailStyles.tick, { left: `${targetFraction * 100}%` }]} />
      )}
    </View>
  );
}

const TRACK_HEIGHT = 4;
const TICK_HEIGHT = 10;

// Exported for designInvariants.test.ts, which asserts on this object
// directly — the same arrangement StatCard, StatFigure and SegmentedControl
// already have. A style sheet that a test can read is what makes "there is
// no over-target variant to paint" an assertion rather than a promise.
export const macroRailStyles = StyleSheet.create({
  track: {
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    // `border` (#2c2c2e) is one step up from the tile's own `surfaceAlt`
    // (#1f1f1f) — an existing palette member doing the job it already does
    // elsewhere (separating two adjacent surfaces), rather than a new
    // grey invented for this one component.
    backgroundColor: colors.border,
    marginTop: 6,
    overflow: 'visible',
    justifyContent: 'center',
  },
  fill: {
    height: '100%',
    borderRadius: TRACK_HEIGHT / 2,
    // The one hue, in both directions. `colors.text` for maximum contrast
    // against the track, matching the figure above it.
    backgroundColor: colors.text,
  },
  tick: {
    position: 'absolute',
    width: 2,
    height: TICK_HEIGHT,
    // TALLER than the track and vertically centred on it, so it reads as a
    // marker laid across the rail rather than as a segment of the fill.
    top: (TRACK_HEIGHT - TICK_HEIGHT) / 2,
    marginLeft: -1,
    borderRadius: 1,
    backgroundColor: colors.textSecondary,
  },
});
