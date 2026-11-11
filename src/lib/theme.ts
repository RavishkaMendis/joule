// ═══════════════════════════════════════════════════════════════════════
// DESIGN TOKENS — PRD §10
//
// Every colour/spacing/type value used by a screen or component should come
// from here — no scattered inline hex values. The 2026-11 design pass
// replaced the pure-black/flat-grey/system-font look with:
//
//   - a tinted near-black ground with TONAL ELEVATION (background → surface
//     → surfaceAlt → surfaceRaised) doing most of the depth work, and a
//     hairline border doing the rest;
//   - Geist, with one font family per weight (Android ignores `fontWeight`
//     for custom families, so a weight is a FAMILY here, never a number);
//   - larger radii, and a periwinkle accent.
//
// Two rules baked into these tokens are algorithmic, not aesthetic
// (PRD §10, CLAUDE.md "UI rules that are algorithmic, not aesthetic"):
//
//   - No streaks, no guilt, no red. There is deliberately no "danger" or
//     "over budget" colour in this palette. Over-target and under-target
//     render in the same neutral tone — `colors.text` / `colors.accent`.
//     Do not add a red swatch here to "fix" a screen later; that request
//     is the bug.
//   - Confidence always visible. `colors.confidence` maps each
//     EntryConfidence/DataQuality level to a distinct (but non-alarming)
//     visual weight, so a low-confidence estimate can never render
//     identically to an exact entry.
//
// ⚠️ Contrast is a TOKEN property, not a screen property. Every text token
// is >= 4.5:1 on every surface token — asserted in
// src/lib/__tests__/contrast.test.ts, so a "slightly dimmer" tertiary fails
// there rather than shipping. (The previous `textTertiary`, #6b6b6e, was
// 3.1-3.95:1 and used ~230 times.)
//
// ⚠️ Some tokens live OUTSIDE `colors` on purpose. designInvariants.test.ts
// sweeps every entry of `colors` for "no alarm hue, one accent family, cool
// neutrals". The macro hues (`macroColors`) and the translucent `hairline`
// are deliberate exceptions to those sweeps, so they sit beside the palette
// rather than inside it, and have their own guards in contrast.test.ts.
// ═══════════════════════════════════════════════════════════════════════

export const colors = {
  /** Ground. Tinted near-black rather than #000 — pure black makes every grey above it look flat, and smears on OLED scroll. */
  background: '#0a0b0e',
  /** Elevation step 1 — cards on the ground. */
  surface: '#14161b',
  /** Elevation step 2 — nested tiles, inputs, raised cards. */
  surfaceAlt: '#1c1f26',
  /** Elevation step 3 — sheets, menus, pressed rows, the top of the stack. */
  surfaceRaised: '#242833',
  /**
   * Hairline border, resolved to an opaque hex (white at 8% over `surface`).
   * Opaque rather than rgba so designInvariants' palette sweeps can parse it;
   * `hairline` below is the translucent original for drawing on arbitrary grounds.
   */
  border: '#272a2f',
  /** A border that has to be seen — focused/selected inputs, dividers inside raised surfaces. */
  borderStrong: '#363a44',

  text: '#f4f5f7',
  textSecondary: '#a9aeb8',
  /**
   * Tertiary text. Re-picked 2026-11 from #6b6b6e (3.1-3.95:1, failed AA on
   * every surface) to a value that clears 4.5:1 on all four surfaces, the
   * tightest being surfaceRaised at 4.8:1. It is still visibly the quietest
   * text — it is the DEFECT that was removed, not the hierarchy.
   */
  textTertiary: '#8e939d',

  /** Single accent colour: a periwinkle. Used for the FAB, links, active tab, primary button — nothing else. */
  accent: '#8aa4ff',
  /** Pressed state of anything filled with `accent`. */
  accentPressed: '#7690f5',
  /** Accent wash on a surface — selected chips, highlighted rows. Same hue as `accent`, ~14% over `surface`. */
  accentSubtle: '#252a3b',
  /** Ink on an `accent` fill. 8.3:1 on `accent`, 6.6:1 on `accentPressed`. */
  onAccent: '#0a0b0e',

  /**
   * Confidence ladder (PRD §10: "confidence always visible"). Deliberately
   * NOT a red/amber/green traffic light — that reads as "wrong/right",
   * which is exactly the guilt signal PRD §10 bans. Instead: exact entries
   * are full-brightness text, and confidence drops read as fading
   * brightness plus a widening/dashed indicator, ONE hue throughout (r = g,
   * b + 3 at every step, so the ladder varies in brightness alone). Every
   * step is >= 4.5:1 on every surface, so `low` is dim, never illegible.
   */
  confidence: {
    exact: '#f4f4f7',
    high: '#d3d3d6',
    medium: '#aaaaad',
    low: '#919194',
  },

  /** Neutral tone for remaining/over-target numbers — same tone either side of zero. */
  neutral: '#f4f5f7',

  /** Modal/sheet backdrop scrim. Was duplicated as a raw rgba() literal in DateHeader/InputMethodMenu — tokenized so any future scrim matches. */
  overlay: 'rgba(0,0,0,0.6)',

  /**
   * The scrim behind a small pill of text sitting on top of a LIVE CAMERA
   * PREVIEW (CaptureHint, CaptureDateBanner, ReviewPanel's retake button,
   * LabelScanScreen's guide legend). Deliberately its own token rather
   * than `overlay`: this one has to guarantee contrast against whatever
   * the camera happens to be pointing at, so it is a chip-sized backdrop,
   * not a full-screen one — and it had already been copy-pasted as the
   * identical literal `rgba(0,0,0,0.55)` into four files before this.
   */
  cameraScrim: 'rgba(0,0,0,0.55)',
} as const;

/** The translucent hairline (white @ 8%) — what `colors.border` is the opaque-on-surface resolution of. Outside `colors`: see the header. */
export const hairline = 'rgba(255,255,255,0.08)';

/**
 * Macro colours — protein / carbs / fat. Calm, equally-weighted hues so no
 * macro reads as "the good one": teal, soft gold, lilac. Pure DATA colour
 * (chart series, rails, legend dots); never a verdict, never a status.
 * All three are >= 4.5:1 on every surface so they can also carry text.
 *
 * Exported beside `colors`, not inside it — see the header. None is in the
 * red band (hues 174 / 40 / 270), asserted in contrast.test.ts.
 */
export const macroColors = {
  protein: '#7fd1c7',
  carbs: '#f2c879',
  fat: '#c9a4f5',
} as const;

/** The one gradient — used by `HeroCard` and nowhere else (restraint). Top-left lighter, bottom-right sinks into the surface. */
export const gradients = {
  hero: [colors.surfaceRaised, colors.surface] as readonly [string, string],
} as const;

/**
 * 4-pt scale. The original six names keep their values — every screen is
 * written against them. The additions fill the 12 / 20 / 64 steps the
 * old scale made people hand-write as literals.
 */
export const spacing = {
  xs: 4,
  sm: 8,
  /** 12 — between sm and md; list-row vertical padding, chip gaps. */
  cozy: 12,
  md: 16,
  /** 20 — the screen's horizontal gutter. */
  gutter: 20,
  lg: 24,
  xl: 32,
  xxl: 48,
  xxxl: 64,
} as const;

export const radii = {
  sm: 10,
  /** Buttons, chips, mini-cells — between sm and md. */
  btn: 12,
  md: 16,
  lg: 24,
  xl: 32,
  pill: 999,
} as const;

/**
 * Elevation by SHADOW — only for things that genuinely float (a raised
 * card, a menu). Most depth is tonal (see the surface steps); a shadow on
 * #0a0b0e is nearly invisible, so this is deliberately subtle and paired
 * with the lighter fill rather than relied on.
 */
export const shadows = {
  raised: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 6,
  },
} as const;

/**
 * Minimum touch target size (dp) per Android/iOS accessibility guidance.
 * Any tappable control smaller than this in either dimension should get
 * `hitSlop`/`minHeight`/`minWidth` padded up to this value rather than
 * relying on its visual size alone.
 */
export const minTouchTarget = 44;

/**
 * Tabular numerals — the highest-value typographic change in the UI
 * design pass. The app is almost entirely numbers (calories, macros, TDEE,
 * weights, set weights/reps, timers, table cells), and proportional digits
 * make those figures visibly jitter in width as they update on every
 * log/refresh. Every NUMERIC `type.*` entry (hero, display, title, figure*,
 * statUnit) now carries this itself; the mixin remains for prose-shaped
 * entries (`body`, `bodyStrong`, `caption`) at call sites that render a
 * number in them: `[type.bodyStrong, numeric]`.
 */
export const numeric: { fontVariant: NonNullable<import('react-native').TextStyle['fontVariant']> } = {
  fontVariant: ['tabular-nums'],
};

/**
 * Font families, one per weight. Geist is loaded in App.tsx via
 * `useFonts`. On Android `fontWeight` does NOT select a weight of a custom
 * family — it would silently render the one registered face (or fake-bold
 * it) — so a weight is spelled as its own family name, and no `type.*`
 * entry sets `fontWeight`. If loading fails the family names are unknown to
 * the OS, which then renders the system font: legible, but every weight
 * collapses to regular. That is the accepted degradation; the alternative
 * (`fontWeight` alongside the family) double-bolds on Android.
 */
export const fonts = {
  regular: 'Geist_400Regular',
  medium: 'Geist_500Medium',
  semibold: 'Geist_600SemiBold',
  bold: 'Geist_700Bold',
} as const;

/**
 * Type scale. `letterSpacing` in React Native is absolute (points), not
 * `em`-relative like CSS, so the em values are pre-multiplied by each
 * entry's `fontSize` (documented per entry below) rather than recomputed
 * at call sites.
 *
 * Sizes 64 / 40 / 28 / 20 / 16 / 13 / 11 are pinned by
 * designInvariants.test.ts; the additions (title, h3, bodySm, label,
 * button, figure*) fill the steps between them.
 */
export const type = {
  /**
   * The one hero number on the app (Today's calorie headline) — larger
   * and tighter than anything else on screen. 64px / Bold / -0.04em
   * (-0.04 × 64 = -2.56pt). lineHeight is just over 1.0 so the figure
   * sits tight without Android clipping the ascenders.
   */
  hero: { fontFamily: fonts.bold, fontSize: 64, lineHeight: 68, letterSpacing: -2.56, ...numeric },
  display: { fontFamily: fonts.semibold, fontSize: 40, lineHeight: 46, letterSpacing: -0.8, ...numeric }, // -0.02em × 40
  /** Large screen title (ScreenHeader). -0.02em × 32. */
  title: { fontFamily: fonts.semibold, fontSize: 32, lineHeight: 38, letterSpacing: -0.64, ...numeric },
  h1: { fontFamily: fonts.semibold, fontSize: 28, lineHeight: 34, letterSpacing: -0.56 }, // -0.02em × 28
  h2: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 26, letterSpacing: -0.4 }, // -0.02em × 20
  h3: { fontFamily: fonts.semibold, fontSize: 17, lineHeight: 22, letterSpacing: -0.17 }, // -0.01em × 17
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 23 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 23 },
  bodySm: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  /** Control labels, row titles, chip text. */
  label: { fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  /** Button label. */
  button: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 20, letterSpacing: -0.1 },
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18 },
  small: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 15 },
  /** Mid-size figures — a stat tile's number, a chart headline. All tabular. */
  figureLg: { fontFamily: fonts.semibold, fontSize: 32, lineHeight: 36, letterSpacing: -0.64, ...numeric },
  figure: { fontFamily: fonts.semibold, fontSize: 24, lineHeight: 28, letterSpacing: -0.48, ...numeric },
  figureSm: { fontFamily: fonts.medium, fontSize: 17, lineHeight: 22, letterSpacing: -0.17, ...numeric },
  /**
   * The small figure-qualifier that sits beside a large numeral — `± 90
   * kcal`, `kg/wk`, `kg total volume`, `/ 2,240`. Same 13px step as
   * `caption`, but its own token because it carries a different MEANING:
   * a caption annotates prose, whereas this qualifies a headline figure
   * and must never be allowed to outgrow it.
   *
   * Pair it with `colors.textSecondary`. (Since the 2026-11 token pass
   * `textTertiary` also clears AA, but a unit that qualifies a read figure
   * is read text — secondary keeps it comfortably legible, and
   * designInvariants pins `statTextStyles.unit` to it.)
   *
   * See designInvariants.test.ts, which asserts this stays strictly
   * smaller than every scale it is paired with.
   */
  statUnit: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, ...numeric },
  /**
   * Section label: 11px / SemiBold / uppercase / ~0.06em tracking
   * (0.06 × 11 ≈ 0.66pt). Colour is deliberately NOT baked in here (use
   * `colors.textTertiary` at the call site) since a couple of call sites
   * need a different tone (e.g. an active/selected section label).
   */
  sectionLabel: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.66,
    textTransform: 'uppercase' as const,
  },
};
