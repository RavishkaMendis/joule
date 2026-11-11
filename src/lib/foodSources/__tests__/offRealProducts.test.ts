// ═══════════════════════════════════════════════════════════════════════
// REAL Australian Open Food Facts products (pulled 2026-11-11 from the OFF
// search API, nutriments trimmed to what the mapping reads). The fixture is
// verbatim data, not hand-written approximations: the whole point is that
// the bugs below only show up on records OFF actually serves.
//
// Origin: the owner reported barcode scans showing calories and then "doesn't
// look right". Run over ~127 real products with usable energy, the Atwater
// check tripped on 13. Causes, from the sample: macros OFF never supplied
// coerced to 0 (4), an `energy-kcal_100g` field that disagreed with the
// product's own kJ and macros (4), alcohol (1), fibre (2), and source data
// that is simply inconsistent (3 — which MUST keep flagging).
// ═══════════════════════════════════════════════════════════════════════

import { checkAtwaterConsistency, formatAtwaterNote } from '../../atwaterCheck';
import type { PendingEntry } from '../../pendingEntry';
import { mapOffSearchResponse } from '../openFoodFacts';
import fixtures from './fixtures/offAustralia.json';

type Fixture = { code: string; product_name: string; nutriments: Record<string, number | string> };
const F = fixtures as unknown as Record<string, Fixture>;

function entryFor(key: string): PendingEntry {
  const [entry] = mapOffSearchResponse({ products: [F[key]] } as never);
  if (!entry) throw new Error(`fixture ${key} produced no entry`);
  return entry;
}

/** The check exactly as ConfirmSheet runs it for a freshly scanned row. */
function sheetCheck(e: PendingEntry) {
  const unknown = new Set(e.energyBasis?.unknownMacros ?? []);
  return checkAtwaterConsistency({
    kcal: e.kcal,
    protein_g: unknown.has('protein_g') ? null : e.protein_g,
    carbs_g: unknown.has('carbs_g') ? null : e.carbs_g,
    fat_g: unknown.has('fat_g') ? null : e.fat_g,
    alcohol_g: e.energyBasis?.alcohol_g,
    polyols_g: e.energyBasis?.polyols_g,
    fiber_g: e.energyBasis?.fiber_g,
  });
}

describe('energy-kcal field that disagrees with the product’s own kJ and macros', () => {
  it.each([
    ['sandwichWhite', 234],
    ['potatoCrisps', 518],
    ['vanillaYoghurt', 113],
  ])('%s: takes the kJ-derived figure (%d kcal) because only it matches the macros', (key, kcal) => {
    const e = entryFor(key);
    expect(e.kcal).toBeCloseTo(kcal, 0);
    expect(sheetCheck(e).status).toBe('ok');
    // The choice is disclosed with both figures, never silent.
    expect(e.assumptions).toMatch(/kcal and .* kJ/);
    expect(e.assumptions).toMatch(/Used the kJ figure/);
  });

  it('keeps the kcal field and says the source disagrees when both figures fit the macros (keto wraps)', () => {
    const e = entryFor('ketoWraps');
    expect(e.kcal).toBeCloseTo(246.2, 0);
    expect(e.assumptions).toMatch(/They disagree/);
  });

  it('does not let corrupt macros arbitrate: a cola with impossible fat and a 100% ABV keeps its kcal and still flags', () => {
    const e = entryFor('cocaCola');
    expect(e.kcal).toBe(43);
    expect(e.assumptions).toMatch(/They disagree/);
    expect(sheetCheck(e).status).toBe('mismatch');
  });

  it('a consistent kcal/kJ pair is untouched and carries no note', () => {
    const e = entryFor('ketoGranola');
    expect(e.kcal).toBe(631);
    expect(e.assumptions).toBeUndefined();
  });
});

describe('energy that no macro column holds', () => {
  it('fibre: a 39 g/100g fibre bran passes once fibre is counted', () => {
    const e = entryFor('highFibreBran');
    expect(e.energyBasis?.fiber_g).toBeCloseTo(39.3, 5);
    expect(checkAtwaterConsistency({ kcal: e.kcal, protein_g: e.protein_g, carbs_g: e.carbs_g, fat_g: e.fat_g }).status).toBe(
      'mismatch'
    );
    expect(sheetCheck(e).status).toBe('ok');
  });

  it('alcohol: Baileys (17% vol) passes once ethanol is counted at 7 kcal/g', () => {
    const e = entryFor('baileys');
    // 17% vol -> 17 x 0.789 = 13.4 g ethanol per 100 ml
    expect(e.energyBasis?.alcohol_g).toBeCloseTo(13.41, 1);
    expect(checkAtwaterConsistency({ kcal: e.kcal, protein_g: e.protein_g, carbs_g: e.carbs_g, fat_g: e.fat_g }).status).toBe(
      'mismatch'
    );
    expect(sheetCheck(e).status).toBe('ok');
  });

  it('a 13.5% vol "stout" stated at 40 kcal/100 ml is contradictory and now flags', () => {
    // Before alcohol was counted this passed only because P/C/F alone are
    // so small the 50 kcal floor swallowed it. 13.5% vol is ~75 kcal/100 ml
    // of ethanol on its own: one of the two figures is wrong in the source.
    const e = entryFor('stout');
    expect(sheetCheck(e).status).toBe('mismatch');
  });
});

describe('macros OFF never supplied are unknown, not zero', () => {
  it.each(['strawberryLimeCider', 'vodkaSoda'])('%s: a bare energy figure is not a 0P/0C/0F mismatch', (key) => {
    const e = entryFor(key);
    expect(e.energyBasis?.unknownMacros).toEqual(['protein_g', 'carbs_g', 'fat_g']);
    expect(sheetCheck(e).status).toBe('unknown');
  });
});

describe('genuinely inconsistent source data still flags', () => {
  it('sugar-free chocolate whose carbs, fibre and fat cannot reach its stated energy', () => {
    const e = entryFor('sugarFreeMintChoc');
    const r = sheetCheck(e);
    expect(r.status).toBe('mismatch');
    if (r.status !== 'mismatch') return;
    const note = formatAtwaterNote(r);
    expect(note).toMatch(/^Calories don't match the macros: 4P\+4C\+9F\+2×fibre ≈ \d+ kcal, but this entry says 454 kcal\./);
  });
});

describe('micronutrients from real panels', () => {
  it('bran: fibre and sodium in registry units, vitamins it never declared absent', () => {
    const e = entryFor('highFibreBran');
    expect(e.microsSource).toBe('label');
    expect(e.microsPer100g?.fiber).toBeCloseTo(39.3, 5);
    // salt 0.7 g/100g, sodium_100g in grams -> mg
    expect(e.microsPer100g?.sodium).toBeGreaterThan(100);
    expect(e.microsPer100g?.vitamin_a).toBeUndefined();
  });
});
