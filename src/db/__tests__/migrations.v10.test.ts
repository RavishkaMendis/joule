// ═══════════════════════════════════════════════════════════════════════
// SCHEMA V10 — micronutrients: food_nutrient.
//
// What must hold, and why each has a test:
//   - the table exists and refuses a row with no owner or two owners;
//   - deleting a food_entry / saved_food removes its rows (ON DELETE
//     CASCADE under PRAGMA foreign_keys = ON) — through foodRepo's own
//     delete functions, which know nothing about this table;
//   - amounts are PER 100 g and an absent row is "unknown" (no zero ever
//     appears from nowhere);
//   - an OLD backup with no food_nutrient key still restores, and a new one
//     round-trips its rows, and a row whose owner was not restored does not
//     abort the restore.
// ═══════════════════════════════════════════════════════════════════════

import { runMigrations, MIGRATIONS } from '../migrations';
import { createTestDatabase } from './testDb';
import { freshDb } from '../repositories/__tests__/testHelpers';
import * as foodRepo from '../repositories/foodRepo';
import * as nutrientRepo from '../repositories/nutrientRepo';
import { buildBackupSnapshot, serializeSnapshot, parseSnapshot, type BackupSnapshot } from '../../lib/backup/snapshot';
import { restoreFromSnapshot } from '../../lib/backup/restore';
import { exportFullJson } from '../export';
import { LATEST_SCHEMA_VERSION } from '../migrations';
import { resetTargetsStoreForTesting } from '../../lib/targetsStore';
import { resetOnboardingStoreForTesting } from '../../lib/onboardingActions';
import { resetCheckInHistoryForTesting } from '../../lib/checkInHistory';
import { resetNotificationSettingsStoreForTesting } from '../../lib/notifications/settingsStore';
import { resetTargetOverrideForTesting } from '../../lib/targetOverrideStore';

// The app_* stores cache "table ensured" per process; a fresh in-memory DB
// per test needs those caches cleared (same as backup/roundtrip.test.ts).
beforeEach(() => {
  resetTargetsStoreForTesting();
  resetOnboardingStoreForTesting();
  resetCheckInHistoryForTesting();
  resetNotificationSettingsStoreForTesting();
  resetTargetOverrideForTesting();
});

async function addEntry(db: Awaited<ReturnType<typeof freshDb>>, id: string, grams = 100) {
  await foodRepo.addEntry(db, {
    id,
    date: '2026-11-10',
    logged_at: 1,
    name: `food ${id}`,
    grams,
    kcal: 100,
    protein_g: 5,
    carbs_g: 10,
    fat_g: 3,
    source: 'manual',
    confidence: 'exact',
  });
}

async function addSaved(db: Awaited<ReturnType<typeof freshDb>>, id: string) {
  await foodRepo.addSavedFood(db, {
    id,
    name: `saved ${id}`,
    kcal_per_100g: 100,
    protein_per_100g: 5,
    carbs_per_100g: 10,
    fat_per_100g: 3,
    default_grams: 100,
  });
}

describe('schema v10 migration', () => {
  it('creates food_nutrient with its two partial unique indexes', async () => {
    const db = await freshDb();
    const tables = await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name='food_nutrient'");
    expect(tables).toHaveLength(1);
    const idx = (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='index'")).map((i) => i.name);
    expect(idx).toEqual(expect.arrayContaining(['idx_food_nutrient_entry', 'idx_food_nutrient_saved']));
  });

  it('adds only food_nutrient relative to v9', async () => {
    const a = createTestDatabase();
    await runMigrations(a, MIGRATIONS.filter((m) => m.version <= 9));
    const b = createTestDatabase();
    await runMigrations(b, MIGRATIONS.filter((m) => m.version <= 10));
    const names = async (db: typeof a) =>
      (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")).map((t) => t.name);
    const before = await names(a);
    const after = await names(b);
    expect(after.filter((n) => !before.includes(n))).toEqual(['food_nutrient']);
    expect(before.filter((n) => !after.includes(n))).toEqual([]);
  });

  it('upgrades an existing v9 database without touching its rows', async () => {
    const db = createTestDatabase();
    await runMigrations(db, MIGRATIONS.filter((m) => m.version <= 9));
    await addEntry(db, 'e1');
    await runMigrations(db);
    expect((await foodRepo.getEntry(db, 'e1'))?.kcal).toBe(100);
    expect(await nutrientRepo.getForEntry(db, 'e1')).toBeNull();
  });

  it('refuses a row with no owner, two owners, a negative amount, or an unknown source', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await addSaved(db, 's1');
    const insert = (entry: string | null, saved: string | null, amount: number, source: string) =>
      db.runAsync('INSERT INTO food_nutrient (food_entry_id, saved_food_id, nutrient_id, amount_per_100g, source) VALUES (?,?,?,?,?)', [
        entry,
        saved,
        'iron',
        amount,
        source,
      ]);
    await expect(insert(null, null, 1, 'label')).rejects.toThrow();
    await expect(insert('e1', 's1', 1, 'label')).rejects.toThrow();
    await expect(insert('e1', null, -1, 'label')).rejects.toThrow();
    await expect(insert('e1', null, 1, 'guess')).rejects.toThrow();
    await expect(insert('nope', null, 1, 'label')).rejects.toThrow(); // FK
    await expect(insert('e1', null, 1, 'label')).resolves.toBeDefined();
    await expect(insert('e1', null, 2, 'label')).rejects.toThrow(); // unique (entry, nutrient)
  });
});

describe('nutrientRepo', () => {
  it('stores per-100g amounts and reads them back; unknown stays absent', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1', 250);
    await nutrientRepo.setForEntry(db, 'e1', { iron: 3.6, sodium: 0, calcium: undefined }, 'label');
    const stored = await nutrientRepo.getForEntry(db, 'e1');
    expect(stored?.micros).toEqual({ iron: 3.6, sodium: 0 }); // explicit 0 kept, undefined absent
    expect(stored?.micros.calcium).toBeUndefined();
    expect(stored?.source).toBe('label');
    // grams are not part of what is stored: a later grams edit changes nothing here
    await foodRepo.updateEntry(db, 'e1', { grams: 500 });
    expect((await nutrientRepo.getForEntry(db, 'e1'))?.micros.iron).toBe(3.6);
  });

  it('setForEntry replaces rather than merges, and an empty set clears', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1, zinc: 2 }, 'database');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 5 }, 'estimate');
    expect((await nutrientRepo.getForEntry(db, 'e1'))?.micros).toEqual({ iron: 5 });
    await nutrientRepo.setForEntry(db, 'e1', undefined);
    expect(await nutrientRepo.getForEntry(db, 'e1')).toBeNull();
  });

  it('ignores non-finite and negative amounts instead of storing them', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: NaN, zinc: -2, calcium: 10 }, 'label');
    expect((await nutrientRepo.getForEntry(db, 'e1'))?.micros).toEqual({ calcium: 10 });
  });

  it('reports the least trusted source when rows disagree', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1 }, 'label');
    await db.runAsync("INSERT INTO food_nutrient (food_entry_id, nutrient_id, amount_per_100g, source) VALUES ('e1','zinc',2,'estimate')");
    expect((await nutrientRepo.getForEntry(db, 'e1'))?.source).toBe('estimate');
  });

  it('skips rows for nutrient ids the registry no longer has', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await db.runAsync("INSERT INTO food_nutrient (food_entry_id, nutrient_id, amount_per_100g, source) VALUES ('e1','selenium',2,'label')");
    expect(await nutrientRepo.getForEntry(db, 'e1')).toBeNull();
  });

  it('deleting an entry, a meal group, or a saved food removes its rows (foreign_keys = ON)', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await addEntry(db, 'e2');
    await addSaved(db, 's1');
    await db.runAsync("UPDATE food_entry SET meal_group_id = 'g1' WHERE id = 'e2'");
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1 }, 'label');
    await nutrientRepo.setForEntry(db, 'e2', { iron: 2 }, 'label');
    await nutrientRepo.setForSavedFood(db, 's1', { iron: 3 }, 'label');
    const count = async () => (await db.getFirstAsync<{ c: number }>('SELECT COUNT(*) c FROM food_nutrient'))!.c;
    expect(await count()).toBe(3);

    await foodRepo.deleteEntry(db, 'e1');
    expect(await count()).toBe(2);
    await foodRepo.deleteGroup(db, 'g1');
    expect(await count()).toBe(1);
    await foodRepo.deleteSavedFood(db, 's1');
    expect(await count()).toBe(0);
  });

  it('getRowsForDate returns only that day’s entries’ rows', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await addEntry(db, 'e2');
    await db.runAsync("UPDATE food_entry SET date = '2026-11-09' WHERE id = 'e2'");
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1 }, 'label');
    await nutrientRepo.setForEntry(db, 'e2', { iron: 2 }, 'label');
    const rows = await nutrientRepo.getRowsForDate(db, '2026-11-10');
    expect(rows.map((r) => r.food_entry_id)).toEqual(['e1']);
  });
});

describe('backup / export / restore', () => {
  it('exportFullJson carries food_nutrient', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1.5 }, 'label');
    const dump = await exportFullJson(db, LATEST_SCHEMA_VERSION);
    expect(dump.food_nutrient).toEqual([
      { food_entry_id: 'e1', saved_food_id: null, nutrient_id: 'iron', amount_per_100g: 1.5, source: 'label' },
    ]);
  });

  it('round-trips entry and saved-food micros through a serialised snapshot', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await addSaved(db, 's1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1.5, sodium: 0 }, 'label');
    await nutrientRepo.setForSavedFood(db, 's1', { calcium: 120 }, 'estimate');

    const text = serializeSnapshot(await buildBackupSnapshot(db));
    const target = await freshDb();
    const result = await restoreFromSnapshot(target, parseSnapshot(text));
    expect(result.rowCounts.food_nutrient).toBe(3);
    expect((await nutrientRepo.getForEntry(target, 'e1'))?.micros).toEqual({ iron: 1.5, sodium: 0 });
    expect(await nutrientRepo.getForSavedFood(target, 's1')).toEqual({ micros: { calcium: 120 }, source: 'estimate' });
  });

  it('restoring replaces the target’s micros rather than adding to them', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1 }, 'label');
    const snapshot = await buildBackupSnapshot(db);

    const target = await freshDb();
    await addEntry(target, 'other');
    await nutrientRepo.setForEntry(target, 'other', { zinc: 9 }, 'label');
    await restoreFromSnapshot(target, snapshot);
    expect(await nutrientRepo.getForEntry(target, 'other')).toBeNull();
    expect((await nutrientRepo.getForEntry(target, 'e1'))?.micros).toEqual({ iron: 1 });
  });

  it('an OLD backup with no food_nutrient key restores cleanly, with every food’s micros unknown', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    const snapshot = (await buildBackupSnapshot(db)) as Partial<BackupSnapshot>;
    delete snapshot.food_nutrient;
    const legacy = parseSnapshot(JSON.stringify(snapshot));
    expect('food_nutrient' in legacy).toBe(false);

    const target = await freshDb();
    await nutrientRepo.setForEntry(target, await seed(target), { iron: 1 }, 'label');
    const result = await restoreFromSnapshot(target, legacy);
    expect(result.rowCounts.food_nutrient).toBe(0);
    expect((await foodRepo.getEntry(target, 'e1'))?.kcal).toBe(100);
    expect(await nutrientRepo.getForEntry(target, 'e1')).toBeNull();
  });

  it('skips a micro row whose owner was not restored instead of aborting the whole restore', async () => {
    const db = await freshDb();
    await addEntry(db, 'e1');
    await nutrientRepo.setForEntry(db, 'e1', { iron: 1 }, 'label');
    const snapshot = await buildBackupSnapshot(db);
    snapshot.food_nutrient.push(
      { food_entry_id: 'ghost', saved_food_id: null, nutrient_id: 'iron', amount_per_100g: 9, source: 'label' },
      { food_entry_id: null, saved_food_id: null, nutrient_id: 'iron', amount_per_100g: 9, source: 'label' },
      { food_entry_id: 'e1', saved_food_id: null, nutrient_id: 'zinc', amount_per_100g: -3, source: 'label' }
    );
    const target = await freshDb();
    const result = await restoreFromSnapshot(target, snapshot);
    expect(result.rowCounts.food_nutrient).toBe(1);
    expect((await nutrientRepo.getForEntry(target, 'e1'))?.micros).toEqual({ iron: 1 });
  });
});

async function seed(db: Awaited<ReturnType<typeof freshDb>>): Promise<string> {
  await addEntry(db, 'pre');
  return 'pre';
}
