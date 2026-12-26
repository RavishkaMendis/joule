// Hundreds of seeded random writes against real SQL. After every one:
//   - each day_intake row equals the sum of that day's food_entry rows,
//   - a pot's share left is 1 minus the shares in the diary (never below 0),
//   - no nutrient row is left without its entry.
import { freshDb } from './testHelpers';
import * as foodRepo from '../foodRepo';
import * as potRepo from '../potRepo';
import * as intakeRepo from '../intakeRepo';
import * as nutrientRepo from '../nutrientRepo';
import type { Database } from '../../database';
import type { FoodEntryRow } from '../../types';

/** mulberry32: seeded, so a failure replays. */
function prng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DATES = ['2026-03-07', '2026-03-08', '2026-03-09'];
const POTS = ['weighed', 'unweighed'];
const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

async function check(db: Database, step: string) {
  const entries = await db.getAllAsync<FoodEntryRow>('SELECT * FROM food_entry');
  for (const day of await intakeRepo.getAll(db)) {
    const sum = entries.filter((e) => e.date === day.date).reduce((a, e) => a + e.kcal, 0);
    expect([step, day.date, day.kcal]).toEqual([step, day.date, expect.closeTo(sum, 5)]);
  }
  for (const date of new Set(entries.map((e) => e.date))) {
    expect([step, await intakeRepo.getDay(db, date)]).not.toEqual([step, null]);
  }
  for (const id of POTS) {
    const pot = await potRepo.getPot(db, id);
    if (!pot) continue;
    const eaten = entries
      .filter((e) => e.pot_id === id)
      .reduce((a, e) => a + potRepo.entryPotShare(e, pot.total_weight_g), 0);
    expect([step, id, potRepo.potFractionLeft(pot)]).toEqual([step, id, expect.closeTo(Math.max(0, 1 - eaten), 5)]);
  }
  const orphans = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM food_nutrient WHERE food_entry_id IS NOT NULL AND food_entry_id NOT IN (SELECT id FROM food_entry)'
  );
  expect([step, orphans?.n]).toEqual([step, 0]);
}

test.each([1, 2, 3, 4, 5, 6])('seed %i: rollups, pots and nutrients stay consistent', async (seed) => {
  const random = prng(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const db = await freshDb();
  const ingredients = [{ name: 'Rice', grams: 500, kcal: 1800, protein_g: 40, carbs_g: 390, fat_g: 5 }];
  await potRepo.createPot(db, { id: 'weighed', name: 'Dal', created_at: 1, total_weight_g: 1000, ingredients });
  await potRepo.createPot(db, { id: 'unweighed', name: 'Stew', created_at: 2, total_weight_g: null, ingredients });

  const undo: foodRepo.DeletedEntries[] = [];
  let n = 0;

  for (let i = 0; i < 250; i++) {
    const entries = await db.getAllAsync<FoodEntryRow>('SELECT * FROM food_entry ORDER BY id');
    const roll = random();
    const id = `e${++n}`;
    let op = 'add';
    if (roll < 0.15 || entries.length === 0) {
      await foodRepo.addEntry(db, {
        id,
        date: pick(DATES),
        logged_at: i,
        name: 'Toast',
        grams: 10 + random() * 200,
        kcal: random() * 600,
        protein_g: 1,
        carbs_g: 2,
        fat_g: 3,
        source: 'manual',
        confidence: 'exact',
        meal_group_id: random() < 0.5 ? `g${Math.floor(random() * 3)}` : null,
      });
      await nutrientRepo.setForEntry(db, id, { iron: 1 }, 'label');
    } else if (roll < 0.25) {
      op = 'weigh';
      await potRepo.logServing(db, {
        potId: 'weighed',
        grams: 20 + random() * 600,
        entryId: id,
        date: pick(DATES),
        loggedAt: i,
      });
    } else if (roll < 0.37) {
      op = 'portion';
      await potRepo.logPortion(db, {
        potId: pick(POTS),
        fraction: pick([0.25, 1 / 3, 0.5, 1]),
        entryId: id,
        date: pick(DATES),
        loggedAt: i,
      });
    } else if (roll < 0.5) {
      op = 'edit';
      const e = pick(entries);
      const ratio = 0.25 + random() * 2;
      await foodRepo.updateEntry(db, e.id, {
        date: pick(DATES),
        meal_type: pick(MEALS),
        grams: e.grams * ratio,
        kcal: e.kcal * ratio,
        ...(e.pot_fraction ? { pot_fraction: Math.min(1, e.pot_fraction * ratio) } : {}),
      });
    } else if (roll < 0.62) {
      op = 'delete';
      const deleted = await foodRepo.deleteEntry(db, pick(entries).id);
      if (deleted) undo.push(deleted);
    } else if (roll < 0.68) {
      op = 'delete group';
      const deleted = await foodRepo.deleteGroup(db, `g${Math.floor(random() * 3)}`);
      if (deleted) undo.push(deleted);
    } else if (roll < 0.82) {
      // Any earlier delete, not just the last: the pot may have moved since.
      op = 'undo';
      if (undo.length === 0) continue;
      await foodRepo.restoreDeleted(db, undo.splice(Math.floor(random() * undo.length), 1)[0]);
    } else if (roll < 0.9) {
      op = 'reweigh';
      const pot = (await potRepo.getPot(db, 'weighed'))!;
      await potRepo.updatePot(db, { id: pot.id, name: pot.name, ingredients, total_weight_g: 700 + random() * 1500 });
    } else {
      op = 'finish/reopen';
      const pot = (await potRepo.getPot(db, pick(POTS)))!;
      await potRepo.archivePot(db, pot.id);
      await potRepo.reopenPot(db, pot.id);
    }
    await check(db, `${seed}/${i} ${op}`);
  }
});
