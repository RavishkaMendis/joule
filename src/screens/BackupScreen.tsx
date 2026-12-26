// ═══════════════════════════════════════════════════════════════════════
// BackupScreen — automatic backup, restore, export and import (PRD §12).
// The explanation of what a backup is lives behind the ⓘ; what stays visible
// is whether this phone is actually backed up, and what restoring replaces.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { colors, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import { commitImport, planDayIntakeImport, planWeightImport, type ImportPlan } from '../db/export';
import { exportCsvZipAndShare, exportJsonAndShare, pickCsvText } from '../lib/exportActions';
import {
  chooseBackupFolder,
  clearBackupFolder,
  getBackupSetupState,
  takeNoPasswordWarning,
  type BackupSetupState,
} from '../lib/backup/backupLocation';
import { backUpNow } from '../lib/backup/autoBackup';
import type { BackupSnapshot } from '../lib/backup/snapshot';
import {
  hasSafetyCopy,
  pickBackupFile,
  readSafetyCopy,
  restoreConfirmMessage,
  restoreWithSafetyCopy,
} from '../lib/backup/restoreActions';
import { onWeighInLogged } from '../lib/notifications/reminderActions';
import { formatTime12h } from '../lib/notifications/weighInReminder';
import { formatDate, toLocalISO } from '../lib/localDate';
import { recordError } from '../lib/errorLog';
import { problemMessage } from '../lib/userError';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';

/** The folder's own name from a long content:// address. */
function folderName(uri: string): string {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    // Shown as it is.
  }
  const parts = decoded.split(/[/:]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : decoded;
}

function when(ms: number): string {
  const d = new Date(ms);
  return `${formatDate(toLocalISO(d))}, ${formatTime12h(d.getHours(), d.getMinutes())}`;
}

const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;

export function BackupScreen() {
  const [busy, setBusy] = useState<string | null>(null);
  const [state, setState] = useState<BackupSetupState | null>(null);
  const [safetyCopy, setSafetyCopy] = useState(false);
  const singleFlight = useSingleFlight();

  const refresh = useCallback(async () => {
    try {
      setState(await getBackupSetupState(await getDatabase()));
      setSafetyCopy(hasSafetyCopy());
    } catch (e) {
      recordError('backup screen', e);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  /** One thing at a time; anything that fails says so in plain words. */
  const run = (key: string, failureTitle: string, work: () => Promise<void>) =>
    void singleFlight('backup', async () => {
      setBusy(key);
      try {
        await work();
      } catch (e) {
        recordError(key, e);
        Alert.alert(failureTitle, problemMessage(e, 'Please try again.'));
      } finally {
        await refresh();
        setBusy(null);
      }
    });

  /** The first time a file leaves Joule, say that anyone holding it can read it. */
  const warnOnce = async (then: () => void) => {
    if (!(await takeNoPasswordWarning(await getDatabase()))) return then();
    Alert.alert(
      'Keep this file private',
      'A backup file isn’t locked with a password. Anyone who has it can read your food, weight and coach chats.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', onPress: then },
      ]
    );
  };

  const needsFolder = state?.requiresFolderSelection === true;

  const chooseFolder = () =>
    void warnOnce(() =>
      run('choose-folder', 'Couldn’t set that folder', async () => {
        const db = await getDatabase();
        if ((await chooseBackupFolder(db)) === null) return;
        await backUpNow(db);
        showToast('Backed up');
      })
    );

  const backUp = () =>
    run('backup-now', 'Backup didn’t work', async () => {
      if (!(await backUpNow(await getDatabase()))) {
        Alert.alert('Choose a folder first', 'Then Joule can back up to it.');
        return;
      }
      showToast('Backed up');
    });

  const confirmRestore = (title: string, snapshot: BackupSnapshot) => {
    Alert.alert(title, restoreConfirmMessage(snapshot), [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Replace my data',
        onPress: () =>
          run('restore', 'Restore didn’t work', async () => {
            const { skippedRows } = await restoreWithSafetyCopy(await getDatabase(), snapshot);
            showToast(skippedRows > 0 ? `Restored. ${skippedRows} damaged rows were left out` : 'Restored');
          }),
      },
    ]);
  };

  const restoreFromFile = () =>
    run('pick', 'Couldn’t read that file', async () => {
      const snapshot = await pickBackupFile();
      if (snapshot) confirmRestore('Restore this backup?', snapshot);
    });

  const restorePrevious = () =>
    run('previous', 'Couldn’t read that copy', async () => {
      const snapshot = await readSafetyCopy();
      if (snapshot) confirmRestore('Go back to before your last restore?', snapshot);
    });

  const previewImport = (plan: ImportPlan) => {
    const skipped = plan.skippedExisting > 0 ? `Skips ${days(plan.skippedExisting)} Joule already has.` : '';
    const problems =
      plan.errors.length > 0
        ? `${plan.errors.length} ${plan.errors.length === 1 ? 'row' : 'rows'} can’t be used:\n${plan.errors.slice(0, 4).join('\n')}`
        : '';
    const notes = [skipped, problems].filter(Boolean).join('\n\n');
    if (plan.rows.length === 0) {
      Alert.alert('Nothing to add', notes || 'That file has nothing new in it.');
      return;
    }
    const add = `Add ${days(plan.rows.length)}`;
    Alert.alert(`${add}?`, notes || undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: add,
        onPress: () =>
          run('import', 'Import didn’t work', async () => {
            const db = await getDatabase();
            const result = await commitImport(db, plan);
            if (plan.table === 'weight_log') await onWeighInLogged(db);
            showToast(`Added ${days(result.rowsImported)}`);
          }),
      },
    ]);
  };

  const importCsv = (target: ImportPlan['table']) =>
    run(`import-${target}`, 'Couldn’t read that file', async () => {
      const text = await pickCsvText();
      if (text === null) return;
      const db = await getDatabase();
      previewImport(await (target === 'weight_log' ? planWeightImport(db, text) : planDayIntakeImport(db, text)));
    });

  const anyBusy = busy !== null;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader title="Backup & export" info="backups" style={styles.header} />

        <SectionHeader title="Automatic backup" />
        <Card>
          {state === null ? (
            <Text style={styles.quiet}>Checking…</Text>
          ) : (
            <View style={styles.status}>
              <Text style={[type.label, styles.line]}>
                {needsFolder
                  ? state.folderUri
                    ? `Once a day, to the folder “${folderName(state.folderUri)}”`
                    : 'Not set up. Nothing is backed up until you choose a folder.'
                  : 'Once a day, included in your iCloud or iPhone backup. If that’s off, share a backup file now and then.'}
              </Text>
              <Text style={styles.quiet}>{state.lastBackupAt ? `Last backup ${when(state.lastBackupAt)}` : 'Never backed up'}</Text>
              {state.lastBackupError ? (
                <Text style={[type.caption, styles.line]}>
                  {needsFolder
                    ? 'The last backup didn’t work. Choose the folder again.'
                    : 'The last backup didn’t work. Free up some space, then back up again.'}
                </Text>
              ) : null}
            </View>
          )}
          <View style={styles.buttons}>
            {needsFolder && !state?.folderUri ? (
              <Button label="Choose a folder" onPress={chooseFolder} disabled={anyBusy} fullWidth />
            ) : (
              <Button label="Back up now" onPress={backUp} loading={busy === 'backup-now'} disabled={anyBusy || !state} fullWidth />
            )}
            {needsFolder && state?.folderUri ? (
              <>
                <Button label="Change folder" variant="secondary" onPress={chooseFolder} disabled={anyBusy} fullWidth />
                <Button
                  label="Stop backing up"
                  variant="ghost"
                  disabled={anyBusy}
                  fullWidth
                  onPress={() =>
                    Alert.alert('Stop automatic backups?', 'Backup files already in the folder stay there.', [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Stop backing up',
                        onPress: () => run('stop', 'Couldn’t stop backups', async () => clearBackupFolder(await getDatabase())),
                      },
                    ])
                  }
                />
              </>
            ) : null}
          </View>
        </Card>

        <SectionHeader title="Restore" />
        <Card padded={false}>
          <ListRow
            title="Restore from a backup file"
            subtitle="Replaces what’s in Joule on this phone"
            onPress={restoreFromFile}
            disabled={anyBusy}
            divider={safetyCopy}
          />
          {safetyCopy ? (
            <ListRow
              title="Undo the last restore"
              subtitle="Brings back what you had before it"
              onPress={restorePrevious}
              disabled={anyBusy}
            />
          ) : null}
        </Card>

        <SectionHeader title="Export" />
        <Card padded={false}>
          <ListRow
            title="Share a backup file"
            subtitle="Everything except progress photos"
            onPress={() => void warnOnce(() => run('share', 'Couldn’t share the file', async () => exportJsonAndShare(await getDatabase())))}
            disabled={anyBusy}
            divider
          />
          <ListRow
            title="Export spreadsheets"
            subtitle="One zip of CSV files"
            onPress={() => run('csv', 'Couldn’t export', async () => exportCsvZipAndShare(await getDatabase()))}
            disabled={anyBusy}
          />
        </Card>

        <SectionHeader title="Import" />
        <Card padded={false}>
          <ListRow
            title="Weight history (CSV)"
            subtitle="Columns: date, weight_kg"
            onPress={() => importCsv('weight_log')}
            disabled={anyBusy}
            divider
          />
          <ListRow
            title="Daily totals (CSV)"
            subtitle="Columns: date, kcal, protein_g, carbs_g, fat_g"
            onPress={() => importCsv('day_intake')}
            disabled={anyBusy}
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
  status: { gap: spacing.xs },
  line: { color: colors.text },
  quiet: { ...type.caption, color: colors.textSecondary },
  buttons: { marginTop: spacing.md, gap: spacing.sm },
});
