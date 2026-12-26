// ═══════════════════════════════════════════════════════════════════════
// potRepo — `pot` batch-cooking logging (PRD §3, §7.5).
//
// Phase 3 builds the UI; this repo exists now because the schema is
// already here and the logic is cheap. Kept intentionally simple:
//  - createPot derives kcal_per_g etc. from total ingredient macros over
//    the finished cooked weight (PRD §7.5: "App computes kcal_per_g for
//    the batch"). Raw vs cooked weight is the caller's problem to get
//    right (PRD §7.5 warns default ingredient entry is raw weight) — this
//    repo just takes whatever `total_weight_g` (cooked) and ingredient
//    totals it's given.
//  - logServing decrements remaining_g and writes a food_entry with
//    source = 'pot', then triggers intakeRepo.recomputeDay like any other
//    food_entry mutation.
//
// REWORK (task brief: "the pots going to zero thing"): `remaining_g` is a
// COMPUTED ESTIMATE (batch weight minus the sum of weighed servings), not
// a measurement — scale rounding, a splash of water, food stuck to the
// pot all make reality drift from it. Three consequences that follow from
// treating that estimate as ground truth, all fixed here:
//
//   1. A pot used to auto-archive (is_active = 0) the instant the
//      estimate hit zero, and an archived pot wasn't reachable from any
//      list — so the user could be locked out of logging food they could
//      see and were about to eat. Fixed by making "finished" an EXPLICIT
//      user action (`archivePot`/`reopenPot` below), never an inferred
//      arithmetic threshold. `logServing` now never touches `is_active`;
//      reaching (or being floored at) zero remaining is a STATE the pot
//      sits in, not a cliff it falls off. `updatePot` (editing the cooked
//      weight) likewise now preserves whatever `is_active` already was,
//      for the same reason — see its own doc.
//   2. Serving more than the computed remainder is normal at the end of a
//      batch (the food plainly existed) and used to be silently clamped —
//      `servedGrams = min(args.grams, remaining_g)` — which under-logged
//      the real amount eaten with no error and no way to tell. Fixed:
//      `logServing` now trusts the SCALE READING over its own computed
//      estimate and logs the full amount weighed. `remaining_g` still
//      never goes negative (floored at 0) — a physical impossibility
//      isn't allowed even though the logged food total no longer lies.
//   3. An archived pot is the only record of how to cook a repeated batch
//      again. `duplicatePotForCookAgain` in potActions.ts turns "finished"
//      pots (or any pot) into a fresh, independent one with the same
//      ingredients and no cooked weight yet — a "cook this again" action
//      that never mutates the original or any of its logged servings.
// ═══════════════════════════════════════════════════════════════════════

import type { Database } from '../database';
import type { PotRow, FoodEntryRow, PotContainerRow, EntryConfidence, MealType } from '../types';
import * as intakeRepo from './intakeRepo';
// `transaction.ts` imports only a type from `../db/database`, so this is
// a type-only edge in the other direction and introduces no cycle.
import { inTransaction } from '../../lib/transaction';

export type PotIngredient = {
  name: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  /**
   * Per-ingredient confidence (task brief "per-ingredient barcode
   * upgrade"): 'exact' for a scanned barcode/label panel, whatever the
   * photo/search source reported otherwise (typically 'low'/'medium' for
   * a model visual guess, 'exact' for a saved-food/AFCD/OFF hit, 'exact'
   * for a directly-typed manual row — see potActions.ts's
   * `pendingEntryToDraftParam` for where each value comes from).
   *
   * Optional/absent for every ingredient created before this field
   * existed — see potActions.ts's `computePotConfidenceSummary` for how
   * a missing value is treated (never silently counted as 'exact').
   */
  confidence?: EntryConfidence;
  /**
   * Per-100g basis this ingredient's macros were derived from, when one
   * is known — a photo/barcode/search/OFF hit's own `PendingEntry.per100g`
   * (see potActions.ts's `pendingEntryToPotIngredient`), or one
   * synthesized from a directly-typed row's grams+macros the moment it's
   * edited (see potActions.ts's `synthesizeIngredientBasis`: "700g of
   * potato worth X kcal" implies X/7 kcal/100g just as validly as a
   * scanned panel does).
   *
   * This is the fix for the bug where editing an ingredient's grams
   * changed the gram figure but never the calories/macros: without a
   * retained basis there was nothing to rescale FROM, only a number to
   * overwrite. `PotCreateScreen`'s grams/macro TextInput handlers now go
   * through `potActions.ts`'s `applyIngredientGramsEdit`/
   * `applyIngredientMacroEdit` (built on `scaleFromPer100g` — the same
   * function ConfirmSheet uses, never a second scaling path) to keep
   * grams and macros in sync.
   *
   * Purely additive — `pot.ingredients` is a JSON blob column
   * (schema.ts), so adding this field needs no migration. A pot created
   * before this field existed simply parses back with `per100g:
   * undefined` on every ingredient; `applyIngredientGramsEdit` degrades
   * that honestly by synthesizing a basis from the row's current numbers
   * the first time it's edited (when they're already complete), rather
   * than refusing to rescale or silently leaving a stale number — and
   * leaves the row as plain editable text, with no auto-scale attempted,
   * when there isn't yet a complete set of numbers to derive one from.
   */
  per100g?: { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
};

export type NewPot = {
  id: string;
  name: string;
  created_at: number;
  /**
   * Weight of the finished cooked batch, in grams — or `null` to create
   * the pot from ingredients alone (task brief #1: cooked weight is only
   * needed to VALUE a serving, `kcal_per_g` = total kcal / cooked weight;
   * the batch's total kcal/macros are already fully known from the
   * ingredients, with nothing to divide by). `setPotCookedWeight`/
   * `updatePot` below fill it in later — "at first serve" (when the user
   * is already holding a scale) or any time from the pot.
   */
  total_weight_g: number | null;
  ingredients: PotIngredient[];
  /** How many servings the batch makes, if said. */
  servings?: number | null;
};

type IngredientTotals = { kcal: number; protein_g: number; carbs_g: number; fat_g: number };

function sumIngredients(ingredients: PotIngredient[]): IngredientTotals {
  return ingredients.reduce(
    (acc, i) => ({
      kcal: acc.kcal + i.kcal,
      protein_g: acc.protein_g + i.protein_g,
      carbs_g: acc.carbs_g + i.carbs_g,
      fat_g: acc.fat_g + i.fat_g,
    }),
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  );
}

/**
 * What the whole batch holds: the one figure a portion is a share of, for the
 * preview and the write alike. From the ingredients; when they are missing or
 * unreadable (an old or hand-edited backup) from the per-gram figures and the
 * cooked weight. Null when neither says, so nobody logs a made-up 0 kcal.
 */
export function batchTotals(pot: PotRow): IngredientTotals | null {
  let ingredients: PotIngredient[] = [];
  try {
    const parsed: unknown = JSON.parse(pot.ingredients);
    if (Array.isArray(parsed)) ingredients = parsed as PotIngredient[];
  } catch {
    // Falls through to the per-gram figures.
  }
  if (ingredients.length > 0) return sumIngredients(ingredients);
  const w = pot.total_weight_g;
  if (w === null || !(w > 0) || pot.kcal_per_g === null) return null;
  return {
    kcal: pot.kcal_per_g * w,
    protein_g: (pot.protein_per_g ?? 0) * w,
    carbs_g: (pot.carbs_per_g ?? 0) * w,
    fat_g: (pot.fat_per_g ?? 0) * w,
  };
}

/** Per-gram macros from ingredient totals over a (known, positive) cooked weight — the one division this whole feature hinges on, so it lives in exactly one place shared by `createPot` and `updatePot`. */
function derivePerGram(totals: IngredientTotals, totalWeightG: number) {
  return {
    kcal_per_g: totals.kcal / totalWeightG,
    protein_per_g: totals.protein_g / totalWeightG,
    carbs_per_g: totals.carbs_g / totalWeightG,
    fat_per_g: totals.fat_g / totalWeightG,
  };
}

// ─── What's left, as a share of the batch ────────────────────────────────
//
// `remaining_fraction` is the one truth; `remaining_g` is that share of the
// cooked weight, kept alongside it (NULL while the pot is unweighed). Portion
// and weighed servings both move the fraction, so they can be mixed freely.

type PotLeft = Pick<PotRow, 'total_weight_g' | 'remaining_g' | 'remaining_fraction'>;

const clampShare = (f: number): number => Math.min(1, Math.max(0, f));
const roundG = (g: number): number => Math.round(g * 1000) / 1000;

/** Share of the batch left. A pot untouched since before v14 reads it from its grams. */
export function potFractionLeft(pot: PotLeft): number {
  if (pot.remaining_fraction !== null && pot.remaining_fraction !== undefined) return pot.remaining_fraction;
  if (pot.total_weight_g !== null && pot.total_weight_g > 0 && pot.remaining_g !== null) {
    return clampShare(pot.remaining_g / pot.total_weight_g);
  }
  return 1;
}

async function writeLeft(db: Database, potId: string, fraction: number, totalWeightG: number | null): Promise<void> {
  await db.runAsync('UPDATE pot SET remaining_fraction = ?, remaining_g = ? WHERE id = ?', [
    fraction,
    totalWeightG === null ? null : roundG(fraction * totalWeightG),
    potId,
  ]);
}

/**
 * Gives back (positive) or takes (negative) a share of the batch, never below
 * empty or above full. Returns what actually moved, so an undo can reverse
 * exactly that. Does nothing for a deleted pot.
 */
export async function movePotFraction(db: Database, potId: string, delta: number): Promise<number> {
  const pot = await getPot(db, potId);
  if (!pot || !Number.isFinite(delta) || delta === 0) return 0;
  const before = potFractionLeft(pot);
  const after = clampShare(before + delta);
  await writeLeft(db, potId, after, pot.total_weight_g);
  return after - before;
}

/** The share of its pot one logged serving stands for. */
export function entryPotShare(entry: Pick<FoodEntryRow, 'grams' | 'pot_fraction'>, totalWeightG: number | null): number {
  if (entry.pot_fraction !== null && entry.pot_fraction !== undefined) return entry.pot_fraction;
  return totalWeightG !== null && totalWeightG > 0 ? entry.grams / totalWeightG : 0;
}

/** The batch shares every diary entry of this pot adds up to. Can be more than 1: serving past the estimate is allowed. */
async function diaryShare(db: Database, potId: string, totalWeightG: number | null): Promise<number> {
  const rows = await db.getAllAsync<Pick<FoodEntryRow, 'grams' | 'pot_fraction'>>(
    'SELECT grams, pot_fraction FROM food_entry WHERE pot_id = ?',
    [potId]
  );
  return rows.reduce((sum, row) => sum + entryPotShare(row, totalWeightG), 0);
}

const EMPTY = 1e-9;

/**
 * Runs `change` (which edits, deletes or restores diary entries) and moves each
 * pot by what the diary now says differently. Call inside `inTransaction`.
 *
 * An empty pot may have been served past empty, so what a removed serving gives
 * back is counted from the diary, not from the floor at 0: deleting the serving
 * that overran must not leave more in the pot than there was before it.
 */
export async function keepingPotsInStep<T>(
  db: Database,
  potIds: Iterable<string | null | undefined>,
  change: () => Promise<T>
): Promise<T> {
  const before: { pot: PotRow; share: number; left: number }[] = [];
  for (const id of new Set(potIds)) {
    const pot = id ? await getPot(db, id) : null;
    if (!pot) continue;
    const share = await diaryShare(db, pot.id, pot.total_weight_g);
    const left = potFractionLeft(pot);
    before.push({ pot, share, left: left > EMPTY ? left : Math.min(0, 1 - share) });
  }
  const result = await change();
  for (const { pot, share, left } of before) {
    const now = await diaryShare(db, pot.id, pot.total_weight_g);
    if (now !== share) await writeLeft(db, pot.id, clampShare(left + share - now), pot.total_weight_g);
  }
  return result;
}

/** Create a pot, computing per-gram macros from total ingredients / cooked weight — or leaving them `null` when `total_weight_g` is omitted (see `NewPot.total_weight_g`'s doc). */
export async function createPot(db: Database, pot: NewPot): Promise<PotRow> {
  const totalWeightG = pot.total_weight_g;
  if (totalWeightG !== null && !(totalWeightG > 0)) {
    throw new Error('createPot: total_weight_g (cooked weight), when given, must be > 0');
  }

  const totals = sumIngredients(pot.ingredients);
  const derived = totalWeightG !== null ? derivePerGram(totals, totalWeightG) : null;

  await db.runAsync(
    `INSERT INTO pot
       (id, name, created_at, total_weight_g, remaining_g, kcal_per_g, protein_per_g, carbs_per_g, fat_per_g, ingredients, is_active,
        servings, remaining_fraction)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1)`,
    [
      pot.id,
      pot.name,
      pot.created_at,
      totalWeightG,
      // remaining_g starts equal to the cooked weight (nothing served
      // yet) — null exactly when the cooked weight itself is unknown, per
      // PotRow.remaining_g's own doc.
      totalWeightG,
      derived?.kcal_per_g ?? null,
      derived?.protein_per_g ?? null,
      derived?.carbs_per_g ?? null,
      derived?.fat_per_g ?? null,
      JSON.stringify(pot.ingredients),
      pot.servings ?? null,
    ]
  );

  const row = await getPot(db, pot.id);
  if (!row) throw new Error(`createPot: failed to read back pot ${pot.id}`);
  return row;
}

export type PotUpdate = {
  id: string;
  name: string;
  ingredients: PotIngredient[];
  /** New cooked weight, or `null` to leave it unset (logging by weight needs one). */
  total_weight_g: number | null;
  /** Omitted keeps what's stored; `null` clears it. */
  servings?: number | null;
};

async function fractionAfterEdit(db: Database, existing: PotRow, newTotalWeightG: number | null): Promise<number> {
  const left = potFractionLeft(existing);
  const oldTotal = existing.total_weight_g;
  if (newTotalWeightG === null || newTotalWeightG === oldTotal) return left;
  const sums = await db.getFirstAsync<{ portions: number | null; grams: number | null }>(
    `SELECT SUM(pot_fraction) AS portions,
            SUM(CASE WHEN pot_fraction IS NULL THEN grams ELSE 0 END) AS grams
       FROM food_entry WHERE pot_id = ? AND source = 'pot'`,
    [existing.id]
  );
  const portions = sums?.portions ?? 0;
  // With a previous weight, what's gone that wasn't a portion was eaten by
  // weight. Without one, only the diary knows how many grams that was.
  // An empty pot may have been served past empty, so there the diary knows better.
  const byPot = oldTotal !== null ? Math.max(0, 1 - portions - left) * oldTotal : (sums?.grams ?? 0);
  const gramsEaten = left > EMPTY ? byPot : Math.max(byPot, sums?.grams ?? 0);
  return clampShare(1 - portions - gramsEaten / newTotalWeightG);
}

/**
 * Edits an existing pot's name/ingredients/cooked weight (task brief
 * "Pots edit — fix it": there was previously no way to fix a wrong
 * ingredient short of recreating the whole batch). Recomputes
 * `kcal_per_g` etc. from the CURRENT ingredients + cooked weight via the
 * exact same `derivePerGram` `createPot` uses — never a second formula.
 *
 * Deliberately touches ONLY this `pot` row. Every already-logged
 * `food_entry` (source='pot') row is untouched — those record what was
 * logged AT THE TIME, per PRD §10's "everything editable forever"
 * applying to the pot, not to history rewriting the log. Only a serving
 * logged AFTER this edit sees the new `kcal_per_g` (the caller is
 * responsible for saying so in the UI — see PotCreateScreen's edit-mode
 * notice).
 *
 * `remaining_g` semantics when the cooked weight changes (task brief's
 * explicit question): the amount ALREADY SERVED is treated as ground
 * truth and preserved, not the remaining fraction. `servedSoFar =
 * oldTotalWeightG - oldRemainingG` (0 when the pot had no cooked weight
 * yet — nothing could have been served without one; `logServing` refuses
 * to run against a pot with a null `kcal_per_g`). The new `remaining_g` is
 * `newTotalWeightG - servedSoFar`, clamped to `[0, newTotalWeightG]`.
 * Shrinking the cooked weight below what's already been served clamps to
 * 0 rather than going negative.
 *
 * `is_active` is deliberately left exactly as it was before this edit,
 * regardless of what the recomputed `remaining_g` comes out to (task
 * brief: "finished" is an explicit action — `archivePot`/`reopenPot` —
 * never an inferred arithmetic threshold; this function used to
 * auto-re-archive a pot purely because a cooked-weight correction brought
 * the computed remainder to zero, which is exactly the kind of
 * arithmetic-inferred "finished" this rework eliminates. Reopening a pot
 * whose weight is corrected back up is now `reopenPot`'s job, explicitly).
 */
export async function updatePot(db: Database, update: PotUpdate): Promise<PotRow> {
  const existing = await getPot(db, update.id);
  if (!existing) throw new Error(`updatePot: no pot with id ${update.id}`);

  const newTotalWeightG = update.total_weight_g;
  if (newTotalWeightG !== null && !(newTotalWeightG > 0)) {
    throw new Error('updatePot: total_weight_g, when given, must be > 0');
  }

  const totals = sumIngredients(update.ingredients);
  const derived = newTotalWeightG !== null ? derivePerGram(totals, newTotalWeightG) : null;

  // Past servings keep what they logged. What changes is how much of the
  // batch the weighed ones stand for: grams eaten are fixed, so a corrected
  // cooked weight changes their share. Portions keep their share.
  const fractionLeft = await fractionAfterEdit(db, existing, newTotalWeightG);
  const newRemaining = newTotalWeightG === null ? null : roundG(fractionLeft * newTotalWeightG);

  // See this function's own doc: never re-derived from `newRemaining`.
  const isActive = existing.is_active;

  await db.runAsync(
    `UPDATE pot
        SET name = ?, total_weight_g = ?, remaining_g = ?, kcal_per_g = ?, protein_per_g = ?, carbs_per_g = ?, fat_per_g = ?, ingredients = ?, is_active = ?,
            servings = ?, remaining_fraction = ?
      WHERE id = ?`,
    [
      update.name,
      newTotalWeightG,
      newRemaining,
      derived?.kcal_per_g ?? null,
      derived?.protein_per_g ?? null,
      derived?.carbs_per_g ?? null,
      derived?.fat_per_g ?? null,
      JSON.stringify(update.ingredients),
      isActive,
      update.servings === undefined ? (existing.servings ?? null) : update.servings,
      fractionLeft,
      update.id,
    ]
  );

  const row = await getPot(db, update.id);
  if (!row) throw new Error(`updatePot: failed to read back pot ${update.id}`);
  return row;
}

export async function getPot(db: Database, id: string): Promise<PotRow | null> {
  return db.getFirstAsync<PotRow>('SELECT * FROM pot WHERE id = ?', [id]);
}

export async function getActivePots(db: Database): Promise<PotRow[]> {
  return db.getAllAsync<PotRow>('SELECT * FROM pot WHERE is_active = 1 ORDER BY created_at DESC');
}

export async function getAllPots(db: Database): Promise<PotRow[]> {
  return db.getAllAsync<PotRow>('SELECT * FROM pot ORDER BY created_at DESC');
}

/**
 * Finished pots (task brief: "an archived pot is a recipe... finishing a
 * batch destroys the only record of how to log the next one" — the fix
 * is making these reachable, not just keeping them in the DB). Same
 * shape/ordering as `getActivePots`, so FoodsScreen's "Finished" filter is
 * a straight swap of one query for the other.
 */
export async function getArchivedPots(db: Database): Promise<PotRow[]> {
  return db.getAllAsync<PotRow>('SELECT * FROM pot WHERE is_active = 0 ORDER BY created_at DESC');
}

/**
 * Log a serving: weigh the bowl, enter grams, done (PRD §7.5's "2 taps").
 * Decrements remaining_g and writes a food_entry with source='pot'.
 *
 * OVERRUN (task brief: "serving more than the computed remainder is
 * entirely normal at the end of a batch"): `remaining_g` is a computed
 * estimate, not a measurement, and reality drifts from it (scale
 * rounding, a splash of water, food stuck to the pot). This used to
 * clamp `servedGrams` to `remaining_g`, silently under-logging the real
 * amount eaten with no error and no way to tell — the exact bug the task
 * brief calls out. Fixed: the SCALE READING wins. `args.grams` — what the
 * user actually weighed — is logged in full, every time, never refused
 * and never truncated; `remaining_g` is simply floored at 0 rather than
 * allowed to go negative (a serving can't out-eat the physical batch, but
 * it can absolutely reveal the batch was bigger than the estimate said).
 * This never finishes the pot on its own — see `is_active`'s doc below.
 *
 * `args.grams` is ALWAYS the net (food-only) weight — any tare/container
 * subtraction has already happened by the time this is called (see
 * src/lib/potActions.ts's `computeNetServingGrams`, the one place that
 * arithmetic lives). `args.tareG` is pure bookkeeping recorded alongside
 * the entry (schema v6, food_entry.tare_g — see schema.ts's v6 header for
 * the NULL/0/>0 semantics); it is never applied to `grams` again here.
 *
 * `is_active` is NEVER touched by this function, even when the resulting
 * `remaining_g` floors at 0 (task brief: "a pot near zero stays visible
 * and usable... show remaining honestly rather than removing it the
 * instant arithmetic says zero"). A pot only becomes archived via the
 * explicit `archivePot` below — logging a serving, however large, is
 * never enough on its own.
 *
 * Confidence is `'high'`, not `'exact'`: a scale reading against a
 * computed kcal_per_g is genuinely trustworthy — materially better than a
 * photo estimate — but the pot's own kcal_per_g inherits whatever
 * uncertainty its ingredients were entered with (typed macros, an AI
 * photo-identified ingredient, a barcode scan…). `exact` stays reserved
 * for a scanned nutrition panel read directly off a package, which this
 * is one derivation step removed from.
 *
 * Throws (rather than a typed result) when the pot has no cooked weight
 * yet — `pot.kcal_per_g`/`remaining_g` are `null` (task brief #1: a pot
 * may be created from ingredients alone). This is treated the same as
 * "archived pot"/"grams <= 0": an invariant the UI is responsible for
 * never reaching, because `potActions.logPotServing` already checks
 * `total_weight_g` up front and returns a typed `needs_cooked_weight`
 * result before ever calling this — see that function's own doc. Kept
 * here too as a defensive backstop (and because TypeScript needs it to
 * narrow the four now-nullable per-gram fields below).
 */
export async function logServing(
  db: Database,
  args: {
    potId: string;
    grams: number;
    entryId: string;
    date: string;
    loggedAt: number;
    tareG?: number | null;
    /**
     * Breakfast/lunch/dinner/snack, chosen on PotLogServingScreen — same
     * column and same type every other logging path writes (ConfirmSheet
     * via foodRepo.addEntry). `null` means the user didn't pick one, which
     * Today renders as "Unsorted" exactly like any other untagged entry
     * (see mealGrouping/TodayScreen) — never a silently guessed meal.
     */
    mealType?: MealType | null;
    /**
     * Saved container the reading was taken in, if any. Its use_count/
     * last_used are bumped INSIDE the transaction below, not by the caller
     * afterwards — see the note on the container update.
     */
    containerId?: string | null;
    /**
     * Schema v9. The bounded, user-confirmed multiplier a serving photo
     * applied to this serving — bookkeeping only (schema.ts's v9 header).
     *
     * ⚠️ `args.grams` is ALREADY the scaled weight by the time it reaches
     * here: `potActions.logPotServing` applies the factor via
     * `applyServingPhotoScale` before calling this, so `servedGrams *
     * kcal_per_g` and the `remaining_g` decrement below are both correct
     * without knowing about it. Stored verbatim for "why is this serving
     * bigger than the scale said". NULL for a plain weighed serving.
     */
    photoScale?: number | null;
  }
): Promise<{ entry: FoodEntryRow; pot: PotRow }> {
  const pot = await getPot(db, args.potId);
  if (!pot) throw new Error(`logServing: no pot with id ${args.potId}`);
  if (!pot.is_active) throw new Error(`logServing: pot ${args.potId} is archived`);
  if (args.grams <= 0) throw new Error('logServing: grams must be > 0');
  if (
    pot.remaining_g === null ||
    pot.kcal_per_g === null ||
    pot.protein_per_g === null ||
    pot.carbs_per_g === null ||
    pot.fat_per_g === null
  ) {
    throw new Error(`logServing: pot ${args.potId} has no cooked weight yet — set one before logging a serving`);
  }

  // The scale wins: log exactly what was weighed, never truncated to the
  // computed estimate (see this function's own doc — the overrun fix).
  const servedGrams = args.grams;
  const tareG = args.tareG ?? null;
  const photoScale = args.photoScale ?? null;

  // Hoisted out of `pot` because the write below now happens inside a
  // callback: TypeScript discards property-narrowing from the null guard
  // above once a closure is involved, since nothing stops the object being
  // mutated in between. Binding the four non-null values once, here, is
  // both what the compiler needs and a truer statement of intent — these
  // are the values this serving is priced from.
  const { kcal_per_g, protein_per_g, carbs_per_g, fat_per_g } = pot;

  // ── ALL THREE WRITES IN ONE TRANSACTION ──────────────────────────────
  //
  // Decrementing the pot and inserting the serving are one event, and
  // they used to be two independent un-transacted awaits. The UPDATE
  // committed first, so a failure on the INSERT — a constraint, a bad
  // meal_type, SQLITE_FULL, or the app being killed between the two —
  // left `remaining_g` permanently debited by a serving that was never
  // logged, with no `food_entry` row and no rollup. The pot read lighter
  // than it was, and the user's natural response to the error (log it
  // again) debited it a second time, so one serving could take two
  // servings off the pot and drive it to zero with a single entry
  // recorded. Neither number was recoverable by hand.
  //
  // `recomputeDay` is inside too: it rewrites the day's rollup from
  // `food_entry`, so running it after a commit that then failed would
  // have left the rollup describing a set of entries the caller was told
  // had not been written. The read-backs stay outside — they are reads.
  //
  // ⚠️ `inTransaction` is NOT reentrant (src/lib/transaction.ts). Nothing
  // called from inside this block may open its own transaction.
  await inTransaction(db, async () => {
    // is_active is deliberately untouched — see this function's own doc.
    await movePotFraction(db, args.potId, -servedGrams / (pot.total_weight_g as number));

    await db.runAsync(
      `INSERT INTO food_entry
         (id, date, logged_at, name, grams, kcal, protein_g, carbs_g, fat_g, source, confidence, pot_id, raw_input, tare_g, meal_type, photo_scale)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pot', 'high', ?, NULL, ?, ?, ?)`,
      [
        args.entryId,
        args.date,
        args.loggedAt,
        pot.name,
        servedGrams,
        servedGrams * kcal_per_g,
        servedGrams * protein_per_g,
        servedGrams * carbs_per_g,
        servedGrams * fat_per_g,
        args.potId,
        tareG,
        args.mealType ?? null,
        photoScale,
      ]
    );

    // The container's use_count/last_used belong to the same event as the
    // serving. They used to be a fourth write issued by the CALLER, after
    // this transaction had already committed: a failure there left a
    // logged serving that the container picker had not counted, so the
    // "most recently used" ordering quietly disagreed with what the user
    // had actually done. `touchContainer` is a plain runAsync on the same
    // connection, so calling it here puts it under this BEGIN rather than
    // opening one of its own — which `inTransaction` forbids (see the ⚠️
    // above).
    if (args.containerId) await touchContainer(db, args.containerId, args.loggedAt);

    await intakeRepo.recomputeDay(db, args.date);
  });

  const entry = await db.getFirstAsync<FoodEntryRow>('SELECT * FROM food_entry WHERE id = ?', [args.entryId]);
  const updatedPot = await getPot(db, args.potId);
  if (!entry || !updatedPot) throw new Error('logServing: failed to read back entry/pot after write');

  return { entry, pot: updatedPot };
}

/**
 * Log a share of the batch without weighing anything. Calories come from the
 * ingredients. `grams` is that share of the cooked weight when there is one,
 * and 0 when there isn't: raw ingredient weights are not the cooked weight.
 */
export async function logPortion(
  db: Database,
  args: { potId: string; fraction: number; entryId: string; date: string; loggedAt: number; mealType?: MealType | null }
): Promise<{ entry: FoodEntryRow; pot: PotRow }> {
  const pot = await getPot(db, args.potId);
  if (!pot) throw new Error(`logPortion: no pot with id ${args.potId}`);
  if (!pot.is_active) throw new Error(`logPortion: pot ${args.potId} is archived`);
  if (!(args.fraction > 0 && args.fraction <= 1)) throw new Error('logPortion: fraction must be above 0 and at most 1');

  const totals = batchTotals(pot);
  if (!totals) throw new Error(`logPortion: pot ${args.potId} has no ingredients or per-gram figures`);
  const f = args.fraction;

  await inTransaction(db, async () => {
    await movePotFraction(db, args.potId, -f);
    await db.runAsync(
      `INSERT INTO food_entry
         (id, date, logged_at, name, grams, kcal, protein_g, carbs_g, fat_g, source, confidence, pot_id, raw_input, meal_type, pot_fraction)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pot', 'medium', ?, NULL, ?, ?)`,
      [
        args.entryId,
        args.date,
        args.loggedAt,
        pot.name,
        pot.total_weight_g === null ? 0 : roundG(f * pot.total_weight_g),
        f * totals.kcal,
        f * totals.protein_g,
        f * totals.carbs_g,
        f * totals.fat_g,
        args.potId,
        args.mealType ?? null,
        f,
      ]
    );
    await intakeRepo.recomputeDay(db, args.date);
  });

  const entry = await db.getFirstAsync<FoodEntryRow>('SELECT * FROM food_entry WHERE id = ?', [args.entryId]);
  const updatedPot = await getPot(db, args.potId);
  if (!entry || !updatedPot) throw new Error('logPortion: failed to read back entry/pot after write');
  return { entry, pot: updatedPot };
}

/**
 * Marks a pot finished — task brief: "should 'finished' be an explicit
 * user action rather than an inferred arithmetic threshold? ... Inferring
 * from a computed number is what causes all three failures." This is now
 * the ONLY path `is_active` takes to 0 — never `logServing` reaching zero
 * remaining, never `updatePot` recomputing a zero remainder (see both
 * functions' own docs). Idempotent (archiving an already-archived pot is
 * a no-op, not an error) and never touches `remaining_g`/`ingredients` —
 * a finished pot keeps whatever numbers it had; `reopenPot` below is the
 * exact reverse.
 */
export async function archivePot(db: Database, id: string): Promise<PotRow> {
  await db.runAsync('UPDATE pot SET is_active = 0 WHERE id = ?', [id]);
  const row = await getPot(db, id);
  if (!row) throw new Error(`archivePot: no pot with id ${id}`);
  return row;
}

/**
 * The explicit reverse of `archivePot` — task brief: "Archive must be
 * reversible and reachable." Un-finishing a pot never touches
 * `remaining_g`/`ingredients`/cooked weight either; it picks up exactly
 * where it was left, including a `remaining_g` that's already floored at
 * 0 (an overrun-emptied or explicitly-finished pot reopened because there
 * turned out to be more in it is expected to need a fresh serving logged
 * or its cooked weight corrected, not to be silently reset). Idempotent.
 */
export async function reopenPot(db: Database, id: string): Promise<PotRow> {
  await db.runAsync('UPDATE pot SET is_active = 1 WHERE id = ?', [id]);
  const row = await getPot(db, id);
  if (!row) throw new Error(`reopenPot: no pot with id ${id}`);
  return row;
}

/**
 * Number of `food_entry` rows already logged from this pot (`source = 'pot'
 * AND pot_id = id`) — used purely to word a delete confirmation honestly
 * ("the 6 servings you already logged stay in your diary"), never to decide
 * whether deletion is allowed. Deleting a pot with logged servings is
 * always permitted; see `deletePot`'s own doc for why.
 */
export async function countPotServings(db: Database, id: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM food_entry WHERE pot_id = ? AND source = 'pot'",
    [id]
  );
  return row?.n ?? 0;
}

/** Grams already logged from this pot, across every serving still in the diary. */
export async function sumPotServingGrams(db: Database, id: string): Promise<number> {
  const row = await db.getFirstAsync<{ g: number | null }>(
    "SELECT SUM(grams) AS g FROM food_entry WHERE pot_id = ? AND source = 'pot'",
    [id]
  );
  return row?.g ?? 0;
}

/**
 * Deletes a pot outright (task brief: "make sure I have the option to
 * remove pots"). Idempotent — deleting an already-deleted/unknown id is a
 * no-op, matching `archivePot`/`reopenPot`'s own idempotency rather than
 * throwing on a double-tap or a stale screen.
 *
 * DELIBERATELY touches ONLY the `pot` row — this is the one guarantee this
 * whole feature exists to protect (task brief: "deleting a pot must not
 * silently rewrite the user's eating history"). Every `food_entry` row
 * already logged from this pot (source='pot', pot_id=id) is a REAL record
 * of food that was REALLY eaten and is the TDEE engine's input; it is never
 * touched, never re-pointed, never re-summed. Concretely:
 *
 *   - No `DELETE FROM food_entry WHERE pot_id = ?` — that would silently
 *     erase real logged calories/macros out of the user's history and
 *     corrupt every day_intake rollup (and therefore the engine) touching
 *     those dates, exactly the class of bug CLAUDE.md calls out.
 *   - No `UPDATE food_entry SET pot_id = NULL WHERE pot_id = ?` either.
 *     `food_entry.pot_id` is declared as plain TEXT with no `REFERENCES`
 *     clause specifically so a soft-link can outlive the row it points to
 *     (see schema.ts's SCHEMA_V5_SQL header, which documents this exact
 *     "orphaned id after the thing it points to is deleted" tradeoff for
 *     `supplement_log.supplement_id` and calls `food_entry.pot_id` the
 *     precedent). Nothing in this app ever looks a `food_entry` back up by
 *     its `pot_id` at render time (every entry already carries its own
 *     name/kcal/macros, captured at logging time) — `pot_id` after this
 *     runs is exactly as inert as it already is for a `source != 'pot'`
 *     entry that never had one. Clearing it would only destroy provenance
 *     (export/backup's own record of "this entry came from that batch")
 *     for zero behavioural benefit.
 *
 * Verified by test (potRepo.test.ts): deleting a pot with logged servings
 * leaves every one of those `food_entry` rows, their kcal/macros, and the
 * `day_intake` rollup for their dates completely unchanged.
 *
 * `pot_container` rows are untouched too, but for a different reason: a
 * saved container (tare weight) was never owned by a specific pot in the
 * first place (no `pot_id` column on that table at all — see schema.ts) —
 * it is shared across every pot, so there is nothing pot-specific to clean
 * up there.
 */
export async function deletePot(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM pot WHERE id = ?', [id]);
}

// ─────────────────────────────────────────────────────────────────────────
// POT CONTAINERS (schema v6) — saved tare weights for one-tap reuse at
// serving time. PRD-driven (task brief, the user's own words): "sometimes
// with the plate weight and sometimes without" — this is the "remember
// commonly used container weights" half of that fix; the actual
// gross-minus-tare arithmetic lives in src/lib/potActions.ts, pure and
// unit-tested, so it stays in exactly one place.
// ─────────────────────────────────────────────────────────────────────────

export async function saveContainer(
  db: Database,
  container: { id: string; name: string; tareG: number }
): Promise<PotContainerRow> {
  if (!(container.tareG >= 0)) {
    throw new Error('saveContainer: tareG must be >= 0');
  }
  await db.runAsync(
    `INSERT INTO pot_container (id, name, tare_g, use_count, last_used) VALUES (?, ?, ?, 0, NULL)`,
    [container.id, container.name, container.tareG]
  );
  const row = await db.getFirstAsync<PotContainerRow>('SELECT * FROM pot_container WHERE id = ?', [container.id]);
  if (!row) throw new Error(`saveContainer: failed to read back container ${container.id}`);
  return row;
}

/** Frequency-ranked saved containers (most-used first) — the same ranking shape as `foodRepo.searchSavedFood`. */
export async function getContainers(db: Database): Promise<PotContainerRow[]> {
  return db.getAllAsync<PotContainerRow>('SELECT * FROM pot_container ORDER BY use_count DESC, last_used DESC');
}

/** Bump use_count/last_used — call whenever a saved container is actually used to log a serving. */
export async function touchContainer(db: Database, id: string, usedAtMs: number = Date.now()): Promise<void> {
  await db.runAsync('UPDATE pot_container SET use_count = use_count + 1, last_used = ? WHERE id = ?', [usedAtMs, id]);
}

/** Undo for `deleteContainer`: puts the row back exactly as it was, ranking included. */
export async function restoreContainer(db: Database, row: PotContainerRow): Promise<void> {
  await db.runAsync(
    `INSERT OR IGNORE INTO pot_container (id, name, tare_g, use_count, last_used) VALUES (?, ?, ?, ?, ?)`,
    [row.id, row.name, row.tare_g, row.use_count, row.last_used]
  );
}

export async function deleteContainer(db: Database, id: string): Promise<void> {
  await db.runAsync('DELETE FROM pot_container WHERE id = ?', [id]);
}

/**
 * Renames a saved container (task brief "Container rename/delete UI" —
 * `deleteContainer` above already existed; this is the missing other
 * half). Leaves `tare_g`/`use_count`/`last_used` untouched — a rename is
 * purely cosmetic, never a reason to reset a container's usage ranking.
 */
export async function renameContainer(db: Database, id: string, name: string): Promise<void> {
  await db.runAsync('UPDATE pot_container SET name = ? WHERE id = ?', [name, id]);
}
