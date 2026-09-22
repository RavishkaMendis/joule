import { POT_SHARE_PREFIX, MAX_INGREDIENTS, decodePotCode, encodePotCode } from '../potShare';
import type { PotIngredient } from '../../db/repositories/potRepo';
import type { PotRow } from '../../db/types';

function makeIngredient(overrides: Partial<PotIngredient> = {}): PotIngredient {
  return {
    name: 'Toor dal',
    grams: 300,
    kcal: 1000,
    protein_g: 60,
    carbs_g: 180,
    fat_g: 5,
    ...overrides,
  };
}

function makePot(overrides: Partial<PotRow> = {}): PotRow {
  return {
    id: 'pot_abc123',
    name: 'Dal',
    created_at: 1700000000000,
    total_weight_g: 1800,
    remaining_g: 1200,
    kcal_per_g: 1.2,
    protein_per_g: 0.05,
    carbs_per_g: 0.2,
    fat_per_g: 0.01,
    ingredients: JSON.stringify([makeIngredient()]),
    is_active: 1,
    ...overrides,
  };
}

describe('potShare — round trip', () => {
  test('a pot survives encode/decode with every field createPot consumes', () => {
    const pot = makePot({
      name: 'Dal Tadka',
      total_weight_g: 1800,
      ingredients: JSON.stringify([
        makeIngredient({ name: 'Toor dal', grams: 300, kcal: 1000, protein_g: 60, carbs_g: 180, fat_g: 5, confidence: 'exact' }),
        makeIngredient({
          name: 'Ghee',
          grams: 20,
          kcal: 180,
          protein_g: 0,
          carbs_g: 0,
          fat_g: 20,
          confidence: 'medium',
          per100g: { kcal: 900, protein_g: 0, carbs_g: 0, fat_g: 100 },
        }),
      ]),
    });

    const decoded = decodePotCode(encodePotCode(pot));

    expect(decoded.name).toBe('Dal Tadka');
    expect(decoded.totalWeightG).toBe(1800);
    expect(decoded.ingredients).toEqual([
      makeIngredient({ name: 'Toor dal', grams: 300, kcal: 1000, protein_g: 60, carbs_g: 180, fat_g: 5, confidence: 'exact' }),
      makeIngredient({
        name: 'Ghee',
        grams: 20,
        kcal: 180,
        protein_g: 0,
        carbs_g: 0,
        fat_g: 20,
        confidence: 'medium',
        per100g: { kcal: 900, protein_g: 0, carbs_g: 0, fat_g: 100 },
      }),
    ]);
  });

  test('an unweighed pot round-trips its null cooked weight', () => {
    const pot = makePot({ total_weight_g: null, remaining_g: null, kcal_per_g: null });

    const decoded = decodePotCode(encodePotCode(pot));

    expect(decoded.totalWeightG).toBeNull();
    expect(decoded.ingredients).toHaveLength(1);
  });

  test('an ingredient with no confidence or per-100g basis does not come back with invented ones', () => {
    const decoded = decodePotCode(encodePotCode(makePot()));

    expect(decoded.ingredients[0]).not.toHaveProperty('confidence');
    expect(decoded.ingredients[0]).not.toHaveProperty('per100g');
  });

  test('a non-ASCII pot name round-trips (the reason the format is JSON, not base64)', () => {
    const pot = makePot({ name: 'தால் · Dāl' });

    const decoded = decodePotCode(encodePotCode(pot));

    expect(decoded.name).toBe('தால் · Dāl');
  });
});

describe('potShare — the code is a recipe, never a copy of the sender\'s pot', () => {
  test('no id, remainder, active state, or macro-per-gram figures travel', () => {
    const code = encodePotCode(makePot({ id: 'pot_secret_id', remaining_g: 1200, is_active: 1 }));

    expect(code).not.toContain('pot_secret_id');
    expect(code).not.toContain('remaining');
    expect(code).not.toContain('is_active');
    expect(code).not.toContain('kcal_per_g');
  });

  test('the decoded pot carries only name, cooked weight, and ingredients', () => {
    const decoded = decodePotCode(encodePotCode(makePot({ remaining_g: 10 })));

    expect(Object.keys(decoded).sort()).toEqual(['ingredients', 'name', 'totalWeightG']);
  });
});

describe('potShare — damaged or foreign input is rejected with a readable reason', () => {
  test('empty input', () => {
    expect(() => decodePotCode('   ')).toThrow(/paste the pot code/i);
  });

  test('a code from some other app entirely', () => {
    expect(() => decodePotCode('https://example.com/some-link')).toThrow(/does not look like a Joule pot code/i);
  });

  test('a truncated code fails the checksum rather than importing a partial recipe', () => {
    const code = encodePotCode(makePot());

    expect(() => decodePotCode(code.slice(0, code.length - 8))).toThrow(/damaged or incomplete/i);
  });

  test('a code whose payload was edited after the fact fails the checksum', () => {
    const code = encodePotCode(makePot());
    const tampered = code.replace('"g":300', '"g":900');

    expect(tampered).not.toBe(code); // guard: the replace actually matched
    expect(() => decodePotCode(tampered)).toThrow(/damaged or incomplete/i);
  });

  test('a checksum-valid payload with no ingredients is still rejected — the checksum is not the validation', () => {
    expect(() => decodePotCode(withFreshChecksum(JSON.stringify({ n: 'Dal', w: 1800, i: [] })))).toThrow(
      /no ingredients/i
    );
  });

  test('a checksum-valid payload with no pot name is still rejected', () => {
    expect(() => decodePotCode(withFreshChecksum(JSON.stringify({ n: '', w: 1800, i: [shareRow()] })))).toThrow(
      /no pot name/i
    );
  });

  test('oversized input is refused before it is parsed', () => {
    const huge = POT_SHARE_PREFIX + 'a'.repeat(30_000);
    expect(() => decodePotCode(huge)).toThrow(/far longer than a pot code/i);
  });

  test('a code with no ingredient name', () => {
    const code = encodePotCode(makePot({ ingredients: JSON.stringify([makeIngredient({ name: '   ' })]) }));
    expect(() => decodePotCode(code)).toThrow(/no name/i);
  });

  test('a code whose ingredient has a non-numeric macro', () => {
    const broken = JSON.stringify({ n: 'Dal', w: 1800, i: [{ n: 'Rice', g: 100, k: 'lots', p: 1, c: 1, f: 1 }] });
    const code = withFreshChecksum(broken);
    expect(() => decodePotCode(code)).toThrow(/invalid calorie or macro/i);
  });

  test('a code whose ingredient has a negative macro', () => {
    const broken = JSON.stringify({ n: 'Dal', w: 1800, i: [{ n: 'Rice', g: 100, k: -5, p: 1, c: 1, f: 1 }] });
    expect(() => decodePotCode(withFreshChecksum(broken))).toThrow(/invalid calorie or macro/i);
  });

  test('a code with a zero or negative cooked weight', () => {
    expect(() => decodePotCode(withFreshChecksum(JSON.stringify({ n: 'Dal', w: 0, i: [shareRow()] })))).toThrow(
      /invalid cooked weight/i
    );
    expect(() => decodePotCode(withFreshChecksum(JSON.stringify({ n: 'Dal', w: -5, i: [shareRow()] })))).toThrow(
      /invalid cooked weight/i
    );
  });

  test('a code with an unrecognised confidence', () => {
    const broken = JSON.stringify({ n: 'Dal', w: 1800, i: [{ ...shareRow(), cf: 'pretty-sure' }] });
    expect(() => decodePotCode(withFreshChecksum(broken))).toThrow(/unrecognised confidence/i);
  });

  test('a pot with an implausible number of ingredients', () => {
    const many = Array.from({ length: MAX_INGREDIENTS + 1 }, () => shareRow());
    expect(() => decodePotCode(withFreshChecksum(JSON.stringify({ n: 'Dal', w: 1800, i: many })))).toThrow(
      /more than 80 ingredients/i
    );
  });
});

describe('potShare — encoding refuses a pot that cannot be shared', () => {
  test('a pot with no ingredients', () => {
    expect(() => encodePotCode(makePot({ ingredients: '[]' }))).toThrow(/no ingredients/i);
  });

  test('a pot whose ingredients blob is unreadable JSON', () => {
    expect(() => encodePotCode(makePot({ ingredients: 'not json at all' }))).toThrow(/no ingredients/i);
  });

  test('a pot with a blank name', () => {
    expect(() => encodePotCode(makePot({ name: '  ' }))).toThrow(/no name/i);
  });
});

// ─── helpers ───
//
// The module keeps its checksum helper private on purpose (nothing outside
// it should ever be minting codes). These two reproduce the same FNV-1a
// so the rejection tests above can hand `decodePotCode` a payload that is
// deliberately malformed but still checksum-valid — which is the only way
// to prove the shape validation is doing work of its own rather than
// riding on the checksum.

function shareRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { n: 'Rice', g: 100, k: 350, p: 7, c: 78, f: 1, ...overrides };
}

function withFreshChecksum(json: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${POT_SHARE_PREFIX}${hash.toString(16).padStart(8, '0')}/${json}`;
}