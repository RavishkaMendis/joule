// The proxy, driven with requests built by the app's REAL client code, so an
// installed build cannot be broken by tightening the allowlist.

jest.mock('../../../src/lib/ai/consentGate', () => ({ aiSendAllowed: async () => true }));

const handler = require('../ai').default;
const { resetRateLimitForTesting } = require('../ai');
const { callOpenRouterStructured, OPENROUTER_MODELS } = require('../../../src/lib/ai/openRouterClient');
const { runServingPhotoAdjust, runPotIngredientsPhoto, runMealPhoto, runLabelOcr } = require('../../../src/lib/ai/runs');
const { callCoach } = require('../../../src/lib/ai/coachClient');

const originalFetch = global.fetch;
const originalEnv = { ...process.env };
const PHOTO = '/9j/4AAQSkZJRg+AAA/BBB==';

// Mutate process.env, never replace it: Expo's babel transform holds the object.
const ENV = [
  'JOULE_PROXY_TOKEN',
  'JOULE_PROXY_TOKENS',
  'JOULE_RATE_LIMIT',
  'JOULE_DAILY_REQUEST_LIMIT',
  'KV_REST_API_URL',
  'KV_REST_API_TOKEN',
  'OPENROUTER_API_KEY',
  'EXPO_PUBLIC_JOULE_PROXY_URL',
  'EXPO_PUBLIC_JOULE_PROXY_TOKEN',
];

beforeEach(() => {
  resetRateLimitForTesting();
  for (const name of ENV) delete process.env[name];
  process.env.JOULE_PROXY_TOKEN = 'main-token';
  process.env.OPENROUTER_API_KEY = 'sk-test';
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 'main-token';
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  global.fetch = originalFetch;
  for (const name of ENV) {
    if (originalEnv[name] === undefined) delete process.env[name];
    else process.env[name] = originalEnv[name];
  }
  jest.restoreAllMocks();
});

/** Runs the client call against a fetch that only records what it would send. */
async function capture(run) {
  const sent = [];
  global.fetch = jest.fn(async (url, init) => {
    sent.push(JSON.parse(init.body));
    return { ok: false, status: 500, statusText: '', json: async () => ({}) };
  });
  await run();
  return sent[0];
}

function upstreamReturns(status, text = '{"choices":[]}') {
  global.fetch = jest.fn(async () => ({ ok: status < 300, status, text: async () => text }));
  return global.fetch;
}

async function call(body, { token = 'main-token', ip = '1.2.3.4', method = 'POST' } = {}) {
  const res = { headers: {}, statusCode: 0, body: undefined };
  res.setHeader = (k, v) => (res.headers[k] = v);
  res.status = (c) => ((res.statusCode = c), res);
  res.json = (b) => ((res.body = b), res);
  res.send = res.json;
  await handler({ method, headers: { 'x-joule-token': token, 'x-forwarded-for': ip }, body }, res);
  return res;
}

const sentUpstream = (fetchMock) => JSON.parse(fetchMock.mock.calls[0][1].body);

const text = (content = 'hi') => ({
  model: OPENROUTER_MODELS.mealPhoto,
  payload: {
    model: OPENROUTER_MODELS.mealPhoto,
    messages: [{ role: 'user', content: [{ type: 'text', text: content }] }],
    response_format: { type: 'json_schema', json_schema: { name: 'x', strict: true, schema: { type: 'object' } } },
  },
});

describe('everything the app sends', () => {
  const pot = { potName: 'Dal', perGram: { kcal: 1.2, protein_g: 0.07, carbs_g: 0.15, fat_g: 0.04 } };
  const cases = [
    ['label scan', () => runLabelOcr(PHOTO)],
    ['four meal photos', () => runMealPhoto([PHOTO, PHOTO, PHOTO, PHOTO], { textNote: 'curry' })],
    ['pot ingredients', () => runPotIngredientsPhoto(PHOTO, { basis: 'cooked' })],
    ['serving photo', () => runServingPhotoAdjust(PHOTO, pot)],
    ['coach', () =>
      callCoach({
        systemPrompt: 'S'.repeat(20000),
        history: [{ role: 'user', text: 'h'.repeat(1500), photoCount: 1 }],
        userText: 'u'.repeat(2000),
        photoNotes: ['Photo 1'],
        photos: [1, 2, 3].map(() => ({ mimeType: 'image/jpeg', base64Data: PHOTO })),
      })],
    ['png image', () => callOpenRouterStructured(OPENROUTER_MODELS.mealPhoto, 'p', { mimeType: 'image/png', base64Data: 'iVBORw0KGgo=' })],
  ];

  it.each(cases)('forwards a %s unchanged, plus the server limits', async (_name, run) => {
    const body = await capture(run);
    const upstream = upstreamReturns(200);

    const res = await call(body);

    expect(res.statusCode).toBe(200);
    expect(sentUpstream(upstream)).toEqual({
      model: body.model,
      messages: body.payload.messages,
      response_format: body.payload.response_format,
      max_completion_tokens: 16000,
      provider: { data_collection: 'deny' },
      stream: false,
    });
  });
});

describe('what a stolen token cannot do', () => {
  it('drops every extra field, and the client cannot choose the model twice', async () => {
    const upstream = upstreamReturns(200);
    const body = text();
    Object.assign(body.payload, {
      model: 'anthropic/expensive',
      models: ['anthropic/expensive'],
      plugins: [{ id: 'web' }],
      tools: [{}],
      provider: { allow_fallbacks: true },
      transforms: ['x'],
      max_tokens: 1e9,
      n: 20,
      stream: true,
      reasoning: { effort: 'high' },
    });

    await call(body);

    const sent = sentUpstream(upstream);
    expect(Object.keys(sent).sort()).toEqual(['max_completion_tokens', 'messages', 'model', 'provider', 'response_format', 'stream']);
    expect(sent).toMatchObject({ model: OPENROUTER_MODELS.mealPhoto, max_completion_tokens: 16000, stream: false });
  });

  const image = (url) => ({ role: 'user', content: [{ type: 'image_url', image_url: { url } }] });
  it.each([
    ['a remote image', [image('https://evil.example/x.jpg')]],
    ['an svg', [image('data:image/svg+xml;base64,AAAA')]],
    ['five images', [1, 2, 3, 4, 5].map(() => image('data:image/jpeg;base64,AAAA'))],
    ['a tool message', [{ role: 'tool', content: 'x' }]],
    ['an audio part', [{ role: 'user', content: [{ type: 'input_audio' }] }]],
    ['too much text', [{ role: 'user', content: 'x'.repeat(200001) }]],
    ['too much non-Latin text', [{ role: 'user', content: '食'.repeat(34000) }]],
    ['too many messages', Array(41).fill({ role: 'user', content: 'x' })],
    ['no messages', []],
  ])('rejects %s', async (_name, messages) => {
    const upstream = upstreamReturns(200);
    const body = text();
    body.payload.messages = messages;
    expect((await call(body)).statusCode).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('rejects a huge or missing response schema', async () => {
    upstreamReturns(200);
    const big = text();
    big.payload.response_format.json_schema.schema = { d: 'x'.repeat(30000) };
    expect((await call(big)).statusCode).toBe(400);
    const none = text();
    delete none.payload.response_format;
    expect((await call(none)).statusCode).toBe(400);
  });

  it('rejects a body over 4 MB and a model off the list, without echoing it', async () => {
    expect((await call(text('x'.repeat(5 * 1024 * 1024)))).statusCode).toBe(413);
    const res = await call({ ...text(), model: 'evil<script>' });
    expect(res.statusCode).toBe(400);
    expect(res.body.error.message).toBe('Model not permitted by this proxy.');
  });
});

describe('tokens, errors and limits', () => {
  it('accepts any configured token and nothing else', async () => {
    upstreamReturns(200);
    process.env.JOULE_PROXY_TOKENS = 'friend-a, friend-b';
    expect((await call(text(), { token: 'friend-b' })).statusCode).toBe(200);
    expect((await call(text(), { token: 'main-token' })).statusCode).toBe(200);
    expect((await call(text(), { token: 'friend' })).statusCode).toBe(401);
    expect((await call(text(), { token: '' })).statusCode).toBe(401);
  });

  it.each([
    [400, 400],
    [401, 503],
    [402, 503],
    [429, 429],
    [500, 500],
  ])('turns an upstream %i into %i with no upstream text', async (from, to) => {
    upstreamReturns(from, '{"error":{"message":"SECRET prompt echo"}}');
    const res = await call(text());
    expect(res.statusCode).toBe(to);
    expect(JSON.stringify(res.body)).not.toContain('SECRET');
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('gives no detail when the call itself throws', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNRESET secret-host');
    });
    const res = await call(text());
    expect(res.statusCode).toBe(502);
    expect(res.body.error.message).not.toContain('secret-host');
  });

  it('limits one token and IP, not the others', async () => {
    upstreamReturns(200);
    process.env.JOULE_RATE_LIMIT = '2';
    await call(text());
    await call(text());
    const third = await call(text());
    expect(third.statusCode).toBe(429);
    expect(Number(third.headers['Retry-After'])).toBeGreaterThan(0);
    expect((await call(text(), { ip: '9.9.9.9' })).statusCode).toBe(200);
  });

  it('stops everyone at the daily cap', async () => {
    upstreamReturns(200);
    process.env.JOULE_DAILY_REQUEST_LIMIT = '1';
    await call(text());
    expect((await call(text(), { ip: '9.9.9.9' })).statusCode).toBe(429);
  });

  it('enforces the shared store when configured, and carries on if it is down', async () => {
    process.env.KV_REST_API_URL = 'https://kv.example';
    process.env.KV_REST_API_TOKEN = 'kv';
    const reply = { ok: true, status: 200, text: async () => '{}' };
    global.fetch = jest.fn(async (url) =>
      url.startsWith('https://kv.example')
        ? { ok: true, json: async () => [{ result: 1 }, { result: 1 }, { result: 9999 }, { result: 1 }] }
        : reply
    );
    expect((await call(text())).statusCode).toBe(429);

    global.fetch = jest.fn(async (url) => {
      if (url.startsWith('https://kv.example')) throw new Error('down');
      return reply;
    });
    expect((await call(text())).statusCode).toBe(200);
  });
});
