// ═══════════════════════════════════════════════════════════════════════
// captureDateThreading — every capture route must be handed the date it
// is logging to.
//
// ── The bug this exists to prevent ─────────────────────────────────────
//
// TodayScreen can be browsed to any past day (PRD §10: "everything
// editable forever, including past days"), and it threads its
// `selectedDate` into every capture route it opens. Each of those screens
// resolves the value through `dateNav.resolveCaptureDate`, which is the
// one choke point that clamps a malformed or future date.
//
// `resolveCaptureDate` falls back to TODAY when its argument is
// undefined. That is the right default for a route opened with no date at
// all — but it is exactly the wrong outcome for a route opened FROM a
// past day, and the two are indistinguishable at the receiving end. So
// omitting the argument is not a visible error: it silently files a
// backfilled entry against today.
//
// BarcodeScanScreen's "scan the label instead" fallback did precisely
// this. `navigation.navigate('LabelScan' as never)` passed no params;
// React Navigation does not merge absent params from a previous instance,
// so LabelScan received `undefined`, resolved to today, and a label
// scanned while backfilling three days ago was written to today's
// `food_entry` and folded into today's `day_intake`. The engine then saw
// a phantom intake on a day nothing was eaten and a hole on the day that
// was — both wrong, nothing shown to the user, and the entry renders
// perfectly plausibly in the list.
//
// ── Why this is a source assertion ─────────────────────────────────────
//
// There is no renderer in this repo's Jest setup (no
// @testing-library/react-native — see macroProgress.test.ts's note), so
// the navigation call cannot be observed by mounting the screen. The
// invariant is also genuinely static: it is a property of the call sites,
// not of any runtime state. Reading the source is therefore not a
// workaround here, it is the direct expression of what is being asserted
// — the same posture as eslint.config.js's engine-purity zone.
// ═══════════════════════════════════════════════════════════════════════

import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

/**
 * The routes whose capture date is REQUIRED — every one of them files a
 * food_entry against whichever day the user was browsing when they opened
 * it, and silently defaulting to today is the bug above.
 *
 * ⚠️ `PotLogServing` is deliberately NOT here, and that is a decision, not
 * an oversight. It writes a food_entry too, but its date is genuinely
 * OPTIONAL by design: `PotLogServingScreen` takes a date when Today opens
 * it for a specific day, while `PotQuickAccessScreen` and
 * `PotImportScreen` open it bare because "log a serving of this pot" from
 * a quick-access sheet or a fresh import means *now* — defaulting to today
 * is the correct answer there, not a silent error. Adding it to this list
 * would flag three correct call sites as offenders.
 */
const CAPTURE_ROUTES = ['BarcodeScan', 'LabelScan', 'MealPhoto', 'FoodEntry'] as const;

const SRC_ROOT = join(__dirname, '..', '..');

/** Every .ts/.tsx file under src/, excluding tests and the type declarations. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return entry === '__tests__' ? [] : sourceFiles(full);
    }
    if (!/\.tsx?$/.test(entry)) return [];
    if (/\.test\.tsx?$/.test(entry)) return [];
    return [full];
  });
}

/**
 * Pulls the balanced argument text of a `navigate(`/`replace(` call
 * starting at `openParenIndex`. Returns '' if the parens never balance.
 *
 * String literals are handled so a `)` inside a string cannot close the
 * call early — several of these call sites carry an accessibility label
 * or a template string.
 */
function balancedArgs(source: string, openParenIndex: number): string {
  let depth = 0;
  let inString: string | null = null;

  for (let i = openParenIndex; i < source.length; i++) {
    const ch = source[i];
    const prev = source[i - 1];

    if (inString) {
      if (ch === inString && prev !== '\\') inString = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inString = ch;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    if (ch === ')' || ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return source.slice(openParenIndex + 1, i);
    }
  }
  return '';
}

/**
 * Blank out comments before scanning, preserving length so line numbers
 * still line up.
 *
 * Without this, prose counts as a call site: several of these screens have
 * doc comments explaining the navigation they perform (`navigate('FoodEntry')`
 * written out mid-sentence), and a comment that mentions a route without a
 * date would be reported as a real offender — a false positive that costs
 * more to investigate than it saves.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

type CallSite = { file: string; line: number; route: string; args: string };

function captureNavigations(): CallSite[] {
  const sites: CallSite[] = [];

  for (const file of sourceFiles(SRC_ROOT)) {
    const source = stripComments(readFileSync(file, 'utf8'));
    const pattern = /\b(?:navigate|replace)\(\s*'([A-Za-z]+)'/g;

    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const route = match[1];
      if (!(CAPTURE_ROUTES as readonly string[]).includes(route)) continue;

      const openParen = source.indexOf('(', match.index);
      const args = balancedArgs(source, openParen);
      const line = source.slice(0, match.index).split('\n').length;
      sites.push({ file: file.replace(`${SRC_ROOT}/`, ''), line, route, args });
    }
  }
  return sites;
}

describe('every capture route is handed a date', () => {
  const sites = captureNavigations();

  it('finds the call sites at all — a regex that matches nothing would pass vacuously', () => {
    // Guards the guard. If a refactor renames the navigation helper, this
    // test must fail loudly rather than green-light everything below.
    expect(sites.length).toBeGreaterThanOrEqual(8);
    for (const route of CAPTURE_ROUTES) {
      expect(sites.some((s) => s.route === route)).toBe(true);
    }
  });

  it('none of them omits the date argument', () => {
    const offenders = sites
      .filter((s) => !/\bdate\b/.test(s.args))
      .map((s) => `${s.file}:${s.line} → navigate('${s.route}') with args: ${s.args.trim() || '(none)'}`);

    expect(offenders).toEqual([]);
  });

  it('none of them passes a literal-looking future or placeholder date', () => {
    // The other half of the same mistake: threading *a* date that is not
    // the one being browsed. Every real call site passes a resolved value
    // (`date`, `selectedDate`, `entry.date`, `route.params?.date`), never a
    // hardcoded ISO string.
    const offenders = sites
      .filter((s) => /date:\s*['"`]\d{4}-\d{2}-\d{2}['"`]/.test(s.args))
      .map((s) => `${s.file}:${s.line} → hardcoded date in navigate('${s.route}')`);

    expect(offenders).toEqual([]);
  });
});
