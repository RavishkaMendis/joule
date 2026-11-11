import {computeScanGuideRect,
  SCAN_GUIDE_ASPECT_RATIO,
  SCAN_GUIDE_MAX_HEIGHT,
  SCAN_GUIDE_MAX_WIDTH,
  mapGuideToPhotoCrop,
  placeGuideInPreview,
  SCAN_CROP_MARGIN,
} from '../scanGuide';

describe('computeScanGuideRect', () => {
  it('maintains the portrait nutrition-panel aspect ratio', () => {
    const rect = computeScanGuideRect(430, 932, { top: 59, bottom: 34 });
    expect(rect.width / rect.height).toBeCloseTo(SCAN_GUIDE_ASPECT_RATIO, 5);
    expect(rect.width).toBeLessThan(rect.height); // portrait, not landscape
  });

  it('fits within the viewport on the owner\'s 430x932 phone', () => {
    const insets = { top: 59, bottom: 34 };
    const rect = computeScanGuideRect(430, 932, insets);
    expect(rect.width).toBeLessThanOrEqual(430);
    expect(rect.height).toBeLessThanOrEqual(932 - insets.top - insets.bottom);
  });

  it('fits within the viewport on a smaller iPhone', () => {
    const insets = { top: 47, bottom: 34 };
    const rect = computeScanGuideRect(375, 667, insets);
    expect(rect.width).toBeLessThanOrEqual(375);
    expect(rect.height).toBeLessThanOrEqual(667 - insets.top - insets.bottom);
    expect(rect.width / rect.height).toBeCloseTo(SCAN_GUIDE_ASPECT_RATIO, 5);
  });

  it('respects max bounds on a tablet-sized viewport', () => {
    const rect = computeScanGuideRect(768, 1024, { top: 24, bottom: 0 });
    expect(rect.width).toBeLessThanOrEqual(SCAN_GUIDE_MAX_WIDTH);
    expect(rect.height).toBeLessThanOrEqual(SCAN_GUIDE_MAX_HEIGHT);
  });

  it('scales up with a larger viewport but stays under the caps', () => {
    const small = computeScanGuideRect(360, 780, { top: 24, bottom: 0 });
    const large = computeScanGuideRect(768, 1024, { top: 24, bottom: 0 });
    expect(large.width).toBeGreaterThanOrEqual(small.width);
  });

  it('never returns a negative or zero dimension, even for a degenerate viewport', () => {
    const cases: Array<[number, number, { top: number; bottom: number }]> = [
      [0, 0, { top: 0, bottom: 0 }],
      [-100, -100, { top: 0, bottom: 0 }],
      [430, 100, { top: 59, bottom: 34 }], // absurdly short viewport
      [100, 932, { top: 500, bottom: 500 }], // insets that swamp the viewport
    ];
    for (const [w, h, insets] of cases) {
      const rect = computeScanGuideRect(w, h, insets);
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
    }
  });

  it('never exceeds the max width/height caps regardless of viewport size', () => {
    const rect = computeScanGuideRect(2000, 3000, { top: 0, bottom: 0 });
    expect(rect.width).toBeLessThanOrEqual(SCAN_GUIDE_MAX_WIDTH);
    expect(rect.height).toBeLessThanOrEqual(SCAN_GUIDE_MAX_HEIGHT);
  });
});


describe('mapGuideToPhotoCrop', () => {
  // A 411x891 preview (a tall phone) with a guide centred in it.
  const guide = { width: 280, height: 420 };
  const placement = placeGuideInPreview(411, 891, guide);

  it('centres the guide in the preview', () => {
    expect(placement.x).toBeCloseTo((411 - 280) / 2);
    expect(placement.y).toBeCloseTo((891 - 420) / 2);
  });

  it('maps through cover-scaling for a 3:4 portrait photo behind a taller preview', () => {
    // photo 3000x4000, preview aspect 0.461 < 0.75 => width is the cropped axis.
    // scale = max(411/3000, 891/4000) = 0.22275 ; visibleW = 411/0.22275 = 1845.2
    const crop = mapGuideToPhotoCrop(placement, 3000, 4000, 0);
    expect(crop).not.toBeNull();
    if (!crop) return;
    const scale = 891 / 4000;
    const offsetX = (3000 - 411 / scale) / 2;
    expect(crop.originX).toBe(Math.floor(offsetX + placement.x / scale));
    expect(crop.originY).toBe(Math.floor(placement.y / scale));
    expect(crop.width).toBeGreaterThan(0);
    // the crop keeps the guide's aspect ratio (within rounding)
    expect(crop.width / crop.height).toBeCloseTo(guide.width / guide.height, 1);
  });

  it('is symmetric: a centred guide gives a centred crop', () => {
    const crop = mapGuideToPhotoCrop(placement, 3000, 4000);
    expect(crop).not.toBeNull();
    if (!crop) return;
    const leftGap = crop.originX;
    const rightGap = 3000 - (crop.originX + crop.width);
    const topGap = crop.originY;
    const bottomGap = 4000 - (crop.originY + crop.height);
    expect(Math.abs(leftGap - rightGap)).toBeLessThanOrEqual(2);
    expect(Math.abs(topGap - bottomGap)).toBeLessThanOrEqual(2);
  });

  it('pads by SCAN_CROP_MARGIN and never leaves the photo', () => {
    const tight = mapGuideToPhotoCrop(placement, 3000, 4000, 0);
    const padded = mapGuideToPhotoCrop(placement, 3000, 4000, SCAN_CROP_MARGIN);
    if (!tight || !padded) throw new Error('expected crops');
    expect(padded.width).toBeGreaterThan(tight.width);
    expect(padded.height).toBeGreaterThan(tight.height);

    const huge = mapGuideToPhotoCrop({ ...placement, x: 0, y: 0, width: 411, height: 891 }, 3000, 4000, 0.5);
    if (!huge) throw new Error('expected crop');
    expect(huge.originX).toBeGreaterThanOrEqual(0);
    expect(huge.originY).toBeGreaterThanOrEqual(0);
    expect(huge.originX + huge.width).toBeLessThanOrEqual(3000);
    expect(huge.originY + huge.height).toBeLessThanOrEqual(4000);
  });

  it('handles a photo with the SAME aspect as the preview (scale is exact, no offset)', () => {
    const crop = mapGuideToPhotoCrop(placement, 822, 1782, 0); // exactly 2x the preview
    // guide at (65.5, 235.5) 280x420 in preview points => x2 in photo pixels
    expect(crop).toEqual({ originX: 131, originY: 471, width: 560, height: 840 });
  });

  it('works with a landscape preview and photo too', () => {
    const land = placeGuideInPreview(891, 411, { width: 300, height: 180 });
    expect(mapGuideToPhotoCrop(land, 4000, 3000)).not.toBeNull();
  });

  it('returns null (=> full frame) when orientation disagrees', () => {
    expect(mapGuideToPhotoCrop(placement, 4000, 3000)).toBeNull(); // portrait preview, landscape photo
  });

  it('returns null for degenerate or non-finite input, a guide outside the preview, or a tiny result', () => {
    expect(mapGuideToPhotoCrop(placement, 0, 4000)).toBeNull();
    expect(mapGuideToPhotoCrop(placement, Number.NaN, 4000)).toBeNull();
    expect(mapGuideToPhotoCrop({ ...placement, previewWidth: 0 }, 3000, 4000)).toBeNull();
    expect(mapGuideToPhotoCrop({ ...placement, width: -5 }, 3000, 4000)).toBeNull();
    expect(mapGuideToPhotoCrop({ ...placement, x: 300 }, 3000, 4000)).toBeNull(); // spills past the right edge
    expect(mapGuideToPhotoCrop(placement, 60, 120)).toBeNull(); // a 60px photo is not a label
  });
});
