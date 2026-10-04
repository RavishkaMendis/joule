// ═══════════════════════════════════════════════════════════════════════
// ROUTE REGISTRATION — every typed route is actually registered.
//
// `navigate('Vessels')` type-checks against `RootStackParamList`, but
// TypeScript has no idea whether `<Stack.Screen name="Vessels">` exists in
// App.tsx. The param list and the navigator are two lists that must agree,
// and nothing connects them: adding a key without a screen gives you a
// route that compiles, reads correctly at every call site, and silently
// does nothing at runtime — no crash, no warning, just a tap that is dead.
// That is the failure this file exists to turn into a red test.
//
// Why this is a source assertion (same posture as captureDateThreading.test.ts
// and eslint.config.js's engine-purity zone): there is no React renderer in
// this Jest setup, so a mounted navigator asserting "this route resolves" is
// not available. Parsing the two lists and diffing them IS the invariant,
// stated directly.
//
// The drift is checked in BOTH directions, and the reverse one matters as
// much: a `<Stack.Screen>` whose `name` is not in the param list is a screen
// that is reachable but untyped — `navigate` to it is a type error, so it
// is dead code nobody can call, which is its own slow rot.
// ═══════════════════════════════════════════════════════════════════════

import { readFileSync } from 'fs';
import { join } from 'path';

const SRC_ROOT = join(__dirname, '..', '..');
const NAVIGATION = join(SRC_ROOT, 'lib', 'navigation.ts');
const APP = join(SRC_ROOT, '..', 'App.tsx');

/**
 * Blank out comments before scanning, preserving length so line numbers
 * still line up. The param list is heavily documented — every non-obvious
 * route carries a paragraph explaining why it exists — and App.tsx has
 * commented-out-looking prose between screens. Without this, a route
 * *discussed* in a comment would be counted as registered.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/**
 * The keys of a `export type <name> = { … }` object literal.
 *
 * Keys are read at exactly two spaces of indentation, which is the
 * formatting the file uses and which is also what keeps a nested object's
 * properties (deeper) from being mistaken for routes. A value that wraps
 * onto a continuation line starts with `|` and has no colon at that indent,
 * so it cannot match either.
 */
function paramListKeys(source: string, typeName: string): string[] {
  const cleaned = stripComments(source);
  const header = `export type ${typeName} = {`;
  const start = cleaned.indexOf(header);
  if (start === -1) throw new Error(`Could not find "${header}" in navigation.ts`);

  // Walk to the matching close brace so a `Key:` in a following type is
  // never counted.
  let depth = 0;
  let end = -1;
  for (let i = cleaned.indexOf('{', start); i < cleaned.length; i++) {
    if (cleaned[i] === '{') depth++;
    else if (cleaned[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) throw new Error(`Unbalanced braces after "${header}"`);

  const block = cleaned.slice(start, end);
  const keys: string[] = [];
  const pattern = /^ {2}([A-Za-z][A-Za-z0-9_]*)\??\s*:/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(block)) !== null) keys.push(match[1]);
  return keys;
}

/** The `name="…"` of every `<Stack.Screen …>` / `<Tab.Screen …>` in App.tsx. */
function registeredScreens(source: string, component: 'Stack' | 'Tab'): string[] {
  const cleaned = stripComments(source);
  const names: string[] = [];
  const anchor = new RegExp(`<${component}\\.Screen\\b`, 'g');

  let match: RegExpExecArray | null;
  while ((match = anchor.exec(cleaned)) !== null) {
    // `name` is always the first prop in this codebase, including on the
    // one screen (PotCreate) whose JSX wraps across lines.
    const rest = cleaned.slice(match.index, match.index + 400);
    const name = /name="([A-Za-z][A-Za-z0-9_]*)"/.exec(rest);
    if (name) names.push(name[1]);
  }
  return names;
}

describe('route registration', () => {
  const navigation = readFileSync(NAVIGATION, 'utf8');
  const app = readFileSync(APP, 'utf8');

  it('every RootStackParamList key has a <Stack.Screen> in App.tsx', () => {
    const declared = paramListKeys(navigation, 'RootStackParamList');
    const registered = new Set(registeredScreens(app, 'Stack'));

    // A sanity rail on the parser itself: if the shape of either file
    // changes enough that one side parses to nothing, this test would
    // otherwise "pass" by comparing two empty lists.
    expect(declared.length).toBeGreaterThan(20);
    expect(registered.size).toBeGreaterThan(20);

    const unregistered = declared.filter((key) => !registered.has(key));
    expect(unregistered).toEqual([]);
  });

  it('every <Stack.Screen> in App.tsx is declared in RootStackParamList', () => {
    const declared = new Set(paramListKeys(navigation, 'RootStackParamList'));
    const registered = registeredScreens(app, 'Stack');

    const undeclared = registered.filter((name) => !declared.has(name));
    expect(undeclared).toEqual([]);
  });

  it('every TabParamList key has a <Tab.Screen> in App.tsx', () => {
    const declared = paramListKeys(navigation, 'TabParamList');
    const registered = new Set(registeredScreens(app, 'Tab'));

    expect(declared.length).toBeGreaterThan(0);
    const unregistered = declared.filter((key) => !registered.has(key));
    expect(unregistered).toEqual([]);
  });
});
