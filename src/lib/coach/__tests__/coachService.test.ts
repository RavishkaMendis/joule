import * as coachRepo from '../../../db/repositories/coachRepo';
import type { CoachCallInput, CoachCallResult } from '../../ai/coachClient';
import type { CoachResponse } from '../../ai/coachPrompt';
import { addProgressPhoto } from '../progressPhotos';
import { MAX_ATTACHED_PHOTOS, attachedPhotoIds, findUnansweredMessage, runCoachTurn, saveUserMessage } from '../coachService';
import { coachDb, fakePhotoFs, TODAY } from './coachFixtures';

let idCounter = 0;

function deps(call: (i: CoachCallInput) => Promise<CoachCallResult>, fsBits = fakePhotoFs()) {
  return {
    d: {
      loadDigest: jest.fn(async () => 'DIGEST-TEXT'),
      call: jest.fn(call),
      photoFs: fsBits.fs,
      now: () => 5000,
      newId: () => `gen-${++idCounter}`,
    },
    fsBits,
  };
}

const ok =
  (reply: string, memory_updates: CoachResponse['memory_updates'] = []) =>
  async (): Promise<CoachCallResult> => ({ ok: true, retried: false, response: { reply, memory_updates } });

describe('runCoachTurn', () => {
  it('saves the reply, applies memory updates, and puts the digest and memory in the prompt', async () => {
    const db = await coachDb();
    await coachRepo.addMemory(db, { id: 'mem-old', text: 'Vegetarian', created_at: 1 });
    const { d } = deps(ok('Eat more protein.', [{ op: 'add', text: 'Wants to lose 5 kg' }]));
    const id = await saveUserMessage(db, '  How is my protein?  ', [], d);
    const res = await runCoachTurn(db, id, TODAY, d);

    expect(res.ok).toBe(true);
    const sent = d.call.mock.calls[0][0];
    expect(sent.systemPrompt).toContain('DIGEST-TEXT');
    expect(sent.systemPrompt).toContain('[mem-old] Vegetarian');
    expect(sent.userText).toBe('How is my protein?');
    expect(sent.photos).toEqual([]);

    const msgs = await coachRepo.listMessages(db);
    expect(msgs.map((m) => [m.role, m.text])).toEqual([
      ['user', 'How is my protein?'],
      ['assistant', 'Eat more protein.'],
    ]);
    expect((await coachRepo.listMemory(db)).map((m) => m.text)).toEqual(['Vegetarian', 'Wants to lose 5 kg']);
  });

  it("never loses the user's message when the call fails, and Retry answers the SAME message", async () => {
    const db = await coachDb();
    const failing = deps(async () => ({ ok: false, error: { kind: 'network_error', message: 'offline' } }));
    const id = await saveUserMessage(db, 'Why has my bench stalled?', [], failing.d);
    const res = await runCoachTurn(db, id, TODAY, failing.d);

    expect(res).toEqual({ ok: false, reason: expect.stringContaining("Couldn't reach") });
    // The question is still there, unanswered — that is what the Retry button keys on.
    expect((await findUnansweredMessage(db))?.text).toBe('Why has my bench stalled?');
    expect(await coachRepo.listMessages(db)).toHaveLength(1);

    const working = deps(ok('Try a deload.'));
    const retry = await runCoachTurn(db, id, TODAY, working.d);
    expect(retry.ok).toBe(true);
    const msgs = await coachRepo.listMessages(db);
    // Exactly one user message and one reply — a retry never duplicates the question.
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    // And the question was not echoed into its own history.
    expect(working.d.call.mock.calls[0][0].history).toEqual([]);
    expect(await findUnansweredMessage(db)).toBeNull();
  });

  it('turns an exception from the call into an honest failure instead of throwing', async () => {
    const db = await coachDb();
    const { d } = deps(async () => {
      throw new Error('boom');
    });
    const id = await saveUserMessage(db, 'hi', [], d);
    await expect(runCoachTurn(db, id, TODAY, d)).resolves.toEqual({ ok: false, reason: 'boom' });
    expect(await findUnansweredMessage(db)).not.toBeNull();
  });

  it('sends only the last 12 earlier messages as history, excluding the new one', async () => {
    const db = await coachDb();
    for (let i = 0; i < 30; i++) {
      await coachRepo.addMessage(db, { id: `old${i}`, role: i % 2 === 0 ? 'user' : 'assistant', text: `old ${i}`, created_at: i + 1 });
    }
    const { d } = deps(ok('fine'));
    const id = await saveUserMessage(db, 'newest question', [], { ...d, now: () => 999 });
    await runCoachTurn(db, id, TODAY, d);
    const history = d.call.mock.calls[0][0].history;
    expect(history.length).toBeLessThanOrEqual(12);
    expect(history[history.length - 1].text).toBe('old 29');
    expect(history.some((t) => t.text === 'newest question')).toBe(false);
  });

  it('sends ONLY the photos attached to this message', async () => {
    const db = await coachDb();
    const fsBits = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: Date.parse('2026-09-01T12:00:00') , note: 'relaxed' }, fsBits.fs, () => 'p1');
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: Date.parse('2026-10-01T12:00:00') }, fsBits.fs, () => 'p2');
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: Date.parse('2026-11-01T12:00:00') }, fsBits.fs, () => 'p3');
    const { d } = deps(ok('Looks like steady progress.'), fsBits);

    const withPhoto = await saveUserMessage(db, 'compare', ['p2'], d);
    await runCoachTurn(db, withPhoto, TODAY, d);
    expect(fsBits.reads).toEqual(['progress-photos/p2.jpg']);
    expect(d.call.mock.calls[0][0].photos).toHaveLength(1);
    expect(d.call.mock.calls[0][0].systemPrompt).toContain('attached 1 progress photo');

    // A later message with no attachment reads and sends no photo at all.
    fsBits.reads.length = 0;
    const plain = await saveUserMessage(db, 'and my protein?', [], d);
    await runCoachTurn(db, plain, TODAY, d);
    expect(fsBits.reads).toEqual([]);
    expect(d.call.mock.calls[1][0].photos).toEqual([]);
    expect(d.call.mock.calls[1][0].systemPrompt).toContain('No photos are attached');
  });

  it('describes each attached photo with its date and note, in attach order', async () => {
    const db = await coachDb();
    const fsBits = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: Date.parse('2026-09-01T12:00:00'), note: 'relaxed' }, fsBits.fs, () => 'p1');
    await addProgressPhoto(db, { sourceUri: 'u', takenAt: Date.parse('2026-11-01T12:00:00') }, fsBits.fs, () => 'p2');
    const { d } = deps(ok('ok'), fsBits);
    const id = await saveUserMessage(db, 'compare', ['p2', 'p1'], d);
    await runCoachTurn(db, id, TODAY, d);
    expect(d.call.mock.calls[0][0].photoNotes).toEqual([
      'Photo 1: taken 2026-11-01',
      "Photo 2: taken 2026-09-01 — user's note: relaxed",
    ]);
  });

  it('caps attachments at 3, de-duplicated', async () => {
    expect(attachedPhotoIds(['a', 'b', 'c', 'd', 'e'])).toHaveLength(MAX_ATTACHED_PHOTOS);
    expect(attachedPhotoIds(['a', 'a', 'b'])).toEqual(['a', 'b']);
    const db = await coachDb();
    const id = await saveUserMessage(db, 'x', ['a', 'b', 'c', 'd']);
    const row = await coachRepo.getMessage(db, id);
    expect(coachRepo.parsePhotoIds(row?.photo_ids ?? null)).toEqual(['a', 'b', 'c']);
  });

  it('does not fail the turn when an attached photo was deleted — it says it was not sent', async () => {
    const db = await coachDb();
    const fsBits = fakePhotoFs();
    await addProgressPhoto(db, { sourceUri: 'u' }, fsBits.fs, () => 'p1');
    const { d } = deps(ok('ok'), fsBits);
    const id = await saveUserMessage(db, 'look', ['p1', 'ghost'], d);
    fsBits.files.clear(); // p1's file vanished from disk; 'ghost' has no row at all
    const res = await runCoachTurn(db, id, TODAY, d);
    expect(res).toMatchObject({ ok: true, skippedPhotos: 2 });
    expect(d.call.mock.calls[0][0].photos).toEqual([]);
    expect(d.call.mock.calls[0][0].photoNotes.join(' ')).toMatch(/no longer available/);
  });

  it('is read-only on everything except the coach tables', async () => {
    const db = await coachDb();
    const tables = ['day_intake', 'weight_log', 'food_entry', 'workout_session', 'workout_set', 'user_profile'];
    const counts = async () => Promise.all(tables.map((t) => db.getFirstAsync<{ c: number }>(`SELECT COUNT(*) AS c FROM ${t}`)));
    const before = await counts();
    const { d } = deps(ok('reply', [{ op: 'add', text: 'a fact' }]));
    const id = await saveUserMessage(db, 'hi', [], d);
    await runCoachTurn(db, id, TODAY, d);
    expect(await counts()).toEqual(before);
  });

  it('reports a vanished message instead of calling the AI', async () => {
    const db = await coachDb();
    const { d } = deps(ok('x'));
    expect(await runCoachTurn(db, 'gone', TODAY, d)).toMatchObject({ ok: false });
    expect(d.call).not.toHaveBeenCalled();
  });
});

describe('runCoachTurn and a chat cleared while waiting', () => {
  it('saves no orphan reply and no memory', async () => {
    const db = await coachDb();
    const id = await saveUserMessage(db, 'hello', []);
    const { d } = deps(async () => {
      await coachRepo.clearConversation(db);
      return { ok: true, retried: false, response: { reply: 'hi', memory_updates: [{ op: 'add', text: 'x' }] } };
    });
    const result = await runCoachTurn(db, id, TODAY, d);
    expect(result.ok).toBe(false);
    expect(await coachRepo.listMessages(db)).toEqual([]);
    expect(await coachRepo.listMemory(db)).toEqual([]);
  });
});
