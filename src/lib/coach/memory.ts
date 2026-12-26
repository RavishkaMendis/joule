// ═══════════════════════════════════════════════════════════════════════
// coach/memory — applying a response's `memory_updates` to `coach_memory`.
//
// The model proposes; this module disposes. Safe-for-strangers defaults:
//   - a remove for an id that does not exist is a NO-OP (the model can
//     hallucinate ids; it must never be able to delete something else),
//   - an add is trimmed, length-capped, and ignored if it duplicates an
//     existing item or is empty,
//   - the store is capped (MAX_MEMORY_ITEMS) so a chatty model cannot grow
//     the prompt without bound. At the cap, adds are ignored — the user can
//     read and delete items from "What the coach remembers".
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import * as coachRepo from '../../db/repositories/coachRepo';
import type { CoachMemoryItem, CoachResponse } from '../ai/coachPrompt';
import { generateId } from '../ids';

export const MAX_MEMORY_ITEMS = 40;
export const MAX_MEMORY_TEXT_CHARS = 280;

export type MemoryApplyResult = {
  added: number;
  removed: number;
  /** Updates that changed nothing: unknown id, duplicate, empty, or store full. */
  ignored: number;
  /** Set when something new was dropped because the memory is full. */
  full?: boolean;
};

function cleanMemoryText(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > MAX_MEMORY_TEXT_CHARS ? `${collapsed.slice(0, MAX_MEMORY_TEXT_CHARS - 1).trimEnd()}…` : collapsed;
}

export async function applyMemoryUpdates(
  db: Database,
  updates: CoachResponse['memory_updates'],
  now: number = Date.now(),
  newId: () => string = () => generateId('mem')
): Promise<MemoryApplyResult> {
  const result: MemoryApplyResult = { added: 0, removed: 0, ignored: 0 };
  if (updates.length === 0) return result;

  const existing = await coachRepo.listMemory(db);
  const seen = new Set(existing.map((m) => m.text.toLowerCase()));
  let count = existing.length;

  for (const update of updates) {
    if (update.op === 'remove') {
      const removed = await coachRepo.deleteMemory(db, update.id);
      if (removed) {
        result.removed += 1;
        count -= 1;
        const gone = existing.find((m) => m.id === update.id);
        if (gone) seen.delete(gone.text.toLowerCase());
      } else {
        result.ignored += 1;
      }
      continue;
    }

    const text = cleanMemoryText(update.text);
    if (text.length === 0 || seen.has(text.toLowerCase()) || count >= MAX_MEMORY_ITEMS) {
      if (text.length > 0 && !seen.has(text.toLowerCase())) result.full = true;
      result.ignored += 1;
      continue;
    }
    await coachRepo.addMemory(db, { id: newId(), text, created_at: now });
    seen.add(text.toLowerCase());
    count += 1;
    result.added += 1;
  }
  return result;
}

export async function loadMemoryForPrompt(db: Database): Promise<CoachMemoryItem[]> {
  const rows = await coachRepo.listMemory(db);
  return rows.map((r) => ({ id: r.id, text: r.text }));
}
