// ═══════════════════════════════════════════════════════════════════════
// BackupScreen — PRD §12 export/import UI + automatic backup controls.
//
// Reached from Settings → Backup & export. The explanatory copy that used to
// crowd the Settings list lives here, next to the controls it explains.
//
// "The point of this app is escaping a subscription. Don't build a new
// prison." — no export requires a subscription tier, no network call, no
// paywall.
//
// The Backup card is deliberately honest rather than reassuring: is a folder
// chosen, when did a snapshot last succeed (or fail), and what restoring
// does. No red anywhere (PRD §10) — "never backed up" and a backup error
// render in the same neutral tone as everything else.
//
// What a backup carries: every table the app owns, including the AI coach's
// conversation and memory and the workout logger's exercise slots. What it
// does NOT carry: progress-photo image files (size) and their rows — a photo
// referenced by a restored coach message simply shows as "gone".
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { File } from 'expo-file-system';
import { colors, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import { exportJsonAndShare, exportAllCsvAndShare, importCsvText, type ImportTarget } from '../lib/exportActions';
import {
  getBackupSetupState,
  chooseBackupFolder,
  clearBackupFolder,
  getBackupDirectory,
  recordBackupSuccess,
  recordBackupFailure,
  type BackupSetupState,
} from '../lib/backup/backupLocation';
import { writeSnapshotAndPrune } from '../lib/backup/autoBackup';
import { parseSnapshot } from '../lib/backup/snapshot';
import { restoreFromSnapshot } from '../lib/backup/restore';

function formatFolderUri(uri: string): string {
  // content:// URIs are long and opaque; show a short, recognisable tail.
  const decoded = decodeURIComponent(uri);
  const parts = decoded.split(/[/:]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : decoded;
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleString();
}

export function BackupScreen() {
  const [busy, setBusy] = useState<string | null>(null);
  const [backupState, setBackupState] = useState<BackupSetupState | null>(null);

  const refreshBackupState = useCallback(() => {
    void (async () => {
      const db = await getDatabase();
      setBackupState(await getBackupSetupState(db));
    })();
  }, []);
  useFocusEffect(refreshBackupState);

  const handleExportJson = async () => {
    setBusy('json');
    try {
      const db = await getDatabase();
      await exportJsonAndShare(db);
    } catch (e) {
      Alert.alert('Export failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleExportCsv = async () => {
    setBusy('csv');
    try {
      const db = await getDatabase();
      await exportAllCsvAndShare(db);
    } catch (e) {
      Alert.alert('Export failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleImport = async (target: ImportTarget) => {
    setBusy(`import-${target}`);
    try {
      const result = await File.pickFileAsync({ mimeTypes: ['text/csv', 'text/comma-separated-values', 'text/plain'] });
      if (result.canceled) return;

      const text = await result.result.text();
      const db = await getDatabase();
      const importResult = await importCsvText(db, target, text);

      if (importResult.errors.length > 0) {
        Alert.alert(
          'Imported with warnings',
          `${importResult.rowsImported} rows imported. ${importResult.errors.length} row(s) had issues:\n${importResult.errors.slice(0, 5).join('\n')}`
        );
      } else {
        Alert.alert('Import complete', `${importResult.rowsImported} rows imported into ${target}.`);
      }
    } catch (e) {
      Alert.alert('Import failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleChooseFolder = async () => {
    setBusy('choose-folder');
    try {
      const db = await getDatabase();
      const uri = await chooseBackupFolder(db);
      if (uri !== null) {
        setBackupState(await getBackupSetupState(db));
      }
    } catch (e) {
      Alert.alert('Could not set backup folder', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleForgetFolder = () => {
    Alert.alert(
      'Stop backing up to this folder?',
      'Automatic backups will stop until you choose a folder again. Existing backup files already written there are not deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Stop backing up',
          onPress: () =>
            void (async () => {
              const db = await getDatabase();
              await clearBackupFolder(db);
              setBackupState(await getBackupSetupState(db));
            })(),
        },
      ]
    );
  };

  const handleBackupNow = async () => {
    setBusy('backup-now');
    try {
      const db = await getDatabase();
      const dir = await getBackupDirectory(db);
      if (!dir) {
        Alert.alert('No backup folder chosen yet', 'Choose a folder first, then backups can run automatically and on demand.');
        return;
      }
      await writeSnapshotAndPrune(db, dir);
      await recordBackupSuccess(db, Date.now());
      setBackupState(await getBackupSetupState(db));
      Alert.alert(
        'Backup complete',
        backupState?.requiresFolderSelection
          ? 'A new snapshot was written to your chosen folder.'
          : 'A new snapshot was written and is included in your iCloud/device backup.'
      );
    } catch (e) {
      const db = await getDatabase();
      await recordBackupFailure(db, e instanceof Error ? e.message : String(e));
      setBackupState(await getBackupSetupState(db));
      Alert.alert('Backup failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreFromFile = async () => {
    setBusy('restore');
    try {
      const result = await File.pickFileAsync({ mimeTypes: ['application/json'] });
      if (result.canceled) return;

      const text = await result.result.text();
      const snapshot = parseSnapshot(text);
      const foodCount = snapshot.food_entry.length;
      const weightCount = snapshot.weight_log.length;

      Alert.alert(
        'Restore this backup?',
        `This file has ${weightCount} weight ${weightCount === 1 ? 'reading' : 'readings'} and ${foodCount} food ${foodCount === 1 ? 'entry' : 'entries'}, exported ${new Date(snapshot.exported_at).toLocaleString()}.\n\nRestoring replaces everything currently on this device — food log, weights, saved foods, pots, workouts, coach chat and targets — with the contents of this file. Progress photos are not part of a backup. This cannot be undone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Replace everything',
            onPress: () =>
              void (async () => {
                setBusy('restore');
                try {
                  const db = await getDatabase();
                  await restoreFromSnapshot(db, snapshot);
                  Alert.alert('Restore complete', 'Your data has been replaced with the backup’s contents.');
                } catch (e) {
                  Alert.alert('Restore failed', e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(null);
                }
              })(),
          },
        ]
      );
    } catch (e) {
      Alert.alert('Could not read that file', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const anyBusy = busy !== null;
  const needsFolder = backupState?.requiresFolderSelection === true;

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader title="Backup & export" style={styles.header} />

        <SectionHeader title="Automatic backup" />
        <Card>
          <Text style={[type.bodySm, styles.explain]}>
            {needsFolder
              ? "An uninstall or a new phone wipes this app's storage completely. Choosing a folder writes a snapshot there automatically (once a day, at most) so your log, weights and targets survive that."
              : "Backups are automatic: a snapshot is written to this app's own storage (once a day, at most), which iOS includes in your iCloud or device backup. If that backup is off for this device, use “Share a backup file” below to keep a copy yourself."}
          </Text>
          <View style={styles.statusBlock}>
            <Text style={[type.label, styles.statusLine]}>
              {needsFolder
                ? backupState?.folderUri
                  ? `Folder: ${formatFolderUri(backupState.folderUri)}`
                  : 'No folder chosen yet. Nothing is backed up automatically.'
                : 'Stored in this app, included in iCloud/device backup'}
            </Text>
            <Text style={[type.caption, styles.statusSub]}>
              {backupState?.lastBackupAt ? `Last backup ${formatTimestamp(backupState.lastBackupAt)}` : 'Never backed up'}
            </Text>
            {backupState?.lastBackupError ? (
              <Text style={[type.caption, styles.statusSub]}>Last attempt failed: {backupState.lastBackupError}</Text>
            ) : null}
          </View>
          <View style={styles.buttons}>
            <Button
              label={busy === 'backup-now' ? 'Backing up…' : 'Back up now'}
              onPress={() => void handleBackupNow()}
              loading={busy === 'backup-now'}
              disabled={anyBusy}
              fullWidth
            />
            {needsFolder ? (
              <Button
                label={busy === 'choose-folder' ? 'Opening picker…' : backupState?.folderUri ? 'Change backup folder' : 'Choose backup folder'}
                variant="secondary"
                onPress={() => void handleChooseFolder()}
                disabled={anyBusy}
                fullWidth
              />
            ) : null}
            {needsFolder && backupState?.folderUri ? (
              <Button label="Stop backing up to this folder" variant="ghost" onPress={handleForgetFolder} disabled={anyBusy} fullWidth />
            ) : null}
          </View>
        </Card>

        <SectionHeader title="Restore" />
        <Card padded={false}>
          <ListRow
            title="Restore from a backup file"
            subtitle="Replaces everything on this device. Progress photos are not included in backups."
            onPress={() => void handleRestoreFromFile()}
            disabled={anyBusy}
          />
        </Card>

        <SectionHeader title="Export" />
        <Card padded={false}>
          <ListRow
            title="Share a backup file"
            subtitle="Everything, as one file. No subscription, no lock-in."
            onPress={() => void handleExportJson()}
            disabled={anyBusy}
            divider
          />
          <ListRow
            title="Export all tables as CSV"
            subtitle="One spreadsheet-friendly file per table"
            onPress={() => void handleExportCsv()}
            disabled={anyBusy}
          />
        </Card>

        <SectionHeader title="Import" />
        <Card padded={false}>
          <ListRow
            title="Weight history (CSV)"
            subtitle="Columns: date, weight_kg"
            onPress={() => void handleImport('weight_log')}
            disabled={anyBusy}
            divider
          />
          <ListRow
            title="Daily intake (CSV)"
            subtitle="Columns: date, kcal, protein_g, carbs_g, fat_g"
            onPress={() => void handleImport('day_intake')}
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
  explain: { color: colors.textSecondary },
  statusBlock: { marginTop: spacing.md, gap: 2 },
  statusLine: { color: colors.text },
  statusSub: { color: colors.textSecondary },
  buttons: { marginTop: spacing.md, gap: spacing.sm },
});
