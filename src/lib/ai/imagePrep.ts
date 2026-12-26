// ═══════════════════════════════════════════════════════════════════════
// IMAGE PREP — every photo is downscaled (and, for a label, cropped) here
// before it is base64'd into an AI request.
//
// Why: a phone camera frame is 12 MP / 2–5 MB as JPEG; base64 inflates it by
// a third. One such photo is fine, four is not — the proxy rejects bodies
// over 4 MB (proxy/api/ai.js MAX_BODY_BYTES), and a vision model gains
// nothing from pixels beyond ~1280 px on the long edge (it tiles/downsamples
// internally). Capping the long edge and re-encoding at JPEG 0.7 makes a food
// photo ~150–300 KB, so four angles are ~1 MB on the wire.
//
// Single entry point: `prepareImageForAi`. The pure parts (`computeResizeTarget`,
// and `mapGuideToPhotoCrop` in ../scanGuide) hold the arithmetic and are unit
// tested; this file's only untested part is the native calls themselves.
//
// The crop is expressed as a `GuidePlacement` (preview-space) and converted to
// photo pixels HERE, from the dimensions the manipulator actually decoded —
// not from numbers the camera reported. Camera-reported width/height can be
// the un-rotated sensor size while the manipulator applies EXIF orientation;
// using the manipulator's own numbers keeps the crop and the pixels it acts
// on self-consistent. If the mapping is impossible, the full frame is sent.
// ═══════════════════════════════════════════════════════════════════════

import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { mapGuideToPhotoCrop, type GuidePlacement } from '../scanGuide';

/** Longest edge, in pixels, of an image sent to the model. */
export const AI_IMAGE_MAX_EDGE = 1280;
/** JPEG quality of an image sent to the model. */
export const AI_IMAGE_JPEG_QUALITY = 0.7;

export type PreparedImage = {
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  /** True when the label-guide crop was applied (false = full frame, by choice or by fallback). */
  cropped: boolean;
};

/**
 * Resize target preserving aspect ratio so the longer edge equals `maxEdge`,
 * or null when the image already fits (never upscale).
 */
export function computeResizeTarget(
  width: number,
  height: number,
  maxEdge: number = AI_IMAGE_MAX_EDGE
): { width: number; height: number } | null {
  if (![width, height, maxEdge].every(Number.isFinite) || width <= 0 || height <= 0 || maxEdge <= 0) return null;
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return null;
  const k = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

type Releasable = { release?: () => void };
function release(obj: Releasable | undefined): void {
  try {
    obj?.release?.();
  } catch {
    // Releasing is a memory courtesy; never let it fail a scan.
  }
}

/**
 * Loads `uri`, optionally crops it to the scan guide, downsizes it to
 * `AI_IMAGE_MAX_EDGE`, and returns JPEG base64. Throws if the file cannot be
 * decoded — callers (captureJobs/runner.ts) decide what to fall back to.
 */
export async function prepareImageForAi(
  uri: string,
  opts?: { guide?: GuidePlacement; maxEdge?: number }
): Promise<PreparedImage> {
  const loader = ImageManipulator.manipulate(uri);
  let decoded: Awaited<ReturnType<typeof loader.renderAsync>> | undefined;
  let working: ReturnType<typeof ImageManipulator.manipulate> | undefined;
  let rendered: Awaited<ReturnType<typeof loader.renderAsync>> | undefined;
  try {
    decoded = await loader.renderAsync();
    working = ImageManipulator.manipulate(decoded);

    let w = decoded.width;
    let h = decoded.height;
    const crop = opts?.guide ? mapGuideToPhotoCrop(opts.guide, w, h) : null;
    if (crop) {
      working.crop(crop);
      w = crop.width;
      h = crop.height;
    }
    const target = computeResizeTarget(w, h, opts?.maxEdge);
    if (target) working.resize(target);

    rendered = await working.renderAsync();
    const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: AI_IMAGE_JPEG_QUALITY, base64: true });
    if (!saved.base64) throw new Error('image manipulator returned no base64');
    return { base64: saved.base64, mimeType: 'image/jpeg', width: saved.width, height: saved.height, cropped: crop !== null };
  } finally {
    release(rendered);
    release(working);
    release(decoded);
    release(loader);
  }
}

/**
 * Convenience for the screens that call an AI run directly (no capture job):
 * the downsized base64 of `uri`, or — if the manipulator cannot handle the
 * file — `fallbackBase64` when the caller has one. Throws only when neither
 * works, so a screen can show its ordinary "couldn't read that photo" copy.
 */
export async function downsizedBase64(uri: string, fallbackBase64?: string): Promise<string> {
  try {
    return (await prepareImageForAi(uri)).base64;
  } catch (err) {
    if (fallbackBase64) return fallbackBase64;
    throw err;
  }
}
