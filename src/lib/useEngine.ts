// ═══════════════════════════════════════════════════════════════════════
// useEngine — the single place computeTDEE gets called from.
//
// computeTDEE and computeTargets are pure and cheap (per task brief), but
// that doesn't mean every component should call them independently — this
// hook is the one seam between the pure engine and the app's screens, so
// there is exactly one code path assembling DayIntake[]/WeightLog[]/
// UserProfile and invoking computeTDEE.
//
// ⚠️ Targets are NOT recomputed here. computeTargets exists (imported by
// the weekly check-in screen, and by profileActions' preview), but this
// hook deliberately never calls it — it only reads the last-*accepted*
// snapshot via src/lib/targetsStore.ts. Today (and anything else built on
// this hook) therefore gets a read-only view of stored targets alongside a
// live TDEE estimate, which is what stops this hook from becoming a screen
// that silently moves the owner's target as a side effect of loading.
//
// The "targets change only at the weekly check-in" rule this comment used
// to state has since been amended, deliberately and by the owner: saving a
// profile edit in Settings → Your details can also write the snapshot,
// after asking. See CLAUDE.md's targets invariant for why that is not a
// violation of the rule's purpose (no drift the owner did not choose), and
// why anything that writes without asking still is one.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import type { Database } from '../db/database';
import * as intakeRepo from '../db/repositories/intakeRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import * as profileRepo from '../db/repositories/profileRepo';
import { computeTDEE } from '../engine/tdee';
import type { TDEEResult, UserProfile } from '../engine/types';
import { addDaysISO } from '../engine/date';
import { getEffectiveTargets, type StoredTargets } from './targetsStore';
import { getDatabase } from './db';
import { todayLocalISO } from './localDate';
import {
  ENGINE_HISTORY_WINDOW_DAYS,
  filterIntakeForEngine,
  storedDetailsProblem,
  toDayIntake,
  toUserProfile,
  toWeightLog,
} from './engineInput';




/** Fallback profile used only if onboarding (next wave) hasn't written one yet. */
const DEFAULT_PROFILE: UserProfile = {
  height_cm: 170,
  birth_year: 1995,
  sex: 'male',
  goal: 'maintain',
  rate_kg_per_week: 0,
  activity_seed: 'sedentary',
  protein_override: null,
  units: 'metric',
};

export type EngineState = {
  loading: boolean;
  error: string | null;
  tdee: TDEEResult | null;
  targets: StoredTargets | null;
  /**
   * True when `targets` are the user's own hand-set numbers rather than
   * the target the last weekly check-in accepted (see targetsStore.ts's
   * `getEffectiveTargets`). Screens surface this so a number the user
   * chose never reads as a number the engine measured.
   */
  targetsAreManual: boolean;
  profile: UserProfile | null;
  /**
   * Set when the stored height, birth year or latest weight cannot be real.
   * `tdee` is null then: show "Check your details" rather than a nonsense number.
   */
  detailsProblem: string | null;
  hasWeightToday: boolean;
  refresh: () => Promise<void>;
};

/**
 * Loads intake/weight/profile history, computes the current TDEE estimate,
 * and reads the last-accepted target snapshot. Call `refresh()` after any
 * mutation (new food entry, new weight reading) to recompute the TDEE
 * display — this recomputes computeTDEE (cheap, pure), never targets.
 */
export function useEngine(db?: Database): EngineState {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tdee, setTdee] = useState<TDEEResult | null>(null);
  const [targets, setTargets] = useState<StoredTargets | null>(null);
  const [targetsAreManual, setTargetsAreManual] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [hasWeightToday, setHasWeightToday] = useState(false);
  const [detailsProblem, setDetailsProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const database = db ?? (await getDatabase());

      const today = todayLocalISO();
      const startDate = addDaysISO(today, -ENGINE_HISTORY_WINDOW_DAYS);

      const [intakeRows, weightRows, profileRow, todayWeight, effectiveTargets] = await Promise.all([
        intakeRepo.getRange(database, startDate, today),
        weightRepo.getRange(database, startDate, today),
        profileRepo.getProfile(database),
        weightRepo.getByDate(database, today),
        getEffectiveTargets(database),
      ]);

      const resolvedProfile = profileRow ? toUserProfile(profileRow) : DEFAULT_PROFILE;
      const intake = intakeRows.map(toDayIntake);
      const weights = weightRows.map(toWeightLog);

      // See src/lib/engineInput.ts: drop today's in-progress rollup and
      // any phantom empty rollup before the engine ever sees them. Weight
      // readings are untouched — only the intake series is filtered.
      const result = computeTDEE(filterIntakeForEngine(intake, today), weights, resolvedProfile);

      setProfile(resolvedProfile);
      const problem = profileRow
        ? storedDetailsProblem(resolvedProfile, weights.length > 0 ? weights[weights.length - 1].weight_kg : null)
        : null;
      setDetailsProblem(problem);
      setTdee(problem ? null : result);
      setTargets(effectiveTargets.targets);
      setTargetsAreManual(effectiveTargets.manual);
      setHasWeightToday(todayWeight !== null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [db]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { loading, error, tdee, targets, targetsAreManual, profile, detailsProblem, hasWeightToday, refresh };
}
