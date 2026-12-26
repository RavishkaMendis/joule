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

## Environment variables

Set in the Vercel project (Settings → Environment Variables):

| Name | Value | Required? |
|---|---|---|
| `OPENROUTER_API_KEY` | Your key from [openrouter.ai/keys](https://openrouter.ai/keys) | Yes |
| `JOULE_PROXY_TOKEN` | A long random string (`openssl rand -hex 32`) | One of these two |
| `JOULE_PROXY_TOKENS` | Comma-separated extra tokens, so one friend or platform can be revoked alone | One of these two |
| `JOULE_RATE_LIMIT` | Requests per 10 minutes per token and IP (default 40) | No |
| `JOULE_DAILY_REQUEST_LIMIT` | Requests per UTC day for everyone together (default 400) | No |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash / Vercel KV REST store (`UPSTASH_REDIS_REST_*` also works) | No |
| `OPENROUTER_APP_URL` | Public URL sent as OpenRouter's `HTTP-Referer` | No |

Also set a spending limit on the OpenRouter key itself. It is the only cap that
holds whatever happens here.

## Contract

```
POST /api/ai
x-joule-token: <token>
Content-Type: application/json

{ "model": "<model id>", "payload": { "model": "...", "messages": [...], "response_format": {...} } }
```

The upstream request is **rebuilt**, never spread from `payload`:

- `messages`: roles `system`, `user`, `assistant`; content is a string or
  `text` / `image_url` parts; images must be inline
  `data:image/(jpeg|png|webp);base64,` (no remote URLs); at most 40 messages,
  200,000 characters of text and 4 images.
- `response_format`: a `json_schema` (name and schema kept, `strict` forced,
  schema at most 20 kB).
- Set by the server: `model` (from the allowlist), `max_completion_tokens`,
  `provider: { data_collection: "deny" }`, `stream: false`.
- Everything else (`models`, `tools`, `plugins`, `provider`, `n`, `reasoning`,
  and so on) is dropped.

Request bodies are capped at 4 MB (Vercel's own limit is 4.5 MB). The function
may run for 60 s and gives up on OpenRouter after 55 s.

A successful upstream body is returned as is. Errors are replaced by a generic
message: `429` stays `429` (with `Retry-After` when it is our limit), our own
account problems (upstream `401`, `402`, `403`) become `503`, a timeout is
`504`. Responses carry `Cache-Control: no-store`. Nothing is logged.

## Adding a model

`MODELS` in `api/ai.js` mirrors `OPENROUTER_MODELS` in
`src/lib/ai/openRouterClient.ts`. Update both together and deploy the proxy first.

## Rate limiting, honestly

Without a KV store the counts live in one function instance's memory: Vercel can
run several, and a cold start resets them. It slows a single abuser; it is not a
guarantee. With the KV variables set, the same limits are shared by all
instances. If the store is unreachable, requests fall back to the in-memory
limits.

## What it protects, and what it doesn't

The OpenRouter key never reaches a phone. The app token does ship inside the app
and can be extracted by anyone who unpacks it. With it they can do what the app
does, on the two allowed models, within the rate limits, until you rotate it.

## Tests

`npx jest proxy` (no network).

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
