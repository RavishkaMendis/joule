import * as potRepo from '../../db/repositories/potRepo';
import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import {
  containerTareProblem,
  cookedWeightProblem,
  createPot,
  logPotServing,
  restoreContainer,
  saveContainer,
  updatePot,
} from '../potActions';
import { decodePotCode, encodePotCode } from '../potShare';

const RICE = { name: 'Rice', grams: 500, kcal: 1800, protein_g: 35, carbs_g: 400, fat_g: 3 };

describe('pot edits after servings', () => {
  it('remembers what was served when the cooked weight is cleared and set again', async () => {
    const db = await freshDb();
    const pot = await createPot(db, { name: 'Rice', totalWeightG: 1500, ingredients: [RICE] });
    await logPotServing(db, { potId: pot.id, date: '2026-12-26', mode: 'tared', scaleReadingG: 300 });
    await updatePot(db, { id: pot.id, name: 'Rice', totalWeightG: null, ingredients: [RICE] });
    const again = await updatePot(db, { id: pot.id, name: 'Rice', totalWeightG: 1500, ingredients: [RICE] });
    expect(again.remaining_g).toBe(1200);
  });
});

describe('typo guards', () => {
  it('rejects a cooked weight denser than pure fat', () => {
    expect(cookedWeightProblem(1800, 150)).toMatch(/too small/);
    expect(cookedWeightProblem(1800, 1500)).toBeNull();
    expect(cookedWeightProblem(900, 100)).toBeNull();
  });

  it('rejects an impossible empty-container weight', () => {
    expect(containerTareProblem(0)).not.toBeNull();
    expect(containerTareProblem(68000)).not.toBeNull();
    expect(containerTareProblem(680)).toBeNull();
  });

  it('restores a removed container with its ranking', async () => {
    const db = await freshDb();
    const row = await saveContainer(db, 'Blue bowl', 300);
    await potRepo.touchContainer(db, row.id, 5);
    const [used] = await potRepo.getContainers(db);
    await potRepo.deleteContainer(db, row.id);
    await restoreContainer(db, used);
    expect(await potRepo.getContainers(db)).toEqual([used]);
  });
});

describe('hostile share codes', () => {
  async function codeFor(patch: Partial<typeof RICE>, totalWeightG = 1500): Promise<string> {
    const db = await freshDb();
    const pot = await createPot(db, { name: 'x'.repeat(5000), totalWeightG, ingredients: [{ ...RICE, ...patch }] });
    return encodePotCode(pot);
  }

  it('cuts an enormous name down', async () => {
    expect(decodePotCode(await codeFor({})).name).toHaveLength(80);
  });

  it.each([
    ['huge calories', { kcal: 1e12 }],
    ['zero weight', { grams: 0 }],
    ['more fat than food', { fat_g: 9000 }],
  ])('rejects %s', async (_label, patch) => {
    const code = await codeFor(patch);
    expect(() => decodePotCode(code)).toThrow(/Ingredient 1/);
  });

  it('rejects a cooked weight that would make every serving enormous', async () => {
    const code = await codeFor({}, 1);
    expect(() => decodePotCode(code)).toThrow(/cooked weight/);
  });

  it('says so when the code is from a newer version', () => {
    expect(() => decodePotCode('JOULE-POT/2/abc/{}')).toThrow(/newer version/);
  });
});
