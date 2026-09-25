// ═══════════════════════════════════════════════════════════════════════
// ATWATER GENERAL FACTORS — 4 kcal/g protein, 4 kcal/g carbohydrate,
// 9 kcal/g fat.
//
// These live in `src/engine/` rather than in the app layer because they
// are a fact about nutrition, not about this app, and because TWO
// different parts of the codebase do arithmetic with them:
//
//   - `targets.ts` (this directory) ALLOCATES a daily target with them:
//     protein and fat are funded, carbohydrate absorbs the remainder.
//   - `src/lib/atwaterCheck.ts` CHECKS a food's stated energy against
//     them, to catch a panel whose macros and calories disagree.
//
// The check existing to catch arithmetic bugs while the allocation used a
// second, independently-typed copy of the same three numbers was a real
// hazard — the app could produce a target with one set of factors and
// then flag that same target as inconsistent using another. So they are
// declared once, here.
//
// ⚠️ They live in the ENGINE, not in `src/lib/atwaterCheck.ts` where the
// checking logic is, for one hard architectural reason: the eslint zone
// in eslint.config.js forbids `src/engine/**` from importing anything
// outside `src/engine/` (PRD §3 — the engine is a self-contained pure
// module, which is what lets `computeTDEE` be exhaustively unit-tested
// against synthetic data). The dependency therefore has to point this
// way: the app layer imports the constants from the engine. Reversing it
// to keep the constants next to the check would mean either a duplicate
// copy here or weakening that rule, and both are worse than this file.
//
// `atwaterCheck.ts` re-exports all three plus `expectedKcalFromMacros`
// below, so every existing importer of those names is unaffected.
// ═══════════════════════════════════════════════════════════════════════

/** kcal per gram of protein. */
export const KCAL_PER_G_PROTEIN = 4;

/** kcal per gram of carbohydrate. */
export const KCAL_PER_G_CARB = 4;

/** kcal per gram of fat. */
export const KCAL_PER_G_FAT = 9;

/**
 * The macro-derived energy of a set of macros, in kcal. The same Atwater
 * general factors nutrition panels are themselves built from — not a
 * stricter or looser standard than the food industry already uses to
 * justify its own printed numbers.
 */
export function expectedKcalFromMacros(protein_g: number, carbs_g: number, fat_g: number): number {
  return KCAL_PER_G_PROTEIN * protein_g + KCAL_PER_G_CARB * carbs_g + KCAL_PER_G_FAT * fat_g;
}
