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
// ── On the two registers ───────────────────────────────────────────────
//
// The noun is not decoration in every context: on the confirmation sheet
// the word "confidence" has to be present, because that screen is where
// the user decides whether to trust a number. In a dense ingredient list
// the noun is noise and the qualifier carries the meaning instead
// ("Low — estimate" says what to do about it). So `confidenceLabel`
// takes a register rather than the module exporting two unrelated maps —
// the SET and the ORDER are shared, only the wording differs by surface.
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

/**
 * The human label for a confidence.
 *
 * `register: 'sheet'` (default) names the concept — "Low confidence" —
 * for the confirmation surface, where the user is deciding whether to
 * trust the number in front of them.
 *
 * `register: 'inline'` drops the noun and, for the estimate tiers, says
 * what the value IS — "Low — estimate" — for dense lists where the
 * qualifier is the useful part and the design rule "~ marks an estimate"
 * (design/canvas.json) needs to survive without a tilde.
 */
export function confidenceLabel(
  level: EntryConfidence,
  register: 'sheet' | 'inline' = 'sheet'
): string {
  if (level === 'exact') return 'Exact';
  const noun = register === 'sheet' ? 'confidence' : null;
  const word = level === 'high' ? 'High' : level === 'medium' ? 'Medium' : 'Low';
  if (noun) return `${word} ${noun}`;
  return level === 'low' ? `${word} — estimate` : word;
}
