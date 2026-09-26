import { computeMacroProgress, computeMacroRail } from '../macroProgress';

describe('computeMacroProgress', () => {
  it('returns null ratio and zero fill when there is no target yet', () => {
    const result = computeMacroProgress(33, null);
    expect(result.ratio).toBeNull();
    expect(result.fillFraction).toBe(0);
    expect(result.isOverTarget).toBe(false);
  });

  it('treats a non-finite or non-positive target the same as no target', () => {
    expect(computeMacroProgress(50, 0).ratio).toBeNull();
    expect(computeMacroProgress(50, -10).ratio).toBeNull();
    expect(computeMacroProgress(50, NaN).ratio).toBeNull();
  });

  it('computes a partial ratio under target', () => {
    const result = computeMacroProgress(33, 165);
    expect(result.ratio).toBeCloseTo(0.2);
    expect(result.fillFraction).toBeCloseTo(0.2);
    expect(result.isOverTarget).toBe(false);
  });

  it('reaching target exactly is "over" (>=) and fills completely, not "danger"', () => {
    const result = computeMacroProgress(165, 165);
    expect(result.ratio).toBeCloseTo(1);
    expect(result.fillFraction).toBe(1);
    expect(result.isOverTarget).toBe(true);
  });

  it('clamps fillFraction to 1 when over target, without capping the reported ratio', () => {
    const result = computeMacroProgress(220, 165);
    expect(result.ratio).toBeCloseTo(220 / 165);
    expect(result.fillFraction).toBe(1);
    expect(result.isOverTarget).toBe(true);
  });

  it('wildly over target still reports fillFraction 1, not a longer bar', () => {
    const result = computeMacroProgress(1650, 165);
    expect(result.fillFraction).toBe(1);
    expect(result.isOverTarget).toBe(true);
  });

  it('treats a negative or non-finite value as zero rather than a negative fill', () => {
    expect(computeMacroProgress(-5, 100).fillFraction).toBe(0);
    expect(computeMacroProgress(NaN, 100).fillFraction).toBe(0);
  });

  it('zero value under a real target is a valid, non-over start state', () => {
    const result = computeMacroProgress(0, 165);
    expect(result.ratio).toBe(0);
    expect(result.fillFraction).toBe(0);
    expect(result.isOverTarget).toBe(false);
  });
});

describe('computeMacroRail', () => {
  it('marks no target when there is none, rather than a tick at 0 or 1', () => {
    // A tick drawn at either end would claim a target exists. There is no
    // target yet on a fresh install — the rail must simply not mark one.
    expect(computeMacroRail(33, null).targetFraction).toBeNull();
    expect(computeMacroRail(33, 0).targetFraction).toBeNull();
    expect(computeMacroRail(33, -5).targetFraction).toBeNull();
    expect(computeMacroRail(33, NaN).targetFraction).toBeNull();
  });

  it('pins the tick to the end while at or under target — a stable rail', () => {
    // The domain never shrinks below the target, so an ordinary day's rail
    // does not rescale as the day goes on. Half-eaten looks half-eaten.
    expect(computeMacroRail(0, 200).targetFraction).toBe(1);
    expect(computeMacroRail(100, 200).targetFraction).toBe(1);
    expect(computeMacroRail(200, 200).targetFraction).toBe(1);

    expect(computeMacroRail(0, 200).fillFraction).toBe(0);
    expect(computeMacroRail(100, 200).fillFraction).toBeCloseTo(0.5);
    expect(computeMacroRail(200, 200).fillFraction).toBe(1);
  });

  it('moves the tick inward once over target, so it still marks something', () => {
    // This is the entire reason this function exists instead of reusing
    // `fillFraction`. At 300 against a target of 200 the domain becomes
    // 300: the fill is full and the tick sits two-thirds along, which is
    // where the target was. Under the clamped version the tick would be
    // pinned at the end and would mark nothing.
    const rail = computeMacroRail(300, 200);
    expect(rail.fillFraction).toBe(1);
    expect(rail.targetFraction).toBeCloseTo(200 / 300);
    expect(rail.targetFraction).toBeLessThan(1);
  });

  it('never lets the tick reach 0, however far over the value is', () => {
    // A tick at 0 would read as "your target is nothing", which is worse
    // than no tick. It asymptotes toward the left edge and stops.
    const rail = computeMacroRail(20000, 200);
    expect(rail.targetFraction).toBeGreaterThan(0);
    expect(rail.fillFraction).toBe(1);
  });

  it('treats a negative or non-finite value as zero, like the progress helper', () => {
    expect(computeMacroRail(-5, 100).fillFraction).toBe(0);
    expect(computeMacroRail(NaN, 100).fillFraction).toBe(0);
  });

  it('agrees with computeMacroProgress for everything at or under target', () => {
    // The two must not disagree in the range where both are defined —
    // they only diverge above the target, and only in the tick's position.
    for (const value of [0, 25, 100, 199, 200]) {
      const rail = computeMacroRail(value, 200);
      const progress = computeMacroProgress(value, 200);
      expect(rail.fillFraction).toBeCloseTo(progress.fillFraction);
      expect(rail.targetFraction).toBe(1);
    }
  });
});
