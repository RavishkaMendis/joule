// ═══════════════════════════════════════════════════════════════════════
// Shared "surface card" chrome — the flat, no-shadow elevation the redesign
// mockups (design/*.dc.html) use everywhere: a step up from the background
// via `colors.surface`/`surfaceAlt` fill plus a hairline border, never a
// drop shadow (invisible on OLED black, and the mockups' own "Direction"
// annotation calls for elevation by surface-step, not shadow).
//
// Originally this chrome lived only in charts/chartCard.ts (Trends-only).
// The redesign reuses the same look on Confirm's item cards, MealPrep's
// ingredient cards, and the Settings/Onboarding section groups, so the
// bare chrome (no Trends-specific margins) lives here; chartCard.ts
// composes it with its own layout margins.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet } from 'react-native';
import { colors, radii, spacing } from './theme';

/** Flat card on the default `colors.surface` step. */
export const surfaceCard = StyleSheet.create({
  base: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
  },
}).base;

/** The one place any mock borrows the accent colour for a border rather than an active/selected state (MealPrep's cooked-weight card). */
export const accentBorderedCard = StyleSheet.create({
  base: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.accent,
    padding: spacing.md,
  },
}).base;

/**
 * The inverted stat card: `colors.text` (#f2f2f2) as the SURFACE and
 * `colors.background` (#000) as the ink. Adopted from Box Box Club's stat
 * tiles, and used for exactly two moments in Joule — the weekly check-in's
 * new target and a finished workout session's summary.
 *
 * ── Why this is safe ───────────────────────────────────────────────────
 *
 * It adds NO palette entry. Both colours are already members of `colors`,
 * so the hue and saturation sweeps in designInvariants.test.ts (which
 * assert that the only saturated hue is the accent and that every other
 * colour is a cool-cast grey) remain authoritative over this card without
 * needing to know it exists. It is a COMPOSITION change, not a colour
 * change — which is precisely why it can be adopted without reopening the
 * palette, whose neutrality is load-bearing (PRD §10: no red, no verdict).
 *
 * No border, deliberately: a hairline in `colors.border` (#2c2c2e) against
 * a #f2f2f2 fill would be invisible, so the card separates from the page by
 * being the brightest thing on it rather than by an outline.
 *
 * ⚠️ Never inside a list, and never more than once per screen. It marks a
 * moment; a moment cannot be ambient. Two of these on one screen and it
 * stops being emphasis and becomes just how the app looks.
 */
export const statCardInverted = StyleSheet.create({
  base: {
    backgroundColor: colors.text,
    borderRadius: radii.md,
    padding: spacing.md,
  },
}).base;

/** 3px-wide, 34px-tall rounded confidence stripe — a per-row indicator, fill colour from `colors.confidence[tier]`. Used to the left of Today's meal-list rows and any other per-item confidence-tagged row. */
export const confidenceStripe = {
  width: 3,
  height: 34,
  borderRadius: radii.sm / 2,
} as const;
