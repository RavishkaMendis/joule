// ═══════════════════════════════════════════════════════════════════════
// Scan guide geometry — LabelScanScreen's on-screen framing box.
//
// Pulled into a pure function because LabelScanScreen itself is
// camera-bound and hard to render in tests. This is the part that can
// (and must) be unit tested directly: given a viewport size and safe-area
// insets, what rectangle should the guide be?
//
// Two things this deliberately does NOT do:
//   - It does not crop by itself. This file only knows GEOMETRY. The crop
//     is applied by `ai/imagePrep.ts` (expo-image-manipulator), which turns
//     the guide's on-screen rectangle into a pixel rectangle on the real
//     photo via `mapGuideToPhotoCrop` below. That mapping is the part that
//     can go wrong — the preview and the captured photo have different
//     sizes and often different aspect ratios — so it is pure and tested,
//     and returns null (=> send the full frame) whenever it cannot be sure.
//   - It does not hardcode pixels. The old box was a fixed 300×200
//     (landscape) rectangle that had no relationship to the phone it ran
//     on. This scales from the actual viewport (`useWindowDimensions`)
//     so it behaves the same on a 430×932 phone and a much smaller one,
//     and is clamped so it doesn't become absurd on a tablet.
// ═══════════════════════════════════════════════════════════════════════

export interface ScanGuideInsets {
  top: number;
  bottom: number;
}

export interface ScanGuideRect {
  width: number;
  height: number;
}

/**
 * width / height. Australian nutrition panels run tall and narrow — nothing
 * like the old hardcoded 300×200 landscape box, which fought the subject
 * instead of matching it.
 */
export const SCAN_GUIDE_ASPECT_RATIO = 0.62;

/** Fraction of viewport width the guide should span before clamping. */
const WIDTH_FRACTION = 0.78;

export const SCAN_GUIDE_MIN_WIDTH = 190;
export const SCAN_GUIDE_MAX_WIDTH = 340;
export const SCAN_GUIDE_MAX_HEIGHT = 480;

/**
 * Vertical space reserved OUTSIDE the guide for the rest of the capture
 * screen's chrome (date banner above; hint text, the flexible spacer, and
 * the shutter/gallery/manual-entry control row below), on top of the
 * screen's own safe-area insets. Deliberately approximate — the guide
 * only needs to leave enough room for that chrome, not align to it pixel
 * for pixel, since the screen's own flex layout does the actual
 * positioning of everything.
 */
const TOP_CHROME = 56;
const BOTTOM_CHROME = 200;

/** Smallest vertical budget we'll ever compute the guide against, so a pathological viewport can't drive it to zero. */
const MIN_AVAILABLE_HEIGHT = 40;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Given the viewport size (from `useWindowDimensions`) and the screen's
 * safe-area insets, returns the on-screen scan guide's size: a portrait
 * rectangle shaped for a nutrition panel, scaled to fit the device.
 *
 * Invariants (see `src/lib/__tests__/scanGuide.test.ts`):
 *   - width / height always equals `SCAN_GUIDE_ASPECT_RATIO` exactly.
 *   - the result always fits within the viewport, insets included.
 *   - width never exceeds `SCAN_GUIDE_MAX_WIDTH`; height never exceeds
 *     `SCAN_GUIDE_MAX_HEIGHT`.
 *   - width and height are always positive, even for a degenerate
 *     (zero/negative) viewport input.
 */
export function computeScanGuideRect(
  viewportWidth: number,
  viewportHeight: number,
  insets: ScanGuideInsets
): ScanGuideRect {
  const safeViewportWidth = Math.max(viewportWidth, 1);
  const safeViewportHeight = Math.max(viewportHeight, 1);

  let width = clamp(safeViewportWidth * WIDTH_FRACTION, SCAN_GUIDE_MIN_WIDTH, SCAN_GUIDE_MAX_WIDTH);
  let height = width / SCAN_GUIDE_ASPECT_RATIO;

  const reservedVertical = Math.max(insets.top, 0) + Math.max(insets.bottom, 0) + TOP_CHROME + BOTTOM_CHROME;
  const availableHeight = Math.max(safeViewportHeight - reservedVertical, MIN_AVAILABLE_HEIGHT);
  const maxHeight = Math.min(SCAN_GUIDE_MAX_HEIGHT, availableHeight);

  if (height > maxHeight) {
    height = maxHeight;
    width = height * SCAN_GUIDE_ASPECT_RATIO;
  }

  return {
    width: Math.max(width, 1),
    height: Math.max(height, 1),
  };
}

// ─── Guide → photo-pixel crop ─────────────────────────────────────────

/** A rectangle in the camera PREVIEW's own coordinate space (layout points). */
export interface GuidePlacement {
  /** Size of the preview view the camera feed is drawn into. */
  previewWidth: number;
  previewHeight: number;
  /** The guide box inside that preview. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A crop in the PHOTO's own pixels — the shape expo-image-manipulator's `crop` takes. */
export interface PhotoCropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * Extra photo kept around the guide on every side, as a fraction of the
 * guide's size. The guide is a framing aid held by a shaky hand and the
 * preview→photo mapping is an approximation (see `mapGuideToPhotoCrop`), so
 * cropping exactly to the line would sometimes clip the panel's own edge —
 * and a clipped panel is worse than one with a little background around it,
 * which the label prompt already tells the model to ignore.
 */
export const SCAN_CROP_MARGIN = 0.06;

/** Below this many pixels on either side a crop is not a label any more. */
const MIN_CROP_PIXELS = 64;

/**
 * Where the guide sits inside the preview. The screen lays the guide out
 * centred (equal flex bands above and below, equal side scrims), so this is
 * just the centred rectangle — kept as a function so the screen and the
 * tests share one definition of "centred".
 */
export function placeGuideInPreview(
  previewWidth: number,
  previewHeight: number,
  guide: ScanGuideRect
): GuidePlacement {
  return {
    previewWidth,
    previewHeight,
    x: (previewWidth - guide.width) / 2,
    y: (previewHeight - guide.height) / 2,
    width: guide.width,
    height: guide.height,
  };
}

/**
 * Maps the on-screen guide to a pixel crop of the captured photo, or returns
 * null when it cannot do so honestly — the caller then sends the whole frame,
 * exactly as before this existed.
 *
 * The preview draws the camera feed "cover"-style: scaled uniformly until it
 * fills the view, with the overflow on the long axis cut off equally from both
 * sides. The captured photo is the whole frame, so the preview shows a
 * centred sub-region of it. With `s = max(previewW / photoW, previewH / photoH)`
 * (preview points per photo pixel) the visible region is `previewW / s` by
 * `previewH / s` photo pixels, centred, and a preview point maps to
 * `offset + point / s`. That handles a 4:3 sensor behind a 9:20 screen, which
 * is the normal case, where the photo is much wider than the preview shows.
 *
 * Returns null when:
 *   - any input is non-finite or non-positive;
 *   - the preview and photo disagree about orientation (one portrait, one
 *     landscape) — that is a rotated/un-rotated mismatch, and guessing which
 *     would crop the wrong part of the label;
 *   - the guide lies outside the preview (stale layout);
 *   - the resulting crop would be tiny.
 *
 * The result is padded by `SCAN_CROP_MARGIN`, clamped to the photo, and
 * rounded to whole pixels (the native crop wants integers).
 */
export function mapGuideToPhotoCrop(
  placement: GuidePlacement,
  photoWidth: number,
  photoHeight: number,
  margin: number = SCAN_CROP_MARGIN
): PhotoCropRect | null {
  const { previewWidth, previewHeight, x, y, width, height } = placement;
  const all = [previewWidth, previewHeight, x, y, width, height, photoWidth, photoHeight, margin];
  if (!all.every(Number.isFinite)) return null;
  if (previewWidth <= 0 || previewHeight <= 0 || photoWidth <= 0 || photoHeight <= 0) return null;
  if (width <= 0 || height <= 0 || margin < 0) return null;
  if ((previewWidth < previewHeight) !== (photoWidth < photoHeight)) return null;
  if (x < 0 || y < 0 || x + width > previewWidth + 0.5 || y + height > previewHeight + 0.5) return null;

  const scale = Math.max(previewWidth / photoWidth, previewHeight / photoHeight);
  const visibleW = previewWidth / scale;
  const visibleH = previewHeight / scale;
  const offsetX = (photoWidth - visibleW) / 2;
  const offsetY = (photoHeight - visibleH) / 2;

  const padX = width * margin;
  const padY = height * margin;
  const left = Math.max(0, offsetX + (x - padX) / scale);
  const top = Math.max(0, offsetY + (y - padY) / scale);
  const right = Math.min(photoWidth, offsetX + (x + width + padX) / scale);
  const bottom = Math.min(photoHeight, offsetY + (y + height + padY) / scale);

  const originX = Math.floor(left);
  const originY = Math.floor(top);
  const cropW = Math.floor(right) - originX;
  const cropH = Math.floor(bottom) - originY;
  if (cropW < MIN_CROP_PIXELS || cropH < MIN_CROP_PIXELS) return null;

  return { originX, originY, width: cropW, height: cropH };
}
