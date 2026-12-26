// ═══════════════════════════════════════════════════════════════════════
// confidenceLabels — the one place that says what the four stored
// `EntryConfidence` values are CALLED, and what order they rank in.
//
// ── Why this module exists ─────────────────────────────────────────────
//
// `EntryConfidence` is 'exact' | 'high' | 'medium' | 'low' — a stored
// value that appears in `food_entry.confidence`, `saved_food.confidence`,
// pot share codes and restored backups. Before this file, five separate
// modules each re-declared part of it:
//
//   ConfirmSheet.tsx:206   CONFIDENCE_LABEL  { exact: 'Exact', high: 'High confidence', ... }
//   PotCreateScreen.tsx:171 confidenceLabel() { exact: 'Exact', high: 'High', low: 'Low — estimate' }
//   EntryList.tsx:58       CONFIDENCE_RANK   { low: 0, medium: 1, high: 2, exact: 3 }
//   potActions.ts:277      CONFIDENCE_RANK   (byte-identical copy of the above)
//   potShare.ts:96         CONFIDENCE_VALUES ['exact', 'high', 'medium', 'low']
//   sourceBreakdown.ts:35  CONFIDENCE_ORDER  (same list again)
//
// The two label maps had already diverged: the same stored 'low' rendered
// as "Low confidence" on the confirm sheet and "Low — estimate" in the
// pot ingredient list. That is the same defect class as
// profileLabels.ts (see its header): one stored value, two descriptions,
// and no single place to notice the drift.
//
// Ranking is the subtler half. `maxConfidence` (potActions) and
// EntryList's worst-of-a-group both depend on the order being
// low < medium < high < exact. Written out four times, a fifth
// re-declaration that put 'medium' below 'low' would silently change
// which confidence a pot reports, with nothing visibly wrong.
//
// ═══════════════════════════════════════════════════════════════════════

import type { EntryConfidence } from './pendingEntry';

/**
 * Most-trusted first. This ordering is load-bearing — `confidenceRank`
 * derives from it, and both `maxConfidence` (which confidence a pot
 * reports after a re-scan) and EntryList's worst-of-group badge depend on
 * it. Reordering this array changes app behaviour, not just display.
 */
export const ENTRY_CONFIDENCE_LEVELS: readonly EntryConfidence[] = [
  'exact',
  'high',
  'medium',
  'low',
] as const;

/**
 * LOWER = more trustworthy: it is the index into the most-trusted-first
 * list above, so the two can never disagree.
 *
 * An unrecognised value (a row from a restored backup written by a newer
 * build) ranks below 'low' rather than throwing — the same "never
 * dead-end the user" posture the rest of the app takes on unknown stored
 * values, and the conservative direction for a trust ranking.
 */
export function confidenceRank(level: EntryConfidence): number {
  const index = ENTRY_CONFIDENCE_LEVELS.indexOf(level);
  return index === -1 ? ENTRY_CONFIDENCE_LEVELS.length : index;
}

/** True when `a` is at least as trustworthy as `b` (rank is lower-is-better). */
export function isAtLeastAsConfident(a: EntryConfidence, b: EntryConfidence): boolean {
  return confidenceRank(a) <= confidenceRank(b);
}

/** What each level is called, everywhere: the same words as the Trends data chart. */
const LABELS: Record<EntryConfidence, string> = {
  exact: 'Barcode or label',
  high: 'Matched food',
  medium: 'Rough estimate',
  low: 'Photo estimate',
};

export function confidenceLabel(level: EntryConfidence): string {
  return LABELS[level] ?? LABELS.low;
}

/**
 * The label for a serving photo's multiplier — `×1.25`.
 *
 * Lives beside the confidence labels because it is the SECOND annotation a
 * pot entry can carry, and the two must be readable as a pair: the ladder
 * still says "Matched food" (the pot's per-gram basis is unchanged and
 * as good as it ever was), while this says which way and how far the photo
 * moved that basis for this one serving. A reader who sees only the
 * confidence would think the serving was a plain weighed one.
 *
 * Shared between the two places that render it — the decision block on
 * `PotLogServingScreen` and the "×1.25 from photo" badge in `EntryList` —
 * rather than a one-liner in each, because a drift there would show the
 * owner `×1.2` at log time and `×1.20` on Today for the same serving.
 *
 * Two decimals, trailing zeros trimmed: 1.4 reads `×1.4`, 1.25 reads
 * `×1.25`. The clamp ceiling is 1.4 and the floor 0.7, so two decimals is
 * always enough to distinguish two accepted values.
 */
export function formatPhotoScale(scale: number): string {
  return `×${Number(scale.toFixed(2))}`;
}
