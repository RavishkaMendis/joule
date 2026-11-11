// ═══════════════════════════════════════════════════════════════════════
// coach/history — which earlier messages go back to the model.
//
// The model sees the last MAX_HISTORY_MESSAGES messages (a "turn" here is
// one message; 12 is six exchanges), each capped in length, never the whole
// transcript: cost and latency grow with every message sent, and the digest
// plus memory already carry what matters long-term.
// ═══════════════════════════════════════════════════════════════════════

import type { CoachMessageRow } from '../../db/repositories/coachRepo';
import { parsePhotoIds } from '../../db/repositories/coachRepo';
import type { CoachHistoryTurn } from '../ai/coachClient';

export const MAX_HISTORY_MESSAGES = 12;
export const MAX_HISTORY_MESSAGE_CHARS = 1500;

/**
 * `messages` is the transcript oldest-first and must NOT include the
 * message being sent now. Returns at most MAX_HISTORY_MESSAGES turns,
 * starting on a user turn (a reply with its question cut off is noise).
 */
export function selectHistory(messages: CoachMessageRow[]): CoachHistoryTurn[] {
  let recent = messages.slice(-MAX_HISTORY_MESSAGES);
  while (recent.length > 0 && recent[0].role !== 'user') recent = recent.slice(1);
  return recent.map((m) => ({
    role: m.role,
    text: m.text.length > MAX_HISTORY_MESSAGE_CHARS ? `${m.text.slice(0, MAX_HISTORY_MESSAGE_CHARS)}…` : m.text,
    photoCount: parsePhotoIds(m.photo_ids).length,
  }));
}
