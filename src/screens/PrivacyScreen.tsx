// Privacy & safety: what is stored, what leaves the phone and when, the AI
// switch, health notes, and "Delete all my data".

import { useCallback, useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card, ScreenHeader, SectionHeader } from '../components/ui';
import { AI_CONSENT_COPY, grantAiConsent, hasAiConsent, withdrawAiConsent } from '../lib/aiConsent';
import { deleteAllData } from '../lib/backup/deleteAll';
import { recordError } from '../lib/errorLog';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';

export function PrivacyScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Privacy'>>();
  const [aiAllowed, setAiAllowed] = useState<boolean | null>(null);
  const [deleting, setDeleting] = useState(false);
  const singleFlight = useSingleFlight();

  const refresh = useCallback(() => {
    void (async () => {
      try {
        setAiAllowed(await hasAiConsent(await getDatabase()));
      } catch (e) {
        recordError('privacy', e);
      }
    })();
  }, []);
  useFocusEffect(refresh);

  const setAi = (allow: boolean) =>
    void singleFlight('ai', async () => {
      await runAction('change that', async () => {
        const db = await getDatabase();
        await (allow ? grantAiConsent(db) : withdrawAiConsent(db));
      });
      refresh();
    });

  const deleteEverything = () =>
    void singleFlight('delete', async () => {
      setDeleting(true);
      const done = await runAction('delete your data', async () => {
        const { filesLeft } = await deleteAllData(await getDatabase());
        navigation.reset({ index: 0, routes: [{ name: 'RestoreOffer' }] });
        if (filesLeft > 0) {
          Alert.alert(
            'Some files are still there',
            'Your entries were deleted, but some photos or files couldn’t be removed. Uninstalling Joule removes them.'
          );
        } else {
          showToast('Everything in Joule was deleted');
        }
      });
      if (!done) setDeleting(false);
    });

  const confirmDelete = () => {
    Alert.alert(
      'Delete all my data?',
      'This removes your food log, weights, workouts, coach chat, progress photos, targets and settings from this phone.\n\nIt can’t remove backup files you saved or shared, or your phone’s own cloud backup. Delete those yourself.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          onPress: () =>
            Alert.alert('This can’t be undone', 'Delete everything now?', [
              { text: 'Keep my data', style: 'cancel' },
              { text: 'Delete everything', onPress: deleteEverything },
            ]),
        },
      ]
    );
  };

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader title="Privacy & safety" style={styles.header} />

        <SectionHeader title="Stored on this phone" />
        <Card style={styles.stack}>
          <Text style={styles.body}>
            Your food, weight, workouts, photos, coach chat and settings are kept on this phone. Joule has no accounts.
          </Text>
          <Text style={styles.body}>
            Your phone’s cloud backup (Google or iCloud), if it’s on, may include a copy of Joule’s data.
          </Text>
        </Card>

        <SectionHeader title="What leaves your phone" />
        <Card style={styles.stack}>
          <Text style={styles.body}>
            Barcodes you scan and food names you search go to Open Food Facts, when you scan or search.
          </Text>
          <Text style={styles.body}>Joule checks with Expo for app updates when it opens.</Text>
          <Text style={styles.body}>
            Backup files and reports go only where you send them, or to the backup folder you choose.
          </Text>
        </Card>

        <SectionHeader title="AI features" />
        <Card style={styles.stack}>
          <View style={styles.switchRow}>
            <Text style={styles.strong}>Allow AI features</Text>
            <Switch
              value={aiAllowed === true}
              onValueChange={setAi}
              disabled={aiAllowed === null}
              trackColor={{ false: colors.borderStrong, true: colors.accent }}
              thumbColor={colors.text}
              accessibilityLabel="Allow AI features"
            />
          </View>
          <Text style={styles.body}>{AI_CONSENT_COPY.intro} Requests pass through Joule’s own server on the way.</Text>
          <Text style={styles.body}>Sent only when you ask for a photo estimate or message the coach:</Text>
          {AI_CONSENT_COPY.sent.map((line) => (
            <Text key={line} style={styles.body}>
              • {line}
            </Text>
          ))}
          <Text style={styles.body}>{AI_CONSENT_COPY.notSent}</Text>
          <Text style={styles.body}>{AI_CONSENT_COPY.tip}</Text>
        </Card>

        <SectionHeader title="Your health" />
        <Card style={styles.stack}>
          <Text style={styles.body}>
            General guidance, not medical advice. Joule is for adults 18 and over. Talk to a doctor or dietitian before changing
            how you eat if you’re pregnant or have a medical condition.
          </Text>
          <Text style={styles.body}>
            If food, weight or your body is weighing on you, the Butterfly Foundation can help.
          </Text>
          <Button
            label="Call Butterfly, 1800 33 4673"
            variant="secondary"
            onPress={() => void runAction('start the call', () => Linking.openURL('tel:1800334673'))}
            fullWidth
          />
        </Card>

        <SectionHeader title="Delete" />
        <Card>
          <Button
            label="Delete all my data"
            variant="secondary"
            onPress={confirmDelete}
            loading={deleting}
            disabled={deleting}
            fullWidth
          />
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  header: { paddingHorizontal: 0 },
  stack: { gap: spacing.cozy },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 44 },
  strong: { ...type.bodyStrong, color: colors.text, flex: 1 },
  body: { ...type.bodySm, color: colors.textSecondary },
});
