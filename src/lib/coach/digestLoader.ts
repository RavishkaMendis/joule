// ═══════════════════════════════════════════════════════════════════════
// coach/digestLoader — the thin, READ-ONLY database wrapper around
// `buildCoachDigest`.
//
// It reads exactly what the app's own screens already read, through the
// same paths: `useEngine`'s inputs (`computeTDEE` over
// `filterIntakeForEngine`, so the coach quotes the number Today shows),
// `getEffectiveTargets` (so a manual override is reported as manual), the
// intake/weight/profile repos, and the training tables. It writes nothing
// and calls no target, entry, weight or workout writer — the coach has no
// way to change any of them from here (coachReadOnly.test.ts enforces it).
//
// Micronutrients come from `food_nutrient` (schema v10). A missing row is
// UNKNOWN, never zero, so only entries that had data contribute and the
// digest reports coverage next to every figure.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../../db/database';
import * as intakeRepo from '../../db/repositories/intakeRepo';
import * as weightRepo from '../../db/repositories/weightRepo';
import * as profileRepo from '../../db/repositories/profileRepo';
import * as photoRepo from '../../db/repositories/progressPhotoRepo';
import { computeTDEE } from '../../engine/tdee';
import { addDaysISO } from '../../engine/date';
import type { TDEEResult } from '../../engine/types';
import {
  ENGINE_HISTORY_WINDOW_DAYS,
  filterIntakeForEngine,
  storedDetailsProblem,
  toDayIntake,
  toUserProfile,
  toWeightLog,
} from '../engineInput';
import { getAcceptedTargets, getEffectiveTargets, type StoredTargets } from '../targetsStore';
import { toLocalISO } from '../localDate';
import { isNutrientId, type NutrientId } from '../nutrients';
import {
  buildCoachDigest,
  type CoachDigestInput,
  type DigestMicros,
  MICROS_WINDOW_DAYS,
  type DigestSet,
  type DigestTargets,
} from './digest';

/** How far back training is read: PRs and stalls need history older than the 28-day window to compare against. */
export const TRAINING_HISTORY_DAYS = 180;

type SetQueryRow = {
  id: string;
  session_id: string;
  exercise_id: string;
  weight_kg: number;
  reps: number;
  rpe: number | null;
  is_warmup: number;
  set_type: string | null;
  date: string;
  started_at: number;
  name: string;
  category: DigestSet['category'];
  exercise_type: string;
};

type SegmentQueryRow = { workout_set_id: string; weight_kg: number; reps: number };

export async function loadTrainingSets(db: Database, todayISO: string): Promise<DigestSet[]> {
  const since = addDaysISO(todayISO, -TRAINING_HISTORY_DAYS);
  const [rows, segments] = await Promise.all([
    db.getAllAsync<SetQueryRow>(
      `SELECT ws.id, ws.session_id, ws.exercise_id, ws.weight_kg, ws.reps, ws.rpe, ws.is_warmup, ws.set_type,
              s.date AS date, s.started_at AS started_at, e.name AS name, e.category AS category, e.exercise_type AS exercise_type
       FROM workout_set ws
       JOIN workout_session s ON s.id = ws.session_id
       JOIN exercise e ON e.id = ws.exercise_id
       WHERE s.date >= ? AND s.date <= ?
       ORDER BY s.date ASC, ws.logged_at ASC`,
      [since, todayISO]
    ),
    db.getAllAsync<SegmentQueryRow>(
      `SELECT seg.workout_set_id AS workout_set_id, seg.weight_kg AS weight_kg, seg.reps AS reps
       FROM workout_set_segment seg
       JOIN workout_set ws ON ws.id = seg.workout_set_id
       JOIN workout_session s ON s.id = ws.session_id
       WHERE s.date >= ? AND s.date <= ?`,
      [since, todayISO]
    ),
  ]);

  const segmentsBySet = new Map<string, { weightKg: number; reps: number }[]>();
  for (const seg of segments) {
    const list = segmentsBySet.get(seg.workout_set_id) ?? [];
    list.push({ weightKg: seg.weight_kg, reps: seg.reps });
    segmentsBySet.set(seg.workout_set_id, list);
  }

  return rows.map((r) => ({
    sessionId: r.session_id,
    date: r.date,
    sessionStartedAt: r.started_at,
    exerciseId: r.exercise_id,
    exerciseName: r.name,
    category: r.category,
    exerciseType: r.exercise_type,
    weightKg: r.weight_kg,
    reps: r.reps,
    isWarmup: r.is_warmup !== 0,
    setType: r.set_type,
    rpe: r.rpe,
    segments: segmentsBySet.get(r.id) ?? [],
  }));
}

type MicroQueryRow = {
  date: string;
  entry_id: string;
  grams: number;
  nutrient_id: string | null;
  amount_per_100g: number | null;
};

/**
 * Folds per-entry micronutrient rows into per-day totals. Only entries that
 * HAD a value for a nutrient contribute to it (an entry with no row for a
 * nutrient is unknown, never zero), and `entriesWithData` / `entriesTotal`
 * give the coverage the digest must report alongside every figure.
 */
export function aggregateMicroRows(rows: MicroQueryRow[]): DigestMicros {
  const days = new Map<string, { amounts: Partial<Record<NutrientId, number>>; withData: Set<string>; all: Set<string> }>();
  for (const r of rows) {
    const day = days.get(r.date) ?? { amounts: {}, withData: new Set<string>(), all: new Set<string>() };
    days.set(r.date, day);
    day.all.add(r.entry_id);
    if (r.nutrient_id === null || r.amount_per_100g === null || !isNutrientId(r.nutrient_id)) continue;
    if (!Number.isFinite(r.amount_per_100g) || !Number.isFinite(r.grams) || r.grams < 0) continue;
    day.withData.add(r.entry_id);
    day.amounts[r.nutrient_id] = (day.amounts[r.nutrient_id] ?? 0) + (r.amount_per_100g * r.grams) / 100;
  }
  return {
    days: [...days.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({ date, amounts: d.amounts, entriesWithData: d.withData.size, entriesTotal: d.all.size })),
  };
}

/**
 * The last 7 COMPLETE days of micronutrients, excluding today (still being
 * logged) and partial days (their food is not in the intake averages either).
 */
export async function loadMicros(db: Database, todayISO: string): Promise<{ micros: DigestMicros | null; microsAvailable: boolean }> {
  const start = addDaysISO(todayISO, -MICROS_WINDOW_DAYS);
  const rows = await db.getAllAsync<MicroQueryRow>(
    `SELECT fe.date AS date, fe.id AS entry_id, fe.grams AS grams,
            fn.nutrient_id AS nutrient_id, fn.amount_per_100g AS amount_per_100g
     FROM food_entry fe
     JOIN day_intake di ON di.date = fe.date AND di.is_complete = 1
     LEFT JOIN food_nutrient fn ON fn.food_entry_id = fe.id
     WHERE fe.date >= ? AND fe.date < ?`,
    [start, todayISO]
  );
  return { micros: rows.length > 0 ? aggregateMicroRows(rows) : null, microsAvailable: true };
}

function toDigestTargets(t: StoredTargets): DigestTargets {
  return { kcal: t.targetKcal, proteinG: t.proteinG, fatG: t.fatG, carbsG: t.carbsG };
}

function acceptedOn(t: StoredTargets): string | null {
  return Number.isFinite(t.acceptedAt) ? toLocalISO(new Date(t.acceptedAt)) : null;
}

export async function loadCoachDigestInput(db: Database, todayISO: string): Promise<CoachDigestInput> {
  const engineStart = addDaysISO(todayISO, -ENGINE_HISTORY_WINDOW_DAYS);

  const [intakeRows, weightRows, profileRow, effective, accepted, sets, microsResult, photoCount] = await Promise.all([
    intakeRepo.getRange(db, engineStart, todayISO),
    weightRepo.getRange(db, engineStart, todayISO),
    profileRepo.getProfile(db),
    getEffectiveTargets(db),
    getAcceptedTargets(db),
    loadTrainingSets(db, todayISO),
    loadMicros(db, todayISO),
    photoRepo.countPhotos(db),
  ]);

  const profile = profileRow ? toUserProfile(profileRow) : null;
  const intake = intakeRows.map(toDayIntake);
  const weights = weightRows.map(toWeightLog);

  // The same call useEngine makes, with the same filtered input — so the
  // TDEE the coach quotes is the TDEE on Today. No profile → no estimate
  // (useEngine's placeholder profile is for the UI, not for coaching).
  // Unusable details (a height typed in feet, a two-digit birth year) produce
  // nonsense, so there is no figure at all and the digest says why.
  const latestWeightKg = weightRows.length > 0 ? weightRows[weightRows.length - 1].weight_kg : null;
  const detailsProblem = profile ? storedDetailsProblem(profile, latestWeightKg) : null;
  const tdee: TDEEResult | null =
    profile && !detailsProblem ? computeTDEE(filterIntakeForEngine(intake, todayISO), weights, profile) : null;

  return {
    todayISO,
    profile,
    tdee,
    detailsProblem,
    effectiveTargets: effective.targets ? toDigestTargets(effective.targets) : null,
    targetsAreManual: effective.manual,
    measuredTargets: accepted ? { ...toDigestTargets(accepted), acceptedOn: acceptedOn(accepted) } : null,
    intake,
    weights,
    sets,
    micros: microsResult.micros,
    microsAvailable: microsResult.microsAvailable,
    photos:
      photoCount.count > 0
        ? {
            count: photoCount.count,
            firstISO: photoCount.firstTakenAt !== null ? toLocalISO(new Date(photoCount.firstTakenAt)) : null,
            lastISO: photoCount.lastTakenAt !== null ? toLocalISO(new Date(photoCount.lastTakenAt)) : null,
          }
        : null,
  };
}

export async function loadCoachDigest(db: Database, todayISO: string): Promise<string> {
  return buildCoachDigest(await loadCoachDigestInput(db, todayISO));
}
