// Shown when Joule can't open its own database. Before this the app sat on
// "Loading…" forever and the only way out was uninstalling, which deletes
// everything. So: try again, get a copy of the data out, and say what happened.

import { useEffect, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, type } from '../lib/theme';
import { copyRawDatabase } from '../lib/db';
import { DatabaseTooNewError } from '../db/migrations';
import { buildDiagnostics } from '../lib/diagnostics';
import { scrubMessage } from '../lib/errorLog';
import { Button, Card } from './ui';

export function StartupError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const insets = useSafeAreaInsets();
  const [details, setDetails] = useState('');
  // No toast host behind this screen's failure, so problems are said inline.
  const [problem, setProblem] = useState<string | null>(null);
  const tooNew = error instanceof DatabaseTooNewError;

  useEffect(() => {
    void buildDiagnostics(null, scrubMessage(error)).then(setDetails, () => setDetails(scrubMessage(error)));
  }, [error]);

  const attempt = (message: string, work: () => Promise<unknown>) => () => {
    setProblem(null);
    work().catch(() => setProblem(message));
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          {tooNew ? 'Update Joule' : 'Joule couldn’t open your data'}
        </Text>
        <Text style={styles.body}>
          {tooNew
            ? 'Your data was saved by a newer version of Joule. Update the app and it will open. Nothing has been changed.'
            : 'Your data is still on this phone. Try again, or restart your phone. Don’t uninstall Joule: that deletes your data.'}
        </Text>
        <Button label="Try again" onPress={onRetry} fullWidth />
        <Button
          label="Save a copy of my data"
          variant="secondary"
          fullWidth
          onPress={attempt('Couldn’t copy your data. Free up some space and try again.', async () => {
            const copy = await copyRawDatabase();
            await Sharing.shareAsync(copy.uri, { mimeType: copy.mimeType, dialogTitle: copy.name });
          })}
        />
        {problem ? <Text style={styles.body}>{problem}</Text> : null}
        <Card style={styles.details}>
          <Text style={styles.small} selectable>
            {details}
          </Text>
        </Card>
        <Button
          label="Send these details"
          variant="ghost"
          fullWidth
          onPress={attempt('Couldn’t open sharing. Take a screenshot instead.', () => Share.share({ message: details }))}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: spacing.gutter, paddingVertical: spacing.xl, gap: spacing.cozy },
  title: { ...type.h1, color: colors.text },
  body: { ...type.body, color: colors.textSecondary },
  details: { marginTop: spacing.md },
  small: { ...type.caption, color: colors.textSecondary },
});
