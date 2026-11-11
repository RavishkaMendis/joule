// ═══════════════════════════════════════════════════════════════════════
// The coach is READ-ONLY on the user's data (CLAUDE.md: targets have exactly
// two writers, and the model never writes to the log). This is a source
// assertion — same posture as routeRegistration.test.ts: there is no React
// renderer in this Jest setup, and "this file never calls a writer" is
// exactly the invariant, stated directly.
//
// Comments are blanked before scanning so a comment may still EXPLAIN why a
// writer is absent.
// ═══════════════════════════════════════════════════════════════════════

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..', '..', '..');

const FORBIDDEN = [
  // targets (CLAUDE.md: exactly two writers, neither is the coach)
  'saveAcceptedTargets',
  'setTargetOverride',
  'clearTargetOverride',
  'recordCheckIn',
  'previewProfileRetarget',
  'computeTargets',
  // the log
  'addEntry',
  'updateEntry',
  'deleteEntry',
  'upsertWeight',
  'deleteWeight',
  'recomputeDay',
  'recomputeAllDays',
  'setComplete',
  // workouts
  'startSession',
  'addSet',
  'updateSet',
  'deleteSet',
  'deleteSession',
  // profile
  'upsertProfile',
];

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function coachFiles(): string[] {
  const dir = (...parts: string[]) => join(SRC, ...parts);
  const files = readdirSync(dir('lib', 'coach'))
    .filter((f) => f.endsWith('.ts'))
    .map((f) => dir('lib', 'coach', f));
  files.push(dir('lib', 'ai', 'coachClient.ts'));
  for (const f of readdirSync(dir('screens'))) {
    if (/^(Coach|ProgressPhotos).*\.tsx$/.test(f)) files.push(dir('screens', f));
  }
  return files;
}

describe('coach read-only invariant', () => {
  const files = coachFiles();

  it('finds the coach source files it is meant to guard', () => {
    const names = files.map((f) => f.split('/').pop());
    expect(names).toEqual(expect.arrayContaining(['digest.ts', 'coachService.ts', 'coachClient.ts', 'CoachScreen.tsx', 'ProgressPhotosScreen.tsx']));
  });

  it.each(files.map((f) => [f.slice(SRC.length + 1), f] as const))('%s calls no target, log, workout or profile writer', (_name, file) => {
    const code = stripComments(readFileSync(file, 'utf8'));
    const hits = FORBIDDEN.filter((id) => new RegExp(`\\b${id}\\b`).test(code));
    expect(hits).toEqual([]);
  });

  it('only the coach repositories write the coach tables, and nothing in the coach writes engine inputs', () => {
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      expect(code).not.toMatch(/INSERT INTO (day_intake|weight_log|food_entry|workout_|app_target)/i);
      expect(code).not.toMatch(/(UPDATE|DELETE FROM) (day_intake|weight_log|food_entry|workout_|app_target)/i);
    }
  });
});
