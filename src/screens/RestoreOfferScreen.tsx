// ═══════════════════════════════════════════════════════════════════════
// RestoreOfferScreen — first-run "restore or start fresh" choice.
//
// Task brief §4: "On a fresh install (no user_profile row), before
// onboarding, offer 'Restore from a backup' alongside 'Start fresh'. This
// is the moment restore matters most and the user will not think to go
// hunting in Settings for it."
//
// Friends installing Joule fresh are the common case, so the primary action
// is "Get started" and restore is the quiet second option — but still one
// tap away, because this is the moment restore matters most.
//
// This is the ONLY place restore is offered before a profile exists —
// Settings → Backup & export's "Restore from a backup file" (for later, e.g. switching phones
// after already re-onboarding, or recovering from a bad edit) reuses the
// same restoreFromSnapshot + confirmation copy, just reached from a
// different entry point once a profile already exists.
//
// Copy is neutral per PRD §10 ("no guilt language") — a fresh install
// with no backup available yet is a normal state, not a mistake to call
// out.
// ═══════════════════════════════════════════════════════════════════════

import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card } from '../components/ui';
import { ONBOARDING_INTRO } from '../lib/onboardingActions';
import type { BackupSnapshot } from '../lib/backup/snapshot';
import { pickBackupFile, restoreConfirmMessage, restoreWithSafetyCopy } from '../lib/backup/restoreActions';
import { getProfile } from '../db/repositories/profileRepo';
import { recordError } from '../lib/errorLog';
import { problemMessage } from '../lib/userError';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';

type Nav = NativeStackNavigationProp<RootStackParamList, 'RestoreOffer'>;

export function RestoreOfferScreen() {
  const navigation = useNavigation<Nav>();
  const [busy, setBusy] = useState(false);
  const singleFlight = useSingleFlight();

  const startFresh = () => {
    navigation.reset({ index: 0, routes: [{ name: 'Onboarding' }] });
  };

  const run = (failureTitle: string, work: () => Promise<void>) =>
    void singleFlight('restore', async () => {
      setBusy(true);
      try {
        await work();
      } catch (e) {
        recordError('restore', e);
        Alert.alert(failureTitle, problemMessage(e, 'Nothing was changed. Please try again.'));
      } finally {
        setBusy(false);
      }
    });

  const doRestore = (snapshot: BackupSnapshot) =>
    run('Restore didn’t work', async () => {
      const db = await getDatabase();
      const { skippedRows } = await restoreWithSafetyCopy(db, snapshot);
      // A backup can be from before the welcome questions were answered.
      const profile = await getProfile(db);
      navigation.reset({ index: 0, routes: [{ name: profile ? 'Tabs' : 'Onboarding' }] });
      showToast(skippedRows > 0 ? `Restored. ${skippedRows} damaged rows were left out` : 'Restored');
    });

  const handleRestore = () =>
    run('Couldn’t read that file', async () => {
      const snapshot = await pickBackupFile();
      if (!snapshot) return;
      Alert.alert('Restore this backup?', restoreConfirmMessage(snapshot), [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', onPress: () => doRestore(snapshot) },
      ]);
    });

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.mark}>
          <Ionicons name="flash" size={28} color={colors.onAccent} />
        </View>
        <Text style={styles.header} accessibilityRole="header">
          Welcome to Joule
        </Text>
        <Text style={styles.subtitle}>
          Joule works out your daily burn from what you eat and how your weight moves, then sets your targets from
          that.
        </Text>

        <Card style={styles.points}>
          <Point icon="create-outline" text={ONBOARDING_INTRO} />
          <Point icon="restaurant-outline" text="Log food in a few taps: scan, snap or search." />
          <Point icon="stats-chart-outline" text="Your number sharpens as you log. Missed days never count against you." />
        </Card>

        <Button label="Get started" onPress={startFresh} disabled={busy} fullWidth style={styles.primary} />
        <Button
          label={busy ? 'Working…' : 'I have a backup file'}
          variant="ghost"
          onPress={handleRestore}
          disabled={busy}
          fullWidth
          accessibilityHint="Brings back your food log, weights and targets from a Joule backup"
        />
      </ScrollView>
    </View>
  );
}

function Point({ icon, text }: { icon: keyof typeof Ionicons.glyphMap; text: string }) {
  return (
    <View style={styles.point}>
      <View style={styles.pointIcon}>
        <Ionicons name={icon} size={18} color={colors.accent} />
      </View>
      <Text style={styles.pointText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.gutter,
    paddingVertical: spacing.xl,
  },
  mark: {
    width: 56,
    height: 56,
    borderRadius: radii.lg,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  header: {
    ...type.title,
    color: colors.text,
    marginBottom: spacing.cozy,
  },
  subtitle: {
    ...type.body,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
  },
  points: {
    gap: spacing.md,
    marginBottom: spacing.xl,
  },
  point: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.cozy,
  },
  pointIcon: {
    width: 32,
    height: 32,
    borderRadius: radii.sm,
    backgroundColor: colors.accentSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pointText: {
    ...type.bodySm,
    color: colors.text,
    flex: 1,
  },
  primary: {
    marginBottom: spacing.sm,
  },
});
