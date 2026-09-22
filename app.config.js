// ═══════════════════════════════════════════════════════════════════════
// app.config.js — dynamic wrapper around app.json. Exists for exactly one
// reason: a build-time guard on the dormant direct-key path
// (src/lib/ai/apiKey.ts's EXPO_PUBLIC_GEMINI_API_KEY).
//
// CLAUDE.md "Secrets": a Gemini key may live in the bundle ONLY for a
// personally sideloaded APK (development/preview builds). A
// store-distribution build (testflight, production) with that variable
// set would inline the key straight into the shipped binary — the exact
// failure the proxy exists to prevent — and nothing else would notice.
// This fails the build loudly instead. The exported config is otherwise
// identical to app.json.
//
// EAS sets EAS_BUILD_PROFILE on the build worker; locally it is unset,
// so local `expo start` and `eas update --branch preview` never trip the
// guard. Only a key present at store-build time (e.g. left in EAS
// secrets) does.
// ═══════════════════════════════════════════════════════════════════════

const STORE_DISTRIBUTION_PROFILES = ['testflight', 'production'];

if (
  STORE_DISTRIBUTION_PROFILES.includes(process.env.EAS_BUILD_PROFILE) &&
  process.env.EXPO_PUBLIC_GEMINI_API_KEY
) {
  throw new Error(
    'EXPO_PUBLIC_GEMINI_API_KEY is set, but this is a store-distribution ' +
      "build — the key must live behind the proxy for any build that leaves the owner's " +
      'own devices (CLAUDE.md "Secrets"). Remove the key (check EAS secrets too) and rebuild.'
  );
}

module.exports = require('./app.json');