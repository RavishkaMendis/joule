// ═══════════════════════════════════════════════════════════════════════
// targetMath — "calories anchor, carbs absorb".
//
// The behaviour under test is the owner's own complaint, in their words:
// "right now I can add what ever calories I want in settings and then add
// what ever macros I want. that's not the science based method yea?"
//
// So the assertions below are mostly about what can NO LONGER happen:
// there is no input to this module that produces a carb figure which
// contradicts the calorie anchor, and there is no case where the four
// numbers silently stop adding up without a flag the screen can render.
// ═══════════════════════════════════════════════════════════════════════

import {
  deriveCarbsG,
  describeCarbDerivation,
  fatGToFit,
  isOverFunded,
  kcalToFit,
  overFundedKcal,
  remainingKcalForCarbs,
} from '../targetMath';
import { KCAL_PER_G_CARB, KCAL_PER_G_FAT, KCAL_PER_G_PROTEIN } from '../../engine/atwater';
import { computeTargets, derivedProteinAndFat, PROTEIN_G_PER_KG, FAT_FLOOR_G_PER_KG } from '../../engine/targets';
import type { TDEEResult, UserProfile } from '../../engine/types';

/**
 * A PRD §5-shaped worked example: 2.2 g/kg protein and the 0.8 g/kg fat
 * floor for a ~75 kg person cutting to 2,240 kcal. The carb figure these
 * imply is 255.5 g, not a round 220 — asserted as arithmetic rather than
 * written down as a literal, because a wrong literal here would silently
 * redefine what "absorbs the remainder" means.
 */
const KCAL = 2240;
const PROTEIN = 165;
const FAT = 62;

describe('deriveCarbsG — carbs are the remainder, and nothing else', () => {
  it('absorbs what protein and fat leave behind', () => {
    const expected = (KCAL - PROTEIN * 4 - FAT * 9) / 4;
    expect(expected).toBeCloseTo(255.5, 6);
    expect(deriveCarbsG(KCAL, PROTEIN, FAT)).toBeCloseTo(expected, 6);
  });

  it('THE OWNER\'S FIX: moving calories moves carbs and leaves protein and fat untouched', () => {
    const before = deriveCarbsG(2240, PROTEIN, FAT);
    const after = deriveCarbsG(2740, PROTEIN, FAT); // +500 kcal
    // 500 kcal of pure carbohydrate is 125 g — the whole change lands here.
    expect(after - before).toBeCloseTo(500 / KCAL_PER_G_CARB, 6);
  });

  it('the three macros always add back up to the calorie anchor exactly', () => {
    // This is the invariant the old four-independent-fields screen could
    // not hold. Swept rather than spot-checked, because the whole point is
    // that it holds for every input, not for a lucky one.
    for (const kcal of [1200, 1800, 2240, 3000, 4200]) {
      for (const proteinG of [0, 60, 165, 250]) {
        for (const fatG of [0, 20, 62, 120]) {
          if (isOverFunded(kcal, proteinG, fatG)) continue;
          const carbsG = deriveCarbsG(kcal, proteinG, fatG);
          const total = proteinG * 4 + carbsG * 4 + fatG * 9;
          expect(total).toBeCloseTo(kcal, 6);
        }
      }
    }
  });

  it('floors at 0 rather than returning a negative carb figure', () => {
    // 200 g protein + 100 g fat alone is 800 + 900 = 1,700 kcal, well over
    // this 1,200 kcal target.
    expect(deriveCarbsG(1200, 200, 100)).toBe(0);
    expect(remainingKcalForCarbs(1200, 200, 100)).toBeLessThan(0);
  });

  it('a zero-fat, zero-protein target puts the entire budget into carbs', () => {
    expect(deriveCarbsG(2000, 0, 0)).toBeCloseTo(500, 6);
  });

  it('exactly-funded (zero remainder) is 0 carbs, not over-funded', () => {
    const exactKcal = 100 * 4 + 50 * 9; // 850 kcal, fully consumed by P and F
    expect(deriveCarbsG(exactKcal, 100, 50)).toBe(0);
    expect(isOverFunded(exactKcal, 100, 50)).toBe(false);
    expect(overFundedKcal(exactKcal, 100, 50)).toBe(0);
  });

  it('reports "not over-funded" and 0 shortfall for ordinary targets', () => {
    expect(isOverFunded(KCAL, PROTEIN, FAT)).toBe(false);
    expect(overFundedKcal(KCAL, PROTEIN, FAT)).toBe(0);
  });

  // Called on every keystroke against fields being typed into, so a
  // half-typed or emptied field must produce a calm number, never NaN
  // rendered into the UI.
  it('is NaN-safe on every input', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(deriveCarbsG(bad, PROTEIN, FAT)).toBe(0);
      expect(deriveCarbsG(KCAL, bad, FAT)).toBe(0);
      expect(deriveCarbsG(KCAL, PROTEIN, bad)).toBe(0);
      expect(isOverFunded(bad, PROTEIN, FAT)).toBe(false);
      expect(overFundedKcal(bad, PROTEIN, FAT)).toBe(0);
    }
  });
});

describe('the over-funded case — measured, never silently corrected', () => {
  it('measures the exact overshoot', () => {
    // 200P (800) + 100F (900) = 1,700 against a 1,200 target → 500 over.
    expect(overFundedKcal(1200, 200, 100)).toBeCloseTo(500, 6);
    expect(isOverFunded(1200, 200, 100)).toBe(true);
  });

  it('offers the fat figure that would exactly fund it', () => {
    // 1,200 kcal − 800 kcal of protein = 400 kcal of fat = 44.4 g.
    expect(fatGToFit(1200, 200)).toBeCloseTo(400 / 9, 6);
    // And applying the offered correction actually resolves it — the two
    // halves of the offer are checked against each other rather than each
    // against a literal.
    const offeredFat = fatGToFit(1200, 200);
    expect(isOverFunded(1200, 200, offeredFat)).toBe(false);
    expect(deriveCarbsG(1200, 200, offeredFat)).toBeCloseTo(0, 6);
  });

  it('offers a 0 fat figure when protein ALONE over-funds — no fat reduction can fix it', () => {
    // 400 g protein is 1,600 kcal against a 1,200 target.
    expect(fatGToFit(1200, 400)).toBe(0);
    // ...and the caller can detect that, because the offered figure no
    // longer resolves the problem. Asserted so the offer can never be
    // presented as a fix that does nothing.
    expect(isOverFunded(1200, 400, 0)).toBe(true);
  });

  it('offers the calorie figure that exactly funds the macros', () => {
    expect(kcalToFit(200, 100)).toBeCloseTo(200 * 4 + 100 * 9, 6);
    const offeredKcal = kcalToFit(200, 100);
    expect(isOverFunded(offeredKcal, 200, 100)).toBe(false);
  });
});

describe('the Atwater factors are shared, not re-written', () => {
  it('targetMath derives carbs with the same 4 kcal/g the consistency check uses', () => {
    // If these ever diverge, a target could be produced by one set of
    // factors and checked against another — the exact failure the
    // constants were consolidated to prevent. Pinned by identity here.
    expect(KCAL_PER_G_PROTEIN).toBe(4);
    expect(KCAL_PER_G_CARB).toBe(4);
    expect(KCAL_PER_G_FAT).toBe(9);
    expect(deriveCarbsG(KCAL_PER_G_CARB * 100, 0, 0)).toBeCloseTo(100, 6);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// The derivation, written out for the screen.
//
// The layout change this line accompanies is the point: the targets screen
// used to show protein, fat and carbs as three equal columns, which states
// that they are three peer numbers. They are not — carbs are the OUTPUT of
// the other two against the calorie anchor. This string is that dependency
// made literal, so it has to be arithmetic a reader can check, not a
// summary.
// ═══════════════════════════════════════════════════════════════════════
describe('describeCarbDerivation', () => {
  it('writes out the equation with the numbers the owner actually set', () => {
    // 2,240 − 4×165 − 9×62 = 1,022 kcal → 256 g. Every figure the owner
    // typed appears in the line; nothing is summarised away.
    expect(describeCarbDerivation(2240, 165, 62)).toBe('2,240 − 4×165 − 9×62 = 1,022 kcal → 256 g');
  });

  it('prints the remainder SIGNED, so an over-funded target explains its own zero', () => {
    // Without the minus this reads "0 kcal → 0 g", which looks like a carb
    // target of zero rather than an arithmetic that does not fit. The sign
    // is the whole difference between those two statements.
    //
    // 155 g of fat, not 62: at 2,000 kcal with 165 g of protein the
    // remainder is positive until fat passes (2,000 − 660) / 9 ≈ 149 g, so
    // a smaller fat figure would test the ordinary case by mistake.
    const line = describeCarbDerivation(2000, 165, 155);
    expect(line).toBe('2,000 − 4×165 − 9×155 = −55 kcal → 0 g');
    expect(line).toContain('−55');
  });

  it('shows the same carb figure the screen renders, not a second arithmetic', () => {
    // The line and the big number beside it are one calculation. If this
    // ever fails, the screen is stating two different answers at once.
    for (const [kcal, p, f] of [
      [2240, 165, 62],
      [1800, 140, 50],
      [3000, 200, 90],
      [2000, 165, 62],
      [1500, 200, 10],
    ]) {
      expect(describeCarbDerivation(kcal, p, f)).toContain(`${Math.round(deriveCarbsG(kcal, p, f))} g`);
    }
  });

  it('groups thousands and never leaks a float, because it is set as figures', () => {
    const line = describeCarbDerivation(2240, 165.4, 61.6);
    expect(line).toContain('2,240');
    expect(line).not.toMatch(/\d\.\d/);
  });

  it('stays finite mid-typing, like every other function in this module', () => {
    // The screen calls this on every keystroke, including on a field the
    // user has just emptied. A "NaN kcal" caption would be the visible
    // result of an unguarded call.
    for (const line of [
      describeCarbDerivation(NaN, 165, 62),
      describeCarbDerivation(2240, NaN, 62),
      describeCarbDerivation(2240, 165, NaN),
    ]) {
      expect(line).not.toMatch(/NaN/);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════
// The structural guarantee: the screen's arithmetic and the engine's
// allocation are the same arithmetic. `computeTargets` never floors carbs
// (it shrinks fat instead, the one deliberate divergence), so the
// agreement holds for every target it produces that does not hit that
// branch — which is every ordinary target.
// ═══════════════════════════════════════════════════════════════════════
describe('computeTargets and targetMath agree', () => {
  function tdeeResult(tdee: number, smoothedWeightKg: number): TDEEResult {
    return {
      tdee,
      confidenceLow: tdee - 150,
      confidenceHigh: tdee + 150,
      trendKgPerWeek: 0,
      smoothedWeightKg,
      dataQuality: 'stable',
      daysOfData: 60,
      loggedDaysInWindow: 14,
    };
  }

  function profile(overrides: Partial<UserProfile> = {}): UserProfile {
    return {
      height_cm: 180,
      birth_year: 1990,
      sex: 'male',
      goal: 'cut',
      rate_kg_per_week: 0.5,
      activity_seed: 'moderately_active',
      protein_override: null,
      units: 'metric',
      ...overrides,
    };
  }

  // A seeded PRNG, never bare Math.random() — CLAUDE.md is explicit that
  // these must not flake, and a failure that cannot be reproduced is worse
  // than no test at all. mulberry32, same generator family the engine's
  // own calibration suite uses.
  function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('every non-over-funded computed target matches targetMath exactly (300 seeds)', () => {
    const rand = seeded(20260925);
    let checked = 0;

    for (let i = 0; i < 300; i++) {
      const smoothedWeightKg = 45 + rand() * 70; // 45-115 kg
      const tdee = 1400 + rand() * 2200; // 1,400-3,600 kcal
      const goal = (['cut', 'maintain', 'gain'] as const)[Math.floor(rand() * 3)];
      // Half the runs exercise the protein override path, since that is
      // the one input that can push a target into over-funding.
      const protein_override = rand() < 0.5 ? null : 60 + rand() * 250;

      const p = profile({ goal, protein_override });
      const result = computeTargets(tdeeResult(tdee, smoothedWeightKg), p);

      const derived = derivedProteinAndFat(smoothedWeightKg, p.goal);
      // The engine's fat is only its floor when the target can fund it.
      // Below that `computeTargets` shrinks fat instead (its one deliberate
      // divergence — see targetMath.ts's header), and targetMath does not
      // model that, so those runs are out of scope for an agreement test.
      //
      // Deliberately testing the FLOOR against the target, not the result's
      // own fat: the result's numbers are already reconciled by the time
      // they leave computeTargets, so testing those would never skip
      // anything and the assertion below would fail on exactly the runs it
      // was meant to exclude.
      if (isOverFunded(result.targetKcal, result.proteinG, derived.fatG)) continue;

      checked += 1;
      expect(result.carbsG).toBeCloseTo(deriveCarbsG(result.targetKcal, result.proteinG, result.fatG), 6);
      // And the formula the screen captions really is the one the engine used.
      expect(result.fatG).toBeCloseTo(derived.fatG, 6);
      if (p.protein_override === null) {
        expect(result.proteinG).toBeCloseTo(derived.proteinG, 6);
      } else {
        expect(result.proteinG).toBeCloseTo(p.protein_override, 6);
      }
    }

    // Guard against the sweep silently skipping everything and passing
    // vacuously — a green test that asserted nothing is the failure mode
    // a "continue" inside a loop invites.
    expect(checked).toBeGreaterThan(150);
  });

  it('the exported g/kg figures are the ones the derivation actually uses', () => {
    const weight = 80;
    expect(derivedProteinAndFat(weight, 'cut').proteinG).toBeCloseTo(PROTEIN_G_PER_KG.cut * weight, 6);
    expect(derivedProteinAndFat(weight, 'maintain').proteinG).toBeCloseTo(PROTEIN_G_PER_KG.maintain * weight, 6);
    expect(derivedProteinAndFat(weight, 'gain').proteinG).toBeCloseTo(PROTEIN_G_PER_KG.gain * weight, 6);
    expect(derivedProteinAndFat(weight, 'cut').fatG).toBeCloseTo(FAT_FLOOR_G_PER_KG * weight, 6);

    // PRD §5's stated figures — pinned so a typo in the table is caught.
    expect(PROTEIN_G_PER_KG.cut).toBe(2.2);
    expect(PROTEIN_G_PER_KG.maintain).toBe(1.6);
    expect(PROTEIN_G_PER_KG.gain).toBe(1.6);
    expect(FAT_FLOOR_G_PER_KG).toBe(0.8);
  });
});
