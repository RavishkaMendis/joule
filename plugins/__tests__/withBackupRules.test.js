const { FILES } = require('../withBackupRules');

it('excludes progress photos from cloud backup and nothing else, so the database stays in', () => {
  const xml = Object.values(FILES).join('\n');
  expect(xml.match(/<exclude [^>]*>/g)).toEqual([
    '<exclude domain="file" path="progress-photos/" />',
    '<exclude domain="file" path="progress-photos/" />',
  ]);
  expect(xml).not.toMatch(/<include|SQLite|database/);
});

it('names the folder the app really writes photos to', () => {
  const source = require('node:fs').readFileSync(`${__dirname}/../../src/lib/coach/photoFs.ts`, 'utf8');
  expect(source).toContain("PHOTO_DIR_NAME = 'progress-photos'");
});
