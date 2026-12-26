// Coach client tests — fake `fetch` only, never the live API.

jest.mock('../consentGate', () => ({ aiSendAllowed: jest.fn(async () => true) }));

import { OPENROUTER_MODELS } from '../openRouterClient';
import {
  COACH_MODEL,
  buildCoachPrompt,
  callCoach,
  describeCoachError,
  isCoachWireResponse,
  normalizeCoachResponse,
  type CoachCallInput,
} from '../coachClient';
import { TIMEOUT_MESSAGE } from '../openRouterClient';

const ORIGINAL_URL = process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
const ORIGINAL_TOKEN = process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;

beforeEach(() => {
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 'shared-token';
});
afterAll(() => {
  if (ORIGINAL_URL === undefined) delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
  else process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
  if (ORIGINAL_TOKEN === undefined) delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
  else process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
});

const envelope = (text: string) => ({ choices: [{ message: { role: 'assistant', content: text } }] });

function fetchSequence(bodies: Array<{ ok?: boolean; status?: number; json: unknown }>) {
  let call = 0;
  return jest.fn(async () => {
    const b = bodies[Math.min(call, bodies.length - 1)];
    call += 1;
    return { ok: b.ok ?? true, status: b.status ?? 200, statusText: '', json: async () => b.json } as unknown as Response;
  });
}

const input: CoachCallInput = {
  systemPrompt: 'SYSTEM',
  history: [
    { role: 'user', text: 'how is my protein', photoCount: 0 },
    { role: 'assistant', text: 'It is 150 g', photoCount: 0 },
    { role: 'user', text: 'check my back', photoCount: 2 },
  ],
  userText: 'and now?',
  photoNotes: ['Photo 1: taken 2026-09-01'],
  photos: [{ mimeType: 'image/jpeg', base64Data: 'AAAA' }],
};

describe('callCoach', () => {
  it('uses the model already allowlisted on the proxy — never a new one', () => {
    expect(COACH_MODEL).toBe(OPENROUTER_MODELS.mealPhoto);
  });

  it('returns the parsed reply and normalised memory updates', async () => {
    const f = fetchSequence([
      {
        json: envelope(
          JSON.stringify({
            reply: 'Your protein is fine.',
            memory_updates: [
              { op: 'add', text: 'Vegetarian', id: null },
              { op: 'remove', text: null, id: 'mem-1' },
            ],
          })
        ),
      },
    ]);
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(res).toEqual({
      ok: true,
      retried: false,
      response: { reply: 'Your protein is fine.', memory_updates: [{ op: 'add', text: 'Vegetarian' }, { op: 'remove', id: 'mem-1' }] },
    });
  });

  it('sends the system prompt, the history, the new message and the photos in one request through the proxy', async () => {
    const f = fetchSequence([{ json: envelope(JSON.stringify({ reply: 'ok', memory_updates: [] })) }]);
    await callCoach(input, f as unknown as typeof fetch);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://proxy.example/api/ai');
    expect((init.headers as Record<string, string>)['x-joule-token']).toBe('shared-token');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(COACH_MODEL);
    const content = body.payload.messages[0].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(content[0].text).toContain('SYSTEM');
    expect(content[0].text).toContain('how is my protein');
    expect(content[0].text).toContain('and now?');
    expect(content[1].image_url?.url).toBe('data:image/jpeg;base64,AAAA');
    expect(body.payload.response_format.json_schema.strict).toBe(true);
    // Strict mode: every property is required, optional ones nullable.
    const item = body.payload.response_format.json_schema.schema.properties.memory_updates.items;
    expect(item.required.sort()).toEqual(['id', 'op', 'text']);
  });

  it('retries once on malformed JSON and succeeds if the second answer is good', async () => {
    const f = fetchSequence([
      { json: envelope('Sure! Here is my answer (not JSON)') },
      { json: envelope(JSON.stringify({ reply: 'Second time lucky', memory_updates: [] })) },
    ]);
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(2);
    expect(res).toMatchObject({ ok: true, retried: true, response: { reply: 'Second time lucky' } });
    const retryBody = JSON.parse(((f.mock.calls[1] as unknown as [string, RequestInit])[1].body as string));
    expect(retryBody.payload.messages[0].content[0].text).toContain('could not be parsed');
  });

  it('gives an honest parse_failed_twice error after exactly one retry', async () => {
    const f = fetchSequence([{ json: envelope('nope') }, { json: envelope('{"reply": ') }]);
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(2);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.kind).toBe('parse_failed_twice');
      expect(describeCoachError(res.error)).toMatch(/come through properly/);
    }
  });

  it('treats valid JSON of the wrong shape (or an empty reply) as a parse failure, not a blank bubble', async () => {
    const f = fetchSequence([
      { json: envelope(JSON.stringify({ reply: '   ', memory_updates: [] })) },
      { json: envelope(JSON.stringify({ answer: 'x' })) },
    ]);
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(res.ok).toBe(false);
  });

  it('does not retry an HTTP error', async () => {
    const f = fetchSequence([{ ok: false, status: 429, json: { error: { message: 'slow down' } } }]);
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(describeCoachError(res.error)).toMatch(/busy right now/);
  });

  it('reports a missing proxy honestly, without calling out', async () => {
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
    const f = fetchSequence([{ json: {} }]);
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(f).not.toHaveBeenCalled();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(describeCoachError(res.error)).toMatch(/isn't available/);
  });

  it('reports a network failure', async () => {
    const f = jest.fn(async () => {
      throw new Error('offline');
    });
    const res = await callCoach(input, f as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(describeCoachError(res.error)).toMatch(/Couldn't reach/);
  });
});

describe('normalizeCoachResponse / isCoachWireResponse', () => {
  it('drops updates that lack the field their op needs, and unknown ops cannot pass the guard', () => {
    const out = normalizeCoachResponse({
      reply: ' hi ',
      memory_updates: [
        { op: 'add', text: null },
        { op: 'add', text: '' },
        { op: 'remove', id: null },
        { op: 'remove', id: ' x ' },
      ],
    });
    expect(out).toEqual({ reply: 'hi', memory_updates: [{ op: 'remove', id: 'x' }] });
    expect(isCoachWireResponse({ reply: 'hi', memory_updates: [{ op: 'delete_everything' }] })).toBe(false);
  });

  it('accepts a missing memory_updates as "none"', () => {
    expect(isCoachWireResponse({ reply: 'hi' })).toBe(true);
    expect(normalizeCoachResponse({ reply: 'hi' }).memory_updates).toEqual([]);
  });
});

describe('buildCoachPrompt', () => {
  it('labels turns, flags earlier photos as no longer visible, and lists the attached photos', () => {
    const p = buildCoachPrompt(input);
    expect(p).toContain('User: how is my protein');
    expect(p).toContain('Coach: It is 150 g');
    expect(p).toContain('[attached 2 photos; not visible now]');
    expect(p).toContain('Photo 1: taken 2026-09-01');
    expect(p.indexOf('SYSTEM')).toBeLessThan(p.indexOf('Conversation so far'));
    expect(p.indexOf('Conversation so far')).toBeLessThan(p.indexOf('and now?'));
  });

  it('says so when there is no earlier conversation', () => {
    expect(buildCoachPrompt({ ...input, history: [], photoNotes: [], photos: [] })).toContain('(no earlier messages)');
  });
});

describe('describeCoachError for consent and timeouts', () => {
  it('words both plainly', () => {
    expect(describeCoachError({ kind: 'consent_required' })).toBe('Allow AI features to use the coach.');
    expect(describeCoachError({ kind: 'network_error', message: TIMEOUT_MESSAGE })).toMatch(/in time/);
  });
});
