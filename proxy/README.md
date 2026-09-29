# Joule AI proxy (OpenRouter)

Holds the OpenRouter API key server-side so the app bundle never carries it.
PRD §8, build-order item 17 — *"mandatory before any APK leaves your device."*

## Why this exists

The app originally inlined a key via `EXPO_PUBLIC_GEMINI_API_KEY`. That is fine
for a personally sideloaded APK. It stops being fine the moment a build reaches a
second person's phone: TestFlight puts the bundle on Apple's servers and hers, and
anyone who unpacks it has the key.

⚠️ **2026-09-29 — Google Gemini was removed entirely.** The owner was hitting 15+
gateway errors and asked for Google to go rather than be demoted, so OpenRouter
went from last-resort availability failover to the only provider. Three things
changed with it, and the old shape is worth knowing about because it explains why
the code looks the way it does:

- `provider` is no longer part of the request contract. It used to default to
  `"google"` for older clients; there is no older client, and silently defaulting
  an unknown request to some provider would hide a real misconfig.
- The Google branch, its allowlist, and its URL interpolation are gone.
- The route is `/api/ai`, not `/api/gemini`. The old path was named after the
  provider it fronted, which with one provider left was a lie.

**Deploy ordering matters.** Deploy this proxy before publishing an EAS update
that points the app at `/api/ai` — an app on `/api/ai` against an undeployed proxy
404s on every call, which looks exactly like an outage.

## What it protects, and what it doesn't

**It does** keep the OpenRouter key off every device. A leaked `JOULE_PROXY_TOKEN`
is rotated here in seconds; a leaked upstream key is a credential on that account.

**It doesn't** make the client trustworthy. The shared token still ships inside the
app and is extractable by anyone willing to unpack an IPA. What that buys an
attacker is quota on a paid account, behind a model allowlist, on an endpoint you
can revoke — not an upstream credential. That is the honest posture, and the one
PRD §8 asks for.

## Environment variables

Set in the Vercel project (Settings → Environment Variables):

| Name | Value | Required? |
|---|---|---|
| `OPENROUTER_API_KEY` | Your key from [openrouter.ai/keys](https://openrouter.ai/keys) | Yes |
| `JOULE_PROXY_TOKEN` | Any long random string — generate with `openssl rand -hex 32` | Yes |
| `OPENROUTER_APP_URL` | A public URL for this app, sent as OpenRouter's `HTTP-Referer` attribution header | No — defaults to an inert placeholder |

If `OPENROUTER_API_KEY` is unset the proxy returns a clear `500` naming it rather
than calling upstream with `Bearer undefined`. It never crashes.

The app sends `JOULE_PROXY_TOKEN` as an `x-joule-token` header. It is **not** the
upstream key and is safe to rotate independently.

## Contract

```
POST /api/ai
x-joule-token: <JOULE_PROXY_TOKEN>
Content-Type: application/json

{ "model": "<model id>", "payload": { ... } }
```

`payload` is an untouched OpenAI-shaped chat-completions body. `model` is
validated against `ALLOWED_MODELS` and then forced onto `payload.model` before
forwarding — never trusted from the client payload alone, since a client could
otherwise pass a permitted top-level id while smuggling a different one into the
body. The request goes to `https://openrouter.ai/api/v1/chat/completions` with
`Authorization: Bearer <OPENROUTER_API_KEY>`, `HTTP-Referer`, and `X-Title` added
server-side.

The upstream status and body are passed through **untouched**. That is deliberate:
the app's own error classification (`classifyHttpError` in
`src/lib/ai/openRouterClient.ts`) depends on seeing the real response — in
particular the `400` that says *"not permitted"*, which the client turns into its
own distinct, differently-worded failure. Rewriting either would break it.

## Adding a model

`ALLOWED_MODELS` in `api/ai.js` mirrors `OPENROUTER_MODELS` in
`src/lib/ai/openRouterClient.ts`. Update both together, or the app will `400` for
a model it believes is fine — surfaced to the user as
*"The Joule proxy doesn't allow this model yet"*.

An allowlist rather than a pattern: even though OpenRouter's model id isn't
interpolated into a URL today, a permissive check here is one refactor away from
becoming a traversal surface, and an explicit list makes *"what can this endpoint
spend my credits on"* answerable at a glance. There is one model per AI path:
`openai/gpt-5-nano` for label OCR (one nutrition panel — cheap, highly
constrained) and `openai/gpt-6-luna` for meal photos and pot ingredients (the
app's hardest vision task).

## Not included

No rate limiting. Vercel serverless functions don't share memory between
invocations, so an in-process counter would be theatre. If quota abuse ever becomes
real, use Vercel KV or Upstash — deliberately not faked here.

## Why `vercel.json` lives at the REPO ROOT, not here

Vercel's zero-config detection never picked up `api/gemini.js`. Two pushes
produced byte-identical empty builds -- `Build Completed in /vercel/output
[278ms]`, no functions -- and `/api/gemini` returned 404 where the earlier
CLI deployment had served it.

A `vercel.json` placed in this directory changed nothing, which is the
useful datum: the git builds run from the REPO ROOT regardless of what the
dashboard's Root Directory field displays. So the working config is
`/vercel.json` at the repo root, declaring this function by its full path
`proxy/api/ai.js` and routing `/api/ai` to it.

Do not "tidy" that file down into this directory. It has been tried; the
build silently produces nothing and the endpoint 404s, which looks exactly
like a healthy deploy in the Vercel dashboard.
