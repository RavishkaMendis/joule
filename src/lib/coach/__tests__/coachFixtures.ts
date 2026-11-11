// Shared fixtures for the coach tests. Deterministic: a seeded PRNG, never
// bare Math.random(), so nothing here can flake.

import { runMigrations } from '../../../db/migrations';
import { createTestDatabase } from '../../../db/__tests__/testDb';
import type { Database } from '../../../db/database';
import { addDaysISO } from '../../../engine/date';
import type { DayIntake, TDEEResult, UserProfile, WeightLog } from '../../../engine/types';
import type { CoachDigestInput, DigestSet, DigestMicros } from '../digest';
import type { PhotoFs } from '../progressPhotos';

export const TODAY = '2026-11-11';

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fully migrated in-memory database (includes the v11 coach tables). */
export async function coachDb(): Promise<Database> {
  const db = createTestDatabase();
  await runMigrations(db);
  return db;
}

export const profile: UserProfile = {
  height_cm: 178,
  birth_year: 1997,
  sex: 'male',
  goal: 'cut',
  rate_kg_per_week: -0.5,
  activity_seed: 'moderately_active',
  protein_override: null,
  units: 'metric',
};

export const tdee: TDEEResult = {
  tdee: 2650,
  confidenceLow: 2480,
  confidenceHigh: 2820,
  trendKgPerWeek: -0.42,
  smoothedWeightKg: 82.3,
  dataQuality: 'converging',
  daysOfData: 52,
  loggedDaysInWindow: 39,
};

/** 14 days ending yesterday: days 3 and 9 not logged, day 6 partial, the rest complete. */
export function realisticIntake(rand = mulberry32(7)): DayIntake[] {
  const out: DayIntake[] = [];
  for (let i = 1; i <= 14; i++) {
    const date = addDaysISO(TODAY, -i);
    if (i === 3 || i === 9) continue; // no row at all
    const partial = i === 6;
    out.push({
      date,
      kcal: Math.round((partial ? 1100 : 2250) + rand() * 300),
      protein_g: Math.round((partial ? 70 : 165) + rand() * 25),
      carbs_g: Math.round(220 + rand() * 40),
      fat_g: Math.round(65 + rand() * 12),
      is_complete: !partial,
    });
  }
  // Today, in progress.
  out.push({ date: TODAY, kcal: 640, protein_g: 48, carbs_g: 70, fat_g: 20, is_complete: true });
  return out;
}

export function realisticWeights(rand = mulberry32(11)): WeightLog[] {
  const out: WeightLog[] = [];
  for (let i = 0; i < 28; i++) {
    if (i % 4 === 3) continue;
    out.push({
      date: addDaysISO(TODAY, -i),
      weight_kg: Math.round((82.3 + i * 0.06 + (rand() - 0.5) * 0.9) * 10) / 10,
      confounder: i === 5 ? 'ate_out' : null,
    });
  }
  return out;
}

type LiftSpec = {
  id: string;
  name: string;
  category: DigestSet['category'];
  /** Starting top-set weight and weekly increase. */
  base: number;
  perWeek: number;
  reps: number;
  /** True for lifts that stop progressing after week 1 (a stalled lift). */
  stalls?: boolean;
  setType?: string;
};

const LIFTS: LiftSpec[] = [
  { id: 'bench', name: 'Bench Press', category: 'chest', base: 100, perWeek: 2.5, reps: 5, stalls: true },
  { id: 'incline', name: 'Incline DB Press', category: 'chest', base: 34, perWeek: 1, reps: 8, setType: 'drop' },
  { id: 'row', name: 'Barbell Row', category: 'back', base: 80, perWeek: 2.5, reps: 8 },
  { id: 'pulldown', name: 'Lat Pulldown', category: 'back', base: 70, perWeek: 2.5, reps: 10, setType: 'failure' },
  { id: 'squat', name: 'Back Squat', category: 'legs', base: 120, perWeek: 2.5, reps: 5 },
  { id: 'rdl', name: 'Romanian Deadlift', category: 'legs', base: 110, perWeek: 2.5, reps: 8 },
  { id: 'ohp', name: 'Overhead Press', category: 'shoulders', base: 55, perWeek: 1.25, reps: 6 },
  { id: 'lat', name: 'Lateral Raise', category: 'shoulders', base: 12, perWeek: 0.5, reps: 12, setType: 'drop' },
  { id: 'curl', name: 'Barbell Curl', category: 'arms', base: 40, perWeek: 1, reps: 10 },
  { id: 'pushdown', name: 'Triceps Pushdown', category: 'arms', base: 45, perWeek: 1.25, reps: 12 },
];

/** ~4 weeks of an upper/lower style split, plus 8 weeks of earlier history for PRs/stalls to be measured against. */
export function realisticSets(rand = mulberry32(3)): DigestSet[] {
  const sets: DigestSet[] = [];
  for (let day = 83; day >= 0; day--) {
    const date = addDaysISO(TODAY, -day);
    const dow = day % 7;
    if (dow === 2 || dow === 5 || dow === 6) continue; // rest days
    const weekIdx = Math.floor((83 - day) / 7);
    const group = dow === 0 || dow === 3 ? 'upper' : 'lower';
    const todays = LIFTS.filter((l) => (group === 'upper' ? ['chest', 'back', 'shoulders', 'arms'] : ['legs', 'back']).includes(l.category as string));
    const sessionId = `s-${date}`;
    const startedAt = Date.parse(`${date}T17:00:00Z`);
    for (const lift of todays) {
      const progress = lift.stalls ? Math.min(weekIdx, 2) : weekIdx;
      const w = lift.base + lift.perWeek * progress;
      sets.push({
        sessionId, date, sessionStartedAt: startedAt, exerciseId: lift.id, exerciseName: lift.name, category: lift.category,
        weightKg: Math.round((w * 0.6) / 2.5) * 2.5, reps: 10, isWarmup: true, setType: 'straight', rpe: null, segments: [],
      });
      for (let s = 0; s < 3; s++) {
        sets.push({
          sessionId, date, sessionStartedAt: startedAt, exerciseId: lift.id, exerciseName: lift.name, category: lift.category,
          weightKg: w, reps: lift.reps - (rand() < 0.3 ? 1 : 0), isWarmup: false,
          setType: s === 2 && lift.setType ? lift.setType : 'straight',
          rpe: rand() < 0.6 ? 8 + Math.round(rand()) : null,
          segments: s === 2 && lift.setType === 'drop' ? [{ weightKg: w * 0.8, reps: 6 }, { weightKg: w * 0.65, reps: 5 }] : [],
        });
      }
    }
  }
  return sets;
}

export function realisticMicros(): DigestMicros {
  const days = [];
  for (let i = 1; i <= 7; i++) {
    const has = i !== 2 && i !== 5 && i !== 6;
    days.push({
      date: addDaysISO(TODAY, -i),
      amounts: has ? { fiber: 24 + i, sodium: 2300 + i * 20, iron: 11, calcium: 820, vitamin_c: 70 } : {},
      entriesWithData: has ? 4 : 0,
      entriesTotal: 7,
    });
  }
  return { days };
}

export function realisticInput(overrides: Partial<CoachDigestInput> = {}): CoachDigestInput {
  return {
    todayISO: TODAY,
    profile,
    tdee,
    effectiveTargets: { kcal: 2250, proteinG: 180, fatG: 70, carbsG: 230 },
    targetsAreManual: false,
    measuredTargets: { kcal: 2250, proteinG: 180, fatG: 70, carbsG: 230, acceptedOn: '2026-11-09' },
    intake: realisticIntake(),
    weights: realisticWeights(),
    sets: realisticSets(),
    micros: realisticMicros(),
    microsAvailable: true,
    photos: { count: 6, firstISO: '2026-08-02', lastISO: '2026-11-05' },
    ...overrides,
  };
}

/** In-memory PhotoFs: records what exists and what was read. */
export function fakePhotoFs(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const reads: string[] = [];
  const deleteCalls: string[] = [];
  const fs: PhotoFs & { failDelete?: boolean } = {
    async importPhoto(_src, id) {
      const rel = `progress-photos/${id}.jpg`;
      files.set(rel, `bytes-of-${id}`);
      return rel;
    },
    async deleteFile(rel) {
      deleteCalls.push(rel);
      if (fs.failDelete) throw new Error('disk error');
      files.delete(rel);
    },
    async readBase64(rel) {
      reads.push(rel);
      const v = files.get(rel);
      if (v === undefined) throw new Error('missing file');
      return `b64:${v}`;
    },
    uriFor: (rel) => `file:///doc/${rel}`,
  };
  return { fs, files, reads, deleteCalls };
}
