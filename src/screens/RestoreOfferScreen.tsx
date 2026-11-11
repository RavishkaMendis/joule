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
import { File } from 'expo-file-system';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card } from '../components/ui';
import { parseSnapshot } from '../lib/backup/snapshot';
import { restoreFromSnapshot } from '../lib/backup/restore';

type Nav = NativeStackNavigationProp<RootStackParamList, 'RestoreOffer'>;

export function RestoreOfferScreen() {
  const navigation = useNavigation<Nav>();
  const [busy, setBusy] = useState(false);

  const startFresh = () => {
    navigation.reset({ index: 0, routes: [{ name: 'Onboarding' }] });
  };

  const handleRestore = async () => {
    setBusy(true);
    try {
      const result = await File.pickFileAsync({ mimeTypes: ['application/json'] });
      if (result.canceled) return;

      const text = await result.result.text();
      const snapshot = parseSnapshot(text);

      const dateRange =
        snapshot.weight_log.length > 0
          ? `weight readings from ${snapshot.weight_log[0].date} to ${snapshot.weight_log[snapshot.weight_log.length - 1].date}`
          : 'no weight readings';
      const foodCount = snapshot.food_entry.length;

      Alert.alert(
        'Restore this backup?',
        `This file contains ${dateRange} and ${foodCount} food ${foodCount === 1 ? 'entry' : 'entries'}, exported ${new Date(snapshot.exported_at).toLocaleString()}.\n\nThis replaces everything on this device with the backup's contents. There is nothing to undo afterwards.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Restore',
            onPress: () => void doRestore(snapshot),
          },
        ]
      );
    } catch (e) {
      Alert.alert('Could not read that file', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doRestore = async (snapshot: Parameters<typeof restoreFromSnapshot>[1]) => {
    setBusy(true);
    try {
      const db = await getDatabase();
      await restoreFromSnapshot(db, snapshot);
      // A profile now exists (restored), so Tabs renders normally —
      // there is nothing left for Onboarding to do.
      navigation.reset({ index: 0, routes: [{ name: 'Tabs' }] });
    } catch (e) {
      Alert.alert('Restore failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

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
          Joule works out how much energy you actually burn from what you eat and how your weight moves, then sets
          your targets from that.
        </Text>

        <Card style={styles.points}>
          <Point icon="create-outline" text="Eight quick questions, about a minute." />
          <Point icon="restaurant-outline" text="Log food in a few taps: scan, snap or search." />
          <Point icon="stats-chart-outline" text="Your number sharpens as you log. Missed days never count against you." />
        </Card>

        <Button label="Get started" onPress={startFresh} disabled={busy} fullWidth style={styles.primary} />
        <Button
          label={busy ? 'Working…' : 'I have a backup file'}
          variant="ghost"
          onPress={() => void handleRestore()}
          disabled={busy}
          fullWidth
          accessibilityHint="Restores your food log, weights and targets from a Joule backup"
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
