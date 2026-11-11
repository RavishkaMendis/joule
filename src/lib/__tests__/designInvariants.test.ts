// ═══════════════════════════════════════════════════════════════════════
// designInvariants — the UI rules that are algorithmic, not aesthetic.
//
// CLAUDE.md ("UI rules that are algorithmic, not aesthetic") and PRD §10
// state four rules that are not styling preferences but engine-integrity
// rules wearing a styling costume:
//
//   1. No streaks, no guilt, NO RED. Over-target renders identically to
//      under-target. If the UI implies a missed day is a failure, the
//      user starts logging dishonestly to protect a number, which poisons
//      the engine's input.
//   2. Confidence is always visible, as weight/opacity — never a
//      traffic light (red/amber/green reads as "wrong/right").
//   3. Expenditure is always a range.
//   4. ~ marks an estimate.
//
// The redesign brief (design/canvas.json) restates these as
// "unchanged and non-negotiable". They were previously enforced only by
// convention and by a paragraph of prose in theme.ts — which means the
// next person to add a colour, or to "fix" an over-budget macro bar, can
// regress them without a single test going red.
//
// This file makes them assertable. Its default instrument is the PALETTE
// and the pure helpers rather than rendering components: this repo's Jest
// config has no @testing-library/react-native (see macroProgress.test.ts's
// note), and for most of these rules a palette assertion is strictly
// stronger — it cannot be satisfied by a component that merely happens not
// to hit the branch.
//
// ⚠️ ONE EXCEPTION, and the exception is the interesting case. Rule 1's
// strongest form is not "no red exists in the palette" but "nothing paints
// differently over target", and a palette assertion is structurally blind
// to that: it reads the tokens, never the branch. A component can hold the
// entire palette correctly and still swap `colors.text` for `colors.accent`
// inside an `isOverTarget &&`. So the rail at the bottom of this file
// RENDERS (react-test-renderer is available — see MealPrompt.test.tsx) and
// compares two whole painted trees byte for byte. That is the only
// assertion here that can see a conditional, and it is the one guarding
// the rule CLAUDE.md says poisons the engine's input when it regresses.
// ═══════════════════════════════════════════════════════════════════════

import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { colors, type as typeScale } from '../theme';
import { computeMacroProgress } from '../macroProgress';
import { MacroRail, macroRailStyles } from '../../components/MacroRail';
import { ENTRY_CONFIDENCE_LEVELS, confidenceLabel } from '../confidenceLabels';
import { statCardInverted } from '../cardStyle';
import { statCardStyles } from '../../components/StatCard';
import {
  statAccessibilityLabel,
  speakableUnit,
  statFigureStyles,
  statTextStyles,
} from '../../components/StatFigure';
import { segmentedStyles } from '../../components/SegmentedControl';

/**
 * Relative luminance, sRGB, WCAG 2.1 §relative luminance. Used only to
 * assert ORDERING within a ladder (is this step brighter than that one),
 * never as a contrast ratio — the palette is a dark theme with a
 * deliberately narrow tonal range and standard contrast thresholds do not
 * apply to it.
 */
function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const value = parseInt(m[1], 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

/** Hue in degrees, or null for a fully desaturated colour. */
function hue(hex: string): number | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const value = parseInt(m[1], 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return null;

  let h: number;
  if (max === r) h = 60 * (((g - b) / delta) % 6);
  else if (max === g) h = 60 * ((b - r) / delta + 2);
  else h = 60 * ((r - g) / delta + 4);
  return (h + 360) % 360;
}

/**
 * WCAG 2.1 contrast ratio between two opaque colours. Unlike `luminance`
 * above (which only orders a ladder against itself), this one IS used
 * against a real threshold — the 4.5:1 AA floor for normal text — so it
 * has to be the standard formula rather than a relative comparison.
 */
function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Composite a colour at `alpha` over an opaque backdrop, in sRGB channel
 * space — the same arithmetic a native `opacity` on a Text resolves to.
 * Needed because the inverted card's unit and label are drawn at 0.62, so
 * their real colour on screen is neither `colors.background` nor
 * `colors.text` but something between the two.
 */
function composite(fg: string, alpha: number, bg: string): string {
  const parse = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
    const v = parseInt(m[1], 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  };
  const f = parse(fg);
  const b = parse(bg);
  return (
    '#' +
    f
      .map((c, i) => Math.round(c * alpha + b[i] * (1 - alpha)))
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** Saturation, 0..1 (HSV). */
function saturation(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const value = parseInt(m[1], 16);
  const r = ((value >> 16) & 255) / 255;
  const g = ((value >> 8) & 255) / 255;
  const b = (value & 255) / 255;
  const max = Math.max(r, g, b);
  return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
}

/**
 * Chroma, 0..1: (max - min) / 255 in sRGB. The right measure for "how far
 * off grey is this?" on DARK neutrals, where HSV saturation misleads — a
 * barely-tinted near-black like #0a0b0e is 29% HSV-saturated (4 levels of
 * cast divided by a value of 14) while being, to the eye, a neutral. Chroma
 * is what the eye sees; saturation is kept for the confidence-ladder check
 * below, where it is the right tool (all four steps share one hue).
 */
function chroma(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const value = parseInt(m[1], 16);
  const ch = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  return (Math.max(...ch) - Math.min(...ch)) / 255;
}

/** The accent is the one sanctioned hue; it is a link/action colour, never a verdict. */
const ACCENT_HUE = 210;

/**
 * The accent FAMILY: the accent plus its pressed state and its wash over a
 * surface. One hue, three tones — still "one accent". Named exactly, so a
 * new saturated colour has to be added here on purpose.
 */
const ACCENT_FAMILY = ['accent', 'accentPressed', 'accentSubtle'];

/**
 * A colour counts as "saturated" (a hue you could name) above this chroma.
 * The neutral ceiling is 0.06, the lightest family member (accentSubtle)
 * measures ~0.10, so 0.08 separates the two with margin on both sides.
 */
const SATURATED_CHROMA = 0.08;

/**
 * The palette's translucent entries. They are rgba(), so the hex sweeps
 * below cannot parse them.
 *
 * They are NOT filtered out by name and forgotten: the set of non-hex
 * keys is asserted to be exactly this list (see "the translucent colours
 * are black scrims"). A future `colors.danger = 'rgba(255,59,48,0.5)'`
 * would therefore fail that assertion rather than sliding past every
 * other check in this file — which is what a bare `.filter(name =>
 * name !== 'overlay')` would have allowed.
 */
const TRANSLUCENT_KEYS = ['overlay', 'cameraScrim'] as const;

/**
 * Every opaque colour reachable on screen, flattened. If a future change
 * adds `colors.danger = '#ff453a'` to "fix" an over-budget state, the
 * first test here fails.
 */
const everyColour: [string, string][] = [
  ...Object.entries(colors)
    .filter(([name]) => name !== 'confidence' && !(TRANSLUCENT_KEYS as readonly string[]).includes(name))
    .map(([name, value]): [string, string] => [name, String(value)]),
  ...ENTRY_CONFIDENCE_LEVELS.map(
    (level): [string, string] => [`confidence.${level}`, colors.confidence[level]]
  ),
];

/**
 * How far off pure grey a "neutral" tone may sit, as CHROMA (see `chroma`).
 * The palette is not achromatic: the neutrals carry a deliberate slight
 * cool cast — the standard tinted-dark-UI ramp (hue ~225°, 4–18 levels of
 * blue over red), which reads as calmer and more premium than a dead grey
 * or pure black. Measured worst case in the current palette is 0.059
 * (surfaceRaised), so 6% leaves room for taste but not for a cast you can
 * actually name. The hue test below is what keeps the cast cool.
 */
const NEUTRAL_SATURATION_CEILING = 0.06;

/** Where a cool grey's hue lands. Blue, near enough — never warm. */
const COOL_GREY_HUE_RANGE = [180, 280] as const;

describe('no red: the palette contains no alarm hue', () => {
  it('exposes no colour in the red/warning hue band', () => {
    const offenders = everyColour
      .map(([name, hex]) => ({ name, hex, h: hue(hex), s: saturation(hex) }))
      // Red sits near 0°/360°; amber/orange near 20–45°. Green (a "good"
      // traffic-light signal) near 90–170°. Anything saturated enough to
      // read as a hue at all, in those bands, is a verdict colour.
      .filter(({ h, s }) => h !== null && s > 0.2 && (h < 70 || h > 290 || (h > 80 && h < 175)));

    expect(offenders).toEqual([]);
  });

  it('the only saturated colours are the accent family, and all of it is one blue', () => {
    const saturated = everyColour.filter(([, hex]) => chroma(hex) > SATURATED_CHROMA).map(([name]) => name);
    expect(saturated).toEqual(ACCENT_FAMILY);

    const [lo, hi] = COOL_GREY_HUE_RANGE;
    for (const name of ACCENT_FAMILY) {
      const familyHue = hue(colors[name as keyof typeof colors] as string);
      expect(familyHue).not.toBeNull();
      expect(familyHue as number).toBeGreaterThanOrEqual(lo);
      expect(familyHue as number).toBeLessThanOrEqual(ACCENT_HUE + 30);
    }
    // `hi` is used in the assertion above; nothing here asserts it against
    // a literal, which would be a tautology.
    expect(hi).toBeGreaterThanOrEqual(ACCENT_HUE + 30);
  });

  it('every colour except the accent is a grey, and any cast it carries is cool — never warm', () => {
    // ⚠️ This sweeps EVERY opaque colour in the palette, not a hand-listed
    // set. An earlier version checked a hardcoded 11-key list, which left a
    // real escape hatch: a NEW colour that is warm but under the alarm
    // sweep's saturation threshold — `surfaceWarm = '#221d1d'` (hue 0°,
    // saturation 0.147) — passed the hue-band test above AND was absent
    // from the list, so it was never hue-checked at all. Deriving the set
    // from the palette closes that.
    const nonAccent = everyColour.filter(([name]) => !ACCENT_FAMILY.includes(name));
    // Vacuity guard: if the palette flattening ever stops producing
    // entries, the loop below would pass while asserting nothing.
    expect(nonAccent.length).toBeGreaterThanOrEqual(10);

    for (const [name, hex] of nonAccent) {
      expect([name, chroma(hex) <= NEUTRAL_SATURATION_CEILING]).toEqual([name, true]);

      // The load-bearing half: a warm cast (hue < 180 or > 280) is what a
      // red/amber tint looks like once it is subtle enough to pass a
      // saturation check. This is the assertion that catches someone
      // nudging the greys warm to "soften" the theme.
      const h = hue(hex);
      if (h !== null) {
        expect([name, h >= COOL_GREY_HUE_RANGE[0] && h <= COOL_GREY_HUE_RANGE[1]]).toEqual([name, true]);
      }
    }
  });

  it('the translucent colours are black scrims, and there are exactly two', () => {
    // The guard on the guard: the hex sweeps above skip every non-hex
    // entry, so a new translucent colour would be invisible to all of
    // them. This asserts the skipped set is exactly the known list —
    // naming a new one here is a deliberate act, not an accident.
    const nonHex = Object.entries(colors)
      .filter(([name, value]) => name !== 'confidence' && !/^#[0-9a-f]{6}$/i.test(String(value)))
      .map(([name]) => name)
      .sort();
    expect(nonHex).toEqual([...TRANSLUCENT_KEYS].sort());

    // Both are pure black at partial alpha — a scrim over content, never
    // a tint. A coloured scrim would darken toward a hue, which is the
    // "verdict" signal this whole file exists to prevent.
    expect(colors.overlay).toBe('rgba(0,0,0,0.6)');
    expect(colors.cameraScrim).toBe('rgba(0,0,0,0.55)');
  });
});

describe('no guilt: over-target and under-target are visually identical', () => {
  it('a bar past its target fills exactly as far as a bar at its target', () => {
    const atTarget = computeMacroProgress(165, 165);
    const wellOver = computeMacroProgress(400, 165);
    const absurdlyOver = computeMacroProgress(10_000, 165);

    expect(wellOver.fillFraction).toBe(atTarget.fillFraction);
    expect(absurdlyOver.fillFraction).toBe(atTarget.fillFraction);
    expect(atTarget.fillFraction).toBe(1);
  });

  it('isOverTarget is the ONLY thing that differs, and it drives no palette entry', () => {
    const over = computeMacroProgress(400, 165);
    const under = computeMacroProgress(100, 165);

    // The flag exists for accessibility labels. Nothing in the palette is
    // keyed on it, so the two states cannot diverge in colour — asserted
    // by confirming there is no such colour to key on.
    expect(over.isOverTarget).toBe(true);
    expect(under.isOverTarget).toBe(false);

    // Named exactly, not by a loose regex — `overlay` is a scrim and
    // contains the substring "over", so /over/ would have flagged it.
    const verdictColourNames = Object.keys(colors).filter((k) =>
      [
        'danger',
        'warning',
        'warn',
        'error',
        'success',
        'good',
        'bad',
        'overTarget',
        'underTarget',
        'over',
        'under',
        'streak',
      ].includes(k)
    );
    expect(verdictColourNames).toEqual([]);
  });

  it('progress is monotonic and clamps, so "more over" never draws longer', () => {
    const fractions = [0, 82.5, 165, 165.001, 330, 5000].map(
      (v) => computeMacroProgress(v, 165).fillFraction
    );
    for (let i = 1; i < fractions.length; i++) {
      expect(fractions[i]).toBeGreaterThanOrEqual(fractions[i - 1]);
      expect(fractions[i]).toBeLessThanOrEqual(1);
    }
  });

  it('no target means no bar at all, never a 0% or 100% one', () => {
    const none = computeMacroProgress(120, null);
    expect(none.fillFraction).toBe(0);
    expect(none.isOverTarget).toBe(false);
    // A zero target is also "no target" — it must not divide by zero and
    // must not render a maximally-full bar.
    expect(computeMacroProgress(120, 0).fillFraction).toBe(0);
  });
});

// ── The rail, actually painted ────────────────────────────────────────
// See the header: the one place in this file that renders, because the
// claim is about a BRANCH and a palette assertion cannot see one.

/** The rail's whole rendered tree, with the two geometry values blanked. */
function railTree(value: number, target: number): string {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    // createElement, not JSX: this file is `.ts` — the invariant guards are
    // mostly palette assertions and have no reason to be a component file.
    renderer = create(createElement(MacroRail, { value, target }));
  });
  // The fill's width and the tick's position are the two things allowed to
  // move between states — that is the rail doing its job. Everything else
  // is compared verbatim.
  return JSON.stringify(renderer.toJSON())
    .replace(/"width":"[\d.]+%"/g, '"width":"<geometry>"')
    .replace(/"left":"[\d.]+%"/g, '"left":"<geometry>"');
}

describe('no guilt, painted: the rail is one hue in both directions', () => {
  it('an over-target rail and an under-target rail differ ONLY in geometry', () => {
    const under = railTree(100, 200);
    const over = railTree(300, 200);

    // A colour, an opacity, a border or a fontWeight introduced for the
    // over-target state would survive the strip above and break this line.
    expect(over).toBe(under);

    // ...and that equality must not be satisfied by painting nothing at
    // all. Both hues have to be genuinely present in the tree.
    expect(under).toContain(macroRailStyles.fill.backgroundColor);
    expect(under).toContain(macroRailStyles.tick.backgroundColor);
  });

  it('an absurd value is the same picture, not a third state', () => {
    // 10,000 g against a 200 g target is the extreme the old clamped bar
    // existed to absorb. The rail rescales its domain instead, and must
    // still be the identical picture rather than a "very over" one.
    expect(railTree(10_000, 200)).toBe(railTree(100, 200));
  });

  it('the style sheet defines no over-target variant to paint', () => {
    // A conditional colour needs somewhere to live. If the rail ever grows
    // one, it becomes a key in here and this list says so.
    expect(Object.keys(macroRailStyles).sort()).toEqual(['fill', 'tick', 'track']);
  });

  it('the fill is the same palette entry as the figure above it', () => {
    // Not merely "not red": the fill is the very token the macro's own
    // number is drawn in, so the rail reads as a picture of that figure
    // rather than as a separate verdict about it.
    expect(macroRailStyles.fill.backgroundColor).toBe(colors.text);
    expect(macroRailStyles.tick.backgroundColor).toBe(colors.textSecondary);
  });
});

describe('confidence is always visible, as a ladder not a traffic light', () => {
  it('every confidence level has a distinct colour', () => {
    const hexes = ENTRY_CONFIDENCE_LEVELS.map((level) => colors.confidence[level]);
    expect(new Set(hexes).size).toBe(ENTRY_CONFIDENCE_LEVELS.length);
  });

  it('the ladder is monotonic in brightness, so it reads as fading weight', () => {
    const ordered = ENTRY_CONFIDENCE_LEVELS.map((level) => colors.confidence[level]);
    const lums = ordered.map(luminance);
    for (let i = 1; i < lums.length; i++) {
      // ENTRY_CONFIDENCE_LEVELS runs most-confident first; each step down
      // must be strictly dimmer, never brighter — a non-monotonic ladder
      // would make a lower-confidence entry visually louder.
      expect(lums[i]).toBeLessThan(lums[i - 1]);
    }
  });

  it('opacity carries the signal, not colour: the ladder varies in brightness ALONE', () => {
    // The stronger form of "no hue". It is not enough that each step is
    // grey-ish — the ladder must be the *same* hue at the *same*
    // saturation, so that the only thing distinguishing an exact entry
    // from a low-confidence one is how bright it is. If a step drifted
    // warmer or more saturated than its neighbours, confidence would
    // start reading as a colour judgement, which is the traffic light
    // PRD §10 bans.
    const ladders = ENTRY_CONFIDENCE_LEVELS.map((level) => {
      const hex = colors.confidence[level];
      return { level, hue: hue(hex), saturation: saturation(hex), luminance: luminance(hex) };
    });

    const saturations = ladders.map((l) => l.saturation);

    // Every hued step shares one hue. `exact` measures as achromatic
    // (hue null) because it is `#f2f2f2` — byte-identical to colors.text,
    // which is deliberate, since an exact entry IS the app's body text
    // brightness. So the rule is "one hue, optionally plus a truly
    // achromatic step" — a second *distinct* hue would mean the ladder had
    // started colour-coding, which is the thing being prevented.
    const huedHues = [...new Set(ladders.map((l) => l.hue).filter((h) => h !== null))];
    expect(huedHues.length).toBeLessThanOrEqual(1);
    if (huedHues.length === 1) {
      expect(huedHues[0]).toBeGreaterThanOrEqual(COOL_GREY_HUE_RANGE[0]);
      expect(huedHues[0]).toBeLessThanOrEqual(COOL_GREY_HUE_RANGE[1]);
    }

    // ...at one saturation, to within rounding in the hex byte.
    expect(Math.max(...saturations) - Math.min(...saturations)).toBeLessThan(0.02);

    // And it is that constant hue, not brightness, that is doing nothing:
    // luminosity spans a wide range across the same four colours.
    const lums = ladders.map((l) => l.luminance);
    expect(Math.max(...lums) - Math.min(...lums)).toBeGreaterThan(0.3);
  });

  it('every level is labelled distinctly, so colour is never the only channel', () => {
    // Distinctness, not non-emptiness. `confidenceLabel(level).length > 0`
    // would still pass if two levels collapsed onto the same word — which
    // is exactly the drift confidenceLabels.ts was extracted to stop (it
    // found two vocabularies that had already diverged). Checked in both
    // registers, since the sheet and the inline badge word things
    // differently on purpose.
    for (const register of ['sheet', 'inline'] as const) {
      const labels = ENTRY_CONFIDENCE_LEVELS.map((level) => confidenceLabel(level, register));
      expect(labels.every((l) => l.trim().length > 0)).toBe(true);
      expect([register, new Set(labels).size]).toEqual([register, ENTRY_CONFIDENCE_LEVELS.length]);
    }
  });
});

describe('typography: the redesign scale is actually in the tokens', () => {
  it('the hero is the 64px step and nothing else is', () => {
    expect(typeScale.hero.fontSize).toBe(64);
    const others = Object.entries(typeScale).filter(([name]) => name !== 'hero');
    for (const [, style] of others) {
      expect(style.fontSize).toBeLessThan(64);
    }
  });

  it('the body of the scale tightens to 28 / 20 / 16 / 13 / 11', () => {
    expect([
      typeScale.h1.fontSize,
      typeScale.h2.fontSize,
      typeScale.body.fontSize,
      typeScale.caption.fontSize,
      typeScale.small.fontSize,
    ]).toEqual([28, 20, 16, 13, 11]);
  });

  it('headings carry negative tracking, and section labels positive', () => {
    // -0.02em on headings (design/canvas.json "type"); the section label
    // is the one place tracking opens up, because uppercase at 11px
    // otherwise sets as a solid block.
    for (const key of ['display', 'h1', 'h2'] as const) {
      expect(typeScale[key].letterSpacing).toBeLessThan(0);
    }
    expect(typeScale.sectionLabel.letterSpacing).toBeGreaterThan(0);
    expect(typeScale.sectionLabel.textTransform).toBe('uppercase');
  });

  it('tracking is the declared em value pre-multiplied, not an arbitrary number', () => {
    // React Native's letterSpacing is absolute points, so the brief's
    // -0.02em has to be pre-multiplied per size. If someone edits a
    // fontSize without the tracking, the ratio drifts — this catches it.
    expect(typeScale.h1.letterSpacing).toBeCloseTo(typeScale.h1.fontSize * -0.02, 5);
    expect(typeScale.h2.letterSpacing).toBeCloseTo(typeScale.h2.fontSize * -0.02, 5);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// The broadcast type system — figure/unit/label, and the two shared
// controls that render them.
//
// The regression these guard is not hypothetical. Before this, the
// relationship "big number with a small qualifier" was hand-rolled three
// times at three scales, and Trends rendered the app's most important
// number at 13px — SMALLER than its own 16px panel label:
//
//   <Text style={chartCard.subtitle}>{tdee} ±{band} kcal</Text>
//
// Assertion 1 is the direct guard against that specific inversion.
// ═══════════════════════════════════════════════════════════════════════

describe('a figure is never out-scaled by the thing qualifying it', () => {
  it('statUnit is smaller than every figure scale it pairs with', () => {
    const scales = Object.entries(statFigureStyles);
    // Vacuity guard: if the scale map ever stops producing entries, the
    // loop below would pass while asserting nothing.
    expect(scales.length).toBeGreaterThanOrEqual(4);

    for (const [name, style] of scales) {
      expect([name, style.fontSize]).toEqual([name, expect.any(Number)]);
      expect([name, style.fontSize > typeScale.statUnit.fontSize]).toEqual([name, true]);
    }
  });

  it('the unit is legible against the surfaces it sits on', () => {
    // The unit qualifies a figure the user is READING, so it is held to
    // the AA floor for normal text — being subordinate in size is fine,
    // being illegible is not. This is the rule chartCard.ts:49-53 records
    // as a measurement; here it is enforced rather than remembered.
    expect(contrastRatio(colors.textSecondary, colors.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.textSecondary, colors.surfaceAlt)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.textSecondary, colors.background)).toBeGreaterThanOrEqual(4.5);

    // ...on the top elevation step too, and the quietest text token now
    // clears the floor as well. (This block used to assert the OPPOSITE —
    // that textTertiary was < 4.5:1 on surface, to prove the rejected
    // option was rejected. That was a measurement of the defect, not a
    // design rule: the 2026-11 token pass fixed textTertiary at the token
    // level (contrast.test.ts asserts every text x surface pair), so the
    // rejected option is no longer illegible. The unit stays on
    // textSecondary for HIERARCHY, pinned by the style assertion below.)
    expect(contrastRatio(colors.textSecondary, colors.surfaceRaised)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors.textTertiary, colors.surface)).toBeGreaterThanOrEqual(4.5);

    // ⚠️ The assertions above are against the PALETTE. This one is against
    // the STYLE, and it is the one that actually reaches the screen — the
    // palette pair could be perfectly legible while `statTextStyles.unit`
    // pointed at something else entirely.
    expect(statTextStyles.unit.color).toBe(colors.textSecondary);
    expect(statTextStyles.unit.fontSize).toBe(typeScale.statUnit.fontSize);
  });
});

describe('the inverted stat card is a composition change, not a colour change', () => {
  it('draws only colours that are already palette members', () => {
    // The point of the inverted card: it swaps `colors.text` into the
    // surface slot and `colors.background` into the ink slot, so the hue
    // and saturation sweeps at the top of this file stay authoritative
    // over it without knowing it exists. A literal here — '#f2f2f2' typed
    // out rather than referenced — would be invisible to those sweeps.
    const paletteValues: string[] = Object.entries(colors)
      .filter(([name]) => name !== 'confidence')
      .map(([, value]) => String(value));

    expect(paletteValues).toContain(String(statCardInverted.backgroundColor));
    expect(String(statCardInverted.backgroundColor)).toBe(colors.text);
    expect(paletteValues).toContain(colors.background);
  });

  it('its unit and label stay legible at the 62% they are drawn at', () => {
    // The unit is not drawn as `colors.background` — it is drawn as
    // `colors.background` at 0.62 opacity over `colors.text`, which resolves
    // to roughly #5c5c5c. Contrast has to be measured on THAT, not on the
    // token: if someone raises the opacity for a bit more "hierarchy", the
    // text gets dimmer against the bright card and this is the assertion
    // that notices.
    const ink = composite(colors.background, statTextStyles.invertedUnit.opacity as number, colors.text);
    expect(contrastRatio(ink, colors.text)).toBeGreaterThanOrEqual(4.5);

    // A guard on the guard: an opacity of 0 would composite to the card
    // colour itself and the ratio above would collapse to 1:1 — true, and
    // useless. Pinning the ink clearly darker than its surface keeps the
    // measurement above meaningful.
    expect(luminance(ink)).toBeLessThan(luminance(colors.text) * 0.5);
  });

  it('the nested tile steps up one surface, and no further', () => {
    // `variant="tile"` is for a stat INSIDE another card (the Train grid).
    // Asserted on the STYLE, not the palette: `colors.surfaceAlt` being
    // correctly placed says nothing if the tile style points elsewhere.
    expect(statCardStyles.tile.backgroundColor).toBe(colors.surfaceAlt);

    // ...and that step must be a real one, in the right direction: at
    // `surface` the tile would be invisible inside its own parent card, and
    // at anything as bright as `colors.text` it would compete with the
    // inverted card, the one thing allowed to be the brightest object on a
    // screen.
    const tile = String(statCardStyles.tile.backgroundColor);
    expect(luminance(tile)).toBeGreaterThan(luminance(colors.surface));
    expect(luminance(tile)).toBeLessThan(luminance(colors.text));
  });

  it('is the same two members as the normal card, swapped — no third tone', () => {
    // Inversion must be pure contrast. A tinted inverted card (a green
    // "target down" card) is exactly the banned verdict — a cut and a
    // bulk have to render identically.
    expect(saturation(String(statCardInverted.backgroundColor))).toBeLessThanOrEqual(
      NEUTRAL_SATURATION_CEILING,
    );
    const h = hue(String(statCardInverted.backgroundColor));
    expect(h === null || (h >= COOL_GREY_HUE_RANGE[0] && h <= COOL_GREY_HUE_RANGE[1])).toBe(true);
  });
});

describe('a range can never be announced without its band', () => {
  it('builds the spoken label from label, value and unit — in that order', () => {
    expect(statAccessibilityLabel({ label: 'Expenditure', value: '2,510', unit: '± 90 kcal' })).toBe(
      'Expenditure, 2,510, plus or minus 90 kcal',
    );
  });

  it('expands the range marker, because screen readers skip it', () => {
    // `±` is read inconsistently or not at all, which is the precise
    // failure this helper exists to prevent — a blind user hearing
    // "2,510 kcal" believes a precision the engine explicitly disclaims.
    expect(speakableUnit('± 90 kcal')).toBe('plus or minus 90 kcal');
    // Only `±`. A blanket symbol replace would mangle a real unit: the
    // Today screen's "/ 2,240" must survive untouched.
    expect(speakableUnit('/ 2,240')).toBe('/ 2,240');
    expect(speakableUnit('kg/wk')).toBe('kg/wk');
  });

  it('never emits a bare figure when a unit was supplied', () => {
    // The load-bearing one. The label is DERIVED rather than a prop, so
    // no call site can drop the band — this asserts the derivation
    // actually holds for every unit shape the app uses.
    for (const unit of ['± 90 kcal', '± 190 kcal', 'kg/wk', '/ 2,240', '%']) {
      const spoken = statAccessibilityLabel({ value: '2,510', unit });
      expect(spoken).toContain(speakableUnit(unit));
      expect(spoken).not.toBe('2,510');
    }
  });

  it('omits a blank or whitespace-only part rather than announcing a gap', () => {
    expect(statAccessibilityLabel({ value: '2,510', unit: '', label: '  ' })).toBe('2,510');
    expect(statAccessibilityLabel({ value: '2,510' })).toBe('2,510');
  });
});

describe('the segmented control marks selection with a border, not colour', () => {
  it('the active pill outlines itself instead of filling with accent', () => {
    expect(segmentedStyles.pillActive.borderColor).toBe(colors.accent);
    // The regression: WindowSelector filled the active pill with
    // `colors.accent`, making a set-once filter the loudest object on the
    // Train dashboard. An explicit assertion rather than a note, because
    // "make the selected one pop more" is a request someone will make.
    //
    // Asserted as a whole key set rather than `backgroundColor === undefined`
    // — the claim worth testing is that the active state adds ONLY a border,
    // and that also catches a future `backgroundColor` or `opacity` addition
    // this test would otherwise have to be told about one property at a time.
    // (StyleSheet.create also narrows the type, so a direct property read
    // here would not compile.)
    expect(Object.keys(segmentedStyles.pillActive)).toEqual(['borderColor']);
  });

  it('the active label brightens to text — never to accent-coloured text', () => {
    expect(segmentedStyles.pillTextActive.color).toBe(colors.text);
    expect(segmentedStyles.pillTextActive.color).not.toBe(colors.accent);
    expect(contrastRatio(segmentedStyles.pillTextActive.color, colors.surfaceAlt)).toBeGreaterThanOrEqual(4.5);
  });

  it('clears the documented 44dp touch target', () => {
    // WindowSelector shipped `minTouchTarget * 0.6` = 26.4dp with no
    // hitSlop — under the floor theme.ts:85-91 documents. The
    // consolidation fixes that; this stops it coming back.
    expect(segmentedStyles.pill.minHeight).toBeGreaterThanOrEqual(44);
  });
});
