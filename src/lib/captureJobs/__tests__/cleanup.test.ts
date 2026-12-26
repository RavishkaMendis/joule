import { ORPHAN_MIN_AGE_MS, isOrphan } from '../cleanup';

const now = 1_000_000_000_000;
const old = now - ORPHAN_MIN_AGE_MS - 1;
const keep = new Set(['kept.jpg']);

describe('isOrphan', () => {
  it('removes only an old photo that no job points at', () => {
    expect(isOrphan({ uri: 'file:///c/Camera/loose.jpg', modifiedAt: old }, keep, now)).toBe(true);
    expect(isOrphan({ uri: 'file:///c/Camera/kept.jpg', modifiedAt: old }, keep, now)).toBe(false);
  });

  it('never touches a recent file, or one whose age is unknown', () => {
    expect(isOrphan({ uri: 'file:///c/Camera/new.jpg', modifiedAt: now - 1000 }, keep, now)).toBe(false);
    expect(isOrphan({ uri: 'file:///c/Camera/x.jpg', modifiedAt: null }, keep, now)).toBe(false);
  });
});
