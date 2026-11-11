// ═══════════════════════════════════════════════════════════════════════
// workoutDraftRepo — the one JSON blob of typed-but-unticked rows per
// session (schema v13). See lib/training/draftPersistence.ts. Deleted with
// its session (ON DELETE CASCADE) and cleared when the workout is finished.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';

export async function getDraftPayload(db: Database, sessionId: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ payload: string }>('SELECT payload FROM workout_session_draft WHERE session_id = ?', [sessionId]);
  return row?.payload ?? null;
}

/** Store the payload, or clear the row when `payload` is null. */
export async function saveDraftPayload(db: Database, sessionId: string, payload: string | null, now: number = Date.now()): Promise<void> {
  if (payload === null) {
    await clearDraftPayload(db, sessionId);
    return;
  }
  await db.runAsync(
    `INSERT INTO workout_session_draft (session_id, payload, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    [sessionId, payload, now]
  );
}

export async function clearDraftPayload(db: Database, sessionId: string): Promise<void> {
  await db.runAsync('DELETE FROM workout_session_draft WHERE session_id = ?', [sessionId]);
}
