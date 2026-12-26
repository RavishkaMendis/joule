// ═══════════════════════════════════════════════════════════════════════
// infoCopy — every ⓘ explanation in Joule, in one place.
//
// The rule for what goes here: text that explains a WORD, a FORMULA or HOW
// SOMETHING WORKS sits behind an ⓘ. Text whose absence would let someone save
// a wrong number, lose data, or not know what is being sent stays visible on
// the screen (raw vs cooked weight, "calories don't match", what a delete
// removes, what goes to AI, why a target moved).
//
// Write for a friend who has never tracked anything: short sentences, no
// formulas unless asked for, no names of our own documents or code.
// ═══════════════════════════════════════════════════════════════════════

export type InfoTopic = { title: string; body: readonly string[] };

export const INFO = {
  dailyBurn: {
    title: 'Daily burn',
    body: [
      'The calories your body uses in a day, everything included: resting, moving and training. It’s often called TDEE.',
      'Joule works it out from what you log and how your weight changes, so it’s yours, not an average.',
      'The ± is how sure Joule is. It starts wide and narrows as you log food and weigh in. Expect about six weeks for a number you can lean on.',
    ],
  },
  firstEstimate: {
    title: 'First estimate',
    body: [
      'Until there are about two weeks of logging, this comes from your height, weight, age and activity.',
      'After about three weeks it comes only from your own data.',
    ],
  },
  energyBalance: {
    title: 'Energy balance',
    body: [
      'What you ate compared with what you burned.',
      'The shaded gap is the difference for that day. Dashed parts are from your first weeks, when your daily burn was still an estimate, so no gap is shaded.',
      'Days you didn’t log are left blank. They’re never counted as zero.',
    ],
  },
  weeklySummary: {
    title: 'Weekly summary',
    body: ['~ marks weeks where your daily burn was still an estimate.', 'Averages only use the days you logged.'],
  },
  weightTrend: {
    title: 'Weight trend',
    body: [
      'Weight jumps around with water, salt and sleep. Dots are your weigh-ins; the line is the trend underneath them.',
      'Joule uses the line, so one heavy morning won’t move your target.',
    ],
  },
  proteinConsistency: {
    title: 'Protein',
    body: ['How close you got to your protein target on the days you logged. 90% or more counts as reaching it.'],
  },
  dataQuality: {
    title: 'How your food was logged',
    body: [
      'A scanned barcode or label is close to exact. A photo is an estimate and can be out by a quarter or more.',
      'Both are useful. More exact entries make your daily burn settle sooner.',
    ],
  },
  nutrients: {
    title: 'How totals work',
    body: [
      'Many foods don’t list vitamins and minerals. A total only adds up the foods that do, so “≥” means “at least this much”.',
      '“1 of 5” is how many of the day’s foods had a value.',
      '“Estimated” values come from a meal photo.',
    ],
  },
  trainingVolume: {
    title: 'Volume',
    body: [
      'Weight × reps, added up across your sets. It’s a rough measure of how much work you did.',
      'Warm-up sets don’t count. Weeks without a workout are left out of averages.',
    ],
  },
  muscleBalance: {
    title: 'Muscle balance',
    body: [
      'Your volume split by main muscle. The longest bar is the muscle you trained most.',
      'Bodyweight exercises with no added weight can show 0 kg even though you did them.',
    ],
  },
  weeklySets: { title: 'Sets per muscle', body: ['Working sets for each main muscle, by week. Weeks start on Monday. Warm-ups don’t count.'] },
  exerciseProgress: {
    title: 'Exercise progress',
    body: [
      'Shows the exercises you do most. Bars compare the heaviest set in your first workout and your latest.',
      'The percentage compares your last two workouts, so it can point the other way.',
      'Est. one-rep max is the most you could probably lift once, worked out from your weight and reps. Hollow dots come from higher-rep sets, where it’s less reliable.',
    ],
  },
  estimatedOneRepMax: {
    title: 'Estimated one-rep max',
    body: [
      'The most you could probably lift once, worked out from the weight and reps you did.',
      'It’s most reliable for sets of 5 or fewer. Hollow dots come from higher-rep sets.',
    ],
  },
  repRecords: { title: 'Records by reps', body: ['The heaviest weight you’ve lifted for at least that many reps. Tap one to open that workout.'] },
  setTypes: {
    title: 'Set types',
    body: [
      'Tap the set number to change it.',
      'W is a warm-up and doesn’t count towards volume or records. D is a drop set: straight on with less weight. F means you went to failure.',
      'BW means bodyweight.',
    ],
  },
  aboutYou: {
    title: 'Why Joule asks',
    body: ['Height, birth year and sex give Joule a starting estimate. After about three weeks it goes by your own data instead.'],
  },
  activityLevel: { title: 'Activity level', body: ['Only used for the first three weeks. After that Joule measures your daily burn directly.'] },
  targetRate: {
    title: 'Safe limits',
    body: [
      'Joule limits how big a calorie cut can be and never sets a target below a safe minimum.',
      'If a limit changes your target, it says so next to the number.',
    ],
  },
  weeklyCheckIn: {
    title: 'Weekly check-in',
    body: [
      'Once a week Joule compares what you ate with how your weight moved and suggests a new target.',
      'Nothing changes until you choose. If you close this, your current target stays.',
      'If you set your own numbers in Daily targets, those stay in use until you switch back.',
    ],
  },
  keepProtein: { title: 'Keep this protein', body: ['On: each weekly check-in works the rest of your target around this protein. Off: the check-in works out protein from your weight and goal.'] },
  dataHealth: {
    title: 'Check my entries',
    body: ['Looks for entries where the calories, protein, carbs and fat can’t all be right. You see each fix before anything changes.'],
  },
  caloriesDontMatch: {
    title: 'Calories don’t match',
    body: [
      'Protein and carbs have about 4 kcal per gram, fat 9 and alcohol 7. These numbers don’t add up to the calories shown.',
      'Usually the packet lists kilojoules (kJ), or one number was misread. Check the label: kcal = kJ ÷ 4.184.',
    ],
  },
  spiceMix: { title: 'Spices', body: ['Adds 15 g of mixed ground spice, about a tablespoon and a half, at roughly 320 kcal per 100 g.'] },
  containers: { title: 'Containers', body: ['Weigh a bowl or pot empty once. When you put it on the scale with food in it, Joule takes the empty weight off.'] },
  watchData: {
    title: 'Watch data',
    body: ['Watches estimate calories from a formula and movement. Joule shows theirs for comparison but never uses it for your targets.'],
  },
  toughDay: {
    title: 'Tag a day',
    body: ['Eating out, travel, illness, poor sleep and alcohol can shift your weight for a day or two. A tag tells Joule to trust that weigh-in less.'],
  },
  supplements: { title: 'Supplements', body: ['Track what you take without adding it to your calories. Add one to your food log only if it has calories you want counted.'] },
  backups: {
    title: 'Backups',
    body: [
      'Everything in Joule is stored only on this phone. A backup is one file you can load on a new phone or after reinstalling.',
      'It includes food, weight, workouts, settings and coach chats. Progress photos aren’t included.',
      'The file isn’t locked with a password, so keep it somewhere private.',
    ],
  },
} as const satisfies Record<string, InfoTopic>;

export type InfoId = keyof typeof INFO;
