// ═══════════════════════════════════════════════════════════════════════
// app.config.js — dynamic wrapper around app.json. Exists for exactly one
// reason: a build-time guard against a direct API key being inlined into
// a store-distribution bundle.
//
// CLAUDE.md "Secrets": PRD §8 allows a key in the bundle ONLY for a
// personally sideloaded APK. A store-distribution build (testflight,
// production) with such a variable set would inline it straight into the
// shipped binary — the exact failure the proxy exists to prevent — and
// nothing else would notice. This fails the build loudly instead. The
// exported config is otherwise identical to app.json.
//
// ⚠️ 2026-09-29 — the app no longer reads ANY direct-key variable: with
// Google Gemini removed, `transport.ts` is proxy-only and there is no
// direct transport left (`EXPO_PUBLIC_GEMINI_API_KEY` was the old one).
// This guard is deliberately NOT deleted along with it. It is the only
// thing that would stop someone re-adding a direct transport later and
// quietly shipping the key from EAS secrets, and a stale-but-harmless
// build check costs nothing next to that. So it watches every variable
// name a direct path has used or plausibly would use, and the list grows
// rather than shrinks.
//
// EAS sets EAS_BUILD_PROFILE on the build worker; locally it is unset,
// so local `expo start` and `eas update --branch preview` never trip the
// guard. Only a key present at store-build time (e.g. left in EAS
// secrets) does.
// ═══════════════════════════════════════════════════════════════════════

const STORE_DISTRIBUTION_PROFILES = ['testflight', 'playstore', 'production'];

/** Every direct-key variable name this app has used, or plausibly would. */
const DIRECT_KEY_VARS = ['EXPO_PUBLIC_GEMINI_API_KEY', 'EXPO_PUBLIC_OPENROUTER_API_KEY', 'EXPO_PUBLIC_AI_API_KEY'];

const leakedKeyVar = DIRECT_KEY_VARS.find((name) => process.env[name]);

if (STORE_DISTRIBUTION_PROFILES.includes(process.env.EAS_BUILD_PROFILE) && leakedKeyVar) {
  throw new Error(
    `${leakedKeyVar} is set, but this is a store-distribution ` +
      "build — the key must live behind the proxy for any build that leaves the owner's " +
      'own devices (CLAUDE.md "Secrets"). Remove the key (check EAS secrets too) and rebuild.'
  );
}

module.exports = require('./app.json');