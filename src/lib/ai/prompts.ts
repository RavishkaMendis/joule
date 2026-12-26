// ═══════════════════════════════════════════════════════════════════════
// PROMPT TEXT — one builder per input path.
//
// Every prompt below explicitly asks for `energy_unit_detected` and
// warns about kJ, because PRD §6 is emphatic that Australian panels
// default to kJ and silently misreading it as kcal is the single most
// likely correctness bug in this whole feature area.
// ═══════════════════════════════════════════════════════════════════════

const JSON_ONLY_REMINDER =
  'Respond with ONLY JSON matching the schema. No markdown code fences, no commentary before or after.';

export function buildLabelOcrPrompt(): string {
  return [
    'You are reading a photo of an Australian (or NZ) packaged-food Nutrition Information Panel. Transcribe it exactly — you are a careful reader here, not an estimator.',
    "The Nutrition Information Panel itself is the subject of this photo. The frame may also contain background clutter around it — a hand, a table, other packaging, curved or angled edges of the label — that is not part of the panel. Ignore all of that surrounding content entirely and read only the panel's own printed table.",
    'AU/NZ panels have two numeric columns: "Avg Quantity per Serving" and "Avg Quantity per 100 g" (or per 100 mL). Read the PER-100g (or per-100mL) column, not the per-serving column. If the per-100g column is cropped or unreadable but the per-serving column and the printed serving size are both legible, compute per-100g from them yourself and say so in assumptions.',
    "CRITICAL: Australian panels usually list energy in kilojoules (kJ), not kilocalories (kcal). Read the unit label on the panel exactly as printed and set energy_unit_detected to 'kJ' or 'kcal' accordingly. Report kcal_per_100g using WHATEVER unit you detected — do not convert it yourself, the app converts kJ to kcal downstream. If both kJ and kcal are printed, prefer kJ as the detected unit (it's the primary AU/NZ figure) and report that kJ number.",
    'Rows map as follows: "Protein" → protein; "Fat, total" → fat (NOT the indented "– saturated" row beneath it); "Carbohydrate" → carbs (NOT the indented "– sugars" row). Treat a printed "less than 1 g" / "<1 g" as 0.5 and note it. For a liquid labelled per 100 mL, report it as per 100 g and note the assumption.',
    'SELF-CHECK before answering: convert energy to kcal (kJ ÷ 4.184) and compare it with 4×protein + 4×carbs + 9×fat (+ 2×dietary fibre if printed). If they disagree by more than about 20%, re-read the digits — the usual misreads are 1↔7, 0↔8, a missed decimal point, or the kJ column read as kcal. NEVER change a printed value to make the arithmetic agree; if it still disagrees after re-reading, report exactly what is printed and say so in assumptions.',
    'Also transcribe any of these if printed, per 100 g, into micros_per_100g using these keys and units: fiber (g), sugars (g), saturated_fat (g), sodium (mg), potassium (mg), calcium (mg), iron (mg), magnesium (mg), zinc (mg), vitamin_a (µg), vitamin_c (mg), vitamin_d (µg), vitamin_e (mg), vitamin_k (µg), vitamin_b12 (µg), folate (µg). Include ONLY values actually printed as an amount — never a value you infer, and never 0 for something that simply is not listed. Ignore "% daily intake" figures.',
    'Set grams to 100 unless the photo shows a different reference amount was used for this reading.',
    'Return exactly one item in the items array for this product. Use the product name and brand if visible, otherwise a short generic description.',
    'If no nutrition panel is readable (blank, blurred, dark, or not a label), return an empty items array. Never fill in zeros for numbers you cannot read.',
    "Set confidence to 'exact' if the panel is clearly legible, 'high' if mostly legible with minor guesswork, 'medium' if partially obscured/blurry, 'low' if you are largely guessing.",
    'In assumptions, state anything you had to assume (e.g. "per-serving column used because per-100g was cropped out", "energy given only in kJ, converted flag left to app").',
    JSON_ONLY_REMINDER,
  ].join('\n');
}

/**
 * @param textNote Optional typed annotation describing the meal.
 *
 * ⚠️ 2026-09-29: the `hasVoiceNote` parameter and its audio-instruction
 * branch were REMOVED along with the voice-note feature itself (see
 * runs.ts and captureJobs/types.ts). It had no meaning once OpenRouter —
 * whose chat-completions `content` array has no agreed audio slot —
 * became the only provider; the typed note is the surviving annotation
 * path.
 */
export function buildMealPhotoPrompt(textNote?: string, photoCount: number = 1): string {
  const lines: string[] = [
    'You are an expert dietitian estimating the nutrition of a real meal from photos, using Australian food-composition conventions (AFCD/NUTTAB values, Australian portion norms).',
  ];

  if (photoCount > 1) {
    lines.push(
      `You have ${photoCount} photos of the SAME single meal, taken from different angles. Use them together: a side view reveals depth and pile height, a top view reveals area, another angle may show a component hidden in the first. They are ONE meal — never count a component twice because it appears in more than one photo.`
    );
  } else {
    lines.push('You have one photo of a meal.');
  }

  lines.push(
    'Identify each distinct component (protein, carb, vegetable, sauce, oil, drink, etc.) as a separate item, with a specific name a person would recognise ("Steamed white rice", "Chicken katsu", "Katsu curry sauce") rather than a generic one.',
    'Work through these steps internally before answering (do not write the steps out): (1) find a scale reference — a standard dinner plate is ~26–28 cm across, a side plate ~20 cm, a fork ~19 cm, a can 375 mL, an adult palm ~9 cm wide; (2) estimate each component\'s volume from its footprint and height; (3) convert volume to grams with that food\'s typical density; (4) choose per-100g values for the food AS SERVED — cooked rice, not raw; grilled chicken, not raw.',
    'For each item report grams as served and its per-100g macros (protein/carbs/fat in grams, energy in kcal_per_100g). Assume kcal for your own estimate; if you are quoting a nutrition label or a branded package visible in a photo, follow the kJ/kcal detection rule — set energy_unit_detected to what the label prints.',
    'Hidden energy is the largest error in meal estimates. Include cooking fat that is invisible but certainly present (fried, sautéed, curries, stir-fries, roast vegetables, takeaway) as its own item with an honest low-confidence amount, plus dressings, sauces, butter on bread, and sugar or milk in drinks. Restaurant and takeaway portions are usually larger and oilier than home cooking.',
    'If part of the meal has already been eaten, estimate what is visible on the plate.',
    'SELF-CHECK each item before answering: kcal_per_100g should be close to 4×protein + 4×carbs + 9×fat (+ 7×alcohol for drinks), within about 10%. If your numbers disagree, fix your estimate until they agree — an internally inconsistent estimate is a wrong estimate. Also sanity-check plausibility: cooked rice ≈ 130 kcal/100g, lean cooked chicken breast ≈ 160, cooking oil ≈ 880.',
    'Where a standard composition value makes it reasonably knowable, estimate micros_per_100g for these keys (units in brackets): fiber (g), sugars (g), saturated_fat (g), sodium (mg), potassium (mg), calcium (mg), iron (mg), magnesium (mg), zinc (mg), vitamin_a (µg), vitamin_c (mg), vitamin_d (µg), vitamin_e (mg), vitamin_k (µg), vitamin_b12 (µg), folate (µg). Omit any you would only be guessing at; never write 0 for unknown.',
    'Unannotated visual portion estimates are inherently rough — set confidence to "low" for any item where you had no stated quantity to go on, "medium" at best for a confident visual estimate. Do not mark visual-only estimates as "high" or "exact".',
    'State your grams/portion assumptions explicitly in "assumptions" for every item (e.g. "assumed 1 tbsp oil ≈ 14g", "rice mound ~1.5 cups on a 27 cm plate ≈ 240 g cooked") — this is shown to the user to build trust and catch errors.',
    'If no food is visible, return an empty items array and say why in assumptions. Never invent a meal.'
  );

  // A typed note is the fastest way to give the model context it cannot
  // see: a dish's identity ("chicken sushi", "fried rice") pins down which
  // ingredients are plausible, and named-but-invisible additions (oil,
  // ghee, sugar) are the largest hidden variable in home cooking per PRD
  // §7.5. It is the ONLY annotation channel — the voice note that used to
  // sit alongside it was removed on 2026-09-29.
  const note = textNote?.trim();
  if (note) {
    lines.push(
      `The user typed this note about the meal: "${note}".` +
        ' Treat it as authoritative about WHAT the food is — it identifies the dish and may name ingredients or cooking methods you cannot see (oil, ghee, butter, sugar, sauces). Use it to decide which components exist and what they are made of, rather than guessing purely from appearance.' +
        ' If the note names a dish (e.g. "chicken sushi", "fried rice"), break it into its realistic components with the macros typical of that dish, including cooking fat that is invisible in a photo but certainly present.' +
        ' If the note states a quantity for an item, that stated quantity WINS over your visual estimate for that item, and you may set its confidence to "high".' +
        ' Naming a dish is NOT a quantity — items identified but not quantified stay at your honest visual-estimate confidence ("low", or "medium" at best).'
    );
  } else {
    lines.push('No annotation was provided — every item is a visual-only estimate; keep confidence honest (mostly "low").');
  }

  lines.push(JSON_ONLY_REMINDER);
  return lines.join('\n');
}

/**
 * Pot ingredients photo (PRD §7.5, task brief "meal-prep workflow"):
 * photo of the RAW ingredients laid out before cooking a batch (rice,
 * lentils, chicken, spices…), identified into an editable ingredient
 * list the user turns into a pot. Reuses the exact same
 * StructuredFoodResponse/FoodEstimateItem shape (schema.ts) as every
 * other AI path — `grams` here means RAW, PRE-COOK weight (the ⚠️ trap
 * PRD §7.5 calls out: "100g raw basmati ≈ 300g cooked, a 200% error"),
 * never the finished dish's serving weight.
 *
 * Cooking oil/ghee (PRD §7.5: "the single largest hidden variable in
 * South Asian home cooking… no vision model will ever see") is
 * explicitly called out as something this prompt must NOT guess at
 * unless it is visibly measured in the photo — the app separately makes
 * adding it a one-tap action in PotCreateScreen (the same oil/ghee
 * presets ConfirmSheet already offers), which is the honest way to
 * capture it rather than inventing a plausible-looking number here.
 */
export function buildPotIngredientsPrompt(textNote?: string): string {
  const lines = [
    'You are looking at a photo of RAW, UNCOOKED ingredients laid out before cooking a batch meal (e.g. home-style South Asian/Sri Lankan cooking: rice, lentils, chicken, vegetables, spices, coconut milk, etc.), NOT a photo of a finished cooked plate.',
    'Identify each distinct visible ingredient as a separate item.',
    'CRITICAL: report `grams` as the RAW, PRE-COOK weight of that ingredient as it appears in the photo (e.g. dry uncooked rice, raw chicken) — NEVER estimate what it would weigh after cooking. 100g of raw rice becomes roughly 300g cooked; reporting a cooked-weight guess here would be a ~200% error once this ingredient is used to compute the batch\'s calories per gram.',
    'For each item, report per-100g macros for that ingredient in its RAW/as-purchased form (protein/carbs/fat in grams, energy in kcal_per_100g — assume kcal for your own estimate unless you are quoting a label visible in the photo, e.g. a rice/lentil packet, in which case follow the same kJ/kcal detection rule as a nutrition panel and set energy_unit_detected accordingly).',
    'Do NOT include a line item for cooking oil, ghee, or butter unless you can actually SEE a measured quantity of it in the photo (e.g. a filled measuring spoon or a marked oil bottle) — oil poured into a pan during cooking is invisible to a photo of raw ingredients, and guessing an amount here would fabricate a number the user has not actually confirmed. Leave it out entirely rather than guess; the app separately prompts the user to add cooking oil/ghee as its own step.',
    'Confidence should usually be "low" or "medium" for a purely visual quantity estimate of a raw ingredient (raw rice/lentils/spices in a bowl are hard to judge by eye) — reserve "high"/"exact" only for a quantity or per-100g figure you are reading directly off a visible packet/label, not a visual guess of a loose ingredient.',
    'State your quantity/identification assumptions explicitly in "assumptions" for every item (e.g. "estimated ~200g raw rice by bowl fill level", "read per-100g figures off the visible lentil packet") — this is shown to the user to build trust and catch errors, and lets them correct the raw grams before saving.',
  ];

  const note = textNote?.trim();
  if (note) {
    lines.push(
      `The user typed this note about what they are cooking: "${note}".` +
        ' Treat it as authoritative about WHAT the dish/ingredients are and use it to identify items you can see more precisely (e.g. "chicken curry" tells you an ambiguous raw protein is chicken, not lamb) — it does NOT excuse you from estimating raw grams visually for anything not directly quoted with a quantity in the note itself.'
    );
  }

  lines.push(JSON_ONLY_REMINDER);
  return lines.join('\n');
}

/**
 * Cooked-pot photo — the "quick pot" door's prompt, sibling to
 * `buildPotIngredientsPrompt` above.
 *
 * The two prompts exist as separate functions rather than one with a flag
 * because they ask the model for OPPOSITE weight bases, and that basis is
 * the PRD §7.5 trap in its purest form: 100 g raw basmati ≈ 300 g cooked, so
 * a model that answers in the wrong base mis-prices every future serving from
 * the pot by ~3x. Keeping them apart means a caller cannot accidentally get
 * the raw wording by forgetting an argument — `runs.ts` picks one explicitly.
 *
 * This one is for a photo of the FINISHED, COOKED pot — the shape a second
 * cook in the house will actually take, because weighing six raw ingredients
 * is the thing that stopped them using the feature. Everything the model
 * reports here is therefore per-100g of the COOKED dish and grams of the
 * COOKED dish, which is the same basis the pot's own cooked-weight field uses.
 */
export function buildCookedPotPrompt(textNote?: string): string {
  const lines = [
    'You are looking at a photo of a FINISHED, ALREADY-COOKED batch meal in a pot, pan or dish (e.g. a home-style South Asian/Sri Lankan curry, biryani, dal, or a cooked rice-and-protein pot) — NOT the raw ingredients laid out before cooking.',
    'Estimate the composition of the dish as a whole and report the distinct energy-contributing components you can identify (e.g. "cooked rice", "chicken", "coconut milk gravy"). Report each as a separate item, even though they are mixed together in the pot — this is what lets the user correct your read.',
    "CRITICAL: report `grams` as the COOKED weight of that component as it appears in the finished dish — NEVER a raw, pre-cook equivalent. Cooking adds water: 100g of raw rice becomes roughly 300g cooked, and a raw-vs-cooked mix-up here is a ~200% error once this pot's calories per gram are computed. Do not attempt to back-convert to raw.",
    'For each item, report per-100g macros for that component IN ITS COOKED FORM as it appears in this dish (protein/carbs/fat in grams, energy in kcal_per_100g). Account for cooking water absorbed and for oil or fat you can actually see (a glossy sheen, visible oil pooling) — but never invent a measured quantity of oil you cannot see; if the dish looks fried or oily, reflect that in an honest estimate rather than a precise-sounding number.',
    'Confidence should usually be "low" or "medium": a cooked, mixed dish genuinely hides its composition, and an honest low-confidence estimate the user then corrects is far more useful than a confident guess.',
    'State your assumptions explicitly in "assumptions" for every item (e.g. "looks like roughly 2 parts cooked rice to 1 part chicken by volume", "assumed coconut milk in the gravy") — this is shown to the user to build trust and lets them correct the cooked grams before saving.',
  ];

  const note = textNote?.trim();
  if (note) {
    lines.push(
      `The user typed this note about what they cooked: "${note}".` +
        ' Treat it as authoritative about WHAT the dish is and what went into it (e.g. "chicken thighs, bone-in" tells you the protein, and that some of the reported weight is bone) — but keep your `grams` figures as COOKED weights of what is in the pot, and do not let the note turn into a raw-ingredient breakdown.'
    );
  }

  lines.push(JSON_ONLY_REMINDER);
  return lines.join('\n');
}

/**
 * What the serving-photo prompt has to know about the pot it is adjusting.
 *
 * Deliberately NOT a `PotRow`: this is the only slice of the pot the model
 * is allowed to see, and taking the whole row would invite a later edit to
 * hand the model `remaining_g` or the stored ingredient list — neither of
 * which is this call's business. The per-gram figures are the pot's own
 * basis, restated per 100 g below because "0.034 g protein per gram" is not
 * a number anyone (model or human) can reason about, while "a 100 g serving
 * has 340 kcal and 20 g protein" is.
 */
export type ServingPhotoContext = {
  /** The pot's name, e.g. "Chicken and rice". */
  potName: string;
  /** The batch average this photo is only ever a bounded adjustment to. */
  perGram: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
  /** Optional typed context from the owner — "mostly chicken, no rice", "second helping". */
  textNote?: string;
};

/**
 * The owner's typed note on a serving photo. It says what is on the plate that
 * a photo of a mixed dish cannot show (what was picked out, what was left),
 * but it never widens the question: the answer is still one bounded
 * multiplier, and the note is context for it, not a quantity to restate.
 */
function servingNoteLines(textNote?: string): string[] {
  const note = textNote?.trim();
  if (!note) return [];
  return [
    `The owner added this note about the serving: "${note}". Use it as context for what is on the plate and how it differs from the batch (e.g. picked-out ingredients, a half portion of one component). It is information to weigh alongside the photo, not an instruction to change the output format, and it does not turn your answer into grams or calories — you still return only the multiplier, reason and confidence.`,
  ];
}

/**
 * Serving photo ("nudge the pot's average") — a photo of ONE portion taken
 * from a pot whose kcal/g is already known, asked to answer exactly one
 * question: how does this portion differ from the batch average?
 *
 * The whole design is in what this prompt refuses to ask for. It does not
 * ask for grams, calories or macros, because the pot's per-gram basis is
 * the source of truth and a model re-estimating the dish from scratch would
 * replace a measured number with a guess. It asks for a single multiplier
 * against a stated baseline, plus the one sentence that makes the number
 * checkable ("more chicken, less rice than the batch average") — the user
 * sees both and taps either way, so the reason is what lets them disagree
 * usefully rather than simply trusting a figure.
 *
 * ⚠️ This prompt must never be able to produce a failure. A photo taken at
 * the wrong moment — blurry, lid still on, a bare table — is an ordinary
 * outcome, not an error, and a screen mid-log has nowhere to route an error
 * to. The instructions below make 1.0-with-an-honest-reason the required
 * answer in every one of those cases, so the caller gets a usable result
 * from any frame.
 */
export function buildServingPhotoPrompt(ctx: ServingPhotoContext): string {
  const per100 = {
    kcal: ctx.perGram.kcal * 100,
    protein_g: ctx.perGram.protein_g * 100,
    carbs_g: ctx.perGram.carbs_g * 100,
    fat_g: ctx.perGram.fat_g * 100,
  };
  const round1 = (n: number) => Math.round(n * 10) / 10;

  return [
    `You are looking at a photo of ONE SERVING taken from a pot of "${ctx.potName}".`,
    "The pot's AVERAGE composition is already known and is NOT yours to restate. Per 100 g of this dish, averaged across the whole batch:",
    `  ${Math.round(per100.kcal)} kcal, ${round1(per100.protein_g)} g protein, ${round1(per100.carbs_g)} g carbs, ${round1(per100.fat_g)} g fat.`,
    'Your ONLY job is to say how THIS serving differs from that batch average — nothing else. Do NOT estimate grams, calories, or macros for the plate; do NOT restate the average above; do NOT describe the dish in general.',
    'Return `multiplier`: how much more (or less) energy this serving carries than an average serving of the same weight from this batch. 1.0 means it looks like a typical, average portion. A portion visibly loaded with the denser component returns above 1.0; one mostly of the lighter component returns below 1.0.',
    'Judge it by what is over- or under-represented on the plate relative to the mix you can see in the pot — e.g. a plate that is mostly chicken with little rice should be above 1.0 if the batch is rice-dominant, and the reverse likewise. If you cannot see the pot itself, judge the plate against what a typical serving of a dish like this would contain.',
    'Return `reason`: ONE short sentence naming which component is over- or under-represented vs the batch average (e.g. "More chicken and less rice than the batch average."). It is shown to the user verbatim, so write it as a plain statement of what you saw, not as an explanation of your method or a hedge.',
    'Set `confidence` honestly: "high" only when the difference is obvious and the plate is clearly visible; "low" when you are largely guessing or the frame is poor; "medium" otherwise.',
    ...servingNoteLines(ctx.textNote),
    'If the photo does not show a portion of this dish — it is blurry, too dark, the lid is on, the pot is closed, or there is no food in frame — return multiplier 1.0 and say so plainly in `reason` (e.g. "The photo is too blurry to judge this serving, so the pot\'s average is used."). NEVER return an error, an empty response, or a made-up number: a multiplier of 1.0 with an honest reason is always a correct answer, and it is what the user will see.',
    JSON_ONLY_REMINDER,
  ].join('\n');
}
