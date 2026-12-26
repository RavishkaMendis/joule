// ═══════════════════════════════════════════════════════════════════════
// APP-LEVEL DATABASE BOOTSTRAP
//
// Opens the single expo-sqlite database and runs src/db's migration runner
// exactly once per process. Every screen/hook that needs the DB should go
// through `getDatabase()` rather than opening its own connection — that's
// what keeps "migrations run once before any query" true app-wide.
//
// This file is the *only* place that imports `expo-sqlite` directly; the
// repositories in src/db/repositories only depend on the structural
// `Database` interface (src/db/database.ts), which is what keeps them
// testable against node:sqlite in plain Node.
// ═══════════════════════════════════════════════════════════════════════

import { File, Paths } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';
import { createZip } from './backup/zip';
import type { Database, RunResult, SQLBindValue } from '../db/database';
import { runMigrations } from '../db/migrations';

const DATABASE_NAME = 'joule.db';

let cachedDb: Database | null = null;
let openPromise: Promise<Database> | null = null;

/**
 * Thin adapter from expo-sqlite's `SQLiteDatabase` to the app's minimal
 * structural `Database` interface (src/db/database.ts). Needed only
 * because `SQLiteDatabase.runAsync`'s TS overloads require `params` to be
 * present, whereas `Database.runAsync` makes it optional (to match
 * node:sqlite's test adapter) — functionally identical at runtime, this
 * just satisfies both signatures.
 */
function adaptExpoDatabase(native: SQLite.SQLiteDatabase): Database {
  return {
    execAsync: (source: string) => native.execAsync(source),
    runAsync: (source: string, params: SQLBindValue[] = []): Promise<RunResult> => native.runAsync(source, params),
    getAllAsync: <T>(source: string, params: SQLBindValue[] = []) => native.getAllAsync<T>(source, params),
    getFirstAsync: <T>(source: string, params: SQLBindValue[] = []) => native.getFirstAsync<T>(source, params),
  };
}

/**
 * Returns the app's single SQLite connection, opening it and running
 * migrations on first call. Subsequent calls reuse the same in-flight/
 * resolved promise, so concurrent callers during startup never race to
 * open two connections or run migrations twice.
 *
 * A failed open is NOT cached: the next call tries again, which is what the
 * startup error screen's "Try again" relies on.
 */
export function getDatabase(): Promise<Database> {
  if (cachedDb) return Promise.resolve(cachedDb);
  if (!openPromise) {
    openPromise = (async () => {
      const native = await SQLite.openDatabaseAsync(DATABASE_NAME);
      try {
        const db = adaptExpoDatabase(native);
        await runMigrations(db);
        cachedDb = db;
        return db;
      } catch (e) {
        await native.closeAsync().catch(() => {});
        throw e;
      }
    })().catch((e: unknown) => {
      openPromise = null;
      throw e;
    });
  }
  return openPromise;
}

/** `SQLite.defaultDatabaseDirectory` is a plain path; expo-file-system wants a URI. */
function databaseFile(name: string): File {
  const dir = String(SQLite.defaultDatabaseDirectory);
  return new File(dir.startsWith('file:') ? dir : `file://${dir}`, name);
}

/**
 * A copy of the raw database file in the cache folder, for when the app cannot
 * open its own data. Runs no migrations. The write-ahead log is folded into the
 * file first; if that is not possible both files go into one zip.
 */
export async function copyRawDatabase(): Promise<{ uri: string; mimeType: string; name: string }> {
  try {
    const native = await SQLite.openDatabaseAsync(DATABASE_NAME, { useNewConnection: true });
    try {
      await native.execAsync('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      await native.closeAsync();
    }
  } catch {
    // The files are copied as they are below.
  }
  const main = databaseFile(DATABASE_NAME);
  const wal = databaseFile(`${DATABASE_NAME}-wal`);
  const needsWal = wal.exists && (wal.size ?? 0) > 0;
  const name = needsWal ? 'joule-data.zip' : 'joule-data.db';
  const bytes = needsWal
    ? createZip([
        { name: DATABASE_NAME, data: await main.bytes() },
        { name: `${DATABASE_NAME}-wal`, data: await wal.bytes() },
      ])
    : await main.bytes();
  const out = new File(Paths.cache, name);
  if (out.exists) out.delete();
  out.create();
  out.write(bytes);
  return { uri: out.uri, mimeType: needsWal ? 'application/zip' : 'application/octet-stream', name };
}
