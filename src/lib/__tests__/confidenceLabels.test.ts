// ═══════════════════════════════════════════════════════════════════════
// CONFIDENCE LABELS — the two things in this module that a future edit
// could break silently.
//
// `formatPhotoScale` is the serving-photo multiplier's only formatter, and
// it is rendered in two places with no shared view: the decision block on
// PotLogServingScreen (before the log exists) and the "×1.25 from photo"
// badge in EntryList (after). A drift there shows the same serving as
// ×1.2 at log time and ×1.20 on Today.
//
// The ranking is the other silent one, and this module's own header calls
// it load-bearing: `maxConfidence` and EntryList's worst-of-group both
// depend on low < medium < high < exact. Reordering the levels array would
// change which confidence a pot reports with nothing visibly wrong, so the
// order is asserted directly rather than left to the readers of those two
// call sites.
// ═══════════════════════════════════════════════════════════════════════

import { confidenceLabel, confidenceRank, formatPhotoScale } from '../confidenceLabels';

describe('formatPhotoScale', () => {
  it('renders two decimals with trailing zeros trimmed', () => {
    expect(formatPhotoScale(1.25)).toBe('×1.25');
    expect(formatPhotoScale(1.4)).toBe('×1.4');
    expect(formatPhotoScale(1.0)).toBe('×1');
    expect(formatPhotoScale(0.7)).toBe('×0.7');
  });

  it('keeps two accepted values distinguishable', () => {
    // The clamp ceiling is 1.4 and the floor 0.7, so two decimals is
    // always enough — no two in-range accepted values render the same.
    expect(formatPhotoScale(1.05)).not.toBe(formatPhotoScale(1.1));
    expect(formatPhotoScale(1.15)).toBe('×1.15');
  });
});

describe('confidenceRank', () => {
  it('ranks low < medium < high < exact, lower being more trustworthy', () => {
    expect(confidenceRank('exact')).toBeLessThan(confidenceRank('high'));
    expect(confidenceRank('high')).toBeLessThan(confidenceRank('medium'));
    expect(confidenceRank('medium')).toBeLessThan(confidenceRank('low'));
  });

  it('labels the tiers in both registers', () => {
    expect(confidenceLabel('exact')).toBe('Exact');
    expect(confidenceLabel('high')).toBe('High confidence');
    expect(confidenceLabel('low')).toBe('Low confidence');
    expect(confidenceLabel('low', 'inline')).toBe('Low — estimate');
    expect(confidenceLabel('high', 'inline')).toBe('High');
  });
});
