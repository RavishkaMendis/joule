import { NO_STARTER_FACTS, starterPrompts } from '../starters';

describe('starterPrompts', () => {
  it('mentions nothing that has no data', () => {
    const out = starterPrompts(NO_STARTER_FACTS);
    expect(out.join(' ')).not.toMatch(/bench|stalled|losing|training|my protein/i);
    expect(out.length).toBeGreaterThan(0);
  });

  it('asks about losing only for a lose goal', () => {
    const gain = starterPrompts({ ...NO_STARTER_FACTS, hasWeighIns: true, goal: 'gain' });
    expect(gain).toEqual(['Am I gaining at a good rate?']);
    const cut = starterPrompts({ ...NO_STARTER_FACTS, hasWeighIns: true, goal: 'cut' });
    expect(cut).toEqual(['Am I losing at a good rate?']);
  });

  it('names a stalled lift only when there is one', () => {
    expect(starterPrompts({ ...NO_STARTER_FACTS, hasWorkouts: true })).toEqual(['How’s my training going?']);
    expect(starterPrompts({ ...NO_STARTER_FACTS, hasWorkouts: true, stalledLift: 'Squat' })).toEqual([
      'Why has my Squat stalled?',
    ]);
  });
});
