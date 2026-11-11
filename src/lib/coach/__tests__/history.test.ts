import type { CoachMessageRow } from '../../../db/repositories/coachRepo';
import { MAX_HISTORY_MESSAGES, MAX_HISTORY_MESSAGE_CHARS, selectHistory } from '../history';

function msg(i: number, role: 'user' | 'assistant', text = `m${i}`, photo_ids: string | null = null): CoachMessageRow {
  return { id: `id${i}`, role, text, created_at: i, photo_ids };
}

function thread(n: number): CoachMessageRow[] {
  return Array.from({ length: n }, (_, i) => msg(i, i % 2 === 0 ? 'user' : 'assistant'));
}

describe('selectHistory', () => {
  it('returns everything when the thread is short', () => {
    expect(selectHistory(thread(5)).map((t) => t.text)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
  });

  it('keeps only the most recent MAX_HISTORY_MESSAGES', () => {
    const turns = selectHistory(thread(40));
    expect(turns.length).toBeLessThanOrEqual(MAX_HISTORY_MESSAGES);
    expect(turns[turns.length - 1].text).toBe('m39');
  });

  it('never starts on a reply whose question was cut off', () => {
    // 13 messages: slicing the last 12 would start on an assistant turn (index 1).
    const turns = selectHistory(thread(13));
    expect(turns[0].role).toBe('user');
    expect(turns[0].text).toBe('m2');
  });

  it('caps the length of each message', () => {
    const [turn] = selectHistory([msg(0, 'user', 'x'.repeat(MAX_HISTORY_MESSAGE_CHARS + 500))]);
    expect(turn.text.length).toBe(MAX_HISTORY_MESSAGE_CHARS + 1); // + the ellipsis
    expect(turn.text.endsWith('…')).toBe(true);
  });

  it('carries the photo count (not the photos) for earlier turns', () => {
    const [turn] = selectHistory([msg(0, 'user', 'check my back', JSON.stringify(['a', 'b']))]);
    expect(turn.photoCount).toBe(2);
  });

  it('treats corrupt photo_ids as no photos', () => {
    const [turn] = selectHistory([msg(0, 'user', 'hi', '{not json')]);
    expect(turn.photoCount).toBe(0);
  });

  it('is empty for an empty thread', () => {
    expect(selectHistory([])).toEqual([]);
  });
});
