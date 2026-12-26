// ═══════════════════════════════════════════════════════════════════════
// MIGRATION RUNNER
//
// Versioned via PRAGMA user_version. Each entry in MIGRATIONS runs its SQL
// exactly once, in order, bringing the DB from its current user_version up
// to the latest defined version. Safe to call on every app start:
// migrations whose version is <= the current user_version are skipped, so
// running twice is a no-op the second time.
//
// Each migration and its `PRAGMA user_version` are ONE transaction, so an
// interrupted update leaves the database at the previous version, whole.
// Builds before this ran them unwrapped, so some phones may hold a migration
// that is half applied (columns added, version not bumped). Re-running has to
// succeed there: every ADD COLUMN is skipped when the column already exists,
// and everything else in the schema is IF NOT EXISTS / INSERT OR IGNORE. A new
// migration must keep to those shapes (migrations.crash.test enforces it).
//
// Adding version 2+ later (Phases 2-4 add columns/tables): append a new
// entry to MIGRATIONS with `version: N` and the SQL to go from N-1 to N.
// Do not edit past entries — SQLite ALTER TABLE is limited (no DROP
// COLUMN / no column type change pre-3.35 semantics we want to rely on),
// so additive migrations (ADD COLUMN, CREATE TABLE, CREATE INDEX) are the
// expected shape going forward.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from './database';
import {
  SCHEMA_V1_SQL,
  SCHEMA_V2_SQL,
  SCHEMA_V3_SQL,
  SCHEMA_V4_SQL,
  SCHEMA_V5_SQL,
  SCHEMA_V6_SQL,
  SCHEMA_V7_SQL,
  SCHEMA_V8_SQL,
  SCHEMA_V9_SQL,
  SCHEMA_V10_SQL,
  SCHEMA_V11_SQL,
  SCHEMA_V12_SQL,
  SCHEMA_V13_SQL,
  SCHEMA_V14_SQL,
} from './schema';

export type Migration = {
  version: number;
  /** Human-readable label, shown in logs only. */
  name: string;
  sql: string;
};

/**
 * Ordered list of migrations. MUST be sorted ascending by `version` with no
 * gaps starting at 1 — `runMigrations` asserts this.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema (PRD §3)',
    sql: SCHEMA_V1_SQL,
  },
  {
    version: 2,
    name: 'meal grouping: food_entry.meal_type / meal_group_id / meal_name',
    sql: SCHEMA_V2_SQL,
  },
  {
    version: 3,
    name: 'saved_food.confidence (PRD §10: quick-add must not launder a photo/voice estimate into exact)',
    sql: SCHEMA_V3_SQL,
  },
  {
    version: 4,
    name: 'strength training: exercise / workout_session / workout_set (PRD §1 non-goal: no calorie-burn column, never fed to the TDEE engine)',
    sql: SCHEMA_V4_SQL,
  },
  {
    version: 5,
    name: 'supplements: supplement.unit/notes/is_active/created_at + supplement_log adherence table (never fed to the TDEE engine; food_entry writes only via explicit logDoseAndFood)',
    sql: SCHEMA_V5_SQL,
  },
  {
    version: 6,
    name: 'pot meal-prep workflow: pot_container table + food_entry.tare_g (never changes day_intake rollup semantics)',
    sql: SCHEMA_V6_SQL,
  },
  {
    version: 7,
    name: 'training programs/templates: program / program_day / program_exercise / program_substitution + workout_session.program_day_id (nullable — ad-hoc sessions unaffected; never fed to the TDEE engine)',
    sql: SCHEMA_V7_SQL,
  },
  {
    version: 8,
    name: 'meal templates: meal_template / template_item (per-100g snapshot, mirrors saved_food — never fed to the TDEE engine directly, only via the shared ConfirmSheet)',
    sql: SCHEMA_V8_SQL,
  },
  {
    version: 9,
    name: 'serving photo nudge: food_entry.photo_scale (bookkeeping only — grams already scaled before INSERT; never read by src/engine/**)',
    sql: SCHEMA_V9_SQL,
  },
  {
    version: 10,
    name: 'micronutrients: food_nutrient (per-100g amounts keyed to a food_entry or saved_food, cascade-deleted; unknown = no row, never zero; never read by src/engine/**)',
    sql: SCHEMA_V10_SQL,
  },
  {
    version: 11,
    name: 'AI coach: coach_message / coach_memory / progress_photo / coach_setting (additive; never read by src/engine/** and never written to day_intake, weight_log or targets)',
    sql: SCHEMA_V11_SQL,
  },
  {
    version: 12,
    name: 'workout logger: exercise.is_archived + workout_session_exercise (slots, order, notes) — additive; training tables only, never read by src/engine/**',
    sql: SCHEMA_V12_SQL,
  },
  {
    version: 13,
    name: 'workout logger extras: session.ended_at, slot superset_group, exercise secondary_muscles/exercise_type, routine + routine_exercise, workout_session_draft — additive; training tables only, never read by src/engine/**',
    sql: SCHEMA_V13_SQL,
  },
  {
    version: 14,
    name: 'pot portions: pot.servings, pot.remaining_fraction, food_entry.pot_fraction — additive; food_entry rows keep their own stored kcal',
    sql: SCHEMA_V14_SQL,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** The database was written by a newer Joule than this code. It must not be touched. */
export class DatabaseTooNewError extends Error {
  constructor(
    readonly found: number,
    readonly supported: number
  ) {
    super(`Database is version ${found}; this build of Joule only understands up to ${supported}.`);
    this.name = 'DatabaseTooNewError';
  }
}

async function getUserVersion(db: Database): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  return row?.user_version ?? 0;
}

/**
 * Splits a SQL script into statements. Understands quoted strings and
 * comments (both hold semicolons in the schema); there are no triggers, so no
 * BEGIN…END bodies to worry about. Comments are dropped.
 */
export function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      i = end === -1 ? sql.length : end - 1;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 1;
    } else if (ch === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

/**
 * The starter rows the migrations ship (exercise library and programs), as the
 * statements that insert them. Used to put them back after a restore of an old
 * backup that predates them, and after "Delete all my data".
 */
export function seedStatements(tables?: readonly string[]): string[] {
  return MIGRATIONS.flatMap((m) => splitStatements(m.sql)).filter((statement) => {
    const table = /^INSERT\s+OR\s+IGNORE\s+INTO\s+(\w+)/i.exec(statement)?.[1];
    return table !== undefined && (tables === undefined || tables.includes(table));
  });
}

const ADD_COLUMN = /^ALTER\s+TABLE\s+(\w+)\s+ADD\s+(?:COLUMN\s+)?(\w+)/i;

async function hasColumn(db: Database, table: string, column: string): Promise<boolean> {
  // Table names come from our own schema text, never from user input.
  const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
  return columns.some((c) => c.name.toLowerCase() === column.toLowerCase());
}

async function applyMigration(db: Database, migration: Migration): Promise<void> {
  await db.execAsync('BEGIN IMMEDIATE');
  try {
    for (const statement of splitStatements(migration.sql)) {
      const added = ADD_COLUMN.exec(statement);
      if (added && (await hasColumn(db, added[1], added[2]))) continue;
      await db.execAsync(statement);
    }
    // PRAGMA takes no bound parameters; the value is our own integer.
    await db.execAsync(`PRAGMA user_version = ${migration.version}`);
    await db.execAsync('COMMIT');
  } catch (e) {
    try {
      await db.execAsync('ROLLBACK');
    } catch {
      // The original error is the one worth reporting.
    }
    throw e;
  }
}

function assertContiguousMigrations(migrations: Migration[]): void {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  for (let i = 0; i < sorted.length; i++) {
    const expected = i + 1;
    if (sorted[i].version !== expected) {
      throw new Error(
        `Migration list must be contiguous starting at 1 with no gaps/duplicates. ` +
          `Expected version ${expected}, found ${sorted[i].version} (${sorted[i].name}).`
      );
    }
  }
}

/**
 * Bring `db` up to `LATEST_SCHEMA_VERSION`. Idempotent: safe to call every
 * app start. Also enables foreign keys and WAL mode (both are per-connection
 * / per-file settings that should be applied on every open, not just once).
 *
 * Throws `DatabaseTooNewError`, having written nothing, when the database is
 * ahead of this code.
 */
export async function runMigrations(db: Database, migrations: Migration[] = MIGRATIONS): Promise<void> {
  assertContiguousMigrations(migrations);
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const supported = sorted[sorted.length - 1]?.version ?? 0;

  // Read before anything else: even journal_mode changes the file.
  const currentVersion = await getUserVersion(db);
  if (currentVersion > supported) throw new DatabaseTooNewError(currentVersion, supported);

  // PRAGMAs that should be (re-)applied on every connection open. Neither can
  // be changed inside a transaction.
  await db.execAsync('PRAGMA journal_mode = WAL');
  await db.execAsync('PRAGMA foreign_keys = ON');

  for (const migration of sorted) {
    if (migration.version <= currentVersion) continue;
    await applyMigration(db, migration);
  }
}
