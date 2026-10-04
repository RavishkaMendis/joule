// ═══════════════════════════════════════════════════════════════════════
// KEYBOARD AVOIDANCE — which `behavior` a KeyboardAvoidingView needs.
//
// Expo SDK 57 runs Android edge-to-edge by default, so the app-level
// `softwareKeyboardLayoutMode: "resize"` setting no longer lifts content
// out from under the keyboard — a screen that wants to stay visible has to
// avoid the keyboard itself. The value it needs depends on ONE thing, and
// it is not the platform alone:
//
//   Is this route presented as a native modal?
//
// A `presentation: 'modal'` / `'fullScreenModal'` route is a SEPARATE
// NATIVE WINDOW. ConfirmSheet.tsx hit this first and documents it at its
// own KeyboardAvoidingView: nothing the app config says about the main
// window reaches inside a modal, so its content is not resized for the
// keyboard at all and must ask for `height` on Android. This is exactly
// the bug the owner reported on the pot-import screen — "Add to my pots"
// sat under the keyboard on a route that was registered `presentation:
// 'modal'` in App.tsx, which is why changing nothing but the route's
// presentation would have "fixed" it.
//
// A plain pushed screen is the same window as everything else and IS
// already resized by the OS. Adding `height` there double-counts the
// inset and makes the content jump, so those screens keep `undefined` on
// Android — which is what they have always had, and what the majority of
// this app's screens should keep.
//
// `padding` is the iOS idiom in both cases: iOS does not resize the window
// for the keyboard, so padding is what moves content regardless of how the
// route is presented.
//
// ⚠️ Use MODAL_KEYBOARD_BEHAVIOR if — and only if — the route is
// registered with `presentation: 'modal'` or `'fullScreenModal'` in
// App.tsx. The component does not decide this; its route does.
// ═══════════════════════════════════════════════════════════════════════

import { Platform } from 'react-native';
import type { KeyboardAvoidingViewProps } from 'react-native';

/**
 * For screens whose route is registered `presentation: 'modal'` or
 * `'fullScreenModal'` in App.tsx — a separate native window that the OS
 * does not resize for the keyboard on Android.
 */
export const MODAL_KEYBOARD_BEHAVIOR: KeyboardAvoidingViewProps['behavior'] =
  Platform.OS === 'ios' ? 'padding' : 'height';

/**
 * For every other screen — pushed onto the same window as the rest of the
 * app, already resized by the OS on Android. `undefined` means "do
 * nothing", which is correct here and not an oversight.
 */
export const SCREEN_KEYBOARD_BEHAVIOR: KeyboardAvoidingViewProps['behavior'] =
  Platform.OS === 'ios' ? 'padding' : undefined;
