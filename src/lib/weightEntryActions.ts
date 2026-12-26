// ═══════════════════════════════════════════════════════════════════════
// WEIGHT ENTRY ACTIONS — PRD §9.6.
//
// One number, plus an optional one-tap confounder chip. Confounders are
// framed as making the reading *more* useful, not a confession (PRD §9.6,
// CLAUDE.md) — see the labels in src/components/ConfounderChips.tsx.
//
// Also the one hook point for the morning weigh-in reminder's "already
// weighed today, skip it" behaviour (CLAUDE.md, morning-reminder task):
// every successful save reconciles the reminder schedule, but
// reconcileAfterWeightLogged itself is a no-op unless `date` is today —
// backfilling or editing a past day's weight must never touch today's
// reminder state. See src/lib/notifications/reminderActions.ts for why
// this is implemented as "cancel + reschedule the daily trigger" rather
// than a fragile one-shot.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../db/database';
import type { Confounder } from '../engine/types';
import * as weightRepo from '../db/repositories/weightRepo';
import { reconcileAfterWeightLogged, syncWeighInReminder } from './notifications/reminderActions';
import type { WeightLogRow } from '../db/types';
import { addLocalDaysISO } from './dateNav';
import { notifyLogChanged } from './foodEntryActions';
import { runAction } from './runAction';
import { showToast } from './toast';

export async function logWeight(
  db: Database,
  date: string,
  weightKg: number,
  confounder: Confounder | null = null,
  source: string = 'manual'
): Promise<void> {
  await weightRepo.upsertWeight(db, { date, weight_kg: weightKg, confounder, source });
  await reconcileAfterWeightLogged(db, date);
}

/** Change from a nearby weigh-in that is worth one "is that right?" (a typo like 72 for 82). */
export const BIG_JUMP_KG = 5;

/**
 * The closest other weigh-in within a week of `date` that differs from
 * `weightKg` by more than `BIG_JUMP_KG`, or null. Null when there is nothing
 * nearby to compare with.
 */
export async function surprisingJumpFrom(db: Database, date: string, weightKg: number): Promise<WeightLogRow | null> {
  const nearby = (await weightRepo.getRange(db, addLocalDaysISO(date, -7), addLocalDaysISO(date, 7))).filter(
    (r) => r.date !== date
  );
  // The latest one before this day; failing that, the first one after it.
  const reference = nearby.filter((r) => r.date < date).pop() ?? nearby[0];
  return reference && Math.abs(reference.weight_kg - weightKg) > BIG_JUMP_KG ? reference : null;
}

/** Deletes a weigh-in and offers "Undo", which puts the same row back. */
export async function deleteWeighIn(db: Database, row: WeightLogRow): Promise<void> {
  await weightRepo.deleteWeight(db, row.date);
  // Today's reminder is due again if today's reading just went.
  await syncWeighInReminder(db).catch((e) => console.warn('[weight] reminder sync failed', e));
  notifyLogChanged();
  showToast('Weigh-in deleted', {
    actionLabel: 'Undo',
    onAction: async () => {
      await runAction('bring that back', async () => {
        // Weighed again since deleting: the newer reading stays.
        if (await weightRepo.getByDate(db, row.date)) {
          showToast('You’ve weighed in again for that day, so the new reading was kept.');
          return;
        }
        await logWeight(db, row.date, row.weight_kg, row.confounder, row.source);
        notifyLogChanged();
      });
    },
  });
}

/**
 * Display text + accessibility label for the permanent weight control on
 * Today (StatusBlock) — one number, formatted consistently with the rest
 * of the app's `numeric` figures, or a neutral (never guilt-toned)
 * invitation when nothing is logged yet for the day being shown. Kept as
 * a pure function, same reasoning as `computeMacroProgress`: the "what to
 * show" decision is trivial to get subtly wrong (e.g. reading a missing
 * weight as "0 kg") and cheap to unit test in isolation from any
 * rendering.
 */
export function formatWeightRow(weightKg: number | null): { value: string; a11yLabel: string } {
  if (weightKg === null) {
    return { value: 'Not logged', a11yLabel: 'Weight not logged. Tap to log.' };
  }
  const value = `${weightKg} kg`;
  return { value, a11yLabel: `Weight ${value}. Tap to update.` };
}
