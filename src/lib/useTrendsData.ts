// useTrendsData — the one seam between TrendsScreen and the database. It loads
// rows and hands them to the pure builder in analytics/trendsData.ts. It never
// computes targets or writes anything.

import { useCallback, useRef, useState } from 'react';
import type { Database } from '../db/database';
import * as intakeRepo from '../db/repositories/intakeRepo';
import * as weightRepo from '../db/repositories/weightRepo';
import * as profileRepo from '../db/repositories/profileRepo';
import * as foodRepo from '../db/repositories/foodRepo';
import * as externalEstimateRepo from '../db/repositories/externalEstimateRepo';
import type { UserProfile } from '../engine/types';
import { getEffectiveTargets } from './targetsStore';
import { getDatabase } from './db';
import { useToday } from './useToday';
import { toUserProfile } from './engineInput';
import {
  buildTrendsData,
  warmTrendsCache,
  type TrendsInput,
  type TrendsRange,
  type TrendsSnapshot,
} from './analytics/trendsData';

export type { TDEEChartPoint, WeightChartPoint, ZeppChartPoint } from './analytics/trendsData';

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

export type TrendsData = {
  /** True until the first load finishes. */
  loading: boolean;
  error: string | null;
  data: TrendsSnapshot | null;
  refresh: () => Promise<void>;
};

/** The caller runs `refresh` on focus; it changes when the range or the day does. */
export function useTrendsData(range: TrendsRange, db?: Database): TrendsData {
  const today = useToday();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<TrendsSnapshot | null>(null);
  const latestRun = useRef(0);

  const refresh = useCallback(async () => {
    const run = ++latestRun.current;
    try {
      const database = db ?? (await getDatabase());
      const [intakeRows, weightRows, profileRow, effective, externalRows] = await Promise.all([
        intakeRepo.getAll(database),
        weightRepo.getAll(database),
        profileRepo.getProfile(database),
        // Override-aware, so target lines match the number Today shows.
        getEffectiveTargets(database),
        externalEstimateRepo.getAll(database),
      ]);
      const first = [intakeRows[0]?.date, weightRows[0]?.date].filter(Boolean).sort()[0] ?? today;
      const foodEntries = await foodRepo.getEntriesInRange(database, first, today);
      const input: TrendsInput = {
        today,
        range,
        intakeRows,
        weightRows,
        profile: profileRow ? toUserProfile(profileRow) : DEFAULT_PROFILE,
        targetKcal: effective.targets?.targetKcal ?? null,
        proteinTargetG: effective.targets?.proteinG ?? null,
        foodEntries: foodEntries.map((r) => ({
          date: r.date,
          kcal: r.kcal,
          confidence: r.confidence,
          source: r.source,
        })),
        externalRows: externalRows.map((r) => ({ date: r.date, tdee_est: r.tdee_est ?? null })),
      };
      await warmTrendsCache(input, undefined, () => run !== latestRun.current);
      // A newer refresh (range tapped twice) wins.
      if (run !== latestRun.current) return;
      const built = buildTrendsData(input);
      setData(built);
      setError(null);
    } catch {
      if (run === latestRun.current) setError("Couldn't load your trends. Pull down to try again.");
    } finally {
      if (run === latestRun.current) setLoading(false);
    }
  }, [db, range, today]);

  return { loading, error, data, refresh };
}
