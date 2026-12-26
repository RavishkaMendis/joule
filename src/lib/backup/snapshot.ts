// ═══════════════════════════════════════════════════════════════════════
// BACKUP SNAPSHOT — the actual payload written to a backup file.
//
// src/db/export.ts's `exportFullJson` already covers the PRD §3 "core"
// tables (day_intake, weight_log, external_estimate, food_entry,
// saved_food, pot, supplement, user_profile). It deliberately does not
// know about the small additive `app_*` tables that live in src/lib
// (app_target_snapshot, app_household_prefs, app_checkin_history) — those
// were built after export.ts, in files that (per their own header
// comments) intentionally avoid touching src/db.
//
// A snapshot that omits those three tables would restore a user's food
// log and weight history but silently drop their *accepted TDEE targets*
// and onboarding household prefs — exactly the "loses weeks of
// convergence" failure this feature exists to prevent, just for targets
// instead of the engine. So this module wraps exportFullJson's result
// with the three app-level tables, reading them with a plain SELECT
// rather than duplicating their ENSURE_TABLE_SQL (each of those modules
// already guarantees its own table exists via its own ensureTable() call,
// invoked the moment anything reads/writes it — see getAcceptedTargets /
// getHouseholdPrefs / getLastCheckIn below).
//
// This file owns no I/O (no filesystem, no share sheet) — it only reads
// the DB and shapes JSON. autoBackup.ts and restore.ts are the ones that
// touch expo-file-system.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import { exportFullJson, type FullExport } from '../../db/export';
import { LATEST_SCHEMA_VERSION } from '../../db/migrations';
import { getAcceptedTargets } from '../targetsStore';
import { getTargetOverride } from '../targetOverrideStore';
import { getHouseholdPrefs } from '../onboardingActions';
import { getLastCheckIn } from '../checkInHistory';
import { getNotificationPrefs } from '../notifications/settingsStore';
import { UserError } from '../userError';

/** Raw row shapes for the three app-level tables, as stored in SQLite. */
export type AppTargetSnapshotRow = {
  id: 1;
  target_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  rail_reason_json: string | null;
  accepted_at: number;
  week_label: string | null;
};

/**
 * The user's hand-set targets (src/lib/targetOverrideStore.ts). Travels in
 * the backup for the same reason `app_target_snapshot` does: without it a
 * restore silently puts the app back on the measured target and the number
 * the user deliberately chose is gone with no trace. `null` means they had
 * no override — the normal state, not an error.
 */
export type AppTargetOverrideRow = {
  id: 1;
  target_kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
  updated_at: number;
};

export type AppHouseholdPrefsRow = {
  id: 1;
  who_cooks: string;
  meals_per_day: number | null;
};

export type AppCheckinHistoryRow = {
  id: 1;
  tdee: number;
  confidence_low: number;
  confidence_high: number;
  trend_kg_per_week: number;
  smoothed_weight_kg: number;
  data_quality: string;
  days_of_data: number;
  logged_days_in_window: number;
  goal_rate_kg_per_week: number;
  recorded_at: number;
};

/**
 * Weigh-in reminder preferences, minus the OS handle.
 *
 * `scheduled_identifier` is deliberately NOT part of the backup: it is a
 * device-local id returned by expo-notifications when the reminder was
 * scheduled on THIS install. Restoring it onto another device (or after a
 * reinstall) would leave a stale handle pointing at a notification that
 * doesn't exist, so cancelling or rescheduling would silently target
 * nothing. Only the user's actual intent — on/off and what time — travels;
 * the app re-schedules fresh against the local OS on restore.
 */
export type AppNotificationPrefsBackup = {
  enabled: boolean;
  hour: number;
  minute: number;
};

/**
 * Full backup payload: everything exportFullJson covers, plus the
 * app-level singleton tables. Each app_* field is `null` when the user
 * hasn't reached that point yet (e.g. a fresh install with a profile but
 * no accepted check-in) — never an empty-but-wrong placeholder row.
 */
export type BackupSnapshot = FullExport & {
  /** Bumped independently of schema_version if this wrapper's own shape changes. */
  backup_format_version: number;
  app_target_snapshot: AppTargetSnapshotRow | null;
  app_household_prefs: AppHouseholdPrefsRow | null;
  app_checkin_history: AppCheckinHistoryRow | null;
  /** Absent in snapshots taken before reminders existed — restore must tolerate undefined. */
  app_notification_prefs?: AppNotificationPrefsBackup | null;
  /** Absent in snapshots taken before hand-set targets existed — same tolerance as app_notification_prefs, and no format bump. */
  app_target_override?: AppTargetOverrideRow | null;
};

export const BACKUP_FORMAT_VERSION = 1;

/** Build a complete backup snapshot: every table this app owns, in one JSON-serializable object. */
export async function buildBackupSnapshot(db: Database): Promise<BackupSnapshot> {
  const [core, targets, override, household, checkin, notifications] = await Promise.all([
    exportFullJson(db, LATEST_SCHEMA_VERSION),
    getAcceptedTargets(db),
    getTargetOverride(db),
    getHouseholdPrefs(db),
    getLastCheckIn(db),
    getNotificationPrefs(db),
  ]);

  return {
    ...core,
    backup_format_version: BACKUP_FORMAT_VERSION,
    app_target_snapshot: targets
      ? {
          id: 1,
          target_kcal: targets.targetKcal,
          protein_g: targets.proteinG,
          fat_g: targets.fatG,
          carbs_g: targets.carbsG,
          rail_reason_json: targets.railReason ? JSON.stringify(targets.railReason) : null,
          accepted_at: targets.acceptedAt,
          week_label: targets.weekLabel,
        }
      : null,
    // The hand-set layer, if the user has one. Note this is stored
    // ALONGSIDE app_target_snapshot rather than instead of it: the
    // snapshot is what the weekly check-in measured and must keep
    // travelling, because restoring only the override would leave the
    // check-in with nothing to compare against or offer back.
    app_target_override: override
      ? {
          id: 1,
          target_kcal: override.targetKcal,
          protein_g: override.proteinG,
          fat_g: override.fatG,
          carbs_g: override.carbsG,
          updated_at: override.updatedAt,
        }
      : null,
    app_household_prefs: household
      ? { id: 1, who_cooks: household.whoCooks, meals_per_day: household.mealsPerDay }
      : null,
    // Intent only — never the OS-local scheduled_identifier. See the
    // AppNotificationPrefsBackup docstring.
    app_notification_prefs: {
      enabled: notifications.enabled,
      hour: notifications.hour,
      minute: notifications.minute,
    },
    app_checkin_history: checkin
      ? {
          id: 1,
          tdee: checkin.tdee.tdee,
          confidence_low: checkin.tdee.confidenceLow,
          confidence_high: checkin.tdee.confidenceHigh,
          trend_kg_per_week: checkin.tdee.trendKgPerWeek,
          smoothed_weight_kg: checkin.tdee.smoothedWeightKg,
          data_quality: checkin.tdee.dataQuality,
          days_of_data: checkin.tdee.daysOfData,
          logged_days_in_window: checkin.tdee.loggedDaysInWindow,
          goal_rate_kg_per_week: checkin.goalRateKgPerWeek,
          recorded_at: checkin.recordedAt,
        }
      : null,
  };
}

/** Serialize a snapshot to pretty-printed JSON text (the on-disk file format). */
export function serializeSnapshot(snapshot: BackupSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

/** Made by a newer Joule. Restoring it would silently lose whatever that version added. */
export class NewerBackupError extends UserError {
  constructor() {
    super('This backup was made by a newer version of Joule. Update Joule first, then restore it.');
    this.name = 'NewerBackupError';
  }
}

export function assertSnapshotSupported(snapshot: { schema_version?: unknown; backup_format_version?: unknown }): void {
  const { schema_version: schema, backup_format_version: format } = snapshot;
  if (
    (typeof schema === 'number' && schema > LATEST_SCHEMA_VERSION) ||
    (typeof format === 'number' && format > BACKUP_FORMAT_VERSION)
  ) {
    throw new NewerBackupError();
  }
}

/** A backup is one JSON file; past this it is certainly the wrong file, and reading it could run out of memory. */
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

export function assertFileSize(bytes: number | null | undefined): void {
  if (typeof bytes === 'number' && bytes > MAX_IMPORT_BYTES) {
    throw new UserError('That file is too big to be from Joule (over 100 MB). Choose a different file.');
  }
}

/**
 * Parse and minimally validate backup file text. Throws a readable error if
 * the file isn't a Joule backup at all (e.g. the user picked the wrong file).
 *
 * Also accepts the file older builds shared from "Share a backup file": a bare
 * table dump with no `backup_format_version` and no `app_*` tables. People
 * have those, so they restore what they hold.
 */
export function parseSnapshot(text: string): BackupSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new UserError('This isn’t a Joule backup file, or it is damaged. Choose a different file.');
  }

  const obj = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const current = typeof obj.backup_format_version === 'number';
  const olderShare = obj.backup_format_version === undefined && typeof obj.schema_version === 'number';
  const hasCoreTables = ['day_intake', 'weight_log', 'food_entry', 'saved_food', 'pot', 'supplement', 'user_profile'].every(
    (table) => Array.isArray(obj[table])
  );
  if (!(current || olderShare) || !hasCoreTables) {
    throw new UserError('This isn’t a Joule backup file. Choose a different file.');
  }
  assertSnapshotSupported(obj);

  return parsed as BackupSnapshot;
}

/** Whether there is anything a person would miss. An empty app must not push out good backups. */
export function snapshotHasUserData(s: BackupSnapshot): boolean {
  return [s.food_entry, s.weight_log, s.workout_session, s.saved_food, s.coach_message, s.supplement_log].some(
    (rows) => (rows?.length ?? 0) > 0
  );
}
