// ═══════════════════════════════════════════════════════════════════════
// MEDIA → BASE64 HELPERS
//
// `expo-camera`'s takePictureAsync({ base64: true }) and
// `expo-image-picker`'s launch*Async({ base64: true }) both hand back
// base64 directly, so no file read is needed for those. A file read is
// still needed when only a `uri` survives — chiefly a capture job being
// retried after the process restarted (see captureJobs/runner.ts's
// `resolveBase64`), where the base64 payload was never persisted.
// `expo-file-system`'s new `File` class (`File.base64()`) covers that
// without reaching for the deprecated `readAsStringAsync` free function,
// which throws at runtime in this expo-file-system version when imported
// from the non-legacy entrypoint.
//
// ⚠️ 2026-09-29: the `expo-audio` voice-note recording was the original
// reason this helper existed (a recording exposes only a `uri`). The
// voice note was removed, but the helper stays — capture-job retry is now
// its caller.
// ═══════════════════════════════════════════════════════════════════════

import { File } from 'expo-file-system';

/** Reads a local file URI and returns its base64-encoded bytes. */
export async function readFileAsBase64(uri: string): Promise<string> {
  const file = new File(uri);
  return file.base64();
}
