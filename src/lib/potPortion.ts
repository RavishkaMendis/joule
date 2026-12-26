// Logging a pot by portion: how much of the batch, in the words the person used.

import { normaliseNumberText } from './numericInput';
import type { Database } from '../db/database';

export type PotLogMode = 'portion' | 'weigh';

export const PORTION_PRESETS = [
  { label: '¼', fraction: 0.25 },
  { label: '⅓', fraction: 1 / 3 },
  { label: '½', fraction: 0.5 },
] as const;

export const SERVING_STEP = 0.5;
export const PERCENT_STEP = 0.05;
export const MAX_SERVINGS = 100;

const clean = (n: number): number => Math.round(n * 100) / 100;

/** "1 serving", "2.5 servings", "35% of the pot". */
export function describePortion(fraction: number, servings: number | null | undefined): string {
  if (servings) {
    const count = clean(fraction * servings);
    return `${count} ${count === 1 ? 'serving' : 'servings'}`;
  }
  return `${Math.round(fraction * 100)}% of the pot`;
}

/** One press of − or +. Counts in servings when the pot has them, else in 5% of the pot. */
export function stepPortion(fraction: number | null, direction: 1 | -1, servings: number | null | undefined): number {
  const step = servings ? SERVING_STEP / servings : PERCENT_STEP;
  const current = fraction ?? 0;
  // Snap to the step grid, so ⅓ then + lands on a round number.
  const units = current / step;
  const next = direction === 1 ? Math.floor(units + 1e-6) + 1 : Math.ceil(units - 1e-6) - 1;
  return Math.min(1, Math.max(Math.min(step, 1), next * step));
}

/** Blank means "not said". Otherwise a number of servings from above 0 to 100, or null if it isn't one. */
export function parseServings(text: string): { ok: true; servings: number | null } | { ok: false } {
  if (text.trim() === '') return { ok: true, servings: null };
  const n = Number(normaliseNumberText(text));
  return Number.isFinite(n) && n > 0 && n <= MAX_SERVINGS ? { ok: true, servings: n } : { ok: false };
}

// The last way a pot was logged. A small preference of its own, like app_pot_nudge.
const ENSURE_SQL = 'CREATE TABLE IF NOT EXISTS app_pot_log_mode (id INTEGER PRIMARY KEY CHECK (id = 1), mode TEXT NOT NULL);';

export async function getPotLogMode(db: Database): Promise<PotLogMode> {
  await db.execAsync(ENSURE_SQL);
  const row = await db.getFirstAsync<{ mode: string }>('SELECT mode FROM app_pot_log_mode WHERE id = 1');
  return row?.mode === 'weigh' ? 'weigh' : 'portion';
}

export async function setPotLogMode(db: Database, mode: PotLogMode): Promise<void> {
  await db.execAsync(ENSURE_SQL);
  await db.runAsync('INSERT INTO app_pot_log_mode (id, mode) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET mode = excluded.mode', [mode]);
}
