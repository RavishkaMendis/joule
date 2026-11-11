// ═══════════════════════════════════════════════════════════════════════
// Contrast — the palette's legibility is asserted, not remembered.
//
// The old `textTertiary` (#6b6b6e) was 3.1-3.95:1 on every surface and used
// ~230 times; it survived because nothing computed it. This computes every
// text token against every surface token it can sit on.
// ═══════════════════════════════════════════════════════════════════════

import { AA_NORMAL, contrastMatrix, contrastRatio, contrastTable, parseHex, relativeLuminance } from '../contrast';
import { colors, fonts, macroColors, type } from '../theme';

const SURFACES = {
  background: colors.background,
  surface: colors.surface,
  surfaceAlt: colors.surfaceAlt,
  surfaceRaised: colors.surfaceRaised,
};

/** Every colour that is ever drawn as TEXT or a glyph on those surfaces. */
const TEXTS = {
  text: colors.text,
  textSecondary: colors.textSecondary,
  textTertiary: colors.textTertiary,
  accent: colors.accent,
  'confidence.exact': colors.confidence.exact,
  'confidence.high': colors.confidence.high,
  'confidence.medium': colors.confidence.medium,
  'confidence.low': colors.confidence.low,
  'macro.protein': macroColors.protein,
  'macro.carbs': macroColors.carbs,
  'macro.fat': macroColors.fat,
};

describe('contrast helpers', () => {
  it('matches the WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    // #777 on white is the textbook just-fails-AA grey: 4.48:1.
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    // Order-independent.
    expect(contrastRatio('#123456', '#fedcba')).toBeCloseTo(contrastRatio('#fedcba', '#123456'), 10);
  });

  it('luminance runs 0..1 and parseHex rejects non-opaque colours', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 10);
    expect(parseHex('#0a0b0e')).toEqual([10, 11, 14]);
    expect(() => parseHex('rgba(0,0,0,0.5)')).toThrow();
    expect(() => parseHex('#fff')).toThrow();
  });

  it('the table names every pair and marks failures', () => {
    const table = contrastTable({ dim: '#444444' }, { black: '#000000' });
    expect(table).toContain('FAIL');
    expect(contrastTable({ white: '#ffffff' }, { black: '#000000' })).toContain('PASS');
    expect(contrastMatrix(TEXTS, SURFACES)).toHaveLength(Object.keys(TEXTS).length * Object.keys(SURFACES).length);
  });
});

describe('every text token clears AA (4.5:1) on every surface', () => {
  it('has no failing text x surface pair', () => {
    const failures = contrastMatrix(TEXTS, SURFACES).filter((c) => !c.pass);
    // Printing the table in the failure message makes a retune self-explanatory.
    expect({ failures, table: failures.length ? contrastTable(TEXTS, SURFACES) : '' }).toEqual({
      failures: [],
      table: '',
    });
  });

  it('textTertiary is the defect that was fixed — and is still the quietest text', () => {
    for (const bg of Object.values(SURFACES)) {
      expect(contrastRatio(colors.textTertiary, bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    }
    // Hierarchy survives: text > secondary > tertiary on every surface.
    for (const bg of Object.values(SURFACES)) {
      expect(contrastRatio(colors.text, bg)).toBeGreaterThan(contrastRatio(colors.textSecondary, bg));
      expect(contrastRatio(colors.textSecondary, bg)).toBeGreaterThan(contrastRatio(colors.textTertiary, bg));
    }
  });

  it('ink on accent fills passes, resting and pressed', () => {
    expect(contrastRatio(colors.onAccent, colors.accent)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrastRatio(colors.onAccent, colors.accentPressed)).toBeGreaterThanOrEqual(AA_NORMAL);
  });

  it('text on the accent wash (selected pill, pressed ghost button) passes', () => {
    expect(contrastRatio(colors.text, colors.accentSubtle)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrastRatio(colors.accent, colors.accentSubtle)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('the surfaces are a real elevation ladder', () => {
  it('each step is lighter than the one below, and none is pure black', () => {
    const lums = [colors.background, colors.surface, colors.surfaceAlt, colors.surfaceRaised].map(relativeLuminance);
    for (let i = 1; i < lums.length; i++) expect(lums[i]).toBeGreaterThan(lums[i - 1]);
    expect(colors.background).not.toBe('#000000');
  });

  it('the hairline border is visible against surface without being a line you notice', () => {
    const ratio = contrastRatio(colors.border, colors.surface);
    expect(ratio).toBeGreaterThan(1.1);
    expect(ratio).toBeLessThan(2);
  });
});

describe('macro colours', () => {
  const hueOf = (hex: string) => {
    const [r, g, b] = parseHex(hex).map((c) => c / 255);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    let h: number;
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    return (h + 360) % 360;
  };

  it('are three distinct colours', () => {
    expect(new Set(Object.values(macroColors)).size).toBe(3);
  });

  it('none is in the red band — no red anywhere, not even as data colour', () => {
    for (const hex of Object.values(macroColors)) {
      const h = hueOf(hex);
      expect(h > 20 && h < 335).toBe(true);
    }
  });

  it('are kept out of `colors`, so the palette sweeps in designInvariants stay about the UI palette', () => {
    for (const key of Object.keys(macroColors)) expect(Object.keys(colors)).not.toContain(key);
  });
});

describe('typography tokens', () => {
  const entries = Object.entries(type);

  it('every entry names a Geist family and none sets fontWeight (Android ignores it for custom families)', () => {
    const families = Object.values(fonts) as string[];
    for (const [name, style] of entries) {
      expect([name, families.includes(style.fontFamily)]).toEqual([name, true]);
      expect([name, 'fontWeight' in style]).toEqual([name, false]);
    }
  });

  it('each weight token names its own family', () => {
    expect(new Set(Object.values(fonts)).size).toBe(Object.keys(fonts).length);
    expect(fonts.semibold).toBe('Geist_600SemiBold');
  });

  it('every numeric style is tabular', () => {
    for (const name of ['hero', 'display', 'title', 'figureLg', 'figure', 'figureSm', 'statUnit'] as const) {
      expect([name, type[name].fontVariant]).toEqual([name, ['tabular-nums']]);
    }
  });

  it('the hero is tighter than every heading', () => {
    expect(type.hero.letterSpacing / type.hero.fontSize).toBeLessThan(type.h1.letterSpacing / type.h1.fontSize);
  });
});
