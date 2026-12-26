// Deletes come back exactly, and pot servings give their share back.
import * as foodRepo from '../foodRepo';
import * as nutrientRepo from '../nutrientRepo';
import * as potRepo from '../potRepo';
import * as intakeRepo from '../intakeRepo';
import { freshDb } from './testHelpers';
import type { Database } from '../../database';

const DATE = '2026-08-01';

async function withPot(db: Database) {
  await potRepo.createPot(db, {
    id: 'pot1',
    name: 'Chilli',
    created_at: 1,
    total_weight_g: 1000,
    ingredients: [{ name: 'Mince', grams: 500, kcal: 1000, protein_g: 100, carbs_g: 0, fat_g: 60 }],
  });
  await potRepo.logServing(db, { potId: 'pot1', grams: 300, entryId: 's1', date: DATE, loggedAt: 10 });
}

const remaining = async (db: Database) => (await potRepo.getPot(db, 'pot1'))?.remaining_g;

async function plainEntry(db: Database, id: string, group: string | null = null) {
  await foodRepo.addEntry(db, {
    id,
    date: DATE,
    logged_at: 20,
    name: id,
    grams: 100,
    kcal: 200.4,
    protein_g: 10,
    carbs_g: 20,
    fat_g: 8,
    source: 'manual',
    confidence: 'medium',
    meal_type: 'lunch',
    meal_group_id: group,
  });
}

describe('pot servings', () => {
  it('deleting gives the grams back, and undo takes them again', async () => {
    const db = await freshDb();
    await withPot(db);
    expect(await remaining(db)).toBeCloseTo(700);

    const deleted = await foodRepo.deleteEntry(db, 's1');
    expect(await remaining(db)).toBeCloseTo(1000);

    await foodRepo.restoreDeleted(db, deleted!);
    expect(await remaining(db)).toBeCloseTo(700);
    expect((await foodRepo.getEntry(db, 's1'))?.pot_id).toBe('pot1');
  });

  it('changing the grams moves the difference, never past the cooked weight', async () => {
    const db = await freshDb();
    await withPot(db);
    await foodRepo.updateEntry(db, 's1', { grams: 100 });
    expect(await remaining(db)).toBeCloseTo(900);
    await foodRepo.updateEntry(db, 's1', { grams: 450 });
    expect(await remaining(db)).toBeCloseTo(550);
  });

  it('a rename leaves the pot alone', async () => {
    const db = await freshDb();
    await withPot(db);
    await foodRepo.updateEntry(db, 's1', { name: 'Chilli bowl' });
    expect(await remaining(db)).toBeCloseTo(700);
  });

  it('a deleted pot is a no-op', async () => {
    const db = await freshDb();
    await withPot(db);
    await potRepo.deletePot(db, 'pot1');
    const deleted = await foodRepo.deleteEntry(db, 's1');
    await foodRepo.restoreDeleted(db, deleted!);
    expect(await foodRepo.getEntry(db, 's1')).not.toBeNull();
  });
});

describe('undo', () => {
  it('restores the same rows, ids, nutrients and day total for a whole meal', async () => {
    const db = await freshDb();
    await plainEntry(db, 'a', 'g1');
    await plainEntry(db, 'b', 'g1');
    await nutrientRepo.setForEntry(db, 'a', { fiber: 4 }, 'label');
    const before = await foodRepo.getEntriesForDate(db, DATE);

    const deleted = await foodRepo.deleteGroup(db, 'g1');
    expect(await foodRepo.getEntriesForDate(db, DATE)).toEqual([]);
    expect(await nutrientRepo.getForEntry(db, 'a')).toBeNull();

    await foodRepo.restoreDeleted(db, deleted!);
    expect(await foodRepo.getEntriesForDate(db, DATE)).toEqual(before);
    expect((await nutrientRepo.getForEntry(db, 'a'))?.micros).toEqual({ fiber: 4 });
    expect((await intakeRepo.getDay(db, DATE))?.kcal).toBeCloseTo(400.8);
  });
});

describe('serving past what was left', () => {
  const left = async (db: Database) => (await potRepo.getPot(db, 'pot1'))!.remaining_fraction;
  const serve = (db: Database, entryId: string, fraction: number) =>
    potRepo.logPortion(db, { potId: 'pot1', fraction, entryId, date: DATE, loggedAt: 30 });

  it('deleting the serving that overran leaves what was there before it', async () => {
    const db = await freshDb();
    await withPot(db); // 700 g of 1000 left
    await serve(db, 'p1', 0.5); // 0.2 left
    await serve(db, 'p2', 0.5); // empty, served 0.3 past it
    await foodRepo.deleteEntry(db, 'p2');
    expect(await left(db)).toBeCloseTo(0.2);
  });

  it('delete then undo, and deleting an earlier one, both count from the diary', async () => {
    const db = await freshDb();
    await withPot(db);
    await serve(db, 'p1', 1);
    const deleted = await foodRepo.deleteEntry(db, 's1'); // still 1.0 eaten
    expect(await left(db)).toBe(0);
    await foodRepo.restoreDeleted(db, deleted!);
    await foodRepo.deleteEntry(db, 'p1');
    expect(await left(db)).toBeCloseTo(0.7);
  });

  it('correcting a too-small cooked weight uses every gram served', async () => {
    const db = await freshDb();
    await withPot(db); // 300 g of "1000"
    await potRepo.updatePot(db, { id: 'pot1', name: 'Chilli', ingredients: [], total_weight_g: 250 });
    expect(await left(db)).toBe(0);
    await potRepo.updatePot(db, { id: 'pot1', name: 'Chilli', ingredients: [], total_weight_g: 1000 });
    expect(await left(db)).toBeCloseTo(0.7);
  });
});
