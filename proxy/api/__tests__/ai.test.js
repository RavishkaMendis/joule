// ═══════════════════════════════════════════════════════════════════════
// AI PROXY TESTS — fake `fetch`/`req`/`res` only, never a live deploy.
//
// ⚠️ 2026-09-29 — REWRITTEN when Google Gemini was removed and OpenRouter
// became the only provider. What this file used to cover and no longer
// can: per-provider allowlists, the `provider` field on the request
// contract, and "omitting `provider` defaults to Google for older
// clients". There is one provider, the field is gone from the contract,
// and there is no older client — silently defaulting an unknown request
// to some provider would hide a real misconfig rather than serve one.
//
// Covers what the handler does now:
//   - the model allowlist is enforced (it mirrors OPENROUTER_MODELS in
//     src/lib/ai/openRouterClient.ts — the drift hazard the client's
//     `model_not_permitted` error exists to surface)
//   - a missing OPENROUTER_API_KEY fails loudly rather than calling
//     upstream with `Bearer undefined`
//   - the token check, the payload size cap, and the method guard
//   - `payload.model` is forced to the validated top-level `model`, so a
//     client can't pass a permitted id and have a different one forwarded
//   - upstream status and body are passed through untouched — the
//     client's error classification depends on seeing them verbatim
// ═══════════════════════════════════════════════════════════════════════

import handler from '../ai';

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = global.fetch;

function mockReq({ method = 'POST', token = 'right-token', body = {} } = {}) {
  return {
    method,
    headers: { 'x-joule-token': token },
    body,
  };
}

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(obj) {
      this.body = obj;
      return this;
    },
    send(text) {
      this.body = text;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
  };
  return res;
}

// `null` (not `undefined`) means "deliberately unset" — a destructuring
// default treats an explicit `undefined` as absent and would silently
// hand back the default, which is a very quiet way to write a test that
// doesn't test what it says.
function setBaseEnv({ token = 'right-token', openrouter = 'or-key' } = {}) {
  if (token === null) delete process.env.JOULE_PROXY_TOKEN;
  else process.env.JOULE_PROXY_TOKEN = token;

  if (openrouter === null) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = openrouter;
}

/** A fake upstream that answers with the given status/body. */
function mockUpstream({ status = 200, body = JSON.stringify({ choices: [{ message: { content: '{}' } }] }) } = {}) {
  global.fetch = jest.fn(async () => ({
    status,
    headers: new Map([['content-type', 'application/json']]),
    text: async () => body,
  }));
}

const VALID_MODEL = 'openai/gpt-5-nano';

describe('AI proxy handler', () => {
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    global.fetch = ORIGINAL_FETCH;
  });

  it('forwards a valid request to OpenRouter with the Authorization and attribution headers', async () => {
    setBaseEnv();
    mockUpstream();
    const req = mockReq({ body: { model: VALID_MODEL, payload: { messages: [{ role: 'user', content: [] }] } } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer or-key');
    expect(init.headers['X-Title']).toBe('Joule');
    expect(init.headers['HTTP-Referer']).toBeTruthy();
  });

  it('rejects a model not on ALLOWED_MODELS, naming it', async () => {
    setBaseEnv();
    const req = mockReq({ body: { model: 'anthropic/claude-3-haiku', payload: { messages: [] } } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
    expect(res.body.error.message).toContain('Model not permitted');
    expect(res.body.error.message).toContain('anthropic/claude-3-haiku');
  });

  it('permits both ids the app actually sends', async () => {
    // Mirrors src/lib/ai/openRouterClient.ts's OPENROUTER_MODELS. If this
    // fails, one side of the mirror was updated without the other.
    for (const model of ['openai/gpt-5-nano', 'openai/gpt-6-luna']) {
      setBaseEnv();
      mockUpstream();
      const res = mockRes();

      await handler(mockReq({ body: { model, payload: { messages: [] } } }), res);

      expect(res.statusCode).toBe(200);
    }
  });

  it('forces payload.model to the validated top-level model, ignoring a client-supplied one', async () => {
    setBaseEnv();
    mockUpstream();
    const req = mockReq({
      body: {
        model: VALID_MODEL,
        payload: { model: 'something-else-the-client-should-not-control', messages: [] },
      },
    });
    const res = mockRes();

    await handler(req, res);

    const sentBody = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(sentBody.model).toBe(VALID_MODEL);
  });

  it('returns a clear 500 when OPENROUTER_API_KEY is not configured, and never calls upstream', async () => {
    setBaseEnv({ openrouter: null });
    global.fetch = jest.fn();
    const req = mockReq({ body: { model: VALID_MODEL, payload: { messages: [] } } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(500);
    expect(res.body.error.message).toMatch(/OPENROUTER_API_KEY/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('returns a clear 500 when JOULE_PROXY_TOKEN itself is not configured', async () => {
    setBaseEnv({ token: null });
    global.fetch = jest.fn();
    const req = mockReq({ body: { model: VALID_MODEL, payload: {} } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(500);
    expect(res.body.error.message).toMatch(/JOULE_PROXY_TOKEN/);
  });

  it('rejects a wrong or missing x-joule-token with 401', async () => {
    setBaseEnv({ token: 'right-token' });
    const req = mockReq({ token: 'wrong-token', body: { model: VALID_MODEL, payload: {} } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(401);
  });

  it('rejects a non-POST method with 405', async () => {
    setBaseEnv();
    const req = mockReq({ method: 'GET' });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(405);
    expect(res.headers.Allow).toBe('POST');
  });

  it('rejects a request with no payload object', async () => {
    setBaseEnv();
    const req = mockReq({ body: { model: VALID_MODEL } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(400);
  });

  it('rejects a payload over the size cap rather than forwarding it', async () => {
    setBaseEnv();
    global.fetch = jest.fn();
    const huge = { messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(13 * 1024 * 1024) }] }] };
    const req = mockReq({ body: { model: VALID_MODEL, payload: huge } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(413);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('passes an upstream error status and body through untouched', async () => {
    // The client's classifyHttpError depends on seeing the real 400 and
    // the real message ("not permitted") — rewriting either would break
    // the distinction between a proxy allowlist rejection and a plain
    // upstream error.
    setBaseEnv();
    const upstreamBody = JSON.stringify({ error: { message: 'Rate limit exceeded' } });
    mockUpstream({ status: 429, body: upstreamBody });
    const req = mockReq({ body: { model: VALID_MODEL, payload: { messages: [] } } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(429);
    expect(res.body).toBe(upstreamBody);
  });

  it('returns a 502 when the upstream fetch itself throws', async () => {
    setBaseEnv();
    global.fetch = jest.fn(async () => {
      throw new Error('socket hang up');
    });
    const req = mockReq({ body: { model: VALID_MODEL, payload: { messages: [] } } });
    const res = mockRes();

    await handler(req, res);

    expect(res.statusCode).toBe(502);
    expect(res.body.error.message).toContain('socket hang up');
  });
});
