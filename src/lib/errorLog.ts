// A small local record of what went wrong, so "Report a problem" has something
// to say. Error messages only: no food, weight, chat or other personal data.
// Nothing here is ever sent on its own.

import type { Database } from '../db/database';
import { getDatabase } from './db';

export const MAX_ERRORS = 50;
const MAX_MESSAGE_CHARS = 300;

export type ErrorEntry = { at: number; source: string; message: string };

const ENSURE_SQL = `
CREATE TABLE IF NOT EXISTS app_error_log (
  id       INTEGER PRIMARY KEY,
  at       INTEGER NOT NULL,
  source   TEXT NOT NULL,
  message  TEXT NOT NULL
);
`;

/** Kept in memory too, so errors are still reportable when the database is what broke. */
let recent: ErrorEntry[] = [];

/**
 * Error text can quote the input that caused it (a JSON parse error, a file
 * path with a folder name). Quoted text, URIs and addresses are blanked.
 */
export function scrubMessage(value: unknown): string {
  const raw = value instanceof Error ? `${value.name}: ${value.message}` : String(value);
  return raw
    .replace(/\b(file|content|https?):\/\/\S+/gi, '$1://…')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '…')
    .replace(/"[^"]*"|“[^”]*”|`[^`]*`|(?<![A-Za-z])'[^']*'/g, '"…"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
}

export async function writeError(db: Database, entry: ErrorEntry): Promise<void> {
  await db.execAsync(ENSURE_SQL);
  await db.runAsync('INSERT INTO app_error_log (at, source, message) VALUES (?, ?, ?)', [
    entry.at,
    entry.source,
    entry.message,
  ]);
  await db.runAsync('DELETE FROM app_error_log WHERE id NOT IN (SELECT id FROM app_error_log ORDER BY id DESC LIMIT ?)', [
    MAX_ERRORS,
  ]);
}

/** Never throws: an error logger that can fail is one more error. */
export function recordError(source: string, error: unknown): void {
  try {
    const entry = { at: Date.now(), source, message: scrubMessage(error) };
    recent = [...recent, entry].slice(-MAX_ERRORS);
    void getDatabase()
      .then((db) => writeError(db, entry))
      .catch(() => {});
  } catch {
    // Nothing useful left to do.
  }
}

/** Newest first. */
export async function readErrors(db: Database, limit = 20): Promise<ErrorEntry[]> {
  await db.execAsync(ENSURE_SQL);
  return db.getAllAsync<ErrorEntry>('SELECT at, source, message FROM app_error_log ORDER BY id DESC LIMIT ?', [limit]);
}

export function forgetRecentErrors(): void {
  recent = [];
}

export function recentErrorsInMemory(): ErrorEntry[] {
  return [...recent].reverse();
}

type GlobalErrorUtils = {
  getGlobalHandler: () => (error: unknown, isFatal?: boolean) => void;
  setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => void;
};

type HermesLike = {
  hasPromise?: () => boolean;
  enablePromiseRejectionTracker?: (options: { allRejections: boolean; onUnhandled: (id: number, error: unknown) => void }) => void;
};

let installed = false;

/** Call once, before the app renders. */
export function installGlobalErrorHandlers(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as { ErrorUtils?: GlobalErrorUtils; HermesInternal?: HermesLike };

  const utils = g.ErrorUtils;
  if (utils) {
    const previous = utils.getGlobalHandler();
    utils.setGlobalHandler((error, isFatal) => {
      recordError(isFatal ? 'crash' : 'error', error);
      previous(error, isFatal);
    });
  }

  // In development React Native has its own tracker (it drives the warnings),
  // and there is only one slot, so this is for release builds.
  if (typeof __DEV__ !== 'undefined' && !__DEV__ && g.HermesInternal?.hasPromise?.()) {
    g.HermesInternal.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, error) => recordError('promise', error),
    });
  }
}
