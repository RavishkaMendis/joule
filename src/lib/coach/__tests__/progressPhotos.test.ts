import * as photoRepo from '../../../db/repositories/progressPhotoRepo';
import { MAX_PHOTO_NOTE_CHARS, addProgressPhoto, deleteProgressPhoto } from '../progressPhotos';
import { coachDb, fakePhotoFs } from './coachFixtures';

describe('addProgressPhoto', () => {
  it('stores the file and the row, with a RELATIVE path', async () => {
    const db = await coachDb();
    const { fs, files } = fakePhotoFs();
    const row = await addProgressPhoto(db, { sourceUri: 'file:///cache/x.jpg', takenAt: 123, note: '  morning  ' }, fs, () => 'p1');
    expect(row).toEqual({ id: 'p1', file_path: 'progress-photos/p1.jpg', taken_at: 123, note: 'morning' });
    expect(row.file_path.startsWith('/')).toBe(false);
    expect(row.file_path).not.toContain('file:');
    expect(files.has('progress-photos/p1.jpg')).toBe(true);
    expect(await photoRepo.getPhoto(db, 'p1')).toEqual(row);
  });

  it('caps the note and stores a blank note as null', async () => {
    const db = await coachDb();
    const { fs } = fakePhotoFs();
    const a = await addProgressPhoto(db, { sourceUri: 'u', note: 'x'.repeat(MAX_PHOTO_NOTE_CHARS + 50) }, fs, () => 'a');
    const b = await addProgressPhoto(db, { sourceUri: 'u', note: '   ' }, fs, () => 'b');
    expect(a.note?.length).toBe(MAX_PHOTO_NOTE_CHARS);
    expect(b.note).toBeNull();
  });

  it('removes the file again if the row cannot be inserted — no orphan files', async () => {
    const db = await coachDb();
    const { fs, files } = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'dup');
    await expect(addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'dup')).rejects.toThrow();
    // The second add re-wrote then deleted the same relative path; the original row's file is
    // therefore gone too, which is the honest consequence of a colliding id (it cannot happen
    // with generateId). What matters: no file exists without a row.
    const rows = await photoRepo.listPhotos(db);
    for (const rel of files.keys()) expect(rows.some((r) => r.file_path === rel)).toBe(true);
  });
});

describe('deleteProgressPhoto', () => {
  it('removes the file AND the row', async () => {
    const db = await coachDb();
    const { fs, files } = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'p1');
    await addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'p2');

    expect(await deleteProgressPhoto(db, 'p1', fs)).toBe(true);

    expect(files.has('progress-photos/p1.jpg')).toBe(false);
    expect(await photoRepo.getPhoto(db, 'p1')).toBeNull();
    // The other photo is untouched.
    expect(files.has('progress-photos/p2.jpg')).toBe(true);
    expect(await photoRepo.getPhoto(db, 'p2')).not.toBeNull();
  });

  it('still removes the row when the file is already gone', async () => {
    const db = await coachDb();
    const { fs, files } = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'p1');
    files.clear();
    expect(await deleteProgressPhoto(db, 'p1', fs)).toBe(true);
    expect(await photoRepo.getPhoto(db, 'p1')).toBeNull();
  });

  it('keeps the row (and says so) if the file genuinely cannot be deleted', async () => {
    const db = await coachDb();
    const { fs } = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'p1');
    fs.failDelete = true;
    await expect(deleteProgressPhoto(db, 'p1', fs)).rejects.toThrow('disk error');
    expect(await photoRepo.getPhoto(db, 'p1')).not.toBeNull();
  });

  it('returns false for an unknown id and deletes nothing', async () => {
    const db = await coachDb();
    const { fs, deleteCalls } = fakePhotoFs();
    expect(await deleteProgressPhoto(db, 'nope', fs)).toBe(false);
    expect(deleteCalls).toEqual([]);
  });

  it('does not rewrite or remove past coach messages that referenced the photo', async () => {
    const db = await coachDb();
    const { fs } = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u' }, fs, () => 'p1');
    await db.runAsync("INSERT INTO coach_message (id, role, text, created_at, photo_ids) VALUES ('m1','user','look',1,'[\"p1\"]')");
    await deleteProgressPhoto(db, 'p1', fs);
    const msg = await db.getFirstAsync<{ photo_ids: string }>("SELECT photo_ids FROM coach_message WHERE id='m1'");
    expect(msg?.photo_ids).toBe('["p1"]');
  });
});

describe('getPhotosByIds', () => {
  it('returns photos in the order asked for and skips unknown ids', async () => {
    const db = await coachDb();
    const { fs } = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: 1 }, fs, () => 'a');
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: 2 }, fs, () => 'b');
    const rows = await photoRepo.getPhotosByIds(db, ['b', 'ghost', 'a']);
    expect(rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(await photoRepo.getPhotosByIds(db, [])).toEqual([]);
  });
});
