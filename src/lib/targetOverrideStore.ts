// ═══════════════════════════════════════════════════════════════════════
// TARGET OVERRIDE STORE — the numbers the user set by hand.
//
// PRD §5 / §9.3 has targets computed from TDEE + profile and changed only
// at the weekly check-in, which is the right default: the whole point of
// the app is a target that tracks measured expenditure rather than one
// the user guessed. But that leaves nothing to reach for when the user
// simply knows better for a while — a cut where they want protein held at
// 200 g regardless of what the g/kg formula says, a week of eating to a
// number a coach gave them.
//
// So targets now have two layers:
//
//   1. The ACCEPTED SNAPSHOT (targetsStore.ts, `app_target_snapshot`) —
//      still written only by the weekly check-in, still the engine's own
//      recommendation.
//   2. This OVERRIDE — written only when the user edits their targets
//      directly, and live instead of the snapshot for as long as it
//      exists.
//
// Nothing here is a second engine. The override is a display/target
// layer: `computeTDEE` never reads it, `day_intake`/`weight_log` are
// untouched by it, and setting one changes no measurement — the weekly
// check-in keeps measuring and keeps recording, it just doesn't get to
// silently overwrite a number the user set deliberately (see
// WeeklyCheckInScreen, which says so plainly and offers the measured
// target back in one tap).
//
// Storage shape copies targetsStore.ts / checkInHistory.ts exactly: its
// own tiny singleton table via `CREATE TABLE IF NOT EXISTS`, created
// lazily on first use, so src/db/** (the PRD §3 schema and its migration
// runner) needs no change and this stays additive. Absence of the row is
// the meaningful state — it means "no override", which is why `clear`
// deletes rather than writing a sentinel.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';

const ENSURE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS app_target_override (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  target_kcal   REAL NOT NULL,
  protein_g     REAL NOT NULL,
  fat_g         REAL NOT NULL,
  carbs_g       REAL NOT NULL,
  updated_at    INTEGER NOT NULL
);
`;

export type TargetOverride = {
  targetKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  updatedAt: number;
};

type OverrideRow = {
  id: 1;
  target_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  updated_at: number;
};

let ensuredTable = false;

async function ensureTable(db: Database): Promise<void> {
  if (ensuredTable) return;
  await db.execAsync(ENSURE_TABLE_SQL);
  ensuredTable = true;
}

/** The user's hand-set targets, or `null` when they haven't set any (the normal state — the accepted snapshot is live). */
export async function getTargetOverride(db: Database): Promise<TargetOverride | null> {
  await ensureTable(db);
  const row = await db.getFirstAsync<OverrideRow>('SELECT * FROM app_target_override WHERE id = 1');
  if (!row) return null;
  return {
    targetKcal: row.target_kcal,
    proteinG: row.protein_g,
    fatG: row.fat_g,
    carbsG: row.carbs_g,
    updatedAt: row.updated_at,
  };
}

/**
 * Set (or replace) the override. Every field is required — the user is
 * editing one coherent set of targets, not patching individual numbers,
 * so a partial write would leave the live target an incoherent mix of
 * hand-set and previously-measured values.
 */
export async function setTargetOverride(
  db: Database,
  override: Omit<TargetOverride, 'updatedAt'>,
  updatedAt: number = Date.now()
): Promise<TargetOverride> {
  await ensureTable(db);
  await db.runAsync(
    `INSERT INTO app_target_override (id, target_kcal, protein_g, fat_g, carbs_g, updated_at)
     VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       target_kcal = excluded.target_kcal,
       protein_g = excluded.protein_g,
       fat_g = excluded.fat_g,
       carbs_g = excluded.carbs_g,
       updated_at = excluded.updated_at`,
    [override.targetKcal, override.proteinG, override.fatG, override.carbsG, updatedAt]
  );

  const saved = await getTargetOverride(db);
  if (!saved) throw new Error('setTargetOverride: failed to read back override');
  return saved;
}

/** Drop the override, handing the live target back to the accepted snapshot. Idempotent — clearing when there is nothing set is a no-op, not an error. */
export async function clearTargetOverride(db: Database): Promise<void> {
  await ensureTable(db);
  await db.runAsync('DELETE FROM app_target_override WHERE id = 1');
}

/** Test-only: forget the "table ensured" cache so tests against fresh in-memory DBs re-create it. */
export function resetTargetOverrideForTesting(): void {
  ensuredTable = false;
}