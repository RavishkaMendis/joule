// ═══════════════════════════════════════════════════════════════════════
// records — personal records for one exercise, and which of them a given
// session broke.
//
// THE UNIT IS A "PERFORMANCE": one (weight, reps) pair that was actually
// lifted. A normal set is one performance. A drop set is one performance
// for its top weight PLUS one per drop segment — each segment really was
// lifted at that weight for that many reps, so "most reps at 80 kg" must be
// able to come from a drop. (This differs deliberately from
// progression.ts's best-set-per-session, which reads only the top weight
// because that is what a progressive-overload trend cares about; a record
// is a different question — "has this ever been done".)
//
// WARM-UPS NEVER COUNT. A warm-up performance is dropped before any record
// is computed: not for heaviest weight, not for reps at a weight, not for
// e1RM, not for session volume.
//
// Four records:
//   heaviest     the heaviest weight lifted for at least one rep (ties go
//                to more reps). Bodyweight (0 kg) has no heaviest.
//   repsAtWeight the most reps ever done at each distinct weight.
//   bestE1rm     the best Epley estimate. Sets above 12 reps are ignored
//                for this one: oneRepMax.ts marks them 'low' confidence, and
//                a light 25-rep set must not be able to "break" a strength
//                record by arithmetic alone.
//   bestSessionVolume  the largest working volume (weight x reps, drops
//                included) in a single session.
//
// A session PR is a strict improvement over everything lifted in sessions
// that STARTED EARLIER. Editing a session from three weeks ago therefore
// compares it with what existed then, not with today. The first time an
// exercise is ever logged is not a PR (everything would be), and a rep
// record at a weight needs an earlier performance at that same weight to
// beat — otherwise every new weight on the bar would be a "record".
// ═══════════════════════════════════════════════════════════════════════

import { estimateOneRepMax } from './oneRepMax';

export type Performance = {
  sessionId: string;
  /** ISO yyyy-mm-dd. */
  date: string;
  /** Epoch ms the session started — the ordering key for "earlier". */
  sessionStartedAt: number;
  weightKg: number;
  reps: number;
  isWarmup: boolean;
};

export type RecordSet = { weightKg: number; reps: number; sessionId: string; date: string };

export type ExerciseRecords = {
  heaviest: RecordSet | null;
  /** Heaviest weight first. */
  repsAtWeight: RecordSet[];
  bestE1rm: (RecordSet & { value: number }) | null;
  bestSessionVolume: { value: number; sessionId: string; date: string } | null;
};

function working(perfs: Performance[]): Performance[] {
  return perfs.filter(
    (p) => !p.isWarmup && Number.isFinite(p.weightKg) && Number.isFinite(p.reps) && p.weightKg >= 0 && p.reps > 0
  );
}

function e1rmOf(p: Performance): number | null {
  if (p.weightKg <= 0) return null;
  const est = estimateOneRepMax(p.weightKg, p.reps);
  if (!est || est.confidence === 'low') return null;
  return est.value;
}

function volumeBySession(perfs: Performance[]): Map<string, { value: number; date: string }> {
  const m = new Map<string, { value: number; date: string }>();
  for (const p of perfs) {
    const cur = m.get(p.sessionId);
    const add = p.weightKg * p.reps;
    if (cur) cur.value += add;
    else m.set(p.sessionId, { value: add, date: p.date });
  }
  return m;
}

export function computeExerciseRecords(all: Performance[]): ExerciseRecords {
  const perfs = working(all);

  let heaviest: RecordSet | null = null;
  const repsByWeight = new Map<number, RecordSet>();
  let bestE1rm: (RecordSet & { value: number }) | null = null;

  for (const p of perfs) {
    const rec: RecordSet = { weightKg: p.weightKg, reps: p.reps, sessionId: p.sessionId, date: p.date };
    if (p.weightKg > 0 && (!heaviest || p.weightKg > heaviest.weightKg || (p.weightKg === heaviest.weightKg && p.reps > heaviest.reps))) {
      heaviest = rec;
    }
    const atWeight = repsByWeight.get(p.weightKg);
    if (!atWeight || p.reps > atWeight.reps) repsByWeight.set(p.weightKg, rec);
    const e = e1rmOf(p);
    if (e !== null && (!bestE1rm || e > bestE1rm.value)) bestE1rm = { ...rec, value: e };
  }

  let bestSessionVolume: ExerciseRecords['bestSessionVolume'] = null;
  for (const [sessionId, v] of volumeBySession(perfs)) {
    if (v.value > 0 && (!bestSessionVolume || v.value > bestSessionVolume.value)) {
      bestSessionVolume = { value: v.value, sessionId, date: v.date };
    }
  }

  return {
    heaviest,
    repsAtWeight: [...repsByWeight.values()].sort((a, b) => b.weightKg - a.weightKg),
    bestE1rm,
    bestSessionVolume,
  };
}

export type SessionPRKind = 'weight' | 'reps' | 'e1rm' | 'volume';

export type SessionPR = {
  kind: SessionPRKind;
  /** The lift that set it (not set for 'volume'). */
  weightKg?: number;
  reps?: number;
  /** The new record: kg for weight, reps for reps, kg for e1rm, kg of volume for volume. */
  value: number;
  /** The record it replaced. */
  previous: number;
};

/** Which records `sessionId` broke for one exercise. `all` is every performance ever logged for that exercise (any session, any order). */
export function detectSessionPRs(all: Performance[], sessionId: string): SessionPR[] {
  const mine = working(all.filter((p) => p.sessionId === sessionId));
  if (mine.length === 0) return [];
  const startedAt = Math.min(...all.filter((p) => p.sessionId === sessionId).map((p) => p.sessionStartedAt));
  const prior = working(all.filter((p) => p.sessionId !== sessionId && p.sessionStartedAt < startedAt));
  // First time this exercise has ever been logged: nothing to beat.
  if (prior.length === 0) return [];

  const before = computeExerciseRecords(prior);
  const now = computeExerciseRecords(mine);
  const prs: SessionPR[] = [];

  if (now.heaviest && before.heaviest && now.heaviest.weightKg > before.heaviest.weightKg) {
    prs.push({ kind: 'weight', weightKg: now.heaviest.weightKg, reps: now.heaviest.reps, value: now.heaviest.weightKg, previous: before.heaviest.weightKg });
  }

  // Reps at a weight: only against a weight that has been lifted before.
  let bestRepsPr: SessionPR | null = null;
  for (const m of now.repsAtWeight) {
    const prev = before.repsAtWeight.find((b) => b.weightKg === m.weightKg);
    if (prev && m.reps > prev.reps && (!bestRepsPr || m.weightKg > (bestRepsPr.weightKg ?? 0))) {
      bestRepsPr = { kind: 'reps', weightKg: m.weightKg, reps: m.reps, value: m.reps, previous: prev.reps };
    }
  }
  if (bestRepsPr) prs.push(bestRepsPr);

  if (now.bestE1rm && before.bestE1rm && now.bestE1rm.value > before.bestE1rm.value) {
    prs.push({ kind: 'e1rm', weightKg: now.bestE1rm.weightKg, reps: now.bestE1rm.reps, value: now.bestE1rm.value, previous: before.bestE1rm.value });
  }

  if (now.bestSessionVolume && before.bestSessionVolume && now.bestSessionVolume.value > before.bestSessionVolume.value) {
    prs.push({ kind: 'volume', value: now.bestSessionVolume.value, previous: before.bestSessionVolume.value });
  }

  return prs;
}

// ─── best weight at a rep count ─────────────────────────────────────────

/** The rep counts shown on an exercise's detail screen. */
export const REP_RECORD_COUNTS = [1, 3, 5, 8, 10, 12] as const;

export type RepRecord = {
  /** The rep count asked about: the lift had at least this many reps. */
  reps: number;
  weightKg: number;
  /** How many reps that lift actually had (>= `reps`). */
  actualReps: number;
  sessionId: string;
  date: string;
};

/**
 * Heaviest weight lifted for AT LEAST n reps, for each n in `counts` (only
 * those with a record are returned). "At least" is the standard rep-max
 * reading: a 100 kg x 8 also proves 100 kg for 5. Warm-ups never count, drop
 * segments do (each really was lifted), and bodyweight (0 kg) has no weight
 * record. A tie on weight goes to the earlier session — the first time it
 * was done is when the record was set.
 */
export function computeRepRecords(all: Performance[], counts: readonly number[] = REP_RECORD_COUNTS): RepRecord[] {
  const perfs = working(all).filter((p) => p.weightKg > 0);
  const out: RepRecord[] = [];
  for (const n of counts) {
    let best: Performance | null = null;
    for (const p of perfs) {
      if (p.reps < n) continue;
      if (
        !best ||
        p.weightKg > best.weightKg ||
        (p.weightKg === best.weightKg && p.sessionStartedAt < best.sessionStartedAt)
      ) {
        best = p;
      }
    }
    if (best) out.push({ reps: n, weightKg: best.weightKg, actualReps: best.reps, sessionId: best.sessionId, date: best.date });
  }
  return out;
}
