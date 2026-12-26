// Read-only: what the starter questions are allowed to mention.

import type { Database } from '../../db/database';
import { addDaysISO } from '../../engine/date';
import * as intakeRepo from '../../db/repositories/intakeRepo';
import * as profileRepo from '../../db/repositories/profileRepo';
import * as weightRepo from '../../db/repositories/weightRepo';
import { toUserProfile } from '../engineInput';
import { detectStalledLifts, TRAINING_WINDOW_DAYS } from './digest';
import { loadTrainingSets } from './digestLoader';
import type { StarterFacts } from './starters';

export async function loadStarterFacts(db: Database, todayISO: string): Promise<StarterFacts> {
  const since = addDaysISO(todayISO, -(TRAINING_WINDOW_DAYS - 1));
  const [intake, weights, profile, sets] = await Promise.all([
    intakeRepo.getRange(db, since, todayISO),
    weightRepo.getRange(db, since, todayISO),
    profileRepo.getProfile(db),
    loadTrainingSets(db, todayISO),
  ]);
  return {
    hasFood: intake.some((d) => d.kcal > 0),
    hasWeighIns: weights.length >= 2,
    goal: profile ? toUserProfile(profile).goal : null,
    hasWorkouts: sets.some((s) => s.date >= since),
    stalledLift: detectStalledLifts(sets, todayISO)[0]?.name ?? null,
  };
}
