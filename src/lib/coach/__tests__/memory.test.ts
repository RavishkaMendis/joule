import * as coachRepo from '../../../db/repositories/coachRepo';
import { MAX_MEMORY_ITEMS, MAX_MEMORY_TEXT_CHARS, applyMemoryUpdates, loadMemoryForPrompt } from '../memory';
import { coachDb } from './coachFixtures';

let n = 0;
const newId = () => `mem-${++n}`;

describe('applyMemoryUpdates', () => {
  it('adds a fact', async () => {
    const db = await coachDb();
    const res = await applyMemoryUpdates(db, [{ op: 'add', text: 'Trains a push/pull/legs split' }], 1000, newId);
    expect(res).toEqual({ added: 1, removed: 0, ignored: 0 });
    const items = await loadMemoryForPrompt(db);
    expect(items.map((i) => i.text)).toEqual(['Trains a push/pull/legs split']);
  });

  it('removes a known id', async () => {
    const db = await coachDb();
    await coachRepo.addMemory(db, { id: 'keep', text: 'Vegetarian', created_at: 1 });
    await coachRepo.addMemory(db, { id: 'drop', text: 'Sore left shoulder', created_at: 2 });
    const res = await applyMemoryUpdates(db, [{ op: 'remove', id: 'drop' }]);
    expect(res.removed).toBe(1);
    expect((await coachRepo.listMemory(db)).map((m) => m.id)).toEqual(['keep']);
  });

  it('treats a remove for an unknown id as a no-op and touches nothing else', async () => {
    const db = await coachDb();
    await coachRepo.addMemory(db, { id: 'a', text: 'Vegetarian', created_at: 1 });
    const res = await applyMemoryUpdates(db, [{ op: 'remove', id: 'does-not-exist' }]);
    expect(res).toEqual({ added: 0, removed: 0, ignored: 1 });
    expect((await coachRepo.listMemory(db)).map((m) => m.id)).toEqual(['a']);
  });

  it('ignores empty and duplicate adds (case-insensitive)', async () => {
    const db = await coachDb();
    await applyMemoryUpdates(db, [{ op: 'add', text: 'Has a home gym' }], 1, newId);
    const res = await applyMemoryUpdates(
      db,
      [
        { op: 'add', text: '  has a HOME gym ' },
        { op: 'add', text: '   ' },
      ],
      2,
      newId
    );
    expect(res).toEqual({ added: 0, removed: 0, ignored: 2 });
    expect(await coachRepo.listMemory(db)).toHaveLength(1);
  });

  it('collapses whitespace and caps the length of a fact', async () => {
    const db = await coachDb();
    await applyMemoryUpdates(db, [{ op: 'add', text: `A\n\n  long   ${'x'.repeat(1000)}` }], 1, newId);
    const [row] = await coachRepo.listMemory(db);
    expect(row.text.startsWith('A long ')).toBe(true);
    expect(row.text.length).toBeLessThanOrEqual(MAX_MEMORY_TEXT_CHARS);
  });

  it('stops adding at the cap, but still honours removes in the same batch', async () => {
    const db = await coachDb();
    for (let i = 0; i < MAX_MEMORY_ITEMS; i++) await coachRepo.addMemory(db, { id: `m${i}`, text: `fact ${i}`, created_at: i });
    const full = await applyMemoryUpdates(db, [{ op: 'add', text: 'one too many' }], 99, newId);
    expect(full.added).toBe(0);
    expect(await coachRepo.listMemory(db)).toHaveLength(MAX_MEMORY_ITEMS);

    const swap = await applyMemoryUpdates(db, [{ op: 'remove', id: 'm0' }, { op: 'add', text: 'replacement' }], 100, newId);
    expect(swap).toEqual({ added: 1, removed: 1, ignored: 0 });
    expect(await coachRepo.listMemory(db)).toHaveLength(MAX_MEMORY_ITEMS);
  });

  it('applies an empty update list without touching the database', async () => {
    const db = await coachDb();
    expect(await applyMemoryUpdates(db, [])).toEqual({ added: 0, removed: 0, ignored: 0 });
  });

  it('clearing the conversation does not clear memory', async () => {
    const db = await coachDb();
    await coachRepo.addMemory(db, { id: 'a', text: 'Vegetarian', created_at: 1 });
    await coachRepo.addMessage(db, { id: 'm1', role: 'user', text: 'hi', created_at: 1 });
    await coachRepo.clearConversation(db);
    expect(await coachRepo.listMessages(db)).toHaveLength(0);
    expect(await coachRepo.listMemory(db)).toHaveLength(1);
  });
});
