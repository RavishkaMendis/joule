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
import { callOpenRouterStructured, OPENROUTER_MODELS, type InlineMediaPart } from './openRouterClient';
import {
  applyUserQuantityOverrides,
  mapResponseToPendingEntries,
  type UserQuantityOverride,
} from './mapToPendingEntry';
import { buildLabelOcrPrompt, buildMealPhotoPrompt, buildPotIngredientsPrompt } from './prompts';

export type AiRunResult =
  | { ok: true; entries: PendingEntry[]; rejectedCount: number }
  | {
      ok: false;
      reason:
        | 'missing_key'
        | 'network'
        | 'parse_failed'
        | 'no_items'
        /** Proxy rejected the request's `x-joule-token` (bad/missing) — a config problem on this device's proxy setup, distinct from "no proxy configured" or "can't reach the network". See transport.ts. */
        | 'proxy_unauthorized'
        /** Proxy's model allowlist doesn't include the model this client tried to use — the drift hazard documented in openRouterClient.ts, surfaced honestly instead of collapsing into a generic network failure. */
        | 'proxy_model_not_permitted';
      detail?: string;
    };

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
  photoBase64: string,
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

  const media: InlineMediaPart = { mimeType: options?.photoMimeType ?? 'image/jpeg', base64Data: photoBase64 };
  const result = await callOpenRouterStructured(
    OPENROUTER_MODELS.mealPhoto,
    buildMealPhotoPrompt(options?.textNote),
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
  options?: { mimeType?: string; textNote?: string }
): Promise<AiRunResult> {
  if (!isAiConfigured()) return { ok: false, reason: 'missing_key' };

  const media: InlineMediaPart = { mimeType: options?.mimeType ?? 'image/jpeg', base64Data: photoBase64 };
  const result = await callOpenRouterStructured(
    OPENROUTER_MODELS.mealPhoto,
    buildPotIngredientsPrompt(options?.textNote),
    media
  );

  return finishRun(result, 'meal_photo');
}

function finishRun(
  result: Awaited<ReturnType<typeof callOpenRouterStructured>>,
  source: PendingEntry['source'],
  userQuantities?: UserQuantityOverride[]
): AiRunResult {
  if (!result.ok) {
    switch (result.error.kind) {
      case 'missing_key':
        return { ok: false, reason: 'missing_key' };
      case 'parse_failed_twice':
        return { ok: false, reason: 'parse_failed', detail: result.error.lastRawText };
      case 'http_error':
        return { ok: false, reason: 'network', detail: `HTTP ${result.error.status}: ${result.error.message}` };
      case 'unauthorized':
        return { ok: false, reason: 'proxy_unauthorized', detail: result.error.message };
      case 'model_not_permitted':
        return { ok: false, reason: 'proxy_model_not_permitted', detail: result.error.message };
      case 'network_error':
        return { ok: false, reason: 'network', detail: result.error.message };
    }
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

  return { ok: true, entries: finalEntries, rejectedCount: rejected.length };
}
