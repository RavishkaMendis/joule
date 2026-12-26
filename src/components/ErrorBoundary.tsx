// ═══════════════════════════════════════════════════════════════════════
// ErrorBoundary — the app's last line of defence against a blank screen.
//
// Why this exists: a whole-codebase audit found that a failed save in
// ConfirmSheet was completely silent (no `catch`, fire-and-forget
// `onPress`, and no boundary or global handler anywhere above it). That
// specific bug is fixed at its source — see `handleConfirm`'s transaction
// — but the audit's more general point stands: without this, ANY render
// error anywhere in the tree unmounts everything and leaves the user
// staring at an empty black screen with no text, no button and no way
// back except force-quitting. On a food log that people open several times
// a day, that reads as "the app ate my data".
//
// ── WHAT THIS CATCHES, AND WHAT IT DOES NOT ────────────────────────────
//
// React error boundaries catch errors thrown during RENDER, in lifecycle
// methods, and in constructors. They do NOT catch:
//   - errors in event handlers (`onPress` etc.) — those are handled where
//     they happen, as ConfirmSheet now does,
//   - rejected promises (`async` functions) — there is no `await` in a
//     render path for a boundary to sit under,
//   - errors in `setTimeout`/`setInterval` callbacks.
//
// So this is NOT a catch-all, and it is not claimed as one. It closes the
// "white screen with no way out" failure specifically. The async class is
// closed at each call site that can produce it, which is the only place it
// can be closed honestly — a global handler would need to distinguish
// "already handled" rejections from real ones, and would fight React
// Native's own dev-mode redbox while doing it.
//
// The copy says the data is safe because it is: a drawing error touches nothing
// on disk, and multi-row writes are transactional. Change it if that stops
// being true.
// ═══════════════════════════════════════════════════════════════════════

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { colors, radii, spacing, type } from '../lib/theme';
import { recordError } from '../lib/errorLog';

type Props = {
  children: ReactNode;
};

type State = {
  error: Error | null;
};

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Kept deliberately: with no crash reporter wired up, the console is
    // the only record of what happened. In a dev build this is what makes
    // the failure diagnosable rather than merely survivable.
    console.error('ErrorBoundary caught a render error:', error, info.componentStack);
    recordError('screen', error);
    // A crash during startup must not be hidden behind the splash image.
    void SplashScreen.hideAsync().catch(() => {});
  }

  handleRetry = (): void => {
    // Clearing the error re-mounts the tree from this point down. If the
    // cause was transient (a bad value that has since been re-read from
    // the DB) this genuinely recovers; if it is deterministic the boundary
    // catches it again immediately and the screen stays — which is the
    // honest outcome, and better than a retry that appears to work.
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={styles.screen}>
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.body}>Your data is safe on this phone. Try again, or close Joule and open it.</Text>
        <Text style={styles.detail} selectable>
          {error.message || String(error)}
        </Text>

        <Pressable
          onPress={this.handleRetry}
          style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>

      </View>
    );
  }
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    justifyContent: 'center',
    paddingHorizontal: spacing.gutter,
    paddingVertical: spacing.xxl,
  },
  title: {
    ...type.h1,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  body: {
    ...type.body,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  detail: {
    ...type.small,
    color: colors.textSecondary,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  // Deliberately a bare Pressable rather than the Button primitive: this
  // is the last thing standing when rendering has failed, so it takes no
  // dependency on haptics or anything else that could throw.
  button: {
    backgroundColor: colors.accent,
    borderRadius: radii.btn,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: {
    backgroundColor: colors.accentPressed,
  },
  buttonText: {
    ...type.button,
    color: colors.onAccent,
  },
});
