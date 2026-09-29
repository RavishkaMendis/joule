// ═══════════════════════════════════════════════════════════════════════
// AI TRANSPORT TESTS
//
// ⚠️ 2026-09-29 — REWRITTEN alongside transport.ts, when Google Gemini
// was removed. This file used to test a two-mode resolver: a direct
// `EXPO_PUBLIC_GEMINI_API_KEY` transport, a proxy transport, and the
// precedence between them (proxy wins; a half-configured proxy falls back
// to direct). None of that exists now — there is no direct mode, because
// a key inlined into `EXPO_PUBLIC_*` ships inside the bundle, and the
// build reaches a second phone (PRD §8). So the only things left to test
// are: is the proxy fully configured, and does anything less than fully
// configured read as "not configured" rather than being attempted.
// ═══════════════════════════════════════════════════════════════════════

import { AI_UNAVAILABLE_MESSAGE, getAiTransport, isAiConfigured } from '../transport';

const ORIGINAL_URL = process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
const ORIGINAL_TOKEN = process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;

afterEach(() => {
  process.env.EXPO_PUBLIC_JOULE_PROXY_URL = ORIGINAL_URL;
  process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ORIGINAL_TOKEN;
});

function clearBoth() {
  delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
  delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
}

describe('getAiTransport', () => {
  it('returns the proxy URL and token when both are set', () => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 'shared-token';

    expect(getAiTransport()).toEqual({ url: 'https://proxy.example/api/ai', token: 'shared-token' });
  });

  it('trims surrounding whitespace from both halves', () => {
    // A trailing newline pasted into .env is the classic way this breaks,
    // and an untrimmed token fails `safeEqual` on the proxy with a 401
    // that looks like a wrong token rather than a stray space.
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = '  https://proxy.example/api/ai\n';
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = ' shared-token ';

    expect(getAiTransport()).toEqual({ url: 'https://proxy.example/api/ai', token: 'shared-token' });
  });

  it('returns null when neither half is set', () => {
    clearBoth();
    expect(getAiTransport()).toBeNull();
  });

  it('returns null for a URL with no token — an unauthenticated call is a guaranteed 401', () => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;

    expect(getAiTransport()).toBeNull();
  });

  it('returns null for a token with no URL — there is nowhere to send it', () => {
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_URL;
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 'shared-token';

    expect(getAiTransport()).toBeNull();
  });

  it('treats a whitespace-only half as missing rather than attempting it', () => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = '   ';
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = '   ';

    expect(getAiTransport()).toBeNull();
  });
});

describe('isAiConfigured', () => {
  it('is true exactly when getAiTransport() resolves', () => {
    clearBoth();
    expect(isAiConfigured()).toBe(false);

    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
    process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN = 'shared-token';
    expect(isAiConfigured()).toBe(true);
  });

  it('is false when only one half is configured — no partial state is ever attempted', () => {
    process.env.EXPO_PUBLIC_JOULE_PROXY_URL = 'https://proxy.example/api/ai';
    delete process.env.EXPO_PUBLIC_JOULE_PROXY_TOKEN;
    expect(isAiConfigured()).toBe(false);
  });
});

describe('AI_UNAVAILABLE_MESSAGE', () => {
  it('names both env vars the user has to set, so the message is actionable', () => {
    expect(AI_UNAVAILABLE_MESSAGE).toContain('EXPO_PUBLIC_JOULE_PROXY_URL');
    expect(AI_UNAVAILABLE_MESSAGE).toContain('EXPO_PUBLIC_JOULE_PROXY_TOKEN');
  });

  it('names the upstream provider only where it is the thing to go set', () => {
    // Matching jobReducer.ts's describeAiFailure copy: the vendor name
    // must not appear as *the explanation* ("Gemini isn't working"), since
    // that would need rewriting every user-facing string the next time the
    // provider changes. `OPENROUTER_API_KEY` is different in kind: it is a
    // concrete env var name on the proxy the owner has to set, and
    // printing it is the whole point of the message. Google's name has no
    // such role any more.
    expect(AI_UNAVAILABLE_MESSAGE.toLowerCase()).not.toContain('gemini');
    expect(AI_UNAVAILABLE_MESSAGE.toLowerCase()).not.toContain('google');
  });
});
