// ═══════════════════════════════════════════════════════════════════════
// PER-PATH ORCHESTRATION — the one function each screen calls.
//
// Each `run*` function: builds the right prompt, calls the model with the
// right id + media, maps the structured response through the kJ/
// sanity-rail mapping layer, and returns a small result type the screen
// can render directly. None of these ever touch foodRepo/the database —
// they only ever produce PendingEntry[] for the shared ConfirmSheet
// (PRD §7's non-negotiable rule). The screens are responsible for
// rendering the sheet and letting the user's confirm action be the only
// thing that reaches the log.
// ═══════════════════════════════════════════════════════════════════════

import type { PendingEntry } from '../pendingEntry';
import { isAiConfigured } from './transport';
import {
  callOpenRouterStructured,
  callOpenRouterStructuredTyped,
  OPENROUTER_MODELS,
  TIMEOUT_MESSAGE,
  type CallError,
  type InlineMediaPart,
  type StructuredContract,
} from './openRouterClient';
import {
  applyUserQuantityOverrides,
  mapResponseToPendingEntries,
  type UserQuantityOverride,
} from './mapToPendingEntry';
import {
  buildCookedPotPrompt,
  buildLabelOcrPrompt,
  buildMealPhotoPrompt,
  buildPotIngredientsPrompt,
  buildServingPhotoPrompt,
  type ServingPhotoContext,
} from './prompts';
import {
  clampServingPhotoScale,
  isServingPhotoResponse,
  SERVING_PHOTO_RESPONSE_SCHEMA,
  type ServingPhotoAdjustment,
} from './schema';

/**
 * Every way an AI path can fail, shared by the food-shaped runs and the
 * serving-photo run below so a screen's error copy is written once.
 */
export type AiRunFailureReason =
  | 'missing_key'
  /** AI not allowed yet (or withdrawn). Nothing was sent. */
  | 'consent_required'
  | 'network'
  | 'timeout'
  /** 429 from our proxy or the provider. */
  | 'rate_limited'
  /** Any other HTTP error from the service. */
  | 'service'
  | 'parse_failed'
  | 'no_items'
  /** A source photo could not be read on this phone; nothing was sent. */
  | 'photo_unreadable'
  /** The photos are too big to send even after shrinking. */
  | 'photo_too_large'
  /** Proxy rejected the request's `x-joule-token` (bad/missing) — a config problem on this device's proxy setup, distinct from "no proxy configured" or "can't reach the network". See transport.ts. */
  | 'proxy_unauthorized'
  /** Proxy's model allowlist doesn't include the model this client tried to use — the drift hazard documented in openRouterClient.ts, surfaced honestly instead of collapsing into a generic network failure. */
  | 'proxy_model_not_permitted';

/**
 * The failure half, named so every `run*` returns a structurally identical
 * one — `describeCallError` below builds exactly this, and each run's
 * success half is the only thing that differs between them.
 */
export type AiRunFailure = { ok: false; reason: AiRunFailureReason; detail?: string };

export type AiRunResult = { ok: true; entries: PendingEntry[]; rejectedCount: number } | AiRunFailure;

/** PRD §7.3 label OCR: one nutrition-panel photo in, one entry out (usually). */
export async function runLabelOcr(photoBase64: string, mimeType = 'image/jpeg'): Promise<AiRunResult> {
  if (!isAiConfigured()) return { ok: false, reason: 'missing_key' };

  const media: InlineMediaPart = { mimeType, base64Data: photoBase64 };
  const result = await callOpenRouterStructured(OPENROUTER_MODELS.labelOcr, buildLabelOcrPrompt(), media);

  return finishRun(result, 'label_ocr');
}

/**
 * PRD §7.4 meal photo: a photo plus an optional typed note, sent as ONE
 * call.
 *
 * ⚠️ 2026-09-29: the optional voice note was REMOVED. It used to ride
 * along as a second inline audio part (PRD §7.1 — raw audio, no
 * speech-to-text) which only Gemini could carry; OpenRouter's
 * chat-completions `content` array has no agreed audio slot, and rather
 * than force the owner onto an audio-capable model — a slower, less
 * proven one — for a feature the typed note already covers, the whole
 * path came out. The recorder UI, the job input fields, and
 * `buildMealPhotoPrompt`'s `hasVoiceNote` branch went with it. See
 * captureJobs/types.ts and ReviewPanel.tsx.
 *
 * `userQuantities` is a separate override mechanism for quantities
 * already known as structured data (e.g. a typed correction on a
 * previous attempt) — when present, applied on top of whatever the model
 * returned, same "user wins" rule.
 */
export async function runMealPhoto(
  /** One photo, or several angles of the SAME meal (the prompt is told how many). */
  photoBase64: string | string[],
  options?: {
    photoMimeType?: string;
    /**
     * Typed note describing the meal, e.g. "chicken sushi" or "fried rice,
     * 2 tbsp oil". Supplies the one thing a photo cannot show: what the
     * food actually IS, plus invisible cooking fat (PRD §7.5).
     */
    textNote?: string;
    userQuantities?: UserQuantityOverride[];
  }
): Promise<AiRunResult> {
  if (!isAiConfigured()) return { ok: false, reason: 'missing_key' };

  const photos = Array.isArray(photoBase64) ? photoBase64 : [photoBase64];
  if (photos.length === 0) return { ok: false, reason: 'no_items', detail: 'no photo supplied' };
  const mimeType = options?.photoMimeType ?? 'image/jpeg';
  const media: InlineMediaPart[] = photos.map((base64Data) => ({ mimeType, base64Data }));
  const result = await callOpenRouterStructured(
    OPENROUTER_MODELS.mealPhoto,
    buildMealPhotoPrompt(options?.textNote, photos.length),
    media
  );

  return finishRun(result, 'meal_photo', options?.userQuantities);
}

/**
 * PRD §7.5 / task brief "meal-prep workflow": photo of raw, pre-cook
 * ingredients laid out for a batch → an editable ingredient list the user
 * turns into a pot (src/screens/PotCreateScreen.tsx). Reuses the exact
 * same `callOpenRouterStructured` plumbing (and therefore the same kJ-
 * conversion/0-900 plausibility rail applied in mapToPendingEntry.ts) as
 * every other AI path — only the prompt differs. Uses the harder/meal
 * model tier (`OPENROUTER_MODELS.mealPhoto`) since identifying several raw
 * ingredients spread out in one frame is at least as hard a vision task
 * as a cooked plate.
 *
 * Tagged with source `'meal_photo'` (there is no dedicated

 * "pot-ingredient" EntrySource — src/lib/pendingEntry.ts is owned by the
 * orchestrator and out of scope to extend for this feature) since these
 * entries are, honestly, a photo-based visual estimate exactly like a
 * meal photo's components; the resulting PendingEntry[] are never written
 * to food_entry directly (that would violate PRD §7's "always a human
 * beat before save" for a still-uncooked ingredient list) — the caller
 * (PotIngredientsPhotoScreen) turns each entry into an editable
 * ingredient-row draft the user reviews/edits in PotCreateScreen before
 * anything is saved, the same shape `potActions.pendingEntryToPotIngredient`
 * documents for a caller working with PendingEntry directly.
 */
export async function runPotIngredientsPhoto(
  photoBase64: string,
  options?: { mimeType?: string; textNote?: string; basis?: 'raw' | 'cooked' }
): Promise<AiRunResult> {
  if (!isAiConfigured()) return { ok: false, reason: 'missing_key' };

  // Raw and cooked are ~3x apart on rice (PRD §7.5), so the basis has to be
  // the caller's deliberate choice rather than something inferred here. The
  // default is the original, detailed flow's behaviour (raw ingredients laid
  // out before cooking); the quick-pot door passes 'cooked' explicitly, and
  // every caller that shows the basis to the user passes it explicitly too.
  const basis = options?.basis ?? 'raw';
  const prompt =
    basis === 'cooked'
      ? buildCookedPotPrompt(options?.textNote)
      : buildPotIngredientsPrompt(options?.textNote);

  const media: InlineMediaPart = { mimeType: options?.mimeType ?? 'image/jpeg', base64Data: photoBase64 };
  const result = await callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, prompt, media);

  return finishRun(result, 'meal_photo');
}

/**
 * Serving-photo contract, built here rather than in `schema.ts` because
 * that file must stay import-free of `openRouterClient` — it is the shared
 * vocabulary both the client and the prompts depend on, and pulling the
 * client into it would invert that. The contract's three parts still live
 * together (see `StructuredContract`), just declared at the layer that
 * already imports both halves.
 *
 * `name` is deliberately NOT the food contract's — the two schemas are
 * different shapes, and announcing this one as `joule_structured_response`
 * would make a serving-photo response indistinguishable from a food one in
 * any log, proxy trace or future cache.
 */
const SERVING_PHOTO_CONTRACT: StructuredContract<ServingPhotoAdjustment> = {
  name: 'joule_serving_photo_adjustment',
  schema: SERVING_PHOTO_RESPONSE_SCHEMA,
  isResponse: isServingPhotoResponse,
};

/**
 * Serving photo — "nudge the pot's average". A photo of one portion plus
 * the pot's own per-gram composition in, one bounded multiplier out.
 *
 * Reuses `OPENROUTER_MODELS.mealPhoto`: judging how a plate differs from a
 * dish's average mix is the same class of multi-component vision task as
 * identifying the plate's components in the first place, and reusing the id
 * means **no proxy allowlist change** (see the drift-hazard note in
 * openRouterClient.ts — a new model id here would need a matching edit in
 * the deployed proxy, which this build cannot make).
 *
 * Two things this does that the food-shaped runs leave to their caller:
 *
 *   1. **It clamps.** `clampServingPhotoScale` runs here, on the way in,
 *      so every consumer of this result — including a future debug screen —
 *      is already holding a number inside `[0.7, 1.4]`. `potActions`
 *      clamps again on the way to the database; the bound is what this app
 *      is willing to write, so it is asserted at both ends rather than
 *      trusted from either.
 *   2. **It cannot fail on a bad photo.** The prompt requires a 1.0 answer
 *      for an unusable frame (see `buildServingPhotoPrompt`), so the only
 *      `ok: false` outcomes here are the transport/proxy ones every AI path
 *      shares. A blurry photo is a successful call with an honest reason.
 *
 * Never touches the database, like every `run*` in this file — the result is
 * a proposal the screen renders; the owner's tap is what writes.
 */
export type ServingPhotoRunResult = { ok: true; adjustment: ServingPhotoAdjustment } | AiRunFailure;

export async function runServingPhotoAdjust(
  photoBase64: string,
  ctx: ServingPhotoContext,
  mimeType = 'image/jpeg'
): Promise<ServingPhotoRunResult> {
  if (!isAiConfigured()) return { ok: false, reason: 'missing_key' };

  const media: InlineMediaPart = { mimeType, base64Data: photoBase64 };
  const result = await callOpenRouterStructuredTyped(
    SERVING_PHOTO_CONTRACT,
    OPENROUTER_MODELS.mealPhoto,
    buildServingPhotoPrompt(ctx),
    media
  );

  if (!result.ok) return describeCallError(result.error);

  return {
    ok: true,
    adjustment: { ...result.response, multiplier: clampServingPhotoScale(result.response.multiplier) },
  };
}

/**
 * The one place a `CallError` becomes the reason + detail a screen shows.
 * Both `finishRun` below and `runServingPhotoAdjust` above route through
 * it, so the two paths cannot drift into describing the same proxy failure
 * two different ways.
 */
function describeCallError(error: CallError): AiRunFailure {
  // The technical detail stays in the log; screens show plain words for `reason`.
  if (error.kind !== 'missing_key' && error.kind !== 'consent_required') {
    console.error('[ai]', error.kind, 'status' in error ? error.status : '', 'message' in error ? error.message : '');
  }
  switch (error.kind) {
    case 'missing_key':
      return { ok: false, reason: 'missing_key' };
    case 'consent_required':
      return { ok: false, reason: 'consent_required' };
    case 'truncated':
      return { ok: false, reason: 'service' };
    case 'parse_failed_twice':
      return { ok: false, reason: 'parse_failed', detail: error.lastRawText };
    case 'http_error': {
      const reason = error.status === 429 ? 'rate_limited' : error.status === 413 ? 'photo_too_large' : error.status === 504 ? 'timeout' : 'service';
      return { ok: false, reason, detail: `HTTP ${error.status}: ${error.message}` };
    }
    case 'unauthorized':
      return { ok: false, reason: 'proxy_unauthorized', detail: error.message };
    case 'model_not_permitted':
      return { ok: false, reason: 'proxy_model_not_permitted', detail: error.message };
    case 'network_error':
      return { ok: false, reason: error.message === TIMEOUT_MESSAGE ? 'timeout' : 'network', detail: error.message };
  }
}

function finishRun(
  result: Awaited<ReturnType<typeof callOpenRouterStructured>>,
  source: PendingEntry['source'],
  userQuantities?: UserQuantityOverride[]
): AiRunResult {
  if (!result.ok) {
    return describeCallError(result.error);
  }

  const { entries, rejected } = mapResponseToPendingEntries(result.response, source, result.rawText);
  // No provider-based confidence cap any more. `applyProviderConfidenceCap`
  // existed to demote an OpenRouter-backup answer (a small, untuned model)
  // relative to Gemini's; with OpenRouter the only provider left, capping
  // it would demote EVERY AI entry to 'medium' and make the confidence
  // feature meaningless. The model's own self-reported confidence is once
  // again the whole input.
  const finalEntries = userQuantities ? applyUserQuantityOverrides(entries, userQuantities) : entries;

  if (finalEntries.length === 0) {
    return { ok: false, reason: 'no_items', detail: rejected.map((r) => r.reason).join('; ') || undefined };
  }

  // A dropped item must not vanish silently: the confirm sheet shows
  // `assumptions` verbatim, so say it there.
  if (rejected.length > 0) {
    const note = `${rejected.length === 1 ? '1 item' : `${rejected.length} items`} left out because the numbers made no sense. Add anything missing.`;
    finalEntries[0] = { ...finalEntries[0], assumptions: [note, finalEntries[0].assumptions].filter(Boolean).join(' ') };
  }

  return { ok: true, entries: finalEntries, rejectedCount: rejected.length };
}
