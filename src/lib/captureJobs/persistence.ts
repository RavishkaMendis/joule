// ═══════════════════════════════════════════════════════════════════════
// CAPTURE JOB PERSISTENCE — the durable half of "survives the app being
// backgrounded or killed mid-flight" (task brief).
//
// Same additive-table pattern as src/lib/targetsStore.ts / src/lib/
// notifications/settingsStore.ts (`CREATE TABLE IF NOT EXISTS app_*`),
// since src/db/** is off-limits to modify for this task: this module owns
// its own tiny table via the same shared `Database` connection everything
// else in the app uses, and never touches src/db/migrations.ts's
// versioning.
//
// `input_json`/`entries_json` are stored as plain JSON text rather than
// normalized columns — a job's input shape varies by `kind` (see
// types.ts's discriminated union) and its entries are exactly the
// `PendingEntry[]` shape ConfirmSheet already round-trips as a unit
// elsewhere in this codebase, so there is no separate query need that
// would justify normalizing either one.
//
// Base64 payloads are deliberately NOT part of `input_json` — see
// types.ts's header for why only `uri`s are persisted. A crash report
// task brief item: "report whether it needs adding to
// src/lib/backup/snapshot.ts" — see this task's final report; in-flight
// scan jobs are not user data worth preserving across a restore (they
// reference on-device cache files that won't exist on a different
// device/reinstall), so this table is deliberately excluded there.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import type { PendingEntry } from '../pendingEntry';
import type { CaptureJob, CaptureJobInput, CaptureJobStatus } from './types';

const ENSURE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS app_capture_jobs (
  id            TEXT PRIMARY KEY,
  date          TEXT NOT NULL,
  status        TEXT NOT NULL,
  input_json    TEXT NOT NULL,
  entries_json  TEXT,
  error_message TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 1
);
`;

// `attempts` (task brief: "show an attempt count once it exceeds one")
// was added after this table first shipped, and this module isn't part
// of the versioned src/db/migrations.ts system (see the file header —
// src/db is off-limits here) — so an install that already created the
// table above without this column needs its own additive step, same
// "ALTER TABLE ... ADD COLUMN" idiom src/db/schema.ts uses elsewhere,
// with SQLite's DEFAULT back-filling every existing row to 1. Run
// unconditionally on every fresh process; the duplicate-column error on
// an install that already has it is expected and swallowed.
const ADD_ATTEMPTS_COLUMN_SQL = `ALTER TABLE app_capture_jobs ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;`;

type JobRow = {
  id: string;
  date: string;
  status: string;
  input_json: string;
  entries_json: string | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
  attempts: number;
};

function rowToJob(row: JobRow): CaptureJob {
  return {
    id: row.id,
    date: row.date,
    status: row.status as CaptureJobStatus,
    input: JSON.parse(row.input_json) as CaptureJobInput,
    entries: row.entries_json ? (JSON.parse(row.entries_json) as PendingEntry[]) : undefined,
    errorMessage: row.error_message ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    attempts: row.attempts,
  };
}

let ensuredTable = false;

/**
 * True for "this column already exists" — deliberately NOT an
 * `err instanceof Error` check: `node:sqlite` (used by the test harness,
 * testDb.ts) throws errors from a different realm than Jest's per-test
 * globals, so a perfectly real `Error` with a `.message` and
 * `constructor.name === 'Error'` still fails `instanceof Error` there.
 * Duck-typing the `.message` string works identically for that and for
 * the real on-device `expo-sqlite` error shape.
 */
function isDuplicateColumnError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'message' in err && /duplicate column/i.test(String((err as { message: unknown }).message));
}

async function ensureTable(db: Database): Promise<void> {
  if (ensuredTable) return;
  await db.execAsync(ENSURE_TABLE_SQL);
  try {
    await db.execAsync(ADD_ATTEMPTS_COLUMN_SQL);
  } catch (err) {
    if (!isDuplicateColumnError(err)) throw err;
  }
  ensuredTable = true;
}

/** Photos stay as files; base64 copies bloat the database and its backups. */
function storedInput(input: CaptureJobInput): CaptureJobInput {
  const copy = { ...input };
  delete copy.photoBase64;
  return copy;
}

/** A row this version can run, or null (unreadable, or a removed kind such as voice). */
function usableJob(row: JobRow): CaptureJob | null {
  try {
    const job = rowToJob(row);
    const kind = (job.input as { kind?: unknown }).kind;
    return kind === 'meal_photo' || kind === 'label_ocr' ? job : null;
  } catch {
    return null;
  }
}

/**
 * All persisted jobs, in no particular order — callers sort as needed (the
 * in-memory store sorts by `createdAt`). Unusable rows are deleted, and rows
 * written with a base64 photo by an older version are rewritten without it.
 */
export async function listJobs(db: Database): Promise<CaptureJob[]> {
  await ensureTable(db);
  const rows = await db.getAllAsync<JobRow>('SELECT * FROM app_capture_jobs');
  const jobs: CaptureJob[] = [];
  for (const row of rows) {
    const job = usableJob(row);
    if (!job) {
      await deleteJob(db, row.id);
      continue;
    }
    if (row.input_json.includes('"photoBase64"')) {
      job.input = storedInput(job.input);
      await upsertJob(db, job);
    }
    jobs.push(job);
  }
  return jobs;
}

/** Insert-or-replace a job's full current state. Called on every transition (submit, done, error, retry) so a kill at any point leaves at most one job's worth of work stale, never the whole queue. */
export async function upsertJob(db: Database, job: CaptureJob): Promise<void> {
  await ensureTable(db);
  await db.runAsync(
    `INSERT INTO app_capture_jobs (id, date, status, input_json, entries_json, error_message, created_at, updated_at, attempts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       date = excluded.date,
       status = excluded.status,
       input_json = excluded.input_json,
       entries_json = excluded.entries_json,
       error_message = excluded.error_message,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at,
       attempts = excluded.attempts`,
    [
      job.id,
      job.date,
      job.status,
      JSON.stringify(storedInput(job.input)),
      job.entries ? JSON.stringify(job.entries) : null,
      job.errorMessage ?? null,
      job.createdAt,
      job.updatedAt,
      job.attempts,
    ]
  );
}

/** Removes a job once it's been confirmed or discarded via the ConfirmSheet — it is no longer awaiting anything, so there is nothing left to survive a restart for. */
export async function deleteJob(db: Database, id: string): Promise<void> {
  await ensureTable(db);
  await db.runAsync('DELETE FROM app_capture_jobs WHERE id = ?', [id]);
}

/** Test-only: forget the "table ensured" cache so tests against fresh in-memory DBs re-create it. */
export function resetCaptureJobsPersistenceForTesting(): void {
  ensuredTable = false;
}
