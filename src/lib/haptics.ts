// ═══════════════════════════════════════════════════════════════════════
// Haptics — intention-named, and never a failure mode.
//
// Callers say what the moment MEANS (`tap`, `success`, `selection`), not
// which motor pattern to fire. Every function is a safe no-op when haptics
// are unavailable (web, simulators, devices without a vibration motor, a
// native module that threw) — a haptic is garnish, so it must never
// surface as a rejected promise or crash a press handler.
//
// `success` is for a completed save the owner chose to make — never a
// verdict on a number. There is deliberately no "warning"/"error" haptic:
// same rule as the palette (no red, no guilt).
// ═══════════════════════════════════════════════════════════════════════

import * as Haptics from 'expo-haptics';

function fire(run: () => Promise<void>): void {
  try {
    void run().catch(() => {});
  } catch {
    // Synchronous throw from an unavailable native module — swallow.
  }
}

/** A press landed: buttons, FAB, row taps. Light. */
export function tap(): void {
  fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

/** A save/confirm completed. */
export function success(): void {
  fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

/** A selection changed: chips, segmented controls, pickers. */
export function selection(): void {
  fire(() => Haptics.selectionAsync());
}
