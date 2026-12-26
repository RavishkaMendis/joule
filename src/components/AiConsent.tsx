// AiConsent — the one notice shown before anything goes to an AI service.
//
//   const { ensureConsent, consentSheet } = useAiConsent();
//   if (!(await ensureConsent())) return;   // before capture upload / send
//   ... <>{consentSheet}</>                 // render it in the SAME screen
//
// The sheet is rendered by the calling screen rather than one global host
// because iOS cannot present a Modal from the root while a modal route is up.

import { useCallback, useRef, useState, type ReactElement } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AI_CONSENT_COPY as COPY, grantAiConsent, hasAiConsent } from '../lib/aiConsent';
import { getDatabase } from '../lib/db';
import { colors, radii, spacing, type } from '../lib/theme';
import { Button } from './ui';

export function useAiConsent(): { ensureConsent: () => Promise<boolean>; consentSheet: ReactElement } {
  const [visible, setVisible] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const settle = useCallback((ok: boolean) => {
    setVisible(false);
    resolver.current?.(ok);
    resolver.current = null;
  }, []);

  const ensureConsent = useCallback(async () => {
    if (await hasAiConsent(await getDatabase())) return true;
    // A second caller while the sheet is up: the first one is answered "no".
    resolver.current?.(false);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
      setVisible(true);
    });
  }, []);

  const accept = useCallback(async () => {
    try {
      await grantAiConsent(await getDatabase());
      settle(true);
    } catch (e) {
      console.error('[aiConsent]', e);
      settle(false);
    }
  }, [settle]);

  return {
    ensureConsent,
    consentSheet: <AiConsentSheet visible={visible} onAccept={() => void accept()} onDecline={() => settle(false)} />,
  };
}

export function AiConsentSheet({ visible, onAccept, onDecline }: { visible: boolean; onAccept: () => void; onDecline: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDecline} statusBarTranslucent>
      <View style={styles.root}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <ScrollView style={styles.scroll} bounces={false}>
            <Text style={styles.title} accessibilityRole="header">
              {COPY.title}
            </Text>
            <Text style={styles.body}>{COPY.intro}</Text>
            <Text style={styles.strong}>What’s sent</Text>
            {COPY.sent.map((s) => (
              <Text key={s} style={styles.body}>
                • {s}
              </Text>
            ))}
            <Text style={styles.body}>{COPY.notSent}</Text>
            <Text style={styles.body}>{COPY.tip}</Text>
            <Text style={styles.quiet}>You can change this in Settings → Privacy & safety. Everything else in Joule works without AI.</Text>
          </ScrollView>
          <Button label={COPY.accept} fullWidth onPress={onAccept} />
          <Button label={COPY.decline} variant="ghost" fullWidth onPress={onDecline} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingTop: spacing.lg,
    paddingHorizontal: spacing.gutter,
    maxHeight: '90%',
    gap: spacing.sm,
  },
  scroll: { flexGrow: 0, marginBottom: spacing.sm },
  title: { ...type.h2, color: colors.text, marginBottom: spacing.sm },
  strong: { ...type.bodyStrong, color: colors.text, marginBottom: spacing.xs },
  body: { ...type.body, color: colors.textSecondary, marginBottom: spacing.cozy },
  quiet: { ...type.bodySm, color: colors.textTertiary },
});
