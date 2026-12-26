// ═══════════════════════════════════════════════════════════════════════
// inTransaction — all-or-nothing writes, in one place.
//
// The codebase already relied on this idiom twice (`intakeRepo.
// recomputeAllDays` and `backup/restore.ts`), each hand-rolling the same
// `BEGIN` / `COMMIT` / `ROLLBACK` triple. That duplication is why the
// bug this module was extracted for went unnoticed: a third multi-row
// write (ConfirmSheet's confirm loop) was written WITHOUT it, so a
// five-item meal that failed on item 3 left items 1-2 committed. A
// half-logged meal is worse than a failed save — the day's rollup then
// feeds the TDEE engine a total that is quietly missing a meal while
// still marked complete.
//
// `Database` deliberately exposes no transaction method (see
// database.ts: "Keep this interface small"), so BEGIN/COMMIT/ROLLBACK go
// through `execAsync` as raw SQL. That is the established shape here, not
// a workaround.
//
// ── WHY THE ROLLBACK ITSELF IS GUARDED ─────────────────────────────────
//
// If the work throws, we roll back — but if the ROLLBACK also throws
// (a dropped connection, a database already closed), the original error
// is the one worth reporting, and the obvious `catch { await
// rollback(); throw e; }` would replace it with the rollback's error.
// Secondary failures are therefore swallowed, with the original error
// always propagating. A caller must never be told "rollback failed" when
// what actually happened is "your insert violated a constraint".
//
// ── NOT REENTRANT ──────────────────────────────────────────────────────
//
// SQLite has no nested transactions, and `BEGIN` inside an open
// transaction is an error. The callback must not call `inTransaction`
// again, and must not call a repo function that opens its own — which is
// exactly why `intakeRepo.recomputeDay` (plain reads and an upsert, no
// BEGIN) is safe to call from inside one, while `recomputeAllDays` is
// not. Nothing currently nests; keep it that way, and if that changes
// this needs savepoints, not a bigger comment. (A nested call now waits for
// itself forever rather than throwing, so a test covering it will time out.)
//
// ── ONE AT A TIME ──────────────────────────────────────────────────────
//
// The app shares a single connection, so two saves that overlap (a photo job
// finishing while a set is ticked) used to run `BEGIN` inside each other and
// the second one failed. They now wait their turn. Anything that issues its
// own BEGIN must go through `exclusive` to join the same queue.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';

const queues = new WeakMap<Database, Promise<unknown>>();

/** Runs `work` once every earlier `exclusive`/`inTransaction` call on this database has finished, failed or not. */
export function exclusive<T>(db: Database, work: () => Promise<T>): Promise<T> {
  const previous = queues.get(db) ?? Promise.resolve();
  const run = previous.then(work, work);
  queues.set(
    db,
    run.catch(() => undefined)
  );
  return run;
}

/**
 * Runs `work` inside a single transaction. Commits if it resolves and
 * returns its value; rolls back and rethrows if it rejects. Either every
 * write inside `work` lands, or none does.
 */
export function inTransaction<T>(db: Database, work: () => Promise<T>): Promise<T> {
  return exclusive(db, async () => {
    await db.execAsync('BEGIN');
    try {
      const result = await work();
      await db.execAsync('COMMIT');
      return result;
    } catch (e) {
      try {
        await db.execAsync('ROLLBACK');
      } catch {
        // See the module header: the original error is the one that matters.
      }
      throw e;
    }
  });
}
