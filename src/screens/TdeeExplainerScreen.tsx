// ═══════════════════════════════════════════════════════════════════════
// TdeeExplainerScreen — "How your daily burn works". Standing background
// reading for "why is my number different from a calculator or my watch",
// apart from the weekly check-in's "why did it move this week". Static:
// no data, no writes.
// ═══════════════════════════════════════════════════════════════════════

import { ScrollView, StyleSheet, Text } from 'react-native';
import { colors, spacing, type } from '../lib/theme';
import { Card, ScreenHeader } from '../components/ui';

const SECTIONS: { title: string; body: string }[] = [
  {
    title: 'It starts as a first estimate',
    body: 'At first Joule only knows your height, weight, age and activity. After about three weeks it goes by your own food log and weigh-ins instead.',
  },
  {
    title: 'Then it measures you',
    body: 'If your weight holds steady, you burn about what you eat. If it drops, you burn more than that. If food goes unlogged, the number comes out lower and your target follows.',
  },
  {
    title: 'Why it is a range',
    body: 'Weight moves day to day with water and salt. The range narrows as you log and weigh in, but never closes completely.',
  },
  {
    title: 'Your watch',
    body: 'Watch figures are estimates from movement. Joule shows them for comparison and never uses them for your targets.',
  },
  {
    title: 'After a big change in eating',
    body: 'In the first couple of weeks water can swing your weight a lot. Give the number a little time before trusting a big jump.',
  },
];

export function TdeeExplainerScreen() {
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <ScreenHeader title="How your daily burn works" style={styles.header} />
      {SECTIONS.map((section) => (
        <Card key={section.title} style={styles.section}>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {section.title}
          </Text>
          <Text style={styles.body}>{section.body}</Text>
        </Card>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.xxl,
  },
  header: {
    paddingHorizontal: 0,
    marginBottom: spacing.sm,
  },
  section: {
    marginBottom: spacing.md,
  },
  sectionTitle: {
    ...type.h3,
    color: colors.text,
    marginBottom: spacing.cozy,
  },
  body: {
    ...type.body,
    color: colors.textSecondary,
  },
});
