// ═══════════════════════════════════════════════════════════════════════
// SCHEMA V11 — the AI coach tables.
//
// `coachDb` is the fully migrated schema; the "adds exactly four tables"
// check compares it against the schema one step earlier (v10).
// ═══════════════════════════════════════════════════════════════════════

import { MIGRATIONS } from '../migrations';
import { SCHEMA_V11_SQL } from '../schema';
import { restoreFromSnapshot } from '../../lib/backup/restore';
import type { BackupSnapshot } from '../../lib/backup/snapshot';
import * as coachRepo from '../repositories/coachRepo';
import * as photoRepo from '../repositories/progressPhotoRepo';
import { coachDb } from '../../lib/coach/__tests__/coachFixtures';

describe('schema v11', () => {
  it('is registered as migration 11 with the v11 SQL', () => {
    const m = MIGRATIONS.find((x) => x.version === 11);
    expect(m).toBeDefined();
    expect(m?.sql).toBe(SCHEMA_V11_SQL);
  });

  it('creates exactly the four coach tables, none of which reference another table', async () => {
    const created = [...SCHEMA_V11_SQL.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]).sort();
    expect(created).toEqual(['coach_memory', 'coach_message', 'coach_setting', 'progress_photo']);
    // No foreign keys: deleting a photo or clearing the chat must never cascade into anything else,
    // and nothing else may cascade into the coach.
    expect(SCHEMA_V11_SQL).not.toMatch(/REFERENCES/i);

    const db = await coachDb();
    const tables = (await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table'")).map((t) => t.name);
    for (const t of created) expect(tables).toContain(t);
  });

  it('is idempotent (CREATE IF NOT EXISTS) and rejects a bad role', async () => {
    const db = await coachDb();
    await expect(db.execAsync(SCHEMA_V11_SQL)).resolves.toBeUndefined();
    await expect(db.runAsync("INSERT INTO coach_message (id, role, text, created_at) VALUES ('x','system','t',1)")).rejects.toThrow();
  });

  it('round-trips messages, memory, photos and settings', async () => {
    const db = await coachDb();
    await coachRepo.addMessage(db, { id: 'm1', role: 'user', text: 'hi', created_at: 1, photoIds: ['p1'] });
    await coachRepo.addMessage(db, { id: 'm2', role: 'assistant', text: 'hello', created_at: 1 });
    expect((await coachRepo.listMessages(db)).map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(coachRepo.parsePhotoIds((await coachRepo.getMessage(db, 'm1'))?.photo_ids ?? null)).toEqual(['p1']);

    await coachRepo.setSetting(db, 'k', '1');
    await coachRepo.setSetting(db, 'k', '2');
    expect(await coachRepo.getSetting(db, 'k')).toBe('2');
    expect(await coachRepo.getSetting(db, 'absent')).toBeNull();

    await photoRepo.insertPhoto(db, { id: 'p1', file_path: 'progress-photos/p1.jpg', taken_at: 5, note: null });
    expect(await photoRepo.countPhotos(db)).toEqual({ count: 1, firstTakenAt: 5, lastTakenAt: 5 });
  });

  it('a pre-coach backup still restores into a v11 database and leaves coach data alone', async () => {
    const db = await coachDb();
    await coachRepo.addMemory(db, { id: 'mem', text: 'Vegetarian', created_at: 1 });
    await photoRepo.insertPhoto(db, { id: 'p1', file_path: 'progress-photos/p1.jpg', taken_at: 5, note: null });

    // Exactly what a pre-v11 build's backup JSON looks like: no coach_* keys at all.
    const oldSnapshot = {
      exported_at: '2026-01-01T00:00:00.000Z',
      schema_version: 1,
      backup_format_version: 1,
      day_intake: [{ date: '2026-01-01', kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60, is_complete: 1 }],
      weight_log: [{ date: '2026-01-01', weight_kg: 80, confounder: null, source: 'manual' }],
      external_estimate: [],
      food_entry: [],
      saved_food: [],
      pot: [],
      supplement: [],
      user_profile: [],
      app_target_snapshot: null,
      app_household_prefs: null,
      app_checkin_history: null,
    } as unknown as BackupSnapshot;

    await expect(restoreFromSnapshot(db, oldSnapshot)).resolves.toBeDefined();
    const w = await db.getFirstAsync<{ weight_kg: number }>("SELECT weight_kg FROM weight_log WHERE date = '2026-01-01'");
    expect(w?.weight_kg).toBe(80);

    // Backups never carried the coach tables, so a restore neither wipes nor invents them.
    expect(await coachRepo.listMemory(db)).toHaveLength(1);
    expect(await photoRepo.listPhotos(db)).toHaveLength(1);
  });
});
