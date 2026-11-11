import { alcoholGramsPer100g, extractEnergyExtras, extractMicrosPer100g, panelLooksSane } from '../offNutrients';

describe('extractMicrosPer100g — OFF stores grams for every mass nutrient', () => {
  it('converts grams to each nutrient’s own unit without float noise', () => {
    const micros = extractMicrosPer100g({
      sodium_100g: 0.0168, // g -> 16.8 mg
      potassium_100g: 0.324, // 324.00000000000006 if unrounded
      'vitamin-b12_100g': 2.5e-7, // g -> 0.25 µg (a real Vanilla Yoghurt row)
      'vitamin-c_100g': 0.019,
      calcium_100g: 0.936,
      fiber_100g: 4.5,
    });
    expect(micros.sodium).toBe(16.8);
    expect(micros.potassium).toBe(324);
    expect(micros.vitamin_b12).toBeCloseTo(0.25, 10);
    expect(micros.vitamin_c).toBe(19);
    expect(micros.calcium).toBe(936);
    expect(micros.fiber).toBe(4.5);
  });

  it('reads folate from either OFF stem (real Weet-Bix rows file it as `folates`)', () => {
    expect(extractMicrosPer100g({ folates_100g: 0.000224 }).folate).toBe(224);
    expect(extractMicrosPer100g({ 'vitamin-b9_100g': 0.0002 }).folate).toBe(200);
  });

  it('derives sodium from salt only when sodium is absent', () => {
    expect(extractMicrosPer100g({ salt_100g: 1 }).sodium).toBe(400);
    expect(extractMicrosPer100g({ salt_100g: 1, sodium_100g: 0.5 }).sodium).toBe(500);
  });

  it('absent means unknown: nothing is invented for a nutrient OFF did not supply', () => {
    expect(extractMicrosPer100g({ 'energy-kcal_100g': 100 })).toEqual({});
  });

  it('keeps a printed 0 for panel-minimum nutrients but drops it for undeclared vitamins/minerals', () => {
    const micros = extractMicrosPer100g({
      sodium_100g: 0,
      sugars_100g: 0,
      'vitamin-a_100g': 0,
      zinc_100g: 0,
      magnesium_100g: 0,
    });
    expect(micros).toEqual({ sodium: 0, sugars: 0 });
  });

  it('rejects negative and impossible (>100 g per 100 g) values', () => {
    expect(extractMicrosPer100g({ iron_100g: -1, calcium_100g: 500 })).toEqual({});
  });

  it('accepts numeric strings', () => {
    expect(extractMicrosPer100g({ calcium_100g: '0.1' }).calcium).toBe(100);
  });
});

describe('alcoholGramsPer100g — OFF stores % vol, not grams', () => {
  it('converts ABV to grams of ethanol per 100 ml', () => {
    expect(alcoholGramsPer100g({ alcohol_100g: 5, alcohol_unit: '% vol' })).toBeCloseTo(3.945, 2);
  });
  it('takes a gram unit at its word', () => {
    expect(alcoholGramsPer100g({ alcohol_100g: 4, alcohol_unit: 'g' })).toBe(4);
  });
  it('rejects an impossible ABV (a real cola row carried 100)', () => {
    expect(alcoholGramsPer100g({ alcohol_100g: 100, alcohol_unit: '% vol' })).toBeNull();
  });
  it('is null for no alcohol', () => {
    expect(alcoholGramsPer100g({ alcohol_100g: 0 })).toBeNull();
    expect(alcoholGramsPer100g({})).toBeNull();
  });
});

describe('extractEnergyExtras / panelLooksSane', () => {
  it('collects alcohol, polyols and fibre only when present and positive', () => {
    expect(extractEnergyExtras({ polyols_100g: 29.5, fiber_100g: 0, alcohol_100g: 0 })).toEqual({ polyols_g: 29.5 });
  });
  it('flags visibly corrupt panels', () => {
    expect(panelLooksSane({ proteins_100g: 5, carbohydrates_100g: 20, fat_100g: 3 })).toBe(true);
    expect(panelLooksSane({ alcohol_100g: 100 })).toBe(false);
    expect(panelLooksSane({ carbohydrates_100g: 5, sugars_100g: 20 })).toBe(false);
    expect(panelLooksSane({ proteins_100g: 60, carbohydrates_100g: 40, fat_100g: 30 })).toBe(false);
  });
});
