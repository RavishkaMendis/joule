// ═══════════════════════════════════════════════════════════════════════
// WCAG 2.1 contrast helpers — pure, no imports.
//
// Exists so the claim "every text token is >= 4.5:1 on every surface it can
// sit on" is a computed, asserted fact (see __tests__/contrast.test.ts)
// instead of a comment. `contrastTable` is also what produces the readable
// pass/fail grid when someone retunes the palette.
// ═══════════════════════════════════════════════════════════════════════

/** WCAG AA for normal-size text. */
export const AA_NORMAL = 4.5;

/** Parse `#rrggbb` into 0..255 channels. Throws on anything else (rgba, 3-digit) — callers pass opaque tokens only. */
export function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a 6-digit hex colour: ${hex}`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** WCAG relative luminance of an opaque sRGB colour. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1..21, order-independent. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export type ContrastCell = { text: string; surface: string; ratio: number; pass: boolean };

/** Every text x surface pair, with its ratio and whether it clears `threshold`. */
export function contrastMatrix(
  texts: Record<string, string>,
  surfaces: Record<string, string>,
  threshold: number = AA_NORMAL,
): ContrastCell[] {
  const cells: ContrastCell[] = [];
  for (const [text, fg] of Object.entries(texts)) {
    for (const [surface, bg] of Object.entries(surfaces)) {
      const ratio = contrastRatio(fg, bg);
      cells.push({ text, surface, ratio, pass: ratio >= threshold });
    }
  }
  return cells;
}

/** Plain-text grid of `contrastMatrix`, one row per text token. */
export function contrastTable(
  texts: Record<string, string>,
  surfaces: Record<string, string>,
  threshold: number = AA_NORMAL,
): string {
  const surfaceNames = Object.keys(surfaces);
  const cells = contrastMatrix(texts, surfaces, threshold);
  const head = ['text \\ surface', ...surfaceNames].join(' | ');
  const rows = Object.keys(texts).map((t) => {
    const cols = surfaceNames.map((s) => {
      const c = cells.find((x) => x.text === t && x.surface === s) as ContrastCell;
      return `${c.ratio.toFixed(2)} ${c.pass ? 'PASS' : 'FAIL'}`;
    });
    return [`${t} ${texts[t]}`, ...cols].join(' | ');
  });
  return [head, ...rows].join('\n');
}
