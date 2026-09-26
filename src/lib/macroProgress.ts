// ═══════════════════════════════════════════════════════════════════════
// macroProgress — pure helpers behind StatusBlock's macro row (PRD §9.1).
//
// PRD §9.1 spec: `P 142/165   C 180/220   F 58/62`. The row needs to read
// as "amount against target" at a glance, protein weighted first (§9.1:
// "the macro that matters and the one most often missed"), with a thin
// linear fill as the comparison aid — NOT a ring (§9.1 explicitly rejects
// decorative rings on the status block) and NOT a colour-coded
// over/under signal (§10 / CLAUDE.md: no red, no guilt — over-target and
// under-target render identically).
//
// Kept pure and separate from StatusBlock.tsx so the ratio/clamp math is
// unit-testable (this repo's Jest config cannot render RN components —
// see that file's test for the coverage this buys).
// ═══════════════════════════════════════════════════════════════════════

export type MacroProgress = {
  /** Raw value / target, unclamped — negative only if value is negative (never happens in practice). */
  ratio: number | null;
  /**
   * Fill width fraction for the thin progress indicator, clamped to
   * [0, 1]. Over-target still renders a full (1.0) bar, never a longer
   * one and never a differently-coloured one — the bar communicates
   * "how full", not "how over" (no guilt signal, PRD §10).
   */
  fillFraction: number;
  /** True once value meets or exceeds target — drives no colour change, only used by callers that want an accessibility label. */
  isOverTarget: boolean;
};

/**
 * Computes the fill fraction / over-target flag for one macro. Returns
 * `null` progress (fillFraction 0, isOverTarget false) semantics when
 * there is no target yet — callers should render the amount alone
 * ("33 / —") rather than a zero-filled bar, since a bar with nothing to
 * measure against would misleadingly read as "0% of nothing".
 */
export function computeMacroProgress(value: number, target: number | null): MacroProgress {
  if (target === null || !Number.isFinite(target) || target <= 0) {
    return { ratio: null, fillFraction: 0, isOverTarget: false };
  }
  const safeValue = Number.isFinite(value) && value > 0 ? value : 0;
  const ratio = safeValue / target;
  return {
    ratio,
    fillFraction: Math.max(0, Math.min(1, ratio)),
    isOverTarget: ratio >= 1,
  };
}

// ═══════════════════════════════════════════════════════════════════════
// The rail (task: "lot of real estate wasted on the protein C and F could
// be much better used and better displayed").
//
// ⚠️ This is deliberately NOT `computeMacroProgress`, and the difference is
// the whole point — do not "simplify" one into the other.
//
// `computeMacroProgress.fillFraction` CLAMPS at 1, because the bar it fed
// was the only signal and an unclamped one would have read as "how over
// budget" — a verdict, which PRD §10 bans. That was the right call for a
// bar with nothing else to say.
//
// A rail with a TARGET TICK has something else to say, and clamping makes
// the tick useless: if the fill always stops at the target, the tick is
// pinned to the right edge forever and marks nothing. So here the domain
// is `max(target, value)` — under target it is exactly the old behaviour
// (tick at the right end), and only once you EXCEED the target does the
// domain grow and the tick move inward to show where the target was.
//
// Is that "how over", and therefore guilt? No — and the distinction is
// tone, not length. Nothing here is coloured, weighted, or worded
// differently over target; the rail is one neutral hue at one thickness in
// both directions. What it shows is how much you ate, measured against a
// marked point, which is a fact. The banned thing is a bar that CHANGES
// APPEARANCE to deliver a verdict, and this one cannot: `MacroRail` reads
// no over-target flag and has no conditional style.
// ═══════════════════════════════════════════════════════════════════════

export type MacroRailGeometry = {
  /** Fill width as a fraction of the rail's domain, clamped to [0, 1]. */
  fillFraction: number;
  /**
   * Where the target sits within the domain, as a fraction — 1 when at or
   * under target, less than 1 once the domain has grown to fit an
   * over-target value. `null` when there is no target to mark, in which
   * case no tick is drawn at all (never a tick at 0 or 1, which would
   * claim a target that does not exist).
   */
  targetFraction: number | null;
};

export function computeMacroRail(value: number, target: number | null): MacroRailGeometry {
  if (target === null || !Number.isFinite(target) || target <= 0) {
    return { fillFraction: 0, targetFraction: null };
  }
  const safeValue = Number.isFinite(value) && value > 0 ? value : 0;
  // Only ever grows to fit the value — never shrinks below the target, so
  // an ordinary under-target day has a completely stable rail.
  const domain = Math.max(target, safeValue);
  return {
    fillFraction: Math.max(0, Math.min(1, safeValue / domain)),
    targetFraction: Math.max(0, Math.min(1, target / domain)),
  };
}
