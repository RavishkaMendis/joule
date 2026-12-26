// ═══════════════════════════════════════════════════════════════════════
// POT SHARE CODES — carrying a pot from one phone to another.
//
// Joule has no accounts and no sync: each person's database is their own,
// so when a household cooks one batch together both phones used to build
// the same pot from the same ingredients by hand. This module is the
// whole transport for fixing that — a pot encoded as a short text code
// the sender can send over any messaging app and the recipient can paste
// back in. No server, no network, nothing to sign into.
//
// Pure and dependency-free (no react-native, no expo-*, no db access) so
// the encode/decode round-trip is unit-testable in Node, the same way
// src/lib/checkInLogic.ts is. Screens own the Share sheet and the paste
// box; this file owns only the string format.
//
// ─── What travels, and what deliberately does not ───
//
// The code is a RECIPE, not a copy of the sender's pot. It carries the
// name, the cooked weight, and the full ingredient list (grams, macros,
// per-ingredient confidence, and the per-100g basis `potActions.
// applyIngredientGramsEdit` rescales from). It does NOT carry `id`,
// `created_at`, `remaining_g`, `is_active`, or any logged serving:
//
//   - `remaining_g` especially. How much is left in the recipient's pot
//     depends on how much THEY have eaten out of it, so importing the
//     sender's remainder would be actively wrong — a pot that arrived
//     already half-eaten. The recipient gets a fresh batch with nothing
//     served yet, which is what `potRepo.createPot` does with a null
//     remainder history anyway.
//   - A finished pot shares as a recipe (the app already treats an
//     archived pot that way — see potRepo.ts's header), so the recipient's
//     import is an active, cookable pot regardless of the sender's state.
//
// ─── Format ───
//
//   JOULE-POT/1/<fnv1a32-hex>/<compact JSON>
//
// Plain JSON rather than base64: pot names are frequently non-ASCII
// ("Dal Tadka", a Hindi or Tamil dish name), and every base64 path in a
// React Native bundle has to be careful about UTF-8 vs. Latin-1
// (btoa throws on any code unit above U+00FF). JSON.stringify/parse is
// already unicode-correct, human-inspectable when a code goes wrong, and
// no longer than base64 of the same payload once the keys are shortened
// to one or two characters. A ~10-ingredient pot lands around 600-700
// characters, which every messaging app handles as a single message.
//
// The checksum is a truncated-paste tripwire: a code that lost its tail
// somewhere in a copy/paste fails loudly here instead of importing a pot
// with three of its eight ingredients and no complaint.
//
// ─── What a code deliberately does NOT carry ───
//
// The vessel (dish/bowl tare) is not in the payload, and v1 stays v1. Two
// reasons, either of which is sufficient:
//
//   1. There is nothing to carry. A pot never stores its vessel —
//      `total_weight_g` is already NET of it (see PotLogServingScreen's
//      "weigh this pot first" branch, which subtracts before the write).
//      So the recipient already gets the correct cooked weight, and a
//      vessel field would only be the sender's own kitchen inventory.
//   2. It is device-local by nature. "Large glass bowl (680g)" is a fact
//      about the sender's cupboard, not about the recipe; importing it into
//      a second phone's saved-vessel list would be a guess dressed as data.
//
// Decode therefore needs no extra tolerance — it never sees the field. And
// because the weight it does carry is net, both sides agree on the number
// that actually matters.
// ═══════════════════════════════════════════════════════════════════════

import type { EntryConfidence, PotRow } from '../db/types';
import type { PotIngredient } from '../db/repositories/potRepo';
import { ENTRY_CONFIDENCE_LEVELS } from './confidenceLabels';

/** Version tag. A future format change makes this JOULE-POT/2/ and old codes are rejected with a clear message rather than misread. */
export const POT_SHARE_PREFIX = 'JOULE-POT/1/';

/**
 * Refuse absurd input before parsing. A real code is under ~2 KB (a
 * twenty-ingredient pot); 20 KB is roughly ten times the largest
 * plausible one, and anything past it is a mis-paste of an unrelated
 * document rather than a pot.
 */
export const MAX_CODE_LENGTH = 20_000;

/** A pot with more ingredient rows than this is not a real batch — reject rather than build a 500-row screen. */
export const MAX_INGREDIENTS = 80;

/** Longer names are cut: a code is text from someone else and must not break the screens it lands on. */
const MAX_NAME_CHARS = 80;
/** No single ingredient, or whole batch, in a home kitchen weighs more than this. */
const MAX_WEIGHT_G = 100_000;

/** What one code decodes to — everything `potRepo.createPot` needs, and nothing about the sender's own usage of the pot. */
export type DecodedPot = {
  name: string;
  /** Cooked/finished batch weight, or `null` when the sender hadn't weighed it yet (see PotRow.total_weight_g). */
  totalWeightG: number | null;
  ingredients: PotIngredient[];
  /** How many servings the batch makes; absent when the sender didn't say. */
  servings?: number;
};

/** Compact on-the-wire ingredient. Keys are abbreviated purely to keep the code short enough to send as one message. */
type ShareIngredient = {
  n: string;
  g: number;
  k: number;
  p: number;
  c: number;
  f: number;
  cf?: EntryConfidence;
  p100?: { k: number; p: number; c: number; f: number };
};

/** Compact on-the-wire payload. */
type SharePayload = {
  n: string;
  w: number | null;
  i: ShareIngredient[];
  /** Servings; added later, so older codes don't have it. */
  s?: number;
};

// The shared list, not a local copy (src/lib/confidenceLabels.ts). This
// one is the validation source for an incoming share code, so a drift here
// would reject a code this app itself produced.
const CONFIDENCE_VALUES: readonly EntryConfidence[] = ENTRY_CONFIDENCE_LEVELS;

/**
 * FNV-1a, 32-bit, as 8 hex characters. Not a cryptographic hash and not
 * meant to be — this only has to notice a code that was truncated,
 * re-wrapped, or otherwise mangled in transit, which any avalanche-y
 * checksum does. Deliberately hand-rolled rather than pulling in a
 * dependency for 8 lines.
 */
function checksumOf(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Parses a stored `PotRow.ingredients` JSON blob. Degrades to an empty
 * list rather than throwing on a malformed/legacy blob — same defensive
 * convention as potActions.ts's own (private) parser. Encoding an empty
 * pot is then rejected by `decodePotCode`'s ingredient check, so a
 * corrupt source pot produces "this pot has no ingredients" rather than
 * a code that looks fine and imports nothing.
 */
function parseStoredIngredients(pot: PotRow): PotIngredient[] {
  try {
    const parsed: unknown = JSON.parse(pot.ingredients);
    return Array.isArray(parsed) ? (parsed as PotIngredient[]) : [];
  } catch {
    return [];
  }
}

/**
 * Encode a stored pot as a share code.
 *
 * Throws if the pot has no name or no ingredients — both are required for
 * the code to be meaningful, and both are validated on the reading side
 * too, so producing one here would only fail later on the other phone
 * where the sender can't see why.
 */
export function encodePotCode(pot: PotRow): string {
  const name = pot.name.trim();
  if (name === '') {
    throw new Error('This pot has no name. Add one before sharing it.');
  }

  const ingredients = parseStoredIngredients(pot);
  if (ingredients.length === 0) {
    throw new Error('This pot has no ingredients to share. Edit it and add some first.');
  }
  if (ingredients.length > MAX_INGREDIENTS) {
    throw new Error(`Pot codes hold up to ${MAX_INGREDIENTS} ingredients, and this pot has more.`);
  }

  const payload: SharePayload = {
    n: name,
    w: pot.total_weight_g,
    i: ingredients.map((ingredient) => {
      const share: ShareIngredient = {
        n: ingredient.name,
        g: ingredient.grams,
        k: ingredient.kcal,
        p: ingredient.protein_g,
        c: ingredient.carbs_g,
        f: ingredient.fat_g,
      };
      // Only written when present, so a round-trip through here is
      // lossless in both directions: an ingredient that never had a
      // confidence or a per-100g basis doesn't come back with an
      // explicit `undefined` pretending it did.
      if (ingredient.confidence !== undefined) share.cf = ingredient.confidence;
      if (ingredient.per100g !== undefined) {
        share.p100 = {
          k: ingredient.per100g.kcal,
          p: ingredient.per100g.protein_g,
          c: ingredient.per100g.carbs_g,
          f: ingredient.per100g.fat_g,
        };
      }
      return share;
    }),
  };

  if (pot.servings) payload.s = pot.servings;

  const json = JSON.stringify(payload);
  return `${POT_SHARE_PREFIX}${checksumOf(json)}/${json}`;
}

/** A finite number at or above `min` — the shape every macro/gram field in a code must have. */
function isFiniteAtLeast(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min;
}

function readIngredient(raw: unknown, index: number): PotIngredient {
  const row = `Ingredient ${index + 1}`;
  if (typeof raw !== 'object' || raw === null) {
    throw new Error(`${row} in this code is not readable.`);
  }
  const r = raw as Record<string, unknown>;

  if (typeof r.n !== 'string' || r.n.trim() === '') {
    throw new Error(`${row} in this code has no name.`);
  }
  if (!isFiniteAtLeast(r.g, 0) || r.g === 0 || r.g > MAX_WEIGHT_G) {
    throw new Error(`${row} in this code has an invalid weight.`);
  }
  if (!isFiniteAtLeast(r.k, 0) || !isFiniteAtLeast(r.p, 0) || !isFiniteAtLeast(r.c, 0) || !isFiniteAtLeast(r.f, 0)) {
    throw new Error(`${row} in this code has an invalid calorie or macro figure.`);
  }
  // More than 9 kcal per gram, or more protein/carbs/fat than the ingredient
  // weighs, is impossible food. The small allowances cover rounding.
  if (r.k > r.g * 9 + 5 || r.p > r.g * 1.05 + 1 || r.c > r.g * 1.05 + 1 || r.f > r.g * 1.05 + 1) {
    throw new Error(`${row} in this code has more calories or macros than its weight allows.`);
  }

  const ingredient: PotIngredient = {
    name: r.n.trim().slice(0, MAX_NAME_CHARS),
    grams: r.g,
    kcal: r.k,
    protein_g: r.p,
    carbs_g: r.c,
    fat_g: r.f,
  };

  if (r.cf !== undefined) {
    if (typeof r.cf !== 'string' || !CONFIDENCE_VALUES.includes(r.cf as EntryConfidence)) {
      throw new Error(`${row} in this code has an unrecognised confidence.`);
    }
    ingredient.confidence = r.cf as EntryConfidence;
  }

  if (r.p100 !== undefined) {
    if (typeof r.p100 !== 'object' || r.p100 === null) {
      throw new Error(`${row} in this code has an unreadable per-100g basis.`);
    }
    const basis = r.p100 as Record<string, unknown>;
    if (
      !isFiniteAtLeast(basis.k, 0) || !isFiniteAtLeast(basis.p, 0) || !isFiniteAtLeast(basis.c, 0) || !isFiniteAtLeast(basis.f, 0) ||
      basis.k > 900 || basis.p > 100 || basis.c > 100 || basis.f > 100
    ) {
      throw new Error(`${row} in this code has an invalid per-100g basis.`);
    }
    ingredient.per100g = { kcal: basis.k, protein_g: basis.p, carbs_g: basis.c, fat_g: basis.f };
  }

  return ingredient;
}

/**
 * Decode a pasted share code into a pot ready for `potRepo.createPot`.
 *
 * Every failure throws a plain `Error` whose message is written to be
 * shown to the user as-is (screens render `e.message` directly) — what
 * went wrong and, where there's something they can do about it, what to
 * do. Never a bare "invalid code".
 *
 * Validates the prefix and checksum first, then the payload's shape. A
 * code that survives both is safe to hand to the repository: name
 * non-empty, weight null or positive, at least one ingredient with every
 * macro finite and non-negative.
 */
export function decodePotCode(code: string): DecodedPot {
  const trimmed = code.trim();
  if (trimmed === '') {
    throw new Error('Paste the pot code you were sent first.');
  }
  if (trimmed.length > MAX_CODE_LENGTH) {
    throw new Error("That's far longer than a pot code — check you copied only the code itself.");
  }
  if (!trimmed.startsWith(POT_SHARE_PREFIX) && /^JOULE-POT\/\d+\//.test(trimmed)) {
    throw new Error('That code was made by a newer version of Joule. Update the app, then paste it again.');
  }
  if (!trimmed.startsWith(POT_SHARE_PREFIX)) {
    throw new Error('That does not look like a Joule pot code — it should start with JOULE-POT/1/.');
  }

  const rest = trimmed.slice(POT_SHARE_PREFIX.length);
  const separator = rest.indexOf('/');
  if (separator === -1) {
    throw new Error('That pot code is incomplete — ask for it to be sent again.');
  }

  const checksum = rest.slice(0, separator);
  const json = rest.slice(separator + 1);

  if (checksumOf(json) !== checksum) {
    throw new Error('That pot code looks damaged or incomplete — ask for it to be sent again.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('That pot code could not be read — ask for it to be sent again.');
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('That pot code could not be read — ask for it to be sent again.');
  }
  const payload = parsed as Record<string, unknown>;

  if (typeof payload.n !== 'string' || payload.n.trim() === '') {
    throw new Error('That pot code has no pot name in it.');
  }

  const totalWeightG = payload.w;
  // `null` is legitimate — a pot may be shared before it's been weighed
  // (see PotRow.total_weight_g). A number must be a real positive weight;
  // zero would divide into an infinite kcal/g downstream in createPot.
  const weightIsValid =
    totalWeightG === null ||
    (typeof totalWeightG === 'number' && Number.isFinite(totalWeightG) && totalWeightG > 0 && totalWeightG <= MAX_WEIGHT_G);
  if (!weightIsValid) {
    throw new Error('That pot code has an invalid cooked weight.');
  }

  if (!Array.isArray(payload.i) || payload.i.length === 0) {
    throw new Error('That pot code has no ingredients in it.');
  }
  if (payload.i.length > MAX_INGREDIENTS) {
    throw new Error(`That pot code has more than ${MAX_INGREDIENTS} ingredients — it does not look like a real pot.`);
  }

  const ingredients = payload.i.map((raw, index) => readIngredient(raw, index));
  const totalKcal = ingredients.reduce((sum, i) => sum + i.kcal, 0);
  if (totalWeightG !== null && totalKcal / (totalWeightG as number) > 9.05) {
    throw new Error('That pot code has a cooked weight too small for its ingredients.');
  }

  const servings = typeof payload.s === 'number' && payload.s > 0 && payload.s <= 100 ? payload.s : undefined;

  return {
    ...(servings !== undefined ? { servings } : {}),
    name: payload.n.trim().slice(0, MAX_NAME_CHARS),
    totalWeightG: totalWeightG as number | null,
    ingredients,
  };
}