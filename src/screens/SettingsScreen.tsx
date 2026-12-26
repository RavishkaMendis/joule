// ═══════════════════════════════════════════════════════════════════════
// SettingsScreen — a short, scannable index. Every row is one line (label,
// optional value, chevron) and opens its own screen; the long explanations
// that used to sit under each heading live on the destination screens now.
//
//   You       Your details · Daily targets
//   Logging   Saved foods & meals · Supplements · Containers
//   Data      Backup & export · Check my entries · Watch data (Zepp)
//   App       Weigh-in reminder (inline switch) · How daily burn works ·
//             Privacy & safety · About
//
// The weigh-in reminder is the only row that is not a navigation row: a
// switch (plus a time stepper row when it is on) reads better inline than
// behind another screen. The notification-permission prompt still fires only
// from the user turning that switch on (CLAUDE.md: "ask permission only when
// the user turns it on"), and the switch reflects the REAL effective state —
// if permission was revoked in system settings it shows off, not a stored
// preference. State is re-read on every focus so returning from the system
// notification page is never stale.
//
// No red anywhere (PRD §10).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import {
  getReminderState,
  enableReminder,
  disableReminder,
  updateReminderTime,
  type ReminderState,
} from '../lib/notifications/reminderActions';
import { shiftTime, formatTime12h } from '../lib/notifications/weighInReminder';
import { describeBackupHealth, getBackupHealth } from '../lib/backup/backupLocation';
import { recordError } from '../lib/errorLog';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';

type Nav = NativeStackNavigationProp<RootStackParamList, 'Settings'>;
type IconName = keyof typeof Ionicons.glyphMap;

/** A leading icon in a tinted tile, so a row is findable by shape as well as by label. */
function RowIcon({ name }: { name: IconName }) {
  return (
    <View style={styles.iconTile}>
      <Ionicons name={name} size={18} color={colors.accent} />
    </View>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View>
      <SectionHeader title={title} />
      <Card padded={false}>{children}</Card>
    </View>
  );
}

export function SettingsScreen() {
  const navigation = useNavigation<Nav>();
  const [busy, setBusy] = useState(false);
  const [reminderState, setReminderState] = useState<ReminderState | null>(null);

  const [backupLine, setBackupLine] = useState<string | undefined>(undefined);
  const singleFlight = useSingleFlight();

  const refresh = useCallback(() => {
    void (async () => {
      try {
        const db = await getDatabase();
        setReminderState(await getReminderState(db));
        setBackupLine(describeBackupHealth(await getBackupHealth(db)));
      } catch (e) {
        recordError('settings', e);
      }
    })();
  }, []);
  useFocusEffect(refresh);

  const changeReminder = (work: () => Promise<void>) =>
    void singleFlight('reminder', async () => {
      setBusy(true);
      await runAction('change the reminder', work);
      refresh();
      setBusy(false);
    });

  const handleToggleReminder = (next: boolean) => {
    if (!reminderState) return;
    changeReminder(async () => {
      const db = await getDatabase();
      if (!next) return disableReminder(db);
      const result = await enableReminder(db, reminderState.hour, reminderState.minute);
      if (result.permission !== 'granted') {
        Alert.alert(
          'Notifications are off',
          'To get the morning reminder, turn on notifications for Joule in your phone’s settings.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open settings', onPress: () => void Linking.openSettings() },
          ]
        );
      }
    });
  };

  const handleShiftReminderTime = (deltaMinutes: number) => {
    if (!reminderState) return;
    changeReminder(async () => {
      const { hour, minute } = shiftTime(reminderState.hour, reminderState.minute, deltaMinutes);
      await updateReminderTime(await getDatabase(), hour, minute);
    });
  };

  const reminderEffectivelyOn = reminderState?.enabled === true && reminderState.permission === 'granted';
  const reminderNeedsPermission = reminderState?.enabled === true && reminderState.permission !== 'granted';

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader title="Settings" style={styles.header} />

        <Group title="You">
          <ListRow
            left={<RowIcon name="person-outline" />}
            title="Your details"
            subtitle="Height, goal, activity"
            onPress={() => navigation.navigate('Profile')}
            divider
          />
          <ListRow
            left={<RowIcon name="flag-outline" />}
            title="Daily targets"
            subtitle="Set your own calories and macros"
            onPress={() => navigation.navigate('Targets')}
          />
        </Group>

        <Group title="Logging">
          <ListRow
            left={<RowIcon name="bookmark-outline" />}
            title="Saved foods & meals"
            onPress={() => navigation.navigate('Foods')}
            divider
          />
          <ListRow
            left={<RowIcon name="medkit-outline" />}
            title="Supplements"
            subtitle="Tracked apart from your calories"
            onPress={() => navigation.navigate('Supplements')}
            divider
          />
          <ListRow
            left={<RowIcon name="restaurant-outline" />}
            title="Containers"
            subtitle="Empty weights, subtracted for you"
            onPress={() => navigation.navigate('Vessels')}
          />
        </Group>

        <Group title="Data">
          <ListRow
            left={<RowIcon name="cloud-upload-outline" />}
            title="Backup & export"
            subtitle={backupLine}
            onPress={() => navigation.navigate('Backup')}
            divider
          />
          <ListRow
            left={<RowIcon name="pulse-outline" />}
            title="Check my entries"
            subtitle="Find numbers that don’t add up"
            onPress={() => navigation.navigate('DataHealth')}
            divider
          />
          <ListRow
            left={<RowIcon name="watch-outline" />}
            title="Watch data (Zepp)"
            subtitle="For comparison only"
            onPress={() => navigation.navigate('ZeppImport')}
          />
        </Group>

        <Group title="App">
          <ListRow
            left={<RowIcon name="notifications-outline" />}
            title="Weigh-in reminder"
            subtitle={
              reminderNeedsPermission
                ? 'Notifications are off for Joule in your phone’s settings'
                : reminderEffectivelyOn && reminderState
                  ? `Every morning at ${formatTime12h(reminderState.hour, reminderState.minute)}`
                  : 'A morning reminder, unless you’ve already weighed in'
            }
            right={
              <Switch
                value={reminderEffectivelyOn}
                onValueChange={handleToggleReminder}
                disabled={busy || !reminderState}
                trackColor={{ false: colors.borderStrong, true: colors.accent }}
                thumbColor={colors.text}
                accessibilityLabel="Morning weigh-in reminder"
              />
            }
            divider={reminderState?.enabled !== true}
          />
          {reminderState?.enabled ? (
            <View style={styles.timeRow}>
              <Button
                label="−15 min"
                variant="secondary"
                size="sm"
                onPress={() => handleShiftReminderTime(-15)}
                disabled={busy}
                accessibilityHint="Makes the reminder 15 minutes earlier"
              />
              <Text style={[type.figureSm, styles.timeValue]}>{formatTime12h(reminderState.hour, reminderState.minute)}</Text>
              <Button
                label="+15 min"
                variant="secondary"
                size="sm"
                onPress={() => handleShiftReminderTime(15)}
                disabled={busy}
                accessibilityHint="Makes the reminder 15 minutes later"
              />
            </View>
          ) : null}
          {reminderNeedsPermission ? (
            <View style={styles.permissionRow}>
              <Button label="Open notification settings" variant="ghost" size="sm" onPress={() => void Linking.openSettings()} />
            </View>
          ) : null}
          <ListRow
            left={<RowIcon name="help-circle-outline" />}
            title="How daily burn works"
            subtitle="Why the number is a range"
            onPress={() => navigation.navigate('TdeeExplainer')}
            divider
          />
          <ListRow
            left={<RowIcon name="lock-closed-outline" />}
            title="Privacy & safety"
            subtitle="Your data, AI, delete everything"
            onPress={() => navigation.navigate('Privacy')}
            divider
          />
          <ListRow
            left={<RowIcon name="information-circle-outline" />}
            title="About"
            subtitle="Version, report a problem, credits"
            onPress={() => navigation.navigate('About')}
          />
        </Group>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  // ScreenHeader brings its own gutter; the list below uses the screen's,
  // so pull the header back to the same edge.
  header: { paddingHorizontal: 0 },
  iconTile: {
    width: 32,
    height: 32,
    borderRadius: radii.sm,
    backgroundColor: colors.accentSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.cozy,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  timeValue: { color: colors.text, textAlign: 'center' },
  permissionRow: {
    alignItems: 'flex-start',
    paddingHorizontal: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
});
