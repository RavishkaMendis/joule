// ═══════════════════════════════════════════════════════════════════════
// REMINDER ACTIONS — orchestrates settingsStore.ts (persistence) +
// scheduler.ts (native calls) behind one small API that SettingsScreen.tsx
// and weightEntryActions.ts call into. Neither of those two files talks to
// `expo-notifications` or `app_notification_prefs` directly.
//
// ─── "Already weighed today" ────────────────────────────────────────────
// A repeating trigger can't skip one occurrence, so when today's weight is in
// before the reminder time, today is left out by scheduling the other six days
// weekly plus one a week from today (scheduler.scheduleReminderSkippingToday).
// `onWeighInLogged` / `syncWeighInReminder` swap back to the plain daily
// trigger on the next app open. The reminder never depends on the app being
// opened to keep firing.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import { todayLocalISO, toLocalISO } from '../localDate';
import { nextOccurrence } from './weighInReminder';
import * as scheduler from './scheduler';
import type { PermissionState } from './scheduler';
import { getNotificationPrefs, saveNotificationPrefs, type NotificationPrefs } from './settingsStore';

export type ReminderState = NotificationPrefs & {
  /** Live OS permission state — read fresh every time, never cached, so Settings never shows a toggle that looks on while permission is actually denied. */
  permission: PermissionState;
};

/** Full current state for Settings to render: stored prefs + the live OS permission. */
export async function getReminderState(db: Database): Promise<ReminderState> {
  const prefs = await getNotificationPrefs(db);
  const permission = await scheduler.getPermissionState();
  return { ...prefs, permission };
}

export type EnableResult = { permission: PermissionState };

// Every change to the schedule goes through one queue: two at once (app open
// and a weigh-in) would each cancel before the other scheduled, leaving copies.
let queue: Promise<unknown> = Promise.resolve();

function queued<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work);
  queue = run.catch(() => {});
  return run;
}

/** Schedules for the given (enabled, permitted) prefs and stores the new handle. */
async function arm(db: Database, prefs: NotificationPrefs, now: Date = new Date()): Promise<void> {
  const weighed = await db.getFirstAsync<{ date: string }>('SELECT date FROM weight_log WHERE date = ?', [toLocalISO(now)]);
  const stillToComeToday = nextOccurrence(now, prefs.hour, prefs.minute).getDate() === now.getDate();
  const identifier =
    weighed && stillToComeToday
      ? await scheduler.scheduleReminderSkippingToday(prefs.hour, prefs.minute, now, prefs.scheduledIdentifier)
      : await scheduler.scheduleDailyReminder(prefs.hour, prefs.minute, prefs.scheduledIdentifier);
  await saveNotificationPrefs(db, { ...prefs, enabled: true, scheduledIdentifier: identifier });
}

/**
 * Turns the reminder on: requests permission (this is the ONLY place that
 * may prompt — called only from the Settings toggle, i.e. direct user
 * action, never at startup), and schedules the daily trigger if granted.
 * If denied, prefs are saved with `enabled: false` — a toggle that looked
 * "on" while permission was denied would be a lie (CLAUDE.md).
 */
export async function enableReminder(db: Database, hour: number, minute: number): Promise<EnableResult> {
  const permission = await scheduler.requestPermission();
  await queued(async () => {
    const prefs = await getNotificationPrefs(db);
    if (permission !== 'granted') await saveNotificationPrefs(db, { ...prefs, enabled: false, hour, minute });
    else await arm(db, { ...prefs, hour, minute });
  });
  return { permission };
}

/** Turns the reminder off: cancels the scheduled notification and persists `enabled: false`. */
export async function disableReminder(db: Database): Promise<void> {
  await queued(async () => {
    const prefs = await getNotificationPrefs(db);
    await scheduler.cancelReminder(prefs.scheduledIdentifier);
    await saveNotificationPrefs(db, { ...prefs, enabled: false, scheduledIdentifier: null });
  });
}

/** Changes the reminder time. Reschedules immediately if currently enabled; otherwise just remembers the new time for next time it's turned on. */
export async function updateReminderTime(db: Database, hour: number, minute: number): Promise<void> {
  await queued(async () => {
    const prefs = await getNotificationPrefs(db);
    if (!prefs.enabled) await saveNotificationPrefs(db, { ...prefs, hour, minute });
    else await arm(db, { ...prefs, hour, minute });
  });
}

/**
 * Brings the schedule in line with the stored setting and today's weigh-in.
 * Safe to call any time: never prompts, does nothing when off or not permitted.
 * Call on app open, and after anything that changes weights or restores data.
 */
export async function syncWeighInReminder(db: Database, now: Date = new Date()): Promise<void> {
  await queued(async () => {
    const prefs = await getNotificationPrefs(db);
    if (!prefs.enabled) return;
    if ((await scheduler.getPermissionState()) !== 'granted') return;
    await arm(db, prefs, now);
  });
}

/**
 * Call after a weight is saved or removed. Never throws: a scheduling problem
 * must not make a saved weight look unsaved.
 */
export async function onWeighInLogged(db: Database): Promise<void> {
  try {
    await syncWeighInReminder(db);
  } catch (e) {
    console.warn('[reminder] could not reschedule', e);
  }
}

/** The weight-save hook: past-day edits leave today's reminder alone. */
export async function reconcileAfterWeightLogged(db: Database, date: string): Promise<void> {
  if (date !== todayLocalISO()) return;
  await onWeighInLogged(db);
}
