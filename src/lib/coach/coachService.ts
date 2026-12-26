// ═══════════════════════════════════════════════════════════════════════
// coach/coachService — one coach turn, end to end.
//
//   1. The user's message is SAVED FIRST. If anything later fails (no
//      network, a 429, an unreadable reply) the message is still in the
//      transcript with no answer under it, and "Retry" re-runs the turn
//      against the same row — the user never has to retype, and a retry
//      never duplicates it.
//   2. Digest + memory + recent history are assembled, and ONLY the photos
//      the user attached to THIS message (max MAX_ATTACHED_PHOTOS) are read
//      from disk and sent. No photo is ever sent unattached.
//   3. The reply is saved and its memory updates are applied.
//
// What this never does: write targets, entries, weights or workouts. The
// only tables it writes are coach_message and coach_memory.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import * as coachRepo from '../../db/repositories/coachRepo';
import { parsePhotoIds } from '../../db/repositories/coachRepo';
import * as photoRepo from '../../db/repositories/progressPhotoRepo';
import { describeCoachError, type CoachCallInput, type CoachCallResult } from '../ai/coachClient';
import { buildCoachSystemPrompt } from '../ai/coachPrompt';
import type { InlineMediaPart } from '../ai/openRouterClient';
import { generateId } from '../ids';
import { selectHistory } from './history';
import { applyMemoryUpdates, loadMemoryForPrompt, type MemoryApplyResult } from './memory';
import type { PhotoFs } from './progressPhotos';

export const MAX_ATTACHED_PHOTOS = 3;
export const MAX_USER_MESSAGE_CHARS = 2000;

export type CoachTurnDeps = {
  /** Builds the digest text for `todayISO`. Production: `loadCoachDigest`. */
  loadDigest: (db: Database, todayISO: string) => Promise<string>;
  /** The AI call. Production: `callCoach`. */
  call: (input: CoachCallInput) => Promise<CoachCallResult>;
  photoFs: PhotoFs;
  now?: () => number;
  newId?: () => string;
};

export type CoachTurnResult =
  | {
      ok: true;
      /** The saved assistant message id. */
      replyId: string;
      memory: MemoryApplyResult;
      /** Photos the user attached that could not be read (deleted, or file missing) and so were NOT sent. */
      skippedPhotos: number;
    }
  | {
      ok: false;
      /** Plain-language reason, safe to show. The user's message is saved either way. */
      reason: string;
    };

/** Photo ids from a message, capped. The cap is enforced here as well as in the UI. */
export function attachedPhotoIds(photoIds: string[]): string[] {
  return [...new Set(photoIds)].slice(0, MAX_ATTACHED_PHOTOS);
}

/** Saves the user's message and returns its id. Call `runCoachTurn` next. */
export async function saveUserMessage(
  db: Database,
  text: string,
  photoIds: string[],
  deps: Pick<CoachTurnDeps, 'now' | 'newId'> = {}
): Promise<string> {
  const id = (deps.newId ?? (() => generateId('cmsg')))();
  await coachRepo.addMessage(db, {
    id,
    role: 'user',
    text: text.trim().slice(0, MAX_USER_MESSAGE_CHARS),
    created_at: (deps.now ?? Date.now)(),
    photoIds: attachedPhotoIds(photoIds),
  });
  return id;
}

function isoOf(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/**
 * Answers the saved user message `userMessageId`. Safe to call again for the
 * same id after a failure (that is "Retry"). Never throws for an AI/network
 * failure — those come back as `{ ok: false, reason }`.
 */
export async function runCoachTurn(
  db: Database,
  userMessageId: string,
  todayISO: string,
  deps: CoachTurnDeps
): Promise<CoachTurnResult> {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? (() => generateId('cmsg'));

  const userMessage = await coachRepo.getMessage(db, userMessageId);
  if (!userMessage || userMessage.role !== 'user') return { ok: false, reason: 'That message is no longer there.' };

  // History = everything BEFORE this message (a retried turn must not see
  // its own question twice, nor anything the user said after it).
  const transcript = await coachRepo.listMessages(db);
  const index = transcript.findIndex((m) => m.id === userMessageId);
  const earlier = index === -1 ? transcript : transcript.slice(0, index);
  const history = selectHistory(earlier);

  const requestedIds = attachedPhotoIds(parsePhotoIds(userMessage.photo_ids));
  const photoRows = await photoRepo.getPhotosByIds(db, requestedIds);
  const photos: InlineMediaPart[] = [];
  const photoNotes: string[] = [];
  for (const row of photoRows) {
    try {
      const base64Data = await deps.photoFs.readBase64(row.file_path);
      photos.push({ mimeType: 'image/jpeg', base64Data });
      const note = row.note ? ` — user's note: ${row.note}` : '';
      photoNotes.push(`Photo ${photos.length}: taken ${isoOf(row.taken_at)}${note}`);
    } catch {
      // File gone from disk: send nothing for it rather than failing the turn.
    }
  }
  const skippedPhotos = requestedIds.length - photos.length;
  if (skippedPhotos > 0) {
    photoNotes.push(`(${skippedPhotos} attached ${skippedPhotos === 1 ? 'photo is' : 'photos are'} no longer available and could not be sent.)`);
  }

  const [digest, memory] = await Promise.all([deps.loadDigest(db, todayISO), loadMemoryForPrompt(db)]);
  const systemPrompt = buildCoachSystemPrompt({ todayISO, digest, memory, attachedPhotoCount: photos.length });

  let result: CoachCallResult;
  try {
    result = await deps.call({ systemPrompt, history, userText: userMessage.text, photoNotes, photos });
  } catch (e) {
    return { ok: false, reason: e instanceof Error && e.message ? e.message : 'Something went wrong talking to the AI service.' };
  }
  if (!result.ok) return { ok: false, reason: describeCoachError(result.error) };

  // The chat may have been cleared while we waited: don't leave a reply with
  // no question, or memory drawn from a conversation the person threw away.
  if (!(await coachRepo.getMessage(db, userMessageId))) return { ok: false, reason: 'That message is no longer there.' };

  const replyId = newId();
  await coachRepo.addMessage(db, { id: replyId, role: 'assistant', text: result.response.reply, created_at: now() });
  const memoryResult = await applyMemoryUpdates(db, result.response.memory_updates, now());
  return { ok: true, replyId, memory: memoryResult, skippedPhotos };
}

/** The user's latest message still waiting for an answer, if any — what "Retry" acts on. */
export async function findUnansweredMessage(db: Database): Promise<coachRepo.CoachMessageRow | null> {
  const messages = await coachRepo.listMessages(db);
  const last = messages[messages.length - 1];
  return last && last.role === 'user' ? last : null;
}

