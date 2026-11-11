// ═══════════════════════════════════════════════════════════════════════
// chartCard — shared card chrome for every Trends panel (TDEEChart,
// WeightChart, EnergyBalanceChart, WeeklyRollupTable, DayOfWeekChart,
// ProteinConsistencyChart, DataQualityChart, AdherenceChart).
//
// Extracted so "a card should look like a card everywhere" (UI polish
// pass) is enforced by one definition instead of eight near-identical
// copies that could silently drift. The eight callers previously each
// hardcoded `borderRadius: 12` locally — a value that matched neither
// `radii.md` (10, used by every other card on Today: WeightPrompt, the
// check-in/first-run banners) nor `radii.lg` (16, used by sheets/modals).
// Standardised on `radii.md` here so every card-shaped surface in the
// app, Trends panel or Today banner, reads as the same kind of object.
//
// Each chart keeps its own chart-specific styles (legend rows, axis
// labels, hints, the SVG itself) locally — only the chrome every panel
// shares (outer card, header row, title, subtitle, empty-state text)
// lives here.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet } from 'react-native';
import { colors, numeric, radii, spacing, type } from '../../lib/theme';

/**
 * The section rhythm every Trends panel sits on — the outer margins, with
 * no surface. Split out from `container` so a caller that supplies its own
 * chrome (the expenditure hero, which is a `StatCard` rather than a plain
 * card) can line up with the other panels without applying `surfaceCard`
 * twice and relying on the duplicate being harmless.
 */
const panelRhythm = {
  marginHorizontal: spacing.gutter,
  // design/Trends.dc.html stacks its panels on a 32px gap
  // (design/canvas.json: 8 within a group / 24 between blocks / 32
  // between sections). These eight panels are peer sections, so they
  // get the section step — a uniform 16 here is what made the page
  // read as one undifferentiated column.
  marginBottom: spacing.md,
} as const;

/**
 * The panel surface (2026-11 pass): a large-radius tonal card with no
 * hairline — space and the surface step separate panels, not a border.
 */
const panelSurface = {
  backgroundColor: colors.surface,
  borderRadius: radii.lg,
  padding: spacing.md,
} as const;

export const chartCard = StyleSheet.create({
  panel: panelRhythm,
  container: {
    ...panelSurface,
    ...panelRhythm,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.cozy,
  },
  title: {
    ...type.h3,
    color: colors.text,
  },
  // The right-hand figure (`2,510 ± 90`, `−0.42 kg/wk`) is a number the
  // user actually reads, on every Trends panel and three Train ones.
  //
  // ⚠️ design/Trends.dc.html draws it at `#6b6b6e` (`textTertiary`), and
  // this deliberately does NOT follow the mock. Measured: `#6b6b6e` at
  // 13px is 3.41:1 against `colors.surface` and 3.95:1 against `#000`,
  // both under the 4.5:1 WCAG AA floor for normal text; `textSecondary`
  // is 6.94:1. A footnote may sit at tertiary, a headline figure may not.
  subtitle: {
    ...type.caption,
    ...numeric,
    color: colors.textSecondary,
  },
  empty: {
    ...type.caption,
    color: colors.textTertiary,
  },
});
