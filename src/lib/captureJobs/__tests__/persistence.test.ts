import { createTestDatabase } from '../../../db/__tests__/testDb';
import { deleteJob, listJobs, resetCaptureJobsPersistenceForTesting, upsertJob } from '../persistence';
import { mealPhotoUris, type CaptureJob } from '../types';
import type { PendingEntry } from '../../pendingEntry';

const ENTRIES: PendingEntry[] = [
  { name: 'Chicken sushi', grams: 220, kcal: 380, protein_g: 22, carbs_g: 50, fat_g: 8, confidence: 'medium', source: 'meal_photo' },
];

function job(overrides: Partial<CaptureJob> = {}): CaptureJob {
  return {
    id: 'job_1',
    date: '2026-09-05',
    input: { kind: 'meal_photo', photoUri: 'file:///photo.jpg', textNote: 'chicken sushi' },
    status: 'processing',
    createdAt: 1000,
    updatedAt: 1000,
    attempts: 1,
    ...overrides,
  };
}

beforeEach(() => {
  resetCaptureJobsPersistenceForTesting();
});

describe('upsertJob / listJobs', () => {
  it('round-trips a processing job with no entries/error', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job());

    const rows = await listJobs(db);
    expect(rows).toEqual([job()]);
  });

  it('round-trips a done job, including its entries', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ status: 'done', entries: ENTRIES, updatedAt: 2000 }));

    const [row] = await listJobs(db);
    expect(row.status).toBe('done');
    expect(row.entries).toEqual(ENTRIES);
  });

  it('round-trips an error job with its message, and no leftover entries', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ status: 'error', errorMessage: 'Network error', updatedAt: 2000 }));

    const [row] = await listJobs(db);
    expect(row.status).toBe('error');
    expect(row.errorMessage).toBe('Network error');
    expect(row.entries).toBeUndefined();
  });

  it('preserves each capture kind\'s exact input shape', async () => {
    const db = createTestDatabase();
    const labelJob = job({ id: 'job_2', input: { kind: 'label_ocr', photoUri: 'file:///label.jpg' } });
    const mealPhotoJob = job({
      id: 'job_3',
      input: { kind: 'meal_photo', photoUri: 'file:///photo.jpg', photoMimeType: 'image/jpeg', textNote: 'chicken sushi' },
    });
    await upsertJob(db, labelJob);
    await upsertJob(db, mealPhotoJob);

    const rows = await listJobs(db);
    expect(rows.find((r) => r.id === 'job_2')?.input).toEqual(labelJob.input);
    expect(rows.find((r) => r.id === 'job_3')?.input).toEqual(mealPhotoJob.input);
  });

  it('REPLACEs an existing row on conflict rather than duplicating it', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job());
    await upsertJob(db, job({ status: 'done', entries: ENTRIES, updatedAt: 2000 }));

    const rows = await listJobs(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('done');
  });

  it('supports multiple concurrent jobs side by side', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ id: 'job_a' }));
    await upsertJob(db, job({ id: 'job_b', status: 'done', entries: ENTRIES }));
    await upsertJob(db, job({ id: 'job_c', status: 'error', errorMessage: 'boom' }));

    const rows = await listJobs(db);
    expect(rows.map((r) => r.id).sort()).toEqual(['job_a', 'job_b', 'job_c']);
  });
});

describe('attempts column', () => {
  it('round-trips a non-default attempt count', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ status: 'error', errorMessage: 'timed out', attempts: 3 }));

    const [row] = await listJobs(db);
    expect(row.attempts).toBe(3);
  });

  // `attempts` was added to this table after it first shipped, and this
  // module isn't part of the versioned src/db/migrations.ts system (see
  // persistence.ts's header) — so an install that already created the
  // table without this column must still work: `ensureTable`'s defensive
  // `ALTER TABLE ... ADD COLUMN` has to run against a table that already
  // exists, not just a freshly-created one.
  it('back-fills attempts to 1 for a table that predates the column', async () => {
    const db = createTestDatabase();
    // Simulate a pre-existing install: create the table with the OLD
    // column set, before this test even calls into persistence.ts.
    await db.execAsync(`
      CREATE TABLE app_capture_jobs (
        id            TEXT PRIMARY KEY,
        date          TEXT NOT NULL,
        status        TEXT NOT NULL,
        input_json    TEXT NOT NULL,
        entries_json  TEXT,
        error_message TEXT,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
    `);
    await db.runAsync(
      `INSERT INTO app_capture_jobs (id, date, status, input_json, entries_json, error_message, created_at, updated_at)
       VALUES ('stale_job', '2026-09-03', 'error', '{"kind":"meal_photo","photoUri":"file:///old.jpg"}', NULL, 'Interrupted', 1, 1)`
    );

    const rows = await listJobs(db);
    expect(rows).toHaveLength(1);
    expect(rows[0].attempts).toBe(1);

    // And the column keeps working normally for new writes after that.
    await upsertJob(db, job({ id: 'stale_job', status: 'error', errorMessage: 'Interrupted', attempts: 5 }));
    const [updated] = await listJobs(db);
    expect(updated.attempts).toBe(5);
  });

  // Once a process HAS run the ALTER above, a later process against that
  // same on-device database must not crash on "duplicate column name" —
  // `ensureTable`'s in-memory `ensuredTable` flag only guards re-running
  // it within one process's lifetime, not across restarts.
  it('tolerates the column already existing from an earlier run (a later app launch against the same db)', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ id: 'job_a' })); // first "process": creates the table and adds the column
    resetCaptureJobsPersistenceForTesting(); // simulate a fresh process (in-memory ensuredTable flag forgotten) against the SAME db, which already has the column

    await expect(upsertJob(db, job({ id: 'job_b' }))).resolves.not.toThrow();
    const rows = await listJobs(db);
    expect(rows.map((r) => r.id).sort()).toEqual(['job_a', 'job_b']);
  });
});

describe('deleteJob', () => {
  it('removes exactly the named job, leaving others intact', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ id: 'job_a' }));
    await upsertJob(db, job({ id: 'job_b' }));

    await deleteJob(db, 'job_a');

    const rows = await listJobs(db);
    expect(rows.map((r) => r.id)).toEqual(['job_b']);
  });

  it('is a harmless no-op for an id that was never persisted', async () => {
    const db = createTestDatabase();
    await expect(deleteJob(db, 'does-not-exist')).resolves.not.toThrow();
  });
});

describe('a fresh in-memory database with no jobs yet', () => {
  it('lists as empty rather than throwing', async () => {
    const db = createTestDatabase();
    expect(await listJobs(db)).toEqual([]);
  });
});


describe('multi-photo meal jobs', () => {
  it('round-trips every photo URI, and the primary stays photoUri', async () => {
    const db = createTestDatabase();
    const uris = ['file:///a.jpg', 'file:///b.jpg', 'file:///c.jpg'];
    await upsertJob(db, job({ input: { kind: 'meal_photo', photoUri: uris[0], photoUris: uris, textNote: 'curry' } }));

    const [row] = await listJobs(db);
    expect(row.input.kind).toBe('meal_photo');
    if (row.input.kind !== 'meal_photo') return;
    expect(mealPhotoUris(row.input)).toEqual(uris);
    expect(row.input.photoUri).toBe(uris[0]);
  });

  it('an old persisted row (single photoUri, no photoUris key) hydrates and reads as one photo', async () => {
    const db = createTestDatabase();
    await db.execAsync(`
      CREATE TABLE app_capture_jobs (
        id TEXT PRIMARY KEY, date TEXT NOT NULL, status TEXT NOT NULL, input_json TEXT NOT NULL,
        entries_json TEXT, error_message TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 1
      );
    `);
    await db.runAsync(
      `INSERT INTO app_capture_jobs (id, date, status, input_json, created_at, updated_at)
       VALUES ('legacy', '2026-09-03', 'processing', '{"kind":"meal_photo","photoUri":"file:///old.jpg","textNote":"toast"}', 1, 1)`
    );

    const [row] = await listJobs(db);
    expect(row.id).toBe('legacy');
    if (row.input.kind !== 'meal_photo') throw new Error('expected meal_photo');
    expect(row.input.photoUris).toBeUndefined();
    expect(mealPhotoUris(row.input)).toEqual(['file:///old.jpg']);
  });

  it('an empty photoUris array falls back to photoUri rather than meaning "no photos"', () => {
    expect(mealPhotoUris({ kind: 'meal_photo', photoUri: 'file:///x.jpg', photoUris: [] })).toEqual(['file:///x.jpg']);
  });

  it('round-trips a label job with a recorded scan guide', async () => {
    const db = createTestDatabase();
    const guide = { previewWidth: 411, previewHeight: 891, x: 65, y: 235, width: 280, height: 420 };
    await upsertJob(db, job({ id: 'label', input: { kind: 'label_ocr', photoUri: 'file:///l.jpg', guide } }));
    const [row] = await listJobs(db);
    expect(row.input).toEqual({ kind: 'label_ocr', photoUri: 'file:///l.jpg', guide });
  });
});

describe('what a job row holds', () => {
  it('never stores a base64 photo, and scrubs one an older version wrote', async () => {
    const db = createTestDatabase();
    const input = { kind: 'meal_photo' as const, photoUri: 'file:///a.jpg', photoBase64: 'AAAA' };
    await upsertJob(db, job({ input }));
    const read = () => db.getFirstAsync<{ input_json: string }>('SELECT input_json FROM app_capture_jobs');
    expect((await read())?.input_json).not.toContain('AAAA');

    await db.runAsync('UPDATE app_capture_jobs SET input_json = ?', [JSON.stringify(input)]);
    const [loaded] = await listJobs(db);
    expect(loaded.input).toEqual({ kind: 'meal_photo', photoUri: 'file:///a.jpg' });
    expect((await read())?.input_json).not.toContain('AAAA');
  });

  it('drops a row it can no longer run instead of failing to load the rest', async () => {
    const db = createTestDatabase();
    await upsertJob(db, job({ id: 'good' }));
    await db.runAsync(
      `INSERT INTO app_capture_jobs (id, date, status, input_json, created_at, updated_at)
       VALUES ('voice', '2026-09-03', 'error', '{"kind":"voice"}', 1, 1), ('torn', '2026-09-03', 'done', '{', 1, 1)`
    );
    expect((await listJobs(db)).map((j) => j.id)).toEqual(['good']);
    expect(await db.getAllAsync('SELECT id FROM app_capture_jobs')).toHaveLength(1);
  });
});
