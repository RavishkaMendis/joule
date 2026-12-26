// ═══════════════════════════════════════════════════════════════════════
// coach/digest — the plain-text summary of the user's own data that the
// coach is given with every message (the `digest` field of
// `buildCoachSystemPrompt`).
//
// PURE: no database, no clock, no randomness. `buildCoachDigest` takes plain
// values and returns a string; `digestLoader.ts` is the thin DB-reading
// wrapper. That split is what lets the size bound and the missing-data
// honesty be asserted with fixtures.
//
// Sections, in the order coachPrompt.ts documents: PROFILE, ENGINE, TARGETS,
// INTAKE (14 days), WEIGHT, TRAINING (28 days), MICRONUTRIENTS, DATA GAPS.
//
// ⚠️ Three rules this file exists to keep:
//   1. MISSING DATA IS NEVER IMPUTED. An unlogged day is counted as
//      "not logged" and printed as a gap ("—"), never as zero, never as a
//      day on target. A partial day (`is_complete = 0`) is reported as
//      partial and left OUT of every intake average, exactly as the engine
//      treats it. Today is excluded from intake averages as in-progress,
//      the same rule `filterIntakeForEngine` applies.
//   2. EXERCISE CALORIES NEVER APPEAR. TDEE is the engine's measured range
//      (the coach may quote it; it may not recompute it). Nothing here
//      derives an energy figure from training.
//   3. SIZE IS BOUNDED. The digest rides along on every request, so it is
//      held to MAX_DIGEST_CHARS (~2,500 tokens): first the optional detail
//      (per-day lists, long lift lists) is dropped, and only if that is not
//      enough is the text cut — with a marker, never silently.
// ═══════════════════════════════════════════════════════════════════════

import { addDaysISO, dayOffset } from '../../engine/date';
import type { DayIntake, TDEEResult, UserProfile, WeightLog } from '../../engine/types';
import type { ExerciseCategory } from '../../db/types';
import { NUTRIENTS, type NutrientId } from '../nutrients';
import { filterIntakeForEngine } from '../engineInput';
import { expectedWeeklyChangeKg } from '../goalRate';
import { estimateOneRepMax } from '../training/oneRepMax';
import { formatSeconds } from '../training/exerciseType';
import { detectSessionPRs, type Performance } from '../training/records';

/** ≈2,500 tokens at a conservative 3.5 characters per token. */
export const MAX_DIGEST_CHARS = 8750;
export const INTAKE_WINDOW_DAYS = 14;
export const TRAINING_WINDOW_DAYS = 28;
export const WEIGHT_WINDOW_DAYS = 28;
export const MICROS_WINDOW_DAYS = 7;

export function estimateDigestTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

// ─── Input ───────────────────────────────────────────────────────────────

export type DigestTargets = { kcal: number; proteinG: number; fatG: number; carbsG: number };

export type DigestSet = {
  sessionId: string;
  /** yyyy-mm-dd. */
  date: string;
  /** Epoch ms — the ordering key between sessions. */
  sessionStartedAt: number;
  exerciseId: string;
  exerciseName: string;
  category: ExerciseCategory | null;
  /** 'duration' means `reps` holds seconds (a plank is not 90 reps). */
  exerciseType?: string;
  weightKg: number;
  reps: number;
  isWarmup: boolean;
  setType: string | null;
  rpe: number | null;
  /** Extra drop / myo-rep / partials segments hanging off this set. */
  segments: { weightKg: number; reps: number }[];
};

export type DigestMicroDay = {
  date: string;
  /** Total per nutrient for the day, summed over ONLY the entries that had a value. Absent = unknown, never zero. */
  amounts: Partial<Record<NutrientId, number>>;
  entriesWithData: number;
  entriesTotal: number;
};

export type DigestMicros = { days: DigestMicroDay[] };

export type CoachDigestInput = {
  /** Today's local date, yyyy-mm-dd. */
  todayISO: string;
  profile: UserProfile | null;
  /** Result of `computeTDEE(filterIntakeForEngine(...), weights, profile)`; null when it could not be run. */
  tdee: TDEEResult | null;
  /** Set when the stored height, birth year or weight can't be right; no burn figure is computed then. */
  detailsProblem?: string | null;
  /** The targets actually in effect (the manual override when one is live). */
  effectiveTargets: DigestTargets | null;
  targetsAreManual: boolean;
  /** The last check-in's accepted (measured) snapshot, if any. */
  measuredTargets: (DigestTargets & { acceptedOn: string | null }) | null;
  /** Raw `day_intake` rows covering at least the last 14 days. */
  intake: DayIntake[];
  /** Raw weight readings covering at least the last 28 days. */
  weights: WeightLog[];
  /** Sets (with their session's date) covering the last 28 days; earlier history is welcome — it is what PRs and stalls are measured against. */
  sets: DigestSet[];
  /** null = no micronutrient store / no micro data at all. */
  micros: DigestMicros | null;
  /** Whether the micronutrient store exists on this build (distinguishes "not built yet" from "nothing logged"). */
  microsAvailable: boolean;
  photos: { count: number; firstISO: string | null; lastISO: string | null } | null;
};

// ─── Formatting helpers ──────────────────────────────────────────────────

const r0 = (n: number): string => String(Math.round(n));
const r1 = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
const r2 = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);
const mmdd = (iso: string): string => iso.slice(5);
const plural = (n: number, one: string, many = `${one}s`): string => (n === 1 ? one : many);

function kg(n: number): string {
  // 100 → "100", 97.5 → "97.5": no trailing ".0" noise on the common case.
  return String(Math.round(n * 10) / 10);
}

type Detail = 'full' | 'compact';

// ─── Sections ────────────────────────────────────────────────────────────

function profileSection(input: CoachDigestInput): string[] {
  const p = input.profile;
  if (!p) return ['PROFILE', '- No profile on file yet.'];
  const age = Number(input.todayISO.slice(0, 4)) - p.birth_year;
  const change = expectedWeeklyChangeKg(p.goal, p.rate_kg_per_week);
  const goal =
    p.goal === 'maintain' ? 'maintain weight' : `${p.goal === 'cut' ? 'lose' : 'gain'} about ${r1(Math.abs(change))} kg/week`;
  const lines = ['PROFILE', `- ${age} y, ${p.sex}, ${r0(p.height_cm)} cm. Goal: ${goal}. Starting activity level: ${p.activity_seed.replace('_', ' ')}.`];
  // Only the birth year is known, so the real age may be one less.
  if (age <= 18) lines.push('- May be under 18 (age is from birth year only): apply the under-18 rule.');
  if (p.protein_override !== null) lines.push(`- Protein target was set by the user: ${r0(p.protein_override)} g/day.`);
  return lines;
}

function engineSection(input: CoachDigestInput): string[] {
  const t = input.tdee;
  if (input.detailsProblem) return ['ENGINE', '- No TDEE figure: see DATA GAPS.'];
  if (!t) return ['ENGINE', '- No TDEE estimate yet (needs logged intake and weigh-ins).'];
  // With nothing logged the number is a formula guess; never call it measured.
  if (t.loggedDaysInWindow === 0) {
    return [
      'ENGINE (FIRST ESTIMATE only, from height, weight, age and activity: nothing has been measured from their data yet)',
      `- TDEE about ${r0(t.tdee)} kcal/day, range ${r0(t.confidenceLow)}–${r0(t.confidenceHigh)}.`,
    ];
  }
  return [
    'ENGINE (TDEE is MEASURED from logged intake vs the smoothed weight trend; exercise is already inside it)',
    `- TDEE ${r0(t.tdee)} kcal/day, range ${r0(t.confidenceLow)}–${r0(t.confidenceHigh)}. Data quality: ${t.dataQuality}.`,
    `- ${t.daysOfData} days of data, ${t.loggedDaysInWindow} logged days in the estimate window.`,
    `- Smoothed weight ${r1(t.smoothedWeightKg)} kg; trend ${t.trendKgPerWeek >= 0 ? '+' : ''}${r2(t.trendKgPerWeek)} kg/week.`,
  ];
}


function macroLine(t: DigestTargets): string {
  return `${r0(t.kcal)} kcal, protein ${r0(t.proteinG)} g, carbs ${r0(t.carbsG)} g, fat ${r0(t.fatG)} g`;
}

function targetsSection(input: CoachDigestInput): string[] {
  const eff = input.effectiveTargets;
  if (!eff) return ['TARGETS', '- No targets set yet.'];
  const lines: string[] = [];
  if (input.targetsAreManual) {
    lines.push('TARGETS (in effect: MANUAL — set by the user; the measured recommendation below is NOT in effect)');
    lines.push(`- In effect: ${macroLine(eff)}.`);
    if (input.measuredTargets) {
      lines.push(
        `- Measured (last check-in${input.measuredTargets.acceptedOn ? `, ${input.measuredTargets.acceptedOn}` : ''}): ${macroLine(input.measuredTargets)}.`
      );
    } else {
      lines.push('- No measured check-in target on file.');
    }
  } else {
    lines.push('TARGETS (in effect: MEASURED — from the weekly check-in)');
    lines.push(`- In effect: ${macroLine(eff)}.`);
  }
  const w = input.tdee?.smoothedWeightKg;
  if (w && w > 0) lines.push(`- Protein target is ${r1(eff.proteinG / w)} g per kg of smoothed weight.`);
  return lines;
}

type IntakeSummary = {
  completeDays: DayIntake[];
  partialDates: string[];
  missingDates: string[];
  perDay: string[];
};

function summariseIntake(input: CoachDigestInput): IntakeSummary {
  // The window is the 14 days ENDING YESTERDAY: today is still being logged.
  const start = addDaysISO(input.todayISO, -INTAKE_WINDOW_DAYS);
  const end = addDaysISO(input.todayISO, -1);
  const real = filterIntakeForEngine(input.intake, input.todayISO);
  const byDate = new Map(real.map((d) => [d.date, d]));

  const completeDays: DayIntake[] = [];
  const partialDates: string[] = [];
  const missingDates: string[] = [];
  const perDay: string[] = [];
  for (let i = 0; i < INTAKE_WINDOW_DAYS; i++) {
    const date = addDaysISO(start, i);
    if (date > end) break;
    const row = byDate.get(date);
    if (!row) {
      missingDates.push(date);
      perDay.push(`${mmdd(date)} —`);
    } else if (!row.is_complete) {
      partialDates.push(date);
      perDay.push(`${mmdd(date)} ${r0(row.kcal)}/${r0(row.protein_g)}p`);
    } else {
      completeDays.push(row);
      perDay.push(`${mmdd(date)} ${r0(row.kcal)}/${r0(row.protein_g)}`);
    }
  }
  return { completeDays, partialDates, missingDates, perDay };
}

function intakeSection(input: CoachDigestInput, detail: Detail, s: IntakeSummary): string[] {
  const lines = [`INTAKE (last ${INTAKE_WINDOW_DAYS} days, excluding today)`];
  lines.push(
    `- ${s.completeDays.length} complete days, ${s.partialDates.length} partial, ${s.missingDates.length} not logged. Partial and not-logged days are EXCLUDED from every average below (not counted as zero).`
  );
  if (s.completeDays.length === 0) {
    lines.push('- No complete days in this window, so no averages.');
    return lines;
  }
  const n = s.completeDays.length;
  const avg = (f: (d: DayIntake) => number): number => s.completeDays.reduce((a, d) => a + f(d), 0) / n;
  lines.push(
    `- Averages over the ${n} complete ${plural(n, 'day')}: ${r0(avg((d) => d.kcal))} kcal, protein ${r0(avg((d) => d.protein_g))} g, carbs ${r0(avg((d) => d.carbs_g))} g, fat ${r0(avg((d) => d.fat_g))} g.`
  );
  const eff = input.effectiveTargets;
  if (eff) {
    const hit = s.completeDays.filter((d) => d.protein_g >= eff.proteinG * 0.9).length;
    const diff = avg((d) => d.kcal) - eff.kcal;
    lines.push(
      `- Protein within 10% of or above target (${r0(eff.proteinG)} g) on ${hit} of ${n} complete days. Average calories ${r0(Math.abs(diff))} kcal ${diff >= 0 ? 'above' : 'below'} the ${r0(eff.kcal)} kcal target.`
    );
  }
  if (detail === 'full') {
    lines.push(`- Per day (kcal/protein g; — = not logged, p = partial): ${s.perDay.join(' · ')}`);
  }
  return lines;
}

function weightSection(input: CoachDigestInput, detail: Detail): string[] {
  const start = addDaysISO(input.todayISO, -(WEIGHT_WINDOW_DAYS - 1));
  const readings = input.weights
    .filter((w) => w.date >= start && w.date <= input.todayISO)
    .sort((a, b) => a.date.localeCompare(b.date));
  const lines = [`WEIGHT (last ${WEIGHT_WINDOW_DAYS} days)`];
  if (readings.length === 0) {
    lines.push('- No weigh-ins in this window.');
    return lines;
  }
  const first = readings[0];
  const last = readings[readings.length - 1];
  lines.push(
    `- ${readings.length} ${plural(readings.length, 'weigh-in')} (days without one are gaps, not zero). Latest ${r1(last.weight_kg)} kg on ${last.date}, ${dayOffset(last.date, input.todayISO)} ${plural(dayOffset(last.date, input.todayISO), 'day')} ago.`
  );
  if (readings.length >= 2) {
    const d = last.weight_kg - first.weight_kg;
    lines.push(`- Raw readings moved ${d >= 0 ? '+' : ''}${r1(d)} kg between ${first.date} and ${last.date} (daily scale noise is large; the engine's trend is the better guide).`);
  }
  if (input.tdee) {
    lines.push(`- Smoothed weight ${r1(input.tdee.smoothedWeightKg)} kg, trend ${input.tdee.trendKgPerWeek >= 0 ? '+' : ''}${r2(input.tdee.trendKgPerWeek)} kg/week.`);
  }
  if (detail === 'full') {
    const recent = readings.slice(-10).map((w) => `${mmdd(w.date)} ${r1(w.weight_kg)}${w.confounder ? `*${w.confounder}` : ''}`);
    lines.push(`- Recent readings (* = flagged as less reliable): ${recent.join(' · ')}`);
  }
  return lines;
}

// ─── Training ────────────────────────────────────────────────────────────

const CATEGORY_ORDER: (ExerciseCategory | 'other')[] = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core', 'other'];

function workingSets(sets: DigestSet[]): DigestSet[] {
  return sets.filter((s) => !s.isWarmup);
}

function toPerformances(sets: DigestSet[]): Performance[] {
  const out: Performance[] = [];
  for (const s of sets) {
    const base = { sessionId: s.sessionId, date: s.date, sessionStartedAt: s.sessionStartedAt, isWarmup: s.isWarmup };
    out.push({ ...base, weightKg: s.weightKg, reps: s.reps });
    for (const seg of s.segments) out.push({ ...base, weightKg: seg.weightKg, reps: seg.reps });
  }
  return out;
}

export type StalledLift = {
  name: string;
  /** Date of the session that set the current best estimated 1RM. */
  lastImprovedOn: string;
  sessionsSince: number;
  bestWeightKg: number;
  bestReps: number;
  bestE1rm: number;
};

/**
 * A lift is "stalled" when its best estimated 1RM has not improved for at
 * least 3 sessions AND at least 14 days, with at least 4 sessions of
 * history and the lift trained inside the window. Sets above 12 reps never
 * count towards e1RM (oneRepMax.ts marks them low-confidence), so a light
 * high-rep set cannot hide a stall. Bodyweight-only lifts have no e1RM and
 * are not assessed — that is "unknown", not "fine".
 */
export function detectStalledLifts(sets: DigestSet[], todayISO: string): StalledLift[] {
  const windowStart = addDaysISO(todayISO, -(TRAINING_WINDOW_DAYS - 1));
  const byExercise = new Map<string, DigestSet[]>();
  for (const s of workingSets(sets)) {
    const list = byExercise.get(s.exerciseId);
    if (list) list.push(s);
    else byExercise.set(s.exerciseId, [s]);
  }

  const out: StalledLift[] = [];
  for (const exerciseSets of byExercise.values()) {
    if (!exerciseSets.some((s) => s.date >= windowStart)) continue;

    const sessions = new Map<string, { startedAt: number; date: string; best: { e1rm: number; weightKg: number; reps: number } | null }>();
    for (const p of toPerformances(exerciseSets)) {
      if (p.weightKg <= 0 || p.reps <= 0) continue;
      const est = estimateOneRepMax(p.weightKg, p.reps);
      if (!est || est.confidence === 'low') continue;
      const cur = sessions.get(p.sessionId) ?? { startedAt: p.sessionStartedAt, date: p.date, best: null };
      if (!cur.best || est.value > cur.best.e1rm) cur.best = { e1rm: est.value, weightKg: p.weightKg, reps: p.reps };
      sessions.set(p.sessionId, cur);
    }
    const ordered = [...sessions.values()].filter((s) => s.best !== null).sort((a, b) => a.startedAt - b.startedAt);
    if (ordered.length < 4) continue;

    let bestIdx = 0;
    for (let i = 1; i < ordered.length; i++) {
      if ((ordered[i].best?.e1rm ?? 0) > (ordered[bestIdx].best?.e1rm ?? 0)) bestIdx = i;
    }
    const sessionsSince = ordered.length - 1 - bestIdx;
    const daysSince = dayOffset(ordered[bestIdx].date, ordered[ordered.length - 1].date);
    const best = ordered[bestIdx].best;
    if (!best || sessionsSince < 3 || daysSince < 14) continue;
    out.push({
      name: exerciseSets[0].exerciseName,
      lastImprovedOn: ordered[bestIdx].date,
      sessionsSince,
      bestWeightKg: best.weightKg,
      bestReps: best.reps,
      bestE1rm: best.e1rm,
    });
  }
  return out.sort((a, b) => b.sessionsSince - a.sessionsSince || a.name.localeCompare(b.name));
}

type PrLine = { date: string; text: string };

function recentPrs(sets: DigestSet[], todayISO: string): PrLine[] {
  const windowStart = addDaysISO(todayISO, -(TRAINING_WINDOW_DAYS - 1));
  const byExercise = new Map<string, DigestSet[]>();
  for (const s of workingSets(sets)) {
    const list = byExercise.get(s.exerciseId);
    if (list) list.push(s);
    else byExercise.set(s.exerciseId, [s]);
  }
  const lines: PrLine[] = [];
  for (const exerciseSets of byExercise.values()) {
    const perfs = toPerformances(exerciseSets);
    const name = exerciseSets[0].exerciseName;
    const sessionIds = new Set(exerciseSets.filter((s) => s.date >= windowStart).map((s) => s.sessionId));
    for (const sessionId of sessionIds) {
      const prs = detectSessionPRs(perfs, sessionId);
      const date = exerciseSets.find((s) => s.sessionId === sessionId)?.date ?? todayISO;
      const e1 = prs.find((p) => p.kind === 'e1rm');
      const wt = prs.find((p) => p.kind === 'weight');
      const rp = prs.find((p) => p.kind === 'reps');
      if (e1) lines.push({ date, text: `${name}: best estimated 1RM ${kg(e1.previous)} → ${kg(e1.value)} kg (${kg(e1.weightKg ?? 0)} kg × ${e1.reps})` });
      else if (wt) lines.push({ date, text: `${name}: heaviest working weight ${kg(wt.previous)} → ${kg(wt.value)} kg (× ${wt.reps})` });
      else if (rp && exerciseSets[0].exerciseType === 'duration') {
        lines.push({ date, text: `${name}: longest hold ${formatSeconds(rp.value)} (was ${formatSeconds(rp.previous)})` });
      } else if (rp) lines.push({ date, text: `${name}: ${rp.value} reps at ${kg(rp.weightKg ?? 0)} kg (was ${rp.previous})` });
    }
  }
  return lines.sort((a, b) => b.date.localeCompare(a.date));
}

type LiftLine = { name: string; sessions: number; latest: string; previous: string | null; lastDate: string };

function topLifts(sets: DigestSet[], todayISO: string): LiftLine[] {
  const windowStart = addDaysISO(todayISO, -(TRAINING_WINDOW_DAYS - 1));
  const inWindow = workingSets(sets).filter((s) => s.date >= windowStart && s.date <= todayISO);
  const byExercise = new Map<string, DigestSet[]>();
  for (const s of inWindow) {
    const list = byExercise.get(s.exerciseId);
    if (list) list.push(s);
    else byExercise.set(s.exerciseId, [s]);
  }
  const lines: (LiftLine & { setCount: number })[] = [];
  for (const exerciseSets of byExercise.values()) {
    const bySession = new Map<string, { startedAt: number; date: string; best: DigestSet }>();
    for (const s of exerciseSets) {
      const cur = bySession.get(s.sessionId);
      if (!cur || s.weightKg > cur.best.weightKg || (s.weightKg === cur.best.weightKg && s.reps > cur.best.reps)) {
        bySession.set(s.sessionId, { startedAt: s.sessionStartedAt, date: s.date, best: s });
      }
    }
    const ordered = [...bySession.values()].sort((a, b) => a.startedAt - b.startedAt);
    const latest = ordered[ordered.length - 1];
    const prev = ordered.length > 1 ? ordered[ordered.length - 2] : null;
    const fmt = ({ best }: { best: DigestSet }): string => {
      if (best.exerciseType === 'duration') return `${formatSeconds(best.reps)} hold`;
      return best.weightKg > 0 ? `${kg(best.weightKg)} kg × ${best.reps}` : `bodyweight × ${best.reps}`;
    };
    lines.push({
      name: exerciseSets[0].exerciseName,
      sessions: ordered.length,
      latest: fmt(latest),
      previous: prev ? fmt(prev) : null,
      lastDate: latest.date,
      setCount: exerciseSets.length,
    });
  }
  return lines.sort((a, b) => b.setCount - a.setCount || a.name.localeCompare(b.name));
}

function trainingSection(input: CoachDigestInput, detail: Detail): string[] {
  const windowStart = addDaysISO(input.todayISO, -(TRAINING_WINDOW_DAYS - 1));
  const inWindow = input.sets.filter((s) => s.date >= windowStart && s.date <= input.todayISO);
  const lines = [`TRAINING (last ${TRAINING_WINDOW_DAYS} days)`];
  if (inWindow.length === 0) {
    lines.push('- No training logged in this window (this may mean no training, or not logging it).');
    return lines;
  }

  const sessionDates = new Map<string, string>();
  for (const s of inWindow) sessionDates.set(s.sessionId, s.date);
  const sessions = sessionDates.size;
  const lastSession = [...sessionDates.values()].sort().pop() as string;

  // Denominator: the days the user has actually been logging training. A
  // person who started 10 days ago must not have their weekly volume
  // divided by 4 weeks — that would invent four weeks of idle time.
  const firstEver = input.sets.reduce((min, s) => (s.date < min ? s.date : min), input.todayISO);
  const observedStart = firstEver > windowStart ? firstEver : windowStart;
  const observedDays = dayOffset(observedStart, input.todayISO) + 1;
  const weeks = Math.max(1, observedDays) / 7;
  const weeksLabel = firstEver > windowStart ? `${observedDays} days since the first logged session` : '4 weeks';

  lines.push(`- ${sessions} ${plural(sessions, 'session')} (~${r1(sessions / weeks)}/week over ${weeksLabel}); most recent ${lastSession}.`);

  const working = workingSets(inWindow);
  const setsByCategory = new Map<ExerciseCategory | 'other', number>();
  for (const s of working) {
    const key = s.category ?? 'other';
    setsByCategory.set(key, (setsByCategory.get(key) ?? 0) + 1 + s.segments.length);
  }
  const perWeek = CATEGORY_ORDER.filter((c) => c !== 'other' || setsByCategory.has('other')).map((c) => {
    const total = setsByCategory.get(c) ?? 0;
    return total === 0 ? `${c} 0 (none logged)` : `${c} ${r1(total / weeks)}`;
  });
  lines.push(`- Working sets per muscle group per week (warm-ups excluded, drop segments counted): ${perWeek.join(', ')}.`);

  const styled = working.filter((s) => s.setType && s.setType !== 'straight');
  if (styled.length > 0 && working.length > 0) {
    const counts = new Map<string, number>();
    for (const s of styled) counts.set(s.setType as string, (counts.get(s.setType as string) ?? 0) + 1);
    const parts = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${Math.round((c / working.length) * 100)}% ${t.replace('_', '-')}`);
    lines.push(`- Set styles (share of working sets): ${parts.join(', ')}.`);
  }
  const rpes = working.map((s) => s.rpe).filter((v): v is number => v !== null);
  if (rpes.length > 0) {
    lines.push(`- Average RPE ${r1(rpes.reduce((a, b) => a + b, 0) / rpes.length)} across the ${rpes.length} ${plural(rpes.length, 'set')} with RPE logged.`);
  }

  const prCap = detail === 'full' ? 6 : 3;
  const prs = recentPrs(input.sets, input.todayISO).slice(0, prCap);
  if (prs.length > 0) lines.push(`- Recent PRs: ${prs.map((p) => `${mmdd(p.date)} ${p.text}`).join('; ')}.`);

  const stalled = detectStalledLifts(input.sets, input.todayISO).slice(0, detail === 'full' ? 4 : 3);
  if (stalled.length > 0) {
    lines.push(
      `- Stalled lifts (no new best estimated 1RM for 3+ sessions and 14+ days): ${stalled
        .map((s) => `${s.name} — best ${kg(s.bestWeightKg)} kg × ${s.bestReps} (est. 1RM ${r0(s.bestE1rm)} kg) on ${s.lastImprovedOn}, ${s.sessionsSince} ${plural(s.sessionsSince, 'session')} since`)
        .join('; ')}.`
    );
  }

  const lifts = topLifts(input.sets, input.todayISO).slice(0, detail === 'full' ? 8 : 4);
  if (lifts.length > 0) {
    lines.push(
      `- Most-trained lifts, best working set latest session vs the one before: ${lifts
        .map((l) => `${l.name} (${l.sessions}x) ${l.latest}${l.previous ? ` vs ${l.previous}` : ''}`)
        .join('; ')}.`
    );
  }
  return lines;
}

// ─── Micronutrients ──────────────────────────────────────────────────────

function microsSection(input: CoachDigestInput, detail: Detail): string[] | null {
  if (!input.micros || input.micros.days.length === 0) return null;
  const start = addDaysISO(input.todayISO, -MICROS_WINDOW_DAYS);
  const days = input.micros.days.filter((d) => d.date >= start && d.date < input.todayISO && d.entriesWithData > 0);
  if (days.length === 0) return null;

  const entriesWith = days.reduce((a, d) => a + d.entriesWithData, 0);
  const entriesAll = input.micros.days.filter((d) => d.date >= start && d.date < input.todayISO).reduce((a, d) => a + d.entriesTotal, 0);
  const lines = [
    `MICRONUTRIENTS (average per day over the last ${MICROS_WINDOW_DAYS} days, using ONLY entries that had micronutrient data — so every figure is a lower bound, not the true intake)`,
    `- Coverage: ${days.length} of ${MICROS_WINDOW_DAYS} days have any data; ${entriesWith} of ${entriesAll} logged entries (${entriesAll > 0 ? r0((entriesWith / entriesAll) * 100) : 0}%) contributed.`,
  ];

  const sex = input.profile?.sex;
  const parts: string[] = [];
  const missing: string[] = [];
  for (const n of NUTRIENTS) {
    const values = days.map((d) => d.amounts[n.id]).filter((v): v is number => v !== undefined && Number.isFinite(v));
    if (values.length === 0) {
      missing.push(n.label);
      continue;
    }
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    const figure = avg >= 100 ? r0(avg) : avg >= 10 ? r1(avg) : r2(avg);
    let ref = '';
    if (n.reference && sex) {
      const target = n.reference[sex];
      ref = ` (${r0((avg / target) * 100)}% of ${target} ${n.unit}${n.kind === 'limit' ? ' limit' : ''})`;
    }
    parts.push(`${n.label} ${figure} ${n.unit}${ref}, ${values.length}/${MICROS_WINDOW_DAYS} days`);
  }
  if (parts.length > 0) lines.push(`- ${parts.join('; ')}.`);
  if (missing.length > 0 && detail === 'full') lines.push(`- No data at all for: ${missing.join(', ')}.`);
  return lines;
}

// ─── Data gaps ───────────────────────────────────────────────────────────

function dataGapsSection(input: CoachDigestInput, intake: IntakeSummary, hasMicrosSection: boolean): string[] {
  const gaps: string[] = [];
  if (intake.missingDates.length > 0) {
    gaps.push(`${intake.missingDates.length} of the last ${INTAKE_WINDOW_DAYS} days have no food logged (${intake.missingDates.map(mmdd).join(', ')}).`);
  }
  if (intake.partialDates.length > 0) {
    gaps.push(`${intake.partialDates.length} ${plural(intake.partialDates.length, 'day')} marked partial (${intake.partialDates.map(mmdd).join(', ')}); partial days' food is not in the averages.`);
  }
  const today = input.intake.find((d) => d.date === input.todayISO);
  if (today && (today.kcal > 0 || today.protein_g > 0)) gaps.push("Today's food is still being logged and is not included anywhere above.");

  const weightStart = addDaysISO(input.todayISO, -(INTAKE_WINDOW_DAYS - 1));
  const recentWeighIns = input.weights.filter((w) => w.date >= weightStart && w.date <= input.todayISO).length;
  if (recentWeighIns < INTAKE_WINDOW_DAYS / 2) {
    gaps.push(`Only ${recentWeighIns} weigh-ins in the last ${INTAKE_WINDOW_DAYS} days.`);
  }

  const trainStart = addDaysISO(input.todayISO, -(TRAINING_WINDOW_DAYS - 1));
  const trainedDays = new Set(input.sets.filter((s) => s.date >= trainStart && s.date <= input.todayISO).map((s) => s.date)).size;
  if (trainedDays === 0) gaps.push(`No training logged in the last ${TRAINING_WINDOW_DAYS} days.`);

  if (!input.microsAvailable) gaps.push('Micronutrient tracking is not available in this build, so there is no micronutrient data.');
  else if (!hasMicrosSection) gaps.push('No micronutrient data in the last 7 days (nothing logged with micronutrients).');
  else gaps.push('Micronutrient figures only cover entries that had data; foods without it are unknown, not zero.');

  if (input.detailsProblem) {
    gaps.push(
      `The user's details need checking in Settings → Your details (${input.detailsProblem}) Do not state a daily burn or calorie advice until they are fixed.`
    );
  } else if (!input.tdee) gaps.push('TDEE cannot be estimated yet.');
  else if (input.tdee.dataQuality !== 'stable') gaps.push(`TDEE estimate is still ${input.tdee.dataQuality}; the range is wide.`);

  if (input.photos && input.photos.count > 0) {
    gaps.push(
      `${input.photos.count} progress ${plural(input.photos.count, 'photo')} stored on the phone (${input.photos.firstISO ?? '?'} to ${input.photos.lastISO ?? '?'}). None are visible to you unless the user attaches them to a message.`
    );
  } else {
    gaps.push('No progress photos stored.');
  }
  return ['DATA GAPS', ...gaps.map((g) => `- ${g}`)];
}

// ─── Assembly ────────────────────────────────────────────────────────────

function assemble(input: CoachDigestInput, detail: Detail): string {
  const intake = summariseIntake(input);
  const micros = microsSection(input, detail);
  const sections: string[][] = [
    profileSection(input),
    engineSection(input),
    targetsSection(input),
    intakeSection(input, detail, intake),
    weightSection(input, detail),
    trainingSection(input, detail),
  ];
  if (micros) sections.push(micros);
  sections.push(dataGapsSection(input, intake, micros !== null));
  return sections.map((s) => s.join('\n')).join('\n\n');
}

const TRUNCATION_MARKER = '\n[digest truncated to fit the size limit]';

/**
 * Builds the digest. Full detail first; if that exceeds `maxChars`, the
 * compact form (no per-day lists, shorter lift lists); if even that is too
 * long, a hard cut at a line boundary with a visible marker.
 */
export function buildCoachDigest(input: CoachDigestInput, maxChars: number = MAX_DIGEST_CHARS): string {
  const full = assemble(input, 'full');
  if (full.length <= maxChars) return full;
  const compact = assemble(input, 'compact');
  if (compact.length <= maxChars) return compact;
  const room = Math.max(0, maxChars - TRUNCATION_MARKER.length);
  const cut = compact.slice(0, room);
  const lastBreak = cut.lastIndexOf('\n');
  return `${lastBreak > 0 ? cut.slice(0, lastBreak) : cut}${TRUNCATION_MARKER}`;
}
