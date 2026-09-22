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

/** One step brighter — for a nested cell inside a card (e.g. Confirm's mini-stat grid cells). */
export const surfaceAltCard = StyleSheet.create({
  base: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    padding: spacing.sm,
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

/** 3px-wide, 34px-tall rounded confidence stripe — a per-row indicator, fill colour from `colors.confidence[tier]`. Used to the left of Today's meal-list rows and any other per-item confidence-tagged row. */
export const confidenceStripe = {
  width: 3,
  height: 34,
  borderRadius: radii.sm / 2,
} as const;
