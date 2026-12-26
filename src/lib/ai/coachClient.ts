// ═══════════════════════════════════════════════════════════════════════
// coachClient — the coach's one AI call.
//
// Everything transport-shaped is reused, not rebuilt: the request goes
// through `callOpenRouterStructuredTyped` (proxy-only transport, strict
// JSON-schema output, ONE parse retry with a sterner reminder, then an
// honest `{ ok: false }`) with the model that is already on the proxy's
// allowlist for meal photos. Adding a model here would 400 at the deployed
// proxy ("Model not permitted") — see OPENROUTER_MODELS' drift note.
//
// The shared client sends ONE user message, so the system prompt, the
// recent conversation and the new message are folded into a single prompt
// string (`buildCoachPrompt`). That is a deliberate trade: it needs no
// change to openRouterClient.ts, and the history is capped anyway
// (src/lib/coach/history.ts), so a flat transcript is enough.
//
// This module never touches the database and never writes anything — the
// caller decides what to do with the reply and the memory updates.
// ═══════════════════════════════════════════════════════════════════════

import type { CoachResponse } from './coachPrompt';
import {
  callOpenRouterStructuredTyped,
  OPENROUTER_MODELS,
  TIMEOUT_MESSAGE,
  type CallError,
  type InlineMediaPart,
  type StructuredContract,
} from './openRouterClient';
import type { JsonSchemaNode } from './schemaConverter';

/** Same allowlisted vision model as meal photos — the coach may be sent progress photos. */
export const COACH_MODEL = OPENROUTER_MODELS.mealPhoto;

/**
 * Wire shape. The strict structured-output dialect cannot express a union
 * of `{op:'add',text}` and `{op:'remove',id}`, so each update carries both
 * keys and the unused one is null (`schemaConverter` turns an optional
 * property into a nullable one). `normalizeCoachResponse` folds it back
 * into the `CoachResponse` union the rest of the app uses.
 */
export type CoachWireResponse = {
  reply: string;
  memory_updates?: Array<{ op: string; text?: string | null; id?: string | null }> | null;
};

export const COACH_RESPONSE_SCHEMA: JsonSchemaNode = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    memory_updates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          op: { type: 'string', enum: ['add', 'remove'] },
          text: { type: 'string' },
          id: { type: 'string' },
        },
        required: ['op'],
      },
    },
  },
  required: ['reply', 'memory_updates'],
};

export function isCoachWireResponse(value: unknown): value is CoachWireResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  // An empty reply is a failed response, not a quiet one — it must trigger
  // the retry rather than render as a blank bubble.
  if (typeof v.reply !== 'string' || v.reply.trim().length === 0) return false;
  const updates = v.memory_updates;
  if (updates === undefined || updates === null) return true;
  if (!Array.isArray(updates)) return false;
  return updates.every((u) => {
    if (typeof u !== 'object' || u === null) return false;
    const op = (u as Record<string, unknown>).op;
    return op === 'add' || op === 'remove';
  });
}

export const COACH_CONTRACT: StructuredContract<CoachWireResponse> = {
  name: 'joule_coach_response',
  schema: COACH_RESPONSE_SCHEMA,
  isResponse: isCoachWireResponse,
};

/** Wire → `CoachResponse`. Updates missing the field their op needs are dropped, never guessed at. */
export function normalizeCoachResponse(wire: CoachWireResponse): CoachResponse {
  const memory_updates: CoachResponse['memory_updates'] = [];
  for (const u of wire.memory_updates ?? []) {
    if (u.op === 'add' && typeof u.text === 'string' && u.text.trim().length > 0) {
      memory_updates.push({ op: 'add', text: u.text });
    } else if (u.op === 'remove' && typeof u.id === 'string' && u.id.trim().length > 0) {
      memory_updates.push({ op: 'remove', id: u.id.trim() });
    }
  }
  return { reply: wire.reply.trim(), memory_updates };
}

export type CoachHistoryTurn = {
  role: 'user' | 'assistant';
  text: string;
  /** Photos that were attached to this turn. The model cannot see them any more. */
  photoCount: number;
};

export type CoachCallInput = {
  /** Output of `buildCoachSystemPrompt`. */
  systemPrompt: string;
  /** Earlier turns, oldest first, already truncated (src/lib/coach/history.ts). */
  history: CoachHistoryTurn[];
  /** The new message. */
  userText: string;
  /** One line per attached photo, in attach order, e.g. "Photo 1: taken 2026-09-01". */
  photoNotes: string[];
  photos: InlineMediaPart[];
};

function turnLabel(role: CoachHistoryTurn['role']): string {
  return role === 'user' ? 'User' : 'Coach';
}

export function buildCoachPrompt(input: CoachCallInput): string {
  const conversation =
    input.history.length === 0
      ? '(no earlier messages)'
      : input.history
          .map((t) => {
            const photos =
              t.photoCount > 0 ? ` [attached ${t.photoCount} photo${t.photoCount === 1 ? '' : 's'}; not visible now]` : '';
            return `${turnLabel(t.role)}${photos}: ${t.text}`;
          })
          .join('\n\n');

  const photoBlock = input.photoNotes.length > 0 ? `\n\nAttached photos, in the order they appear after this text:\n${input.photoNotes.join('\n')}` : '';

  return `${input.systemPrompt}

# Conversation so far
${conversation}

# The user's new message
${input.userText}${photoBlock}`;
}

export type CoachCallResult =
  | { ok: true; response: CoachResponse; retried: boolean }
  | { ok: false; error: CallError };

export async function callCoach(input: CoachCallInput, fetchImpl: typeof fetch = fetch): Promise<CoachCallResult> {
  const result = await callOpenRouterStructuredTyped(
    COACH_CONTRACT,
    COACH_MODEL,
    buildCoachPrompt(input),
    input.photos.length > 0 ? input.photos : undefined,
    fetchImpl
  );
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, response: normalizeCoachResponse(result.response), retried: result.retried };
}

/** Plain-language reason for a failed call. The caller adds "your message is saved — Retry". */
export function describeCoachError(error: CallError): string {
  switch (error.kind) {
    case 'missing_key':
      return "The coach isn't available in this version of Joule.";
    case 'unauthorized':
    case 'model_not_permitted':
      return 'The coach is turned off for this version of Joule. Update the app.';
    case 'consent_required':
      return 'Allow AI features to use the coach.';
    case 'network_error':
      if (error.message === TIMEOUT_MESSAGE) return "The coach didn't answer in time.";
      return "Couldn't reach the coach. Check your connection.";
    case 'http_error':
      if (error.status === 429) return 'The coach is busy right now. Try again in a few minutes.';
      if (error.status === 413) return 'That was too much to send. Attach fewer photos.';
      return 'The coach had a problem answering.';
    case 'truncated':
      return "The coach's answer was too long to finish. Ask for something shorter.";
    case 'parse_failed_twice':
      return "The coach's reply didn't come through properly.";
  }
}
