// ═══════════════════════════════════════════════════════════════════════
// TdeeExplainerScreen — R4 (docs/competitive-analysis.md §2.5/§4): a
// standing reference for "why does my number differ from a TDEE
// calculator / from my watch", separate from WeeklyCheckInScreen's
// in-the-moment `explainTargetChange` (PRD §9.3). That screen answers
// "why did this week's number move"; this one answers the recurring
// background question calmly, outside the pressure of a check-in
// decision — the presentation gap this repo's own competitive analysis
// flagged against MacroFactor's standing help-center articles.
//
// Pure copy, reusing language already committed to in
// PRD-macro-tracker.md §4.3/§4.5/Appendix — no new claims invented here.
// Static and read-only: no data fetching, no navigation side effects
// beyond the back button.
// ═══════════════════════════════════════════════════════════════════════

import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, numeric, spacing, type } from '../lib/theme';
import { surfaceCard } from '../lib/cardStyle';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.card}>{children}</View>
    </View>
  );
}

function Body({ children }: { children: React.ReactNode }) {
  return <Text style={styles.body}>{children}</Text>;
}

export function TdeeExplainerScreen() {
  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.header}>How your TDEE number works</Text>
        <Text style={styles.intro}>
          The number on Today and Trends is a measurement of you specifically, built from what you&apos;ve actually
          logged — not a formula, and not your watch. Here&apos;s why it works that way, and why it looks the way it
          does at each stage.
        </Text>

        <Section title="Why it stops trusting the formula">
          <Body>
            For your first 9 days, there&apos;s no history yet, so the number you see is seeded from the standard
            Mifflin-St Jeor formula (height, weight, age, activity level) — clearly labelled &quot;Estimated —
            collecting data,&quot; with a wide band. That formula is a population average; it was never going to be
            exactly you.
          </Body>
          <Body>
            From day 10 it starts blending in what your own logged intake and weigh-ins actually show, trusting the
            measured number more each day. By day 21 the formula is dropped entirely — from then on, the number
            comes only from your own data.
          </Body>
        </Section>

        <Section title="Why it ignores your watch or strap entirely">
          <Body>
            Wearable expenditure estimates (Zepp, Apple Watch, Garmin, a heart-rate strap) are shown on the Trends
            chart as a dashed reference line — never as part of the measured number, and never averaged into it.
          </Body>
          <Body>
            That&apos;s a deliberate wall, not an oversight: under the hood, most wearables arrive at their
            calorie figure the same way this app&apos;s own cold-start seed does — a Mifflin-St Jeor-style formula,
            adjusted by an accelerometer guess about your movement. It isn&apos;t a second, independent measurement
            of your metabolism; it&apos;s a variation on the same formula this app already stops trusting after day
            21. Blending it back in would just be re-diluting a measured number with a formula-based one.
          </Body>
        </Section>

        <Section title="Why the range never shrinks to a single number">
          <Body>
            The number is always shown as a range, and that range keeps some width even with months of consistent
            logging. That&apos;s not a limitation of this app in particular — over 21 days of typical day-to-day
            weight noise, the math works out to roughly ±190 kcal of genuine uncertainty, and no amount of
            engineering effort closes that gap faster than more days of data do.
          </Body>
          <Body>
            Tested against synthetic data with a known true answer: the estimate lands within ±100 kcal about 40% of
            the time at day 21, rising to 78% by day 45 and 89% by day 60. What actually matters — and what this
            app is built and tested to get right — is that the estimate itself is unbiased (not skewed high or low)
            and that the displayed range is honest: the true number falls inside the stated band about as often as
            the band claims. A confident-looking ±50 kcal band that&apos;s wrong more often than it admits would be
            worse than a wider, honest one.
          </Body>
        </Section>

        <Section title="If your logged intake doesn't match how you feel">
          <Body>
            This corrects itself automatically. If you consistently log 2,000 kcal but your weight trend implies
            you&apos;re really eating 2,400, the engine simply concludes your true TDEE is 400 lower — and your
            targets adjust to that reality either way. It doesn&apos;t mean anything is wrong with your metabolism;
            it usually just means some intake isn&apos;t being logged.
          </Body>
        </Section>

        <Section title="Sudden jumps after a new diet phase">
          <Body>
            In the first week or two after a big change in intake, weight can swing several kilos from water and
            glycogen alone, which can briefly make the engine suggest an absurd number. It detects this pattern and
            damps its response rather than reacting to it — give it a little longer before trusting a number that
            looks that different.
          </Body>
        </Section>

        <Text style={styles.footer}>
          None of this is applied to your targets outside the weekly check-in — this screen is background reading,
          not a control.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xl,
  },
  header: {
    ...type.h1,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  intro: {
    ...type.body,
    color: colors.textSecondary,
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionTitle: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginBottom: spacing.sm,
  },
  card: {
    ...surfaceCard,
    gap: spacing.sm,
  },
  body: {
    ...type.body,
    ...numeric,
    color: colors.textSecondary,
    lineHeight: 21,
  },
  footer: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.sm,
    lineHeight: 18,
  },
});
