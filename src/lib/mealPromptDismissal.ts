// ═══════════════════════════════════════════════════════════════════════
// MEAL PROMPT DISMISSAL — "not today" for the repeat-yesterday card.
//
// One tiny singleton row holding the local date the prompt was dismissed
// on. Dismissal is for that calendar day only: tomorrow the card is
// eligible again, with no record of having been dismissed. It is a
// preference about a suggestion, not a statement about the user's logging —
// it never touches intake and the engine cannot see it.
//
// Same lazy `CREATE TABLE IF NOT EXISTS` shape as targetOverrideStore.ts.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';

const ENSURE_SQL = `
CREATE TABLE IF NOT EXISTS app_meal_prompt_dismissal (
  id    INTEGER PRIMARY KEY CHECK (id = 1),
  date  TEXT NOT NULL
);
`;

let ensured = false;
async function ensure(db: Database): Promise<void> {
  if (ensured) return;
  await db.execAsync(ENSURE_SQL);
  ensured = true;
}

export async function dismissMealPromptForDay(db: Database, date: string): Promise<void> {
  await ensure(db);
  await db.runAsync(
    'INSERT INTO app_meal_prompt_dismissal (id, date) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET date = excluded.date',
    [date]
  );
}

export async function isMealPromptDismissed(db: Database, date: string): Promise<boolean> {
  await ensure(db);
  const row = await db.getFirstAsync<{ date: string }>('SELECT date FROM app_meal_prompt_dismissal WHERE id = 1');
  return row?.date === date;
}

export function resetMealPromptDismissalForTesting(): void {
  ensured = false;
}
