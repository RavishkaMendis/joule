# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Current state

**Built and in use.** All PRD phases ship: engine, food logging, pots, training, AI capture and coach. App version 1.2.0, database schema v14. [PRD-macro-tracker.md](PRD-macro-tracker.md) is the original spec and still settles design intent, but where it and the code disagree, read the code first: much of what a plan calls "missing" already exists somewhere else.

- Checks: `npx tsc --noEmit`, `npx eslint .`, `npx jest`. All three must be clean before a commit.
- `src/engine/` is pure maths, `src/db/` is schema and repositories, `src/lib/` is app logic, `src/screens/` and `src/components/` are UI, `proxy/` is the AI server.
- Shared pieces to reuse: ⓘ copy lives in `src/lib/infoCopy.ts` (never explain things in plain text on a screen), `runAction` for failures, `useSingleFlight` against double taps, `useToday` for the date, `normaliseNumberText` for typed numbers, `inTransaction` for multi-step writes. `inTransaction` queues, so nesting it deadlocks.
- A database newer than the app is refused, not opened. Every migration is one transaction.
- Nothing is sent to the AI until the person agrees (`src/lib/aiConsent.ts`).

## Product in one line

An adaptive TDEE engine that infers true energy expenditure from logged intake vs. smoothed bodyweight trend, and adjusts calorie targets weekly. Food logging exists to feed the engine — it is not the product.

## Intended stack (PRD §2)

Expo + TypeScript with `expo-dev-client` (a dev build, **not** Expo Go — native modules are required from day one), `expo-sqlite` as the single offline-first source of truth, `expo-camera` for barcode/OCR, OpenRouter for vision/structured output (through Joule's own Vercel proxy — see `proxy/README.md`), EAS Build for distribution (Android first).

When scaffolding, set up `expo-dev-client` immediately rather than migrating later.

## Architectural invariants

These are the constraints that are easy to violate and expensive to unwind. Enforce them at the type level where possible.

**The engine's input wall.** `computeTDEE(intake, weights, profile)` is a pure function. It reads only `day_intake` and `weight_log`. It must not be able to accept `ExternalEstimate` (Zepp/wearable data) — that should be a compile error, not a convention. Wearable TDEE figures are Mifflin-St Jeor plus an accelerometer guess; they are reference-only, shown on charts, and never get a vote.

**Missing data is never imputed.** Unlogged days are excluded from both the intake and weight-delta windows. Never substitute zero, never assume the target was hit. One phantom zero-calorie day corrupts an entire window. Partial logs (`is_complete = 0`) drop out of the intake series but their weight reading still counts. In the UI, unlogged days render as gaps, not zeros.

**Smoothing is a Kalman filter, not a moving average.** 2-state (`[true_weight, trend_per_day]`). A moving average lags by half its window, which is the difference between responsive and broken. Confounders (`ate_out`, `travel`, `ill`, `poor_sleep`, `alcohol`) inflate `R` for that observation (≈ ×4) rather than discarding it. Missing days run the prediction step only — uncertainty `P` grows, which is correct.

**The engine only ever *recommends* targets; it never applies them without an explicit human tap.** `app_target_snapshot` has exactly **two** writers, and both are moments the owner chose:

1. The weekly check-in (`WeeklyCheckInScreen.tsx` → `src/lib/checkInActions.ts` → `saveAcceptedTargets`) — the original and still the default.
2. **Settings → Your details** (`ProfileScreen.tsx`), added 2026-09-25 at the owner's request. Saving a profile edit asks *"Wait for the next check-in"* or *"Update targets now"*, states the resulting number and the reason **before** the tap, and only then calls `saveAcceptedTargets`.

> ⚠️ Writer 2 is a deliberate amendment to what this paragraph used to say ("written only there [the check-in] — never daily, never by another screen"). The invariant exists to stop targets drifting *without the owner noticing*. An explicit, user-confirmed recompute at a moment they picked honours that purpose rather than violating it — whereas writing a target on a timer, or from a screen that recomputes as a side effect of loading, would not. Anything that adds a third writer, or that writes without asking, is still a violation.

`computeTargets()` additionally runs in `previewProfileRetarget()` (`src/lib/profileActions.ts`) to state the number *before* the save. That is a read: it writes nothing. It must stay that way — if a preview ever became a write, the "ask each time" step becomes a lie.

`ProfileScreen` must never call `recordCheckIn`. Writing `app_checkin_history` there would make the next weekly check-in believe one had already happened and reset its due clock. `saveAcceptedTargets` alone leaves that coherent.

There is a second, user-owned layer on top: `app_target_override` (`src/lib/targetOverrideStore.ts`), written only when the owner edits their own numbers in **Settings → Daily targets**. `getEffectiveTargets()` is the single read path that decides which layer is live. The check-in must never silently clear an override — it says the measured number is not in effect and offers a one-tap hand-back. Editing an override must not touch `acceptedAt`, or the check-in-due clock would reset itself. The same applies to the profile-edit retarget: with an override live, the newly accepted snapshot is **not** the number in effect, and `previewProfileRetarget`'s explanation says so.

**The model never writes directly to the log.** All input paths (barcode, label OCR, meal photo, pot) converge on one `PendingEntry` object and one shared confirmation sheet. There is always a human beat before save. Voice logging was removed — see `navigation.ts`.

**Always report TDEE as a range.** The visibly narrowing confidence band is what builds trust in the number.

## Domain traps

- **Kilojoules.** Australian nutrition panels list kJ, not kcal (`kcal = kJ / 4.184`). Getting this wrong makes every number ~4× too high. The OCR schema needs an explicit `energy_unit_detected` field plus a sanity check that `kcal_per_100g` falls between 0 and 900.
- **Raw vs cooked weight.** 100g raw basmati ≈ 300g cooked — a 200% error. Pot ingredient entry defaults to raw and must label the field unmistakably.
- **New diet phases.** Glycogen and water shifts make the filter briefly report absurd TDEEs (~4,000 kcal). Detect via `abs(trend) > 0.15 kg/day` in the first two weeks and damp.
- **There is no audio path at all any more.** The meal-photo voice note was removed on 2026-09-29 when Gemini went (see `src/lib/ai/runs.ts`); the typed note is the whole annotation UI. `expo-audio` was removed from `package.json`, `app.json`'s plugins, and the Android permission list at the same time, so the app no longer requests `RECORD_AUDIO` at all. That last part is a **native** change: it needs a fresh EAS build, not an `eas update`.
- **Food lookup cascade order:** local `saved_food` → bundled AFCD SQLite → Open Food Facts (needs a `User-Agent` header) → label OCR. Not USDA — it gives American values for Australian foods.
- **Keyboard avoidance depends on the route, not the screen.** Expo 57 (~57.0.16) runs Android edge-to-edge, so the app-level `softwareKeyboardLayoutMode: "resize"` in `app.json` no longer lifts content out from under the keyboard — and it never reaches inside a modal at all, because `presentation: 'modal'` / `'fullScreenModal'` is a **separate native window**. So: a screen whose route is registered modal in `App.tsx` must use `MODAL_KEYBOARD_BEHAVIOR` from `src/lib/keyboardBehavior.ts`; every other screen uses `SCREEN_KEYBOARD_BEHAVIOR`, whose Android value is deliberately `undefined` (the OS already resizes that window — adding `height` there double-counts the inset and makes content jump). The component does not decide this, its **route** does, so re-check the import whenever a route's `presentation` changes in either direction. `ConfirmSheet.tsx` inlines the modal value on purpose: it is where the rule was first learned. ⚠️ This is invisible in review and only reproduces on a device — the pot-import bug was literally "Add to my pots" sitting under the keyboard on a route that had been registered modal all along, and the tempting fix was to change the route's `presentation`, which would have "fixed" it by demoting a modal that wanted to be one. Both values are `padding` on iOS either way; the split only exists because iOS does not resize the window for the keyboard and Android does.

## Build order

Phase 1 is the engine, with **no camera code**: schema/migrations → manual entry → Kalman filter (unit tested against synthetic data) → EWMA regression solver + edge cases → cold-start blend → Today/Trends screens → weekly check-in. Ship that and use it for a week before decorating it. Phases 2–4 (logging speed, AI paths, health integration) follow in PRD §13.

Resist jumping to camera or AI work early; the PRD is explicit that the engine must be verified first.

## Validating the engine

Test against synthetic data: a known true TDEE, a known intake series, derived weight change, Gaussian noise (σ ≈ 0.7 kg), injected water-weight spikes, and a **seeded PRNG** (never bare `Math.random()` — these tests must not flake).

**The PRD's original "±100 kcal by day 21" gate is not achievable, and you should not try to make it pass.** Measured over 300 seeds: 40% hit rate at day 21 (MAE 151 kcal), 78% by day 45, 89% by day 60. Theory confirms it — slope standard error over 21 points at σ=0.7 kg is ≈194 kcal of TDEE error, so ±100 kcal is ~0.5σ. A 20× parameter sweep found nothing better, so `KALMAN_DEFAULTS` stay at the PRD §4.1 values. Both the PRD Appendix and success criterion #2 have been annotated with this.

The gate that actually matters lives in `src/engine/__tests__/calibration.test.ts`: **the point estimate is unbiased and the reported band is correctly sized.** Empirical coverage of `[confidenceLow, confidenceHigh]` must land in 90–99%, with rails against a lyingly-narrow band *and* a uselessly-wide one (±5000 would score perfect coverage and say nothing). A calibrated ±190 at day 21 is a good result; a confident ±50 at day 21 is the engine lying. Verified by mutation — shrinking the band to 40% trips four assertions.

**When testing bias, centre the synthetic true TDEE on the Mifflin seed.** Otherwise the §4.3 cold-start blend produces ~+100 kcal of *apparent* bias during days 10–21 that is really just the prior doing its job, and you will go hunting a bug that does not exist. Residual genuine bias peaks around +53 kcal near day 30 and decays to ~+7 by day 60 — real, but ~2% of TDEE and well inside the band.

Kalman `Q`/`R` remain provisional per PRD §14 — they are exported parameters, not inlined constants, so a debug screen can drive them. If you retune, report real numbers, and never loosen an assertion to make a test green.

## UI rules that are algorithmic, not aesthetic

- **No streaks, no guilt, no red.** A missed day is data-neutral to the algorithm. If the UI implies otherwise, the user starts logging dishonestly to protect a number, which poisons the engine.
- **The 10-second test.** If logging a repeat meal takes longer than 10 seconds, the user quits within a fortnight and the engine starves. Today-screen decisions defer to this.
- **Confidence always visible.** A ±15% photo estimate must not look identical to a barcode scan.
- **Explain why the target moved**, in one sentence, at every check-in.
- Everything stays editable forever, including past days — the engine recomputes from history.

## Distribution

Two devices, one update stream. `eas.json` has a `preview` profile (Android APK, internal distribution) and a `testflight` profile (iOS, **store** distribution so no device UDID registration is needed). Both deliberately sit on the **same `preview` channel**, so one `eas update --branch preview` reaches both phones — for a two-person personal app there is no reason to maintain separate streams.

The `playstore` profile builds the Android App Bundle for Google Play (same `preview` channel, so one update stream still covers everyone). Play re-signs the app with its own key unless the EAS keystore is supplied under Play app signing, and an APK install cannot update to a differently signed Play install: the person must back up, uninstall, install and restore.

`eas.json` has no comment support: every key under `build` must be a profile object, and a `"_comment_*"` string key fails validation with `must be of type object`. Document build reasoning here instead.

Android updates install **over the top** (same keystore) and preserve the database. Only uninstalling wipes it. Most changes here are JS, so `eas update` reaches the phone with no APK at all; a new build is only needed when native modules change.

**`eas update` must be run once per platform, and `--environment` is mandatory.** Two separate gotchas, both hit on 2026-09-25:

- The default `--platform all` bundles **web**, which fails — `expo-sqlite`'s web worker imports `./wa-sqlite/wa-sqlite.wasm`, and Metro cannot resolve it. This app has no web target, so that bundle was never meaningful. `--platform` accepts a single value in the current CLI, so publish twice:

  ```bash
  npx eas-cli@latest update --branch preview --environment preview --platform android --message "…"
  npx eas-cli@latest update --branch preview --environment preview --platform ios --message "…"
  ```

  That produces two update groups rather than one combined group (see `update:list`). It is functionally equivalent: Expo resolves each device to the newest update containing a bundle for its platform.

- Without `--environment`, a non-interactive shell fails with *"The `--environment` flag must be set when running in `--non-interactive` mode."*

**A third gotcha, hit 2026-09-29: `eas update` reuses Metro's transform cache, and that cache is NOT keyed on `EXPO_PUBLIC_*` values.** Change `.env` and publish without `--clear-cache`, and Metro silently reuses modules that were transformed when the variable was unset or different — inline values are baked in at transform time, so a cached transform ships the *old* value, or `undefined`.

This is worse than an ordinary stale cache for three reasons. It is **silent** — the publish succeeds, the bundle uploads, the dashboard is green, and the only symptom is on the device. It is **per-platform**, because each platform has its own cache: the first publish of this change produced an Android bundle carrying the proxy URL and an iOS bundle carrying *neither* the URL nor the token, and the iPhone failed every AI action with "AI logging needs the Joule proxy configured" while Android worked. And the failure looks like a **config** problem, not a build problem, so it sends you to check env vars that were correct the whole time.

The symptom to recognise: `getAiTransport()` returns null on a device that has a correctly configured `.env`. Before believing an env fix has shipped, confirm the value is in the bundle rather than in the environment — `npx expo export --platform <p> --output-dir /tmp/x` then `strings` the `.hbc` for the value. **Check every platform you published, not the one you happened to test.** Publishing with `--clear-cache` is cheap; do it whenever `.env` changes.

**Runtime 1.2.0 (2026-12-26).** Splash module, permission changes and a config plugin, plus schema v14. An `eas update` from this code cannot reach a 1.1.0 install, and a 1.1.0 install cannot open a v14 database.

**Runtime 1.1.0 (2026-11-11).** `runtimeVersion` follows `appVersion`. 1.1.0 added native modules (`expo-image-manipulator`, `expo-haptics`, `expo-linear-gradient`), so its JS must never reach a 1.0.0 install — bumping the version is what guarantees that. Any future native dependency needs the same bump plus a fresh build for **both** platforms; an `eas update` alone would crash the installed apps. Friends install the `preview` APK from its EAS build link and then receive the same `preview` update stream.

`--branch preview` names the EAS branch, **not** the git branch. Publishing from a feature branch is correct and expected; publishing to `--branch <git-branch-name>` would reach no device.

## Secrets

⚠️ 2026-09-29 — this section used to describe a Google key with an `EXPO_PUBLIC_` prefix for a personally sideloaded APK, behind a Cloudflare Worker proxy. Both halves are stale: **there is no direct-key transport left at all.** `src/lib/ai/transport.ts` is proxy-only, and the proxy is a Vercel serverless function (`proxy/api/ai.js`), not a Cloudflare Worker.

What actually holds keys now:

- `OPENROUTER_API_KEY` lives **only** in the Vercel project's environment (PRD §8, build-order item 17 — mandatory before any APK leaves the owner's device). The app bundle never carries it, and `app.config.js` hard-fails a store-distribution build if any `EXPO_PUBLIC_*` key variable is set.
- `EXPO_PUBLIC_JOULE_PROXY_URL` and `EXPO_PUBLIC_JOULE_PROXY_TOKEN` **do** ship in the bundle. The token is extractable by anyone who unpacks the IPA. That is the honest posture — see the "What it protects, and what it doesn't" section of `proxy/README.md` — and it must never be treated as making the client trustworthy. Rotating it is a Vercel env-var change and does not touch the upstream account.

⚠️ **A build does not read `.env`.** `.env` is gitignored and there is no `.easignore`, so `eas build` archives the repo *without* it — the two `EXPO_PUBLIC_JOULE_PROXY_*` values on a built app come from the **EAS environment** the build profile resolves to, never from the file. `eas update` is unaffected: it exports locally, so `.env` applies there and the file is the source of truth for updates. That asymmetry is easy to miss, because updates are the normal path and builds are rare — which is exactly why a build can be broken for months without anyone noticing. Each `eas.json` build profile now names its environment explicitly; the `testflight` profile points at `preview` for the same reason both channels share one stream. When you change the proxy URL, change it in *both* `.env` and the EAS environments.

`expo-audio` and its microphone/audio-focus permissions were removed on 2026-09-29, along with the voice-note feature they existed for. **Nothing about that removal has reached a phone yet.** Dropping a native module and an Android permission is a **native** change — it needs a fresh EAS build, not an `eas update` — so the currently installed APK still carries the module and still declares `RECORD_AUDIO` in its manifest. That is harmless (nothing requests the permission at runtime) and it resolves itself on the next build; it is not a reason to build one.
