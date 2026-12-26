// ═══════════════════════════════════════════════════════════════════════
// nutrientReport — one day's micronutrient totals, honestly.
//
// Pure. Takes the day's entries and the stored per-100g rows
// (nutrientRepo.getRowsForDate) and returns one line per registry nutrient.
//
// THE HONESTY RULE (src/lib/nutrients.ts): a total is only ever the sum of
// entries that HAD a value. Every line carries `contributing` and
// `totalEntries` so the screen can say "5 of 8 entries", and a line with
// `contributing < totalEntries` is a LOWER BOUND, never "the day's intake".
// An entry with no row for a nutrient is unknown and adds nothing; it is
// never counted as zero, and `total` is null — not 0 — when nothing
// contributed.
//
// `estimated` counts contributing entries whose value is an AI estimate, so
// a number built partly from a photo guess is never presented as if it were
// printed on a label (CLAUDE.md: confidence always visible).
// ═══════════════════════════════════════════════════════════════════════

import type { FoodNutrientRow } from '../db/repositories/nutrientRepo';
import { NUTRIENTS, isNutrientId, type NutrientDef, type NutrientUnit } from './nutrients';

export type NutrientSex = 'male' | 'female';

/** The profile stores sex as free text; anything but these two has no NRV column to read. */
export function nutrientSexFromProfile(sex: string | null | undefined): NutrientSex | null {
  return sex === 'male' || sex === 'female' ? sex : null;
}

export type DayNutrientLine = {
  def: NutrientDef;
  /** Sum over contributing entries, in `def.unit`. null = nothing contributed (unknown), never 0. */
  total: number | null;
  /** Entries that supplied a value for this nutrient. */
  contributing: number;
  /** Entries logged that day. */
  totalEntries: number;
  /** Of the contributing entries, how many carry an AI-estimate value. */
  estimated: number;
  /** Reference per day for the profile's sex, in `def.unit`. null = none exists (or sex unknown). */
  reference: number | null;
  /** True when `contributing < totalEntries` — the total is "at least", not "the day's intake". */
  partial: boolean;
  /** total / reference, as a fraction (0.5 = half). null when either side is missing. Not capped. */
  fraction: number | null;
};

export type EntryForReport = { id: string; grams: number };

export function buildDayNutrients(
  entries: readonly EntryForReport[],
  rows: readonly FoodNutrientRow[],
  sex: NutrientSex | null
): DayNutrientLine[] {
  const gramsById = new Map(entries.map((e) => [e.id, e.grams]));
  const lines = new Map<string, { total: number; ids: Set<string>; estimated: Set<string> }>();

  for (const r of rows) {
    if (r.food_entry_id === null || !isNutrientId(r.nutrient_id)) continue;
    const grams = gramsById.get(r.food_entry_id);
    if (grams === undefined || !Number.isFinite(grams) || grams < 0) continue;
    if (!Number.isFinite(r.amount_per_100g) || r.amount_per_100g < 0) continue;
    const acc = lines.get(r.nutrient_id) ?? { total: 0, ids: new Set<string>(), estimated: new Set<string>() };
    acc.total += (r.amount_per_100g * grams) / 100;
    acc.ids.add(r.food_entry_id);
    if (r.source === 'estimate') acc.estimated.add(r.food_entry_id);
    lines.set(r.nutrient_id, acc);
  }

  return NUTRIENTS.map((def) => {
    const acc = lines.get(def.id);
    const contributing = acc?.ids.size ?? 0;
    const total = acc ? acc.total : null;
    const reference = def.reference && sex ? def.reference[sex] : null;
    return {
      def,
      total,
      contributing,
      totalEntries: entries.length,
      estimated: acc?.estimated.size ?? 0,
      reference,
      partial: contributing < entries.length,
      fraction: total !== null && reference !== null && reference > 0 ? total / reference : null,
    };
  });
}

/** "5 of 8 entries" / "1 of 1 entry" / "No entries". */
export function formatCoverage(contributing: number, totalEntries: number): string {
  if (totalEntries === 0) return 'No entries logged';
  return `${contributing} of ${totalEntries} ${totalEntries === 1 ? 'entry' : 'entries'}`;
}

/** An amount in the nutrient's own unit, at a precision that suits its size. */
export function formatNutrientAmount(value: number, unit: NutrientUnit): string {
  const abs = Math.abs(value);
  const digits = abs >= 100 ? 0 : abs >= 10 ? 1 : abs >= 1 ? 1 : 2;
  const text = Number(value.toFixed(digits)).toLocaleString('en-AU', { maximumFractionDigits: digits });
  return `${text} ${unit}`;
}

/** Nutrients with a figure get a row each; the rest are named once, instead of a wall of dashes. */
export function splitByData(lines: readonly DayNutrientLine[]): { known: DayNutrientLine[]; missing: string[] } {
  return {
    known: lines.filter((l) => l.total !== null),
    missing: lines.filter((l) => l.total === null).map((l) => l.def.label),
  };
}
