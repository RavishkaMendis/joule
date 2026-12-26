// Starter questions for an empty chat. Only ever ask about data that exists:
// "Why has my bench stalled?" means nothing with no workouts logged.

export type StarterFacts = {
  hasFood: boolean;
  hasWeighIns: boolean;
  goal: 'cut' | 'gain' | 'maintain' | null;
  hasWorkouts: boolean;
  /** A lift with no new best for a while, if any. */
  stalledLift: string | null;
};

export const NO_STARTER_FACTS: StarterFacts = {
  hasFood: false,
  hasWeighIns: false,
  goal: null,
  hasWorkouts: false,
  stalledLift: null,
};

export function starterPrompts(f: StarterFacts): string[] {
  const out: string[] = [];
  if (f.hasFood) out.push('How’s my protein been?');
  if (f.hasWeighIns && f.goal === 'cut') out.push('Am I losing at a good rate?');
  if (f.hasWeighIns && f.goal === 'gain') out.push('Am I gaining at a good rate?');
  if (f.hasWeighIns && f.goal === 'maintain') out.push('Is my weight holding steady?');
  if (f.hasWorkouts) out.push(f.stalledLift ? `Why has my ${f.stalledLift} stalled?` : 'How’s my training going?');
  if (out.length === 0) out.push('What should I log first?', 'How much protein do I need?');
  return out.slice(0, 3);
}
