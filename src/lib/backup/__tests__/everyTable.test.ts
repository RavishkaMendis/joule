// Every table in the database is either restored exactly or on the list below
// with the reason it isn't. A new table fails this test until it is one or the
// other.

import { createTestDatabase } from '../../../db/__tests__/testDb';
import { runMigrations } from '../../../db/migrations';
import type { Database } from '../../../db/database';
import { buildBackupSnapshot, parseSnapshot, serializeSnapshot } from '../snapshot';
import { restoreFromSnapshot } from '../restore';
import { wipeDatabase } from '../deleteAll';
import * as targets from '../../targetsStore';
import * as override from '../../targetOverrideStore';
import * as checkIns from '../../checkInHistory';
import * as onboarding from '../../onboardingActions';
import * as notifications from '../../notifications/settingsStore';
import * as consent from '../../aiConsent';
import * as errorLog from '../../errorLog';
import * as jobs from '../../captureJobs/persistence';
import * as potPortion from '../../potPortion';
import * as dismissal from '../../mealPromptDismissal';
import * as backupLocation from '../backupLocation';

jest.mock('expo-file-system', () => ({ File: class {}, Directory: class {}, Paths: {} }));
jest.mock('expo-sqlite', () => ({}));
jest.mock('expo-notifications', () => ({}));

const NOT_BACKED_UP: Record<string, string> = {
  progress_photo: 'the photo files are not in the backup',
  coach_setting: 'consent is per install',
  app_ai_consent: 'consent is per install',
  app_error_log: 'this phone’s own problem report',
  app_capture_jobs: 'scans in progress point at files on this phone',
  workout_session_draft: 'autosave of a half-typed workout',
  app_backup_prefs: 'the backup folder chosen on this phone',
  app_backup_files: 'the backup files written by this phone',
  app_flags: 'one-off notices already shown on this phone',
  app_pot_log_mode: 'small display preference',
  app_meal_prompt_dismissal: 'a card hidden for one day',
  app_pot_fat_note_dismissed: 'a dismissed note',
  app_pot_nudge: 'a once-off nudge',
};

/** Columns that are deliberately not carried. */
const NOT_CARRIED: Record<string, string[]> = { app_notification_prefs: ['scheduled_identifier'] };

async function ensureEveryTable(db: Database): Promise<void> {
  targets.resetTargetsStoreForTesting();
  override.resetTargetOverrideForTesting();
  checkIns.resetCheckInHistoryForTesting();
  onboarding.resetOnboardingStoreForTesting();
  notifications.resetNotificationSettingsStoreForTesting();
  jobs.resetCaptureJobsPersistenceForTesting();
  dismissal.resetMealPromptDismissalForTesting();
  backupLocation.resetBackupLocationForTesting();
  await targets.getAcceptedTargets(db);
  await override.getTargetOverride(db);
  await checkIns.getLastCheckIn(db);
  await onboarding.getHouseholdPrefs(db);
  await notifications.getNotificationPrefs(db);
  await consent.hasAiConsent(db);
  await errorLog.readErrors(db);
  await jobs.listJobs(db);
  await potPortion.getPotLogMode(db);
  await dismissal.isMealPromptDismissed(db, '2026-01-05');
  // The rest are created from their own SQL.
  for (const name of ['app_pot_fat_note_dismissed', 'app_pot_nudge', 'app_backup_prefs', 'app_backup_files', 'app_flags']) {
    await db.execAsync(`CREATE TABLE IF NOT EXISTS ${name} (id INTEGER PRIMARY KEY)`);
  }
}

const SPECIAL: Record<string, string | number | null> = {
  'user_profile.sex': 'male',
  'user_profile.goal': 'gain',
  'user_profile.rate_kg_per_week': 0.4,
  'user_profile.activity_seed': 'very_active',
  'pot.ingredients': '[]',
  'coach_message.role': 'user',
  'food_nutrient.source': 'label',
  'food_nutrient.nutrient_id': 'fiber',
  'food_nutrient.saved_food_id': null,
  'program_exercise.prescription_type': 'rep_range',
  'weight_log.weight_kg': 80.5,
  'app_notification_prefs.enabled': 1,
  'app_target_snapshot.rail_reason_json': '{"a":1}',
};

async function seedEveryTable(db: Database): Promise<string[]> {
  const tables = (
    await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
  ).map((t) => t.name);
  await db.execAsync('PRAGMA foreign_keys = OFF');
  for (const table of tables) {
    if (NOT_BACKED_UP[table]) continue;
    const columns = await db.getAllAsync<{ name: string; type: string; pk: number }>(`PRAGMA table_info(${table})`);
    const keys = await db.getAllAsync<{ from: string; table: string }>(`PRAGMA foreign_key_list(${table})`);
    const values = columns.map((c) => {
      const special = SPECIAL[`${table}.${c.name}`];
      if (special !== undefined) return special;
      const fk = keys.find((k) => k.from === c.name);
      if (fk) return `seed_${fk.table}`;
      if (c.name === 'id') return /INT/i.test(c.type) ? 1 : `seed_${table}`;
      if (c.name === 'date') return '2026-01-05';
      return /INT|REAL/i.test(c.type) ? 7 : `${table}.${c.name}`;
    });
    await db.runAsync(
      `INSERT OR REPLACE INTO ${table} (${columns.map((c) => c.name).join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
      values
    );
  }
  await db.execAsync('PRAGMA foreign_keys = ON');
  return tables;
}

async function dump(db: Database, table: string): Promise<string[]> {
  const rows = await db.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`);
  return rows
    .map((row) => {
      for (const column of NOT_CARRIED[table] ?? []) delete row[column];
      return JSON.stringify(row, Object.keys(row).sort());
    })
    .sort();
}

async function freshDb(): Promise<Database> {
  const db = createTestDatabase();
  await runMigrations(db);
  await ensureEveryTable(db);
  return db;
}

it.each(['onto an empty phone', 'after delete all', 'on top of the same data'])('every table comes back the same, %s', async (how) => {
  const source = await freshDb();
  const tables = await seedEveryTable(source);
  // day_intake is rebuilt from the food entries on restore.
  await source.runAsync('DELETE FROM day_intake');
  await source.runAsync(
    `INSERT INTO day_intake (date, kcal, protein_g, carbs_g, fat_g, is_complete)
     SELECT date, SUM(kcal), SUM(protein_g), SUM(carbs_g), SUM(fat_g), 1 FROM food_entry GROUP BY date`
  );
  const backedUp = tables.filter((t) => !NOT_BACKED_UP[t]);
  const before = new Map<string, string[]>();
  for (const t of backedUp) before.set(t, await dump(source, t));
  const file = serializeSnapshot(await buildBackupSnapshot(source));

  let target = source;
  if (how === 'onto an empty phone') target = await freshDb();
  if (how === 'after delete all') await wipeDatabase(source);
  const result = await restoreFromSnapshot(target, parseSnapshot(file));

  expect(result.skippedRows).toBe(0);
  for (const t of backedUp) expect([t, await dump(target, t)]).toEqual([t, before.get(t)]);
});

it('delete all leaves only the starter library', async () => {
  const db = await freshDb();
  const tables = await seedEveryTable(db);
  await wipeDatabase(db);
  const starters = ['exercise', 'program', 'program_day', 'program_exercise', 'program_substitution'];
  for (const t of tables.filter((n) => !starters.includes(n))) expect([t, (await dump(db, t)).length]).toEqual([t, 0]);
});

it('a backup from before training existed keeps the starter exercises', async () => {
  const db = await freshDb();
  const before = await dump(db, 'exercise');
  const file = JSON.parse(serializeSnapshot(await buildBackupSnapshot(db)));
  for (const t of ['exercise', 'program', 'program_day', 'program_exercise', 'program_substitution', 'workout_session', 'workout_set']) delete file[t];
  await restoreFromSnapshot(db, parseSnapshot(JSON.stringify(file)));
  expect(await dump(db, 'exercise')).toEqual(before);
});
