import {
  MAX_DIGEST_CHARS,
  buildCoachDigest,
  detectStalledLifts,
  estimateDigestTokens,
  type CoachDigestInput,
} from '../digest';
import { addDaysISO } from '../../../engine/date';
import { realisticInput, realisticSets, TODAY } from './coachFixtures';

function section(digest: string, name: string): string {
  const blocks = digest.split('\n\n');
  const hit = blocks.find((b) => b.startsWith(name));
  if (!hit) throw new Error(`no ${name} section in:\n${digest}`);
  return hit;
}

describe('buildCoachDigest — sections', () => {
  const digest = buildCoachDigest(realisticInput());

  it('has every section the coach prompt documents, in order', () => {
    const order = ['PROFILE', 'ENGINE', 'TARGETS', 'INTAKE', 'WEIGHT', 'TRAINING', 'MICRONUTRIENTS', 'DATA GAPS'];
    const positions = order.map((s) => digest.indexOf(`\n${s}`) === -1 ? digest.indexOf(s) : digest.indexOf(`\n${s}`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('reports TDEE as a range, with the engine quality and the weight trend', () => {
    const engine = section(digest, 'ENGINE');
    expect(engine).toContain('2650');
    expect(engine).toContain('2480–2820');
    expect(engine).toContain('converging');
    expect(engine).toContain('-0.42 kg/week');
  });

  it('states that exercise calories are already inside the measured TDEE', () => {
    expect(section(digest, 'ENGINE')).toMatch(/exercise is already inside it/);
  });

  it('reports measured targets as the ones in effect when there is no override', () => {
    const targets = section(digest, 'TARGETS');
    expect(targets).toContain('in effect: MEASURED');
    expect(targets).toContain('2250 kcal');
    expect(targets).toContain('g per kg');
  });

  it('reports a manual override as MANUAL and shows the measured number is not in effect', () => {
    const d = buildCoachDigest(
      realisticInput({
        targetsAreManual: true,
        effectiveTargets: { kcal: 2100, proteinG: 200, fatG: 60, carbsG: 200 },
      })
    );
    const targets = section(d, 'TARGETS');
    expect(targets).toContain('MANUAL');
    expect(targets).toContain('NOT in effect');
    expect(targets).toContain('2100 kcal');
    expect(targets).toContain('Measured (last check-in, 2026-11-09): 2250 kcal');
  });

  it('summarises training: sessions, sets per muscle group, set styles, PRs and the most-trained lifts', () => {
    const training = section(digest, 'TRAINING');
    expect(training).toMatch(/\d+ sessions/);
    for (const g of ['chest', 'back', 'legs', 'shoulders', 'arms']) expect(training).toContain(g);
    expect(training).toContain('core 0 (none logged)');
    expect(training).toMatch(/Set styles/);
    expect(training).toMatch(/drop/);
    expect(training).toMatch(/Most-trained lifts/);
  });

  it('flags the stalled lift and not the ones that are progressing', () => {
    const training = section(digest, 'TRAINING');
    expect(training).toMatch(/Stalled lifts.*Bench Press/);
    expect(training).not.toMatch(/Stalled lifts[^\n]*Back Squat/);
  });

  it('gives micronutrients as lower-bound averages with coverage', () => {
    const micros = section(digest, 'MICRONUTRIENTS');
    expect(micros).toContain('lower bound');
    expect(micros).toContain('Coverage: 4 of 7 days');
    expect(micros).toMatch(/Fibre/);
    expect(micros).toMatch(/Sodium .*limit/);
  });
});

describe('buildCoachDigest — missing data is never imputed', () => {
  const digest = buildCoachDigest(realisticInput());
  const intake = section(digest, 'INTAKE');

  it('counts unlogged and partial days separately from complete days', () => {
    expect(intake).toContain('11 complete days, 1 partial, 2 not logged');
  });

  it('prints unlogged days as gaps, not zeros', () => {
    const perDay = intake.split('\n').find((l) => l.startsWith('- Per day')) ?? '';
    expect(perDay).toContain(`${addDaysISO(TODAY, -3).slice(5)} —`);
    expect(perDay).toContain(`${addDaysISO(TODAY, -9).slice(5)} —`);
    expect(perDay).not.toMatch(/ 0\/0/);
  });

  it('leaves partial days and unlogged days out of every average', () => {
    const base = realisticInput();
    const complete = base.intake.filter((d) => d.is_complete && d.date !== TODAY);
    const mean = Math.round(complete.reduce((a, d) => a + d.kcal, 0) / complete.length);
    expect(intake).toContain(`${mean} kcal`);
  });

  it("excludes today's in-progress food and says so", () => {
    expect(intake).toContain('excluding today');
    expect(section(digest, 'DATA GAPS')).toContain("Today's food is still being logged");
  });

  it('lists the gaps by date in DATA GAPS', () => {
    const gaps = section(digest, 'DATA GAPS');
    expect(gaps).toContain('2 of the last 14 days have no food logged');
    expect(gaps).toContain('marked partial');
  });

  it('says there are no averages (rather than printing zeros) when nothing is logged', () => {
    const d = buildCoachDigest(realisticInput({ intake: [] }));
    const i = section(d, 'INTAKE');
    expect(i).toContain('0 complete days, 0 partial, 14 not logged');
    expect(i).toContain('no averages');
    expect(i).not.toMatch(/Averages over/);
  });

  it('treats an all-zero rollup row as not logged, like the engine does', () => {
    const base = realisticInput();
    const yesterday = addDaysISO(TODAY, -1);
    const intakeRows = base.intake.map((r) => (r.date === yesterday ? { ...r, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 } : r));
    const d = buildCoachDigest({ ...base, intake: intakeRows });
    expect(section(d, 'INTAKE')).toContain('10 complete days, 1 partial, 3 not logged');
  });

  it('says so when there is no training, no weigh-ins, no micronutrients, no TDEE and no profile', () => {
    const d = buildCoachDigest(
      realisticInput({ sets: [], weights: [], micros: null, microsAvailable: false, tdee: null, profile: null, photos: null })
    );
    expect(section(d, 'TRAINING')).toContain('No training logged');
    expect(section(d, 'WEIGHT')).toContain('No weigh-ins');
    expect(section(d, 'PROFILE')).toContain('No profile');
    expect(section(d, 'ENGINE')).toContain('No TDEE estimate yet');
    const gaps = section(d, 'DATA GAPS');
    expect(gaps).toContain('Micronutrient tracking is not available in this build');
    expect(gaps).toContain('No progress photos stored');
    expect(d).not.toContain('MICRONUTRIENTS');
  });

  it('distinguishes "micronutrient store exists but nothing logged" from "not built"', () => {
    const d = buildCoachDigest(realisticInput({ micros: null, microsAvailable: true }));
    expect(d).not.toContain('MICRONUTRIENTS (');
    expect(section(d, 'DATA GAPS')).toContain('No micronutrient data in the last 7 days');
  });

  it('divides weekly training volume by the days actually logged, not by four weeks', () => {
    const recent = realisticSets().filter((s) => s.date >= addDaysISO(TODAY, -9));
    const d = buildCoachDigest(realisticInput({ sets: recent }));
    expect(section(d, 'TRAINING')).toMatch(/over \d+ days since the first logged session/);
  });

  it('mentions photos only as a count and dates — never the images', () => {
    const gaps = section(buildCoachDigest(realisticInput()), 'DATA GAPS');
    expect(gaps).toContain('6 progress photos stored');
    expect(gaps).toContain('unless the user attaches them');
  });
});

describe('buildCoachDigest — size bound', () => {
  it('stays under the cap (~2,500 tokens) on a realistic fixture', () => {
    const d = buildCoachDigest(realisticInput());
    expect(d.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS);
    expect(estimateDigestTokens(d)).toBeLessThanOrEqual(2500);
  });

  it('drops optional detail before cutting anything', () => {
    const full = buildCoachDigest(realisticInput(), 100000);
    const tight = buildCoachDigest(realisticInput(), full.length - 50);
    expect(tight.length).toBeLessThan(full.length);
    expect(tight).not.toContain('[digest truncated');
    expect(tight).toContain('DATA GAPS');
    expect(tight).not.toContain('- Per day');
  });

  it('truncates with a visible marker, on a line boundary, if even the compact form is too long', () => {
    const d = buildCoachDigest(realisticInput(), 900);
    expect(d.length).toBeLessThanOrEqual(900);
    expect(d).toContain('[digest truncated to fit the size limit]');
  });

  it('stays bounded with a very large exercise history', () => {
    const many = [] as CoachDigestInput['sets'];
    for (let i = 0; i < 60; i++) {
      for (const s of realisticSets().slice(0, 40)) many.push({ ...s, exerciseId: `${s.exerciseId}-${i}`, exerciseName: `${s.exerciseName} variation ${i}` });
    }
    const d = buildCoachDigest(realisticInput({ sets: many }));
    expect(d.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS);
  });

  it('reports the size of the realistic fixture (informational)', () => {
    const d = buildCoachDigest(realisticInput());
    // Printed so a change that bloats the digest is visible in test output.
    console.log(`coach digest on realistic fixture: ${d.length} chars, ~${estimateDigestTokens(d)} tokens`);
    expect(d.length).toBeGreaterThan(500);
  });
});

describe('detectStalledLifts', () => {
  it('needs 4 sessions, 3 without improvement, and 14 days — a short flat patch is not a stall', () => {
    const bench = realisticSets().filter((s) => s.exerciseId === 'bench');
    // Keep only the last 9 days of bench: at most 2 sessions → never "stalled".
    const recent = bench.filter((s) => s.date >= addDaysISO(TODAY, -9));
    expect(detectStalledLifts(recent, TODAY)).toEqual([]);
  });

  it('ignores sets above 12 reps for the estimate, so a light high-rep set cannot mask a stall', () => {
    const bench = realisticSets().filter((s) => s.exerciseId === 'bench' && !s.isWarmup);
    const sessions = [...new Set(bench.map((s) => s.sessionId))];
    const lastSession = sessions[sessions.length - 1];
    const withJunk = [...bench, { ...bench[0], sessionId: lastSession, date: bench[bench.length - 1].date, sessionStartedAt: bench[bench.length - 1].sessionStartedAt + 1, weightKg: 60, reps: 40 }];
    expect(detectStalledLifts(withJunk, TODAY).map((s) => s.name)).toContain('Bench Press');
  });

  it('does not flag a lift that has not been trained in the window', () => {
    const old = realisticSets().filter((s) => s.exerciseId === 'bench' && s.date < addDaysISO(TODAY, -40));
    expect(detectStalledLifts(old, TODAY)).toEqual([]);
  });

  it('does not assess bodyweight-only lifts', () => {
    const bw = realisticSets()
      .filter((s) => s.exerciseId === 'bench')
      .map((s) => ({ ...s, weightKg: 0 }));
    expect(detectStalledLifts(bw, TODAY)).toEqual([]);
  });
});

describe('digest honesty for new and young users', () => {
  it('flags a possible under-18 from the birth year', () => {
    const young = { ...realisticInput().profile!, birth_year: Number(TODAY.slice(0, 4)) - 18 };
    expect(buildCoachDigest(realisticInput({ profile: young }))).toContain('under-18 rule');
    expect(buildCoachDigest(realisticInput())).not.toContain('under-18 rule');
  });

  it('does not call a formula guess measured', () => {
    const d = buildCoachDigest(realisticInput({ tdee: { ...realisticInput().tdee!, loggedDaysInWindow: 0 } }));
    expect(d).toContain('FIRST ESTIMATE');
    expect(d).not.toContain('TDEE is MEASURED');
  });
});

describe('digest with unusable stored details', () => {
  it('gives no burn figure and says the details need checking', () => {
    const d = buildCoachDigest(realisticInput({ tdee: null, detailsProblem: 'Enter your height in cm.' }));
    expect(section(d, 'ENGINE')).not.toMatch(/kcal/);
    expect(section(d, 'DATA GAPS')).toContain('details need checking');
  });
});

describe('a timed exercise', () => {
  it('is reported as a hold in time, never as reps', () => {
    const base = { exerciseId: 'plank', exerciseName: 'Plank', category: 'core' as const, exerciseType: 'duration', weightKg: 0, isWarmup: false, setType: 'straight', rpe: null, segments: [] };
    const sets = [
      { ...base, sessionId: 'a', date: addDaysISO(TODAY, -8), sessionStartedAt: 1, reps: 60 },
      { ...base, sessionId: 'b', date: addDaysISO(TODAY, -1), sessionStartedAt: 2, reps: 90 },
    ];
    const training = section(buildCoachDigest({ ...realisticInput(), sets }), 'TRAINING');
    expect(training).toContain('longest hold 1:30 (was 1:00)');
    expect(training).toContain('1:30 hold vs 1:00 hold');
    expect(training).not.toMatch(/90 reps|× 90/);
  });
});
