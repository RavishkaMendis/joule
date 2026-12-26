import * as foodRepo from '../../db/repositories/foodRepo';
import * as potRepo from '../../db/repositories/potRepo';
import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import {
  createPot,
  duplicatePotForCookAgain,
  finishPot,
  logPotPortion,
  logPotServing,
  potRemainingStatus,
  reopenPot,
  setPotCookedWeight,
  updatePot,
} from '../potActions';
import { scanFoodEntriesForDataHealth } from '../dataHealth';
import { describePortion, getPotLogMode, parseServings, setPotLogMode, stepPortion } from '../potPortion';
import { decodePotCode, encodePotCode } from '../potShare';

const RICE = { name: 'Rice', grams: 500, kcal: 1800, protein_g: 36, carbs_g: 400, fat_g: 4 };
const DATE = '2026-12-26';

async function setup(totalWeightG: number | null, servings?: number) {
  const db = await freshDb();
  const pot = await createPot(db, { name: 'Rice', totalWeightG, ingredients: [RICE], servings });
  const left = async () => potRepo.potFractionLeft((await potRepo.getPot(db, pot.id))!);
  const portion = async (fraction: number) => (await logPotPortion(db, { potId: pot.id, date: DATE, fraction })).entry;
  const weigh = async (g: number) => {
    const r = await logPotServing(db, { potId: pot.id, date: DATE, mode: 'tared', scaleReadingG: g });
    if (!r.ok) throw new Error(r.reason);
    return r.entry;
  };
  const grams = async () => (await potRepo.getPot(db, pot.id))!.remaining_g;
  return { db, pot, left, portion, weigh, grams };
}

describe('logging a portion', () => {
  it('needs no cooked weight, and takes its calories from the ingredients', async () => {
    const t = await setup(null);
    const entry = await t.portion(0.5);
    expect(entry).toMatchObject({ kcal: 900, protein_g: 18, grams: 0, pot_fraction: 0.5, source: 'pot' });
    expect(await t.left()).toBe(0.5);
    expect(await t.grams()).toBeNull();
  });

  it('records the share of the cooked weight when there is one', async () => {
    const t = await setup(1200);
    expect((await t.portion(0.25)).grams).toBe(300);
    expect(await t.grams()).toBe(900);
  });
});

describe('mixing portions and weighing', () => {
  it('portion then grams', async () => {
    const t = await setup(1000);
    await t.portion(0.5);
    await t.weigh(200);
    expect(await t.left()).toBeCloseTo(0.3);
    expect(await t.grams()).toBeCloseTo(300);
  });

  it('grams then portion', async () => {
    const t = await setup(1000);
    await t.weigh(200);
    await t.portion(0.5);
    expect(await t.left()).toBeCloseTo(0.3);
  });

  it('a weight added later keeps past portions and leaves the same share', async () => {
    const t = await setup(null);
    const before = await t.portion(0.5);
    await setPotCookedWeight(t.db, t.pot.id, 2000);
    expect(await t.left()).toBe(0.5);
    expect(await t.grams()).toBe(1000);
    expect(await foodRepo.getEntry(t.db, before.id)).toEqual(before);
  });

  it('a corrected weight keeps grams eaten and portion shares', async () => {
    const t = await setup(1000);
    await t.portion(0.25);
    await t.weigh(300);
    await setPotCookedWeight(t.db, t.pot.id, 2000);
    expect(await t.left()).toBeCloseTo(1 - 0.25 - 0.15);
  });

  it('clearing the weight and setting it again loses nothing', async () => {
    const t = await setup(1500);
    await t.weigh(300);
    await t.portion(0.2);
    await updatePot(t.db, { id: t.pot.id, name: 'Rice', ingredients: [RICE], totalWeightG: null });
    expect(await t.left()).toBeCloseTo(0.6);
    await setPotCookedWeight(t.db, t.pot.id, 1500);
    expect(await t.left()).toBeCloseTo(0.6);
  });
});

describe('deleting, undoing and editing', () => {
  it('gives a portion back on delete and takes it again on undo, weighed or not', async () => {
    for (const weight of [null, 1000]) {
      const t = await setup(weight);
      const entry = await t.portion(0.5);
      const deleted = await foodRepo.deleteEntry(t.db, entry.id);
      expect(await t.left()).toBe(1);
      await foodRepo.restoreDeleted(t.db, deleted!);
      expect(await t.left()).toBe(0.5);
      expect(await foodRepo.getEntry(t.db, entry.id)).toEqual(entry);
    }
  });

  it('gives a portion back in full after a weight was added', async () => {
    const t = await setup(null);
    const entry = await t.portion(0.5);
    await setPotCookedWeight(t.db, t.pot.id, 800);
    await foodRepo.deleteEntry(t.db, entry.id);
    expect(await t.grams()).toBe(800);
  });

  it('gives weighed grams back as a share', async () => {
    const t = await setup(1000);
    const entry = await t.weigh(400);
    await foodRepo.deleteEntry(t.db, entry.id);
    expect(await t.left()).toBe(1);
  });

  it('editing a portion moves the difference, with or without grams', async () => {
    const t = await setup(null);
    const entry = await t.portion(0.5);
    await foodRepo.updateEntry(t.db, entry.id, { pot_fraction: 0.25, kcal: 450 });
    expect(await t.left()).toBe(0.75);
  });

  it('editing the grams of a weighed-pot portion keeps share and grams together', async () => {
    const t = await setup(1000);
    const entry = await t.portion(0.5);
    const edited = await foodRepo.updateEntry(t.db, entry.id, { grams: 250 });
    expect(edited.pot_fraction).toBe(0.25);
    expect(await t.left()).toBe(0.75);
  });
});

describe('finish, reopen, cook again and old pots', () => {
  it('keeps what is left through finish and reopen', async () => {
    const t = await setup(null, 4);
    await t.portion(0.25);
    await finishPot(t.db, t.pot.id);
    await expect(t.portion(0.25)).rejects.toThrow(/archived/);
    await reopenPot(t.db, t.pot.id);
    expect(await t.left()).toBe(0.75);
    const again = await duplicatePotForCookAgain(t.db, t.pot.id);
    expect(potRepo.potFractionLeft(again)).toBe(1);
    expect(again.servings).toBe(4);
  });

  it('reads a pot from before v14 from its grams', async () => {
    const t = await setup(1000);
    await t.db.runAsync('UPDATE pot SET remaining_g = 400, remaining_fraction = NULL, servings = NULL WHERE id = ?', [t.pot.id]);
    expect(await t.left()).toBeCloseTo(0.4);
    await t.portion(0.25);
    expect(await t.grams()).toBeCloseTo(150);
  });

  it('says what is left of an unweighed pot', async () => {
    const t = await setup(null);
    expect(potRemainingStatus((await potRepo.getPot(t.db, t.pot.id))!).label).toBe('Not started');
    await t.portion(0.5);
    expect(potRemainingStatus((await potRepo.getPot(t.db, t.pot.id))!).label).toBe('About 50% left');
  });
});

describe('portion words and share codes', () => {
  it('counts in servings when the pot has them', () => {
    expect(describePortion(0.25, 4)).toBe('1 serving');
    expect(describePortion(0.35, null)).toBe('35% of the pot');
    expect(stepPortion(0.25, 1, 4)).toBeCloseTo(0.375);
    expect(stepPortion(1 / 3, 1, null)).toBeCloseTo(0.35);
    expect(stepPortion(1, 1, 4)).toBe(1);
  });

  it('parses servings', () => {
    expect(parseServings('')).toEqual({ ok: true, servings: null });
    expect(parseServings('2,5')).toEqual({ ok: true, servings: 2.5 });
    expect(parseServings('0').ok).toBe(false);
    expect(parseServings('900').ok).toBe(false);
  });

  it('carries servings in a share code, and reads codes without them', async () => {
    const t = await setup(null, 6);
    expect(decodePotCode(encodePotCode((await potRepo.getPot(t.db, t.pot.id))!)).servings).toBe(6);
    const plain = await setup(null);
    expect(decodePotCode(encodePotCode(plain.pot)).servings).toBeUndefined();
  });

  it('remembers the last way a pot was logged', async () => {
    const db = await freshDb();
    expect(await getPotLogMode(db)).toBe('portion');
    await setPotLogMode(db, 'weigh');
    expect(await getPotLogMode(db)).toBe('weigh');
  });
});

describe('a portion with no weight and the entry checker', () => {
  it('is not flagged as energy from nothing', async () => {
    const t = await setup(null);
    const entry = await t.portion(0.5);
    expect(scanFoodEntriesForDataHealth([entry])).toEqual([]);
  });
});

describe('a pot whose ingredient list is missing (an old or edited backup)', () => {
  it.each(['[]', 'not json'])('ingredients %s: a portion uses the per-gram figures, never 0 kcal', async (ingredients) => {
    const t = await setup(1200);
    await t.db.runAsync('UPDATE pot SET ingredients = ? WHERE id = ?', [ingredients, t.pot.id]);
    expect((await t.portion(0.5)).kcal).toBeCloseTo(900);
  });

  it('refuses to log when nothing says what is in it', async () => {
    const t = await setup(null);
    await t.db.runAsync("UPDATE pot SET ingredients = '[]' WHERE id = ?", [t.pot.id]);
    await expect(t.portion(0.5)).rejects.toThrow('no ingredients');
    expect(await foodRepo.getEntriesForDate(t.db, DATE)).toEqual([]);
    expect(await t.left()).toBe(1);
  });
});
