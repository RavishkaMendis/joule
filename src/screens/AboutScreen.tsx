// About: version, "Report a problem" (the person reads the text before it goes
// anywhere) and credit for the data and software Joule is built on.

import { useState } from 'react';
import { Linking, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { Button, Card, ListRow, ScreenHeader, SectionHeader } from '../components/ui';
import { buildDiagnostics, getAppInfo } from '../lib/diagnostics';
import { runAction } from '../lib/runAction';

const open = (url: string) => void runAction('open that page', () => Linking.openURL(url));

export function AboutScreen() {
  const info = getAppInfo();
  const [report, setReport] = useState<string | null>(null);

  const prepare = () =>
    void runAction('put the report together', async () => setReport(await buildDiagnostics(await getDatabase())));

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <ScreenHeader title="About" style={styles.header} />

        <Card>
          <Text style={styles.name}>Joule</Text>
          <Text style={styles.quiet}>
            Version {info.version} (build {info.build})
          </Text>
          <Text style={styles.quiet} selectable>
            Update {info.updateId}
          </Text>
        </Card>

        <SectionHeader title="Something not working?" />
        <Card>
          {report === null ? (
            <Button label="Report a problem" onPress={prepare} fullWidth />
          ) : (
            <View style={styles.stack}>
              <Text style={styles.quiet}>
                This is everything the report contains. It has no food, weight or chat in it. Add what happened when you send
                it.
              </Text>
              <Text style={styles.report} selectable>
                {report}
              </Text>
              <Button label="Send report" onPress={() => void runAction('share the report', () => Share.share({ message: report }))} fullWidth />
            </View>
          )}
        </Card>

        <SectionHeader title="Food data" />
        <Card padded={false}>
          <ListRow
            title="Open Food Facts"
            subtitle="Barcode and product search. © Open Food Facts contributors"
            onPress={() => open('https://world.openfoodfacts.org')}
            divider
          />
          <ListRow
            title="Open Database Licence (ODbL)"
            subtitle="The licence for Open Food Facts data"
            onPress={() => open('https://opendatacommons.org/licenses/odbl/1-0/')}
            divider
          />
          <ListRow
            title="Australian food database"
            subtitle="Australian Food Composition Database, Release 3. © Food Standards Australia New Zealand"
            onPress={() => open('https://www.foodstandards.gov.au/science-data/food-nutrient-databases/afcd')}
          />
        </Card>

        <SectionHeader title="Built with" />
        <Card>
          <Text style={styles.quiet}>Geist typeface (SIL Open Font Licence).</Text>
          <Text style={styles.quiet}>React Native, Expo, React Navigation and Ionicons (MIT licence).</Text>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.xxl },
  header: { paddingHorizontal: 0 },
  name: { ...type.h2, color: colors.text, marginBottom: spacing.xs },
  quiet: { ...type.bodySm, color: colors.textSecondary },
  stack: { gap: spacing.cozy },
  report: { ...type.caption, color: colors.text },
});
