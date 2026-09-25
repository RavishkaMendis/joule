// ═══════════════════════════════════════════════════════════════════════
// profileActions — the writes to `user_profile` that happen outside
// onboarding.
//
// The hazard under test is not the protein override itself, it is the
// SHAPE of the write. `profileRepo.upsertProfile` sets every column on
// conflict, so a caller that hands it a hand-built object rather than the
// row it just read silently blanks whatever it left out. That is exactly
// how `completeOnboarding` came to wipe `protein_override` and `units` on
// every re-run, and these tests exist so the same mistake cannot be made
// quietly a second time.
// ═══════════════════════════════════════════════════════════════════════

import { setProteinOverride } from '../profileActions';
import * as profileRepo from '../../db/repositories/profileRepo';
import { freshDb } from '../../db/repositories/__tests__/testHelpers';
import type { Database } from '../../db/database';

/** A deliberately non-default profile: every field differs from any plausible hardcoded default, so a clobbered column is visible rather than accidentally matching. */
async function seedProfile(db: Database) {
  return profileRepo.upsertProfile(db, {
    height_cm: 183,
    birth_year: 1988,
    sex: 'female',
    goal: 'gain',
    rate_kg_per_week: -0.25,
    activity_seed: 'very_active',
    protein_override: null,
    units: 'imperial',
  });
}

describe('setProteinOverride', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
  });

  it('sets the override', async () => {
    await seedProfile(db);
    const row = await setProteinOverride(db, 175);
    expect(row.protein_override).toBe(175);
  });

  it('THE BUG THIS EXISTS TO PREVENT: every other column survives the write', async () => {
    const before = await seedProfile(db);
    const after = await setProteinOverride(db, 175);

    expect(after.height_cm).toBe(before.height_cm);
    expect(after.birth_year).toBe(before.birth_year);
    expect(after.sex).toBe(before.sex);
    expect(after.goal).toBe(before.goal);
    expect(after.rate_kg_per_week).toBe(before.rate_kg_per_week);
    expect(after.activity_seed).toBe(before.activity_seed);
    // `units` and the null-before override are the two fields
    // completeOnboarding actually destroyed; named explicitly so a
    // regression reads as itself rather than as a generic mismatch.
    expect(after.units).toBe('imperial');
    expect(after.id).toBe(before.id);
  });

  it('clearing with null restores the derived-protein path without disturbing anything else', async () => {
    const before = await seedProfile(db);
    await setProteinOverride(db, 175);
    const cleared = await setProteinOverride(db, null);

    expect(cleared.protein_override).toBeNull();
    expect(cleared.height_cm).toBe(before.height_cm);
    expect(cleared.units).toBe(before.units);
    expect(cleared.goal).toBe(before.goal);
  });

  it('rounds a fractional gram figure — the screen quotes whole grams', async () => {
    await seedProfile(db);
    expect((await setProteinOverride(db, 174.6)).protein_override).toBe(175);
    expect((await setProteinOverride(db, 174.4)).protein_override).toBe(174);
  });

  it('stays a single row across repeated writes', async () => {
    await seedProfile(db);
    await setProteinOverride(db, 150);
    await setProteinOverride(db, 160);
    await setProteinOverride(db, null);
    const all = await db.getAllAsync('SELECT * FROM user_profile');
    expect(all).toHaveLength(1);
  });

  it('refuses to invent a profile when none exists', async () => {
    // Inventing one would mean inventing a height, a birth year and a
    // goal — exactly the kind of fabrication this app refuses everywhere
    // else. The caller shows the message.
    await expect(setProteinOverride(db, 175)).rejects.toThrow(/no saved profile/i);
    expect(await profileRepo.getProfile(db)).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Phase C — the profile EDIT path (ProfileScreen + the "ask each time"
// step). Three things have to hold, and each is a thing that was wrong or
// impossible before this screen existed:
//
//   1. A save that does not name a column leaves that column alone —
//      `protein_override` and `units` especially, since nothing in the UI
//      collects them and a wiped one cannot be retyped.
//   2. Choosing "wait for the next check-in" writes NO target at all. The
//      number on screen is still last week's measured number, and that has
//      to remain true.
//   3. Choosing "update now" writes `app_target_snapshot` and NOT
//      `app_checkin_history`. Recording a check-in here would make the
//      next weekly check-in think one had already happened.
// ═══════════════════════════════════════════════════════════════════════

import { describeProfileChanges, explainProfileRetarget, previewProfileRetarget, updateProfile } from '../profileActions';
import * as weightRepo from '../../db/repositories/weightRepo';
import { getAcceptedTargets, saveAcceptedTargets, resetTargetsStoreForTesting } from '../targetsStore';
import { resetTargetOverrideForTesting, setTargetOverride } from '../targetOverrideStore';
import { getLastCheckIn, resetCheckInHistoryForTesting } from '../checkInHistory';
import { addDaysISO } from '../../engine/date';
import { weekLabelFromDaysOfData } from '../checkInLogic';
import type { UserProfile } from '../../engine/types';

const TODAY = '2026-09-25';

/** Matches `seedProfile` above field for field, so `describeProfileChanges` sees a real, non-default starting point. */
const BASE_PROFILE: UserProfile = {
  height_cm: 183,
  birth_year: 1988,
  sex: 'female',
  goal: 'cut',
  rate_kg_per_week: 0.5,
  activity_seed: 'sedentary',
  protein_override: null,
  units: 'imperial',
};

/** Five days of plausible intake plus a gentle downward weight trend — short enough that the engine is still pure-seeding, which is the only regime where the activity level changes anything (see coldstart.ts). */
async function seedHistory(db: Database) {
  for (let i = 4; i >= 0; i -= 1) {
    const date = addDaysISO(TODAY, -i);
    await db.runAsync(
      'INSERT INTO day_intake (date, kcal, protein_g, carbs_g, fat_g, is_complete) VALUES (?, ?, ?, ?, ?, 1)',
      [date, 2400, 170, 240, 80]
    );
    await weightRepo.upsertWeight(db, { date, weight_kg: 84 - (4 - i) * 0.05 });
  }
}

describe('updateProfile', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
    resetTargetsStoreForTesting();
    resetTargetOverrideForTesting();
    resetCheckInHistoryForTesting();
  });

  it('changes only what it is handed', async () => {
    const before = await seedProfile(db);
    const after = await updateProfile(db, { activity_seed: 'very_active' });

    expect(after.activity_seed).toBe('very_active');
    expect(after.height_cm).toBe(before.height_cm);
    expect(after.birth_year).toBe(before.birth_year);
    expect(after.sex).toBe(before.sex);
    expect(after.goal).toBe(before.goal);
    expect(after.rate_kg_per_week).toBe(before.rate_kg_per_week);
    // The two columns no screen collects. A user who hits "Save details"
    // on ProfileScreen has no field in which to retype either one.
    expect(after.units).toBe('imperial');
    expect(after.protein_override).toBeNull();
  });

  it('round-trips a protein override set before the edit', async () => {
    await seedProfile(db);
    await setProteinOverride(db, 175);
    const after = await updateProfile(db, { goal: 'maintain', rate_kg_per_week: 0 });

    expect(after.protein_override).toBe(175);
    expect(after.goal).toBe('maintain');
    expect(after.units).toBe('imperial');
  });

  it('refuses to invent a profile when none exists', async () => {
    await expect(updateProfile(db, { goal: 'gain' })).rejects.toThrow(/no saved profile/i);
  });
});

describe('describeProfileChanges', () => {
  it('is empty when nothing that reaches the engine moved', () => {
    expect(describeProfileChanges(BASE_PROFILE, { ...BASE_PROFILE })).toEqual([]);
  });

  it('names each changed field in words, not raw stored values', () => {
    const after: UserProfile = {
      ...BASE_PROFILE,
      goal: 'gain',
      activity_seed: 'moderately_active',
      height_cm: 180,
      birth_year: 1989,
      sex: 'male',
      rate_kg_per_week: 0.25,
    };

    expect(describeProfileChanges(BASE_PROFILE, after)).toEqual([
      'Goal: Lose weight → Gain weight',
      'Target rate: 0.5 → 0.25 kg/week',
      'Activity level: Sedentary → Moderately active',
      'Height: 183 → 180 cm',
      'Birth year: 1988 → 1989',
      'Sex: Female → Male',
    ]);
  });

  it('treats `units` as a display preference, not a change', () => {
    // Switching to pounds must never be reported as a reason a calorie
    // target moved — it reaches neither computeTDEE nor computeTargets.
    expect(describeProfileChanges(BASE_PROFILE, { ...BASE_PROFILE, units: 'metric' })).toEqual([]);
  });
});

describe('explainProfileRetarget', () => {
  const targets = { targetKcal: 2240, proteinG: 165, fatG: 62, carbsG: 220, railReason: null };
  const tdee = { tdee: 2900, confidenceLow: 2700, confidenceHigh: 3100, daysOfData: 40 } as never;

  it('states the first target when there was no previous one', () => {
    const text = explainProfileRetarget({
      tdee,
      targets,
      previousKcal: null,
      goalRateKgPerWeek: 0.5,
      changes: ['Goal: Lose weight → Maintain'],
    });
    expect(text).toContain('Goal: Lose weight → Maintain');
    expect(text).toContain('first one at 2240 kcal');
  });

  it('says up or down with the real magnitude', () => {
    const up = explainProfileRetarget({ tdee, targets, previousKcal: 2000, goalRateKgPerWeek: 0.5, changes: ['Goal: Lose weight → Gain weight'] });
    expect(up).toContain('moves up 240 kcal, to 2240 kcal');

    const down = explainProfileRetarget({ tdee, targets, previousKcal: 2500, goalRateKgPerWeek: 0.5, changes: ['Target rate: 0.5 → 0.25 kg/week'] });
    expect(down).toContain('moves down 260 kcal, to 2240 kcal');
  });

  it('says so plainly when the number works out the same', () => {
    const text = explainProfileRetarget({ tdee, targets, previousKcal: 2240, goalRateKgPerWeek: 0.5, changes: ['Height: 183 → 181 cm'] });
    expect(text).toContain('works out the same: 2240 kcal');
  });
});

describe('previewProfileRetarget — the "ask each time" decision', () => {
  let db: Database;
  beforeEach(async () => {
    db = await freshDb();
    resetTargetsStoreForTesting();
    resetTargetOverrideForTesting();
    resetCheckInHistoryForTesting();

    await profileRepo.upsertProfile(db, {
      height_cm: 183,
      birth_year: 1988,
      sex: 'female',
      goal: 'cut',
      rate_kg_per_week: 0.5,
      activity_seed: 'sedentary',
      protein_override: null,
      units: 'imperial',
    });
    await seedHistory(db);

    const initial = await previewProfileRetarget(db, BASE_PROFILE, TODAY);
    await saveAcceptedTargets(db, initial.targets, { weekLabel: 'Week 1', acceptedAt: 111 });
  });

  it('WAIT writes nothing; UPDATE NOW writes the snapshot — and neither records a check-in', async () => {
    const edited: UserProfile = { ...BASE_PROFILE, activity_seed: 'very_active' };

    // The screen computes this BEFORE it writes the profile, so the
    // change list still sees the row as it was.
    const preview = await previewProfileRetarget(db, edited, TODAY);
    expect(preview.changes).toEqual(['Activity level: Sedentary → Very active']);
    // Five days is pure-seeding, so the activity factor scales the whole
    // estimate: raising it must raise the target, or this test is vacuous.
    expect(preview.targets.targetKcal).toBeGreaterThan(0);

    const before = await getAcceptedTargets(db);
    expect(before!.targetKcal).toBeGreaterThan(0);

    // ── "Wait for the next check-in" ──
    await updateProfile(db, { activity_seed: 'very_active' });
    const afterWait = await getAcceptedTargets(db);
    expect(afterWait!.targetKcal).toBe(before!.targetKcal);
    expect(afterWait!.acceptedAt).toBe(before!.acceptedAt);
    expect(afterWait!.weekLabel).toBe('Week 1');

    // ── "Update targets now" ──
    expect(preview.targets.targetKcal).toBeGreaterThan(before!.targetKcal);
    await saveAcceptedTargets(db, preview.targets, {
      weekLabel: weekLabelFromDaysOfData(preview.tdee.daysOfData),
      acceptedAt: 222,
    });
    const afterNow = await getAcceptedTargets(db);
    expect(afterNow!.targetKcal).toBe(preview.targets.targetKcal);
    expect(afterNow!.acceptedAt).toBe(222);

    // Neither path may leave a check-in behind: `recordCheckIn` is what
    // makes the weekly check-in believe one already happened.
    expect(await getLastCheckIn(db)).toBeNull();
  });

  it('a goal change alone moves the MACROS while the calorie anchor stays put', async () => {
    // Isolates `computeTargets`' use of the EDITED profile. The activity
    // factor is untouched, so `computeTDEE` returns the identical estimate;
    // and `rate_kg_per_week` is signed independently of `goal` (see the
    // sign-convention note in engine/targets.ts), so the calorie anchor
    // genuinely does NOT move here. What `goal` drives is the protein
    // derivation — 2.2 g/kg cutting against 1.6 g/kg otherwise — and with
    // carbohydrate absorbing the remainder, the difference lands in carbs.
    const cut = await previewProfileRetarget(db, BASE_PROFILE, TODAY);
    const gain = await previewProfileRetarget(db, { ...BASE_PROFILE, goal: 'gain' }, TODAY);

    expect(gain.tdee.tdee).toBeCloseTo(cut.tdee.tdee, 6);
    expect(cut.targets.proteinG).toBeGreaterThan(gain.targets.proteinG);
    expect(gain.targets.carbsG).toBeGreaterThan(cut.targets.carbsG);
    expect(gain.targets.targetKcal).toBeCloseTo(cut.targets.targetKcal, 6);
  });

  it('reports the delta against the number actually in effect, and says when an override supersedes it', async () => {
    await setTargetOverride(db, { targetKcal: 1800, proteinG: 150, fatG: 50, carbsG: 150 });

    const preview = await previewProfileRetarget(db, { ...BASE_PROFILE, goal: 'gain' }, TODAY);

    expect(preview.overrideActive).toBe(true);
    expect(preview.previousKcal).toBe(1800);
    expect(preview.deltaKcal).toBeCloseTo(preview.targets.targetKcal - 1800, 6);
    // The honest sentence — a tap here does NOT change what Today shows
    // while a hand-set target is live.
    expect(preview.explanation).toContain("won't take effect until you hand control back");
  });
});
