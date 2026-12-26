// An update can be killed at any point (battery, force-stop, the OS). These
// tests kill the runner after every single statement of every migration and
// run it again, both for the current runner (which leaves no partial state) and
// for databases older builds left half applied.

import {
  runMigrations,
  splitStatements,
  DatabaseTooNewError,
  MIGRATIONS,
  LATEST_SCHEMA_VERSION,
} from '../migrations';
import { createTestDatabase } from './testDb';
import type { Database } from '../database';

async function userVersion(db: Database): Promise<number> {
  return (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))!.user_version;
}

/** Every table's columns, every index, and every row: the whole database. */
async function dump(db: Database) {
  const objects = await db.getAllAsync<{ type: string; name: string }>(
    "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name"
  );
  const out: Record<string, unknown> = {};
  for (const { type, name } of objects) {
    out[`${type} ${name}`] =
      type === 'table'
        ? {
            columns: await db.getAllAsync(`PRAGMA table_info(${name})`),
            rows: await db.getAllAsync(`SELECT * FROM ${name}`),
          }
        : true;
  }
  return out;
}

/** Dies on the statement after `survive` successful ones. */
function killAfter(db: Database, survive: number): { db: Database; killed: () => boolean } {
  let done = 0;
  let dead = false;
  return {
    killed: () => dead,
    db: {
      ...db,
      async execAsync(source: string) {
        const counts = !/^(BEGIN|COMMIT|ROLLBACK|PRAGMA (journal_mode|foreign_keys))/.test(source);
        if (dead && source !== 'ROLLBACK') throw new Error('killed');
        if (counts && done === survive) {
          dead = true;
          throw new Error('killed');
        }
        await db.execAsync(source);
        if (counts) done += 1;
      },
    },
  };
}

let reference: Awaited<ReturnType<typeof dump>>;
beforeAll(async () => {
  const db = createTestDatabase();
  await runMigrations(db);
  reference = await dump(db);
});

describe('a migration interrupted at any statement', () => {
  it.each(MIGRATIONS.map((m) => [m.version, m] as const))(
    'v%i: the next launch finishes the job',
    async (version, migration) => {
      // +1 covers dying on the user_version write itself.
      for (let survive = 0; survive <= splitStatements(migration.sql).length; survive++) {
        const db = createTestDatabase();
        await runMigrations(db, MIGRATIONS.slice(0, version - 1));
        const faulty = killAfter(db, survive);
        await expect(runMigrations(faulty.db, MIGRATIONS.slice(0, version))).rejects.toThrow('killed');
        // All or nothing.
        expect(await userVersion(db)).toBe(version - 1);
        await runMigrations(db);
        expect(await dump(db)).toEqual(reference);
      }
    }
  );
});

describe('a database an older build left half applied', () => {
  it.each(MIGRATIONS.map((m) => [m.version, m] as const))('v%i heals from every prefix', async (version, migration) => {
    const statements = splitStatements(migration.sql);
    for (let applied = 1; applied <= statements.length; applied++) {
      const db = createTestDatabase();
      await runMigrations(db, MIGRATIONS.slice(0, version - 1));
      // What the old unwrapped runner left behind: statements, no version bump.
      for (const statement of statements.slice(0, applied)) await db.execAsync(statement);
      await runMigrations(db);
      expect(await userVersion(db)).toBe(LATEST_SCHEMA_VERSION);
      expect(await dump(db)).toEqual(reference);
    }
  });
});

describe('a database from a newer Joule', () => {
  it('is refused before anything is written', async () => {
    const db = createTestDatabase();
    await runMigrations(db);
    await db.execAsync(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1}`);
    const writes: string[] = [];
    const spy: Database = { ...db, execAsync: async (s) => void writes.push(s) };
    await expect(runMigrations(spy)).rejects.toBeInstanceOf(DatabaseTooNewError);
    expect(writes).toEqual([]);
  });
});
