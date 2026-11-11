// ═══════════════════════════════════════════════════════════════════════
// coachRepo — CRUD on `coach_message`, `coach_memory` and `coach_setting`
// (schema v11). The coach's own tables: nothing here touches day_intake,
// weight_log, targets or any workout_* table, and src/engine/** never reads
// any of it.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';

export type CoachRole = 'user' | 'assistant';

export type CoachMessageRow = {
  id: string;
  role: CoachRole;
  text: string;
  created_at: number;
  /** JSON array of progress_photo ids, or null. Parse with `parsePhotoIds`. */
  photo_ids: string | null;
};

export type CoachMemoryRow = {
  id: string;
  text: string;
  created_at: number;
};

/** Parses `photo_ids` defensively: anything that is not a JSON array of strings is "no photos". */
export function parsePhotoIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

// ─── Messages ────────────────────────────────────────────────────────────

export type NewCoachMessage = {
  id: string;
  role: CoachRole;
  text: string;
  created_at: number;
  photoIds?: string[];
};

export async function addMessage(db: Database, m: NewCoachMessage): Promise<CoachMessageRow> {
  const photoIds = m.photoIds && m.photoIds.length > 0 ? JSON.stringify(m.photoIds) : null;
  await db.runAsync('INSERT INTO coach_message (id, role, text, created_at, photo_ids) VALUES (?, ?, ?, ?, ?)', [
    m.id,
    m.role,
    m.text,
    m.created_at,
    photoIds,
  ]);
  return { id: m.id, role: m.role, text: m.text, created_at: m.created_at, photo_ids: photoIds };
}

export async function getMessage(db: Database, id: string): Promise<CoachMessageRow | null> {
  return db.getFirstAsync<CoachMessageRow>('SELECT * FROM coach_message WHERE id = ?', [id]);
}

/** The whole transcript, oldest first. Ties on created_at fall back to rowid so insertion order wins. */
export async function listMessages(db: Database): Promise<CoachMessageRow[]> {
  return db.getAllAsync<CoachMessageRow>('SELECT * FROM coach_message ORDER BY created_at ASC, rowid ASC');
}

export async function deleteMessage(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM coach_message WHERE id = ?', [id]);
}

/** "Clear conversation": the transcript only. Memory and photos are separate things and are left alone. */
export async function clearConversation(db: Database): Promise<void> {
  await db.runAsync('DELETE FROM coach_message');
}

// ─── Memory ──────────────────────────────────────────────────────────────

export async function listMemory(db: Database): Promise<CoachMemoryRow[]> {
  return db.getAllAsync<CoachMemoryRow>('SELECT * FROM coach_memory ORDER BY created_at ASC, rowid ASC');
}

export async function addMemory(db: Database, row: CoachMemoryRow): Promise<void> {
  await db.runAsync('INSERT INTO coach_memory (id, text, created_at) VALUES (?, ?, ?)', [row.id, row.text, row.created_at]);
}

/** Returns true when a row was actually removed — an unknown id is a no-op, not an error. */
export async function deleteMemory(db: Database, id: string): Promise<boolean> {
  const res = await db.runAsync('DELETE FROM coach_memory WHERE id = ?', [id]);
  return res.changes > 0;
}

export async function clearMemory(db: Database): Promise<void> {
  await db.runAsync('DELETE FROM coach_memory');
}

// ─── Settings ────────────────────────────────────────────────────────────

export async function getSetting(db: Database, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM coach_setting WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function setSetting(db: Database, key: string, value: string): Promise<void> {
  await db.runAsync('INSERT INTO coach_setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
    key,
    value,
  ]);
}
