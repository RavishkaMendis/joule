// ═══════════════════════════════════════════════════════════════════════
// aiConsent — one yes/no, asked once, before ANYTHING is sent to an AI service.
//
// Covers meal, label and pot photos as well as the coach (which used to have
// its own notice while photos had none). Screens use the `useAiConsent` hook
// (components/AiConsent.tsx); the AI client itself also checks
// `hasAiConsent`, so a path that forgets to ask fails closed, not open.
// Withdrawn from Settings → Privacy & safety.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';

/** Bump when WHAT is sent or WHO receives it changes, and everyone is asked again. */
export const AI_CONSENT_VERSION = 1;

const ENSURE_SQL = `
CREATE TABLE IF NOT EXISTS app_ai_consent (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  version     INTEGER NOT NULL,
  granted_at  INTEGER NOT NULL
);
`;

export async function hasAiConsent(db: Database): Promise<boolean> {
  await db.execAsync(ENSURE_SQL);
  const row = await db.getFirstAsync<{ version: number }>('SELECT version FROM app_ai_consent WHERE id = 1');
  return row !== null && row !== undefined && row.version >= AI_CONSENT_VERSION;
}

export async function grantAiConsent(db: Database, at: number = Date.now()): Promise<void> {
  await db.execAsync(ENSURE_SQL);
  await db.runAsync(
    `INSERT INTO app_ai_consent (id, version, granted_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET version = excluded.version, granted_at = excluded.granted_at`,
    [AI_CONSENT_VERSION, at]
  );
}

export async function withdrawAiConsent(db: Database): Promise<void> {
  await db.execAsync(ENSURE_SQL);
  await db.runAsync('DELETE FROM app_ai_consent WHERE id = 1');
}

/** The words, shared by the sheet and Settings → Privacy & safety so they can never disagree. */
export const AI_CONSENT_COPY = {
  title: 'Before Joule uses AI',
  intro: 'Photo estimates and the coach are answered by an outside AI service: OpenRouter, which passes requests to OpenAI.',
  sent: [
    'Photos you take or attach for an estimate, and any note you add',
    'For the coach: your messages, what it remembers about you, and a summary of your food, weight, training, age, sex, height and goal',
  ],
  notSent: 'Your name, email and progress photos are never sent, unless you attach a photo or type them yourself.',
  tip: 'Keep faces and documents out of food photos.',
  accept: 'Allow',
  decline: 'Not now',
} as const;
