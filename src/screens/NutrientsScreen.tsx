// ═══════════════════════════════════════════════════════════════════════
// NutrientsScreen — one day's micronutrients, Cronometer-style, but honest
// about what Joule can actually know.
//
// Joule's micronutrient sources are Open Food Facts panels (patchy beyond the
// label minimum) and AI photo estimates (rough). So this screen never shows a
// partial total as the day's intake:
//
//   - every row says how many of the day's entries contributed ("5 of 8
//     entries"), and a total built from fewer than all of them is prefixed
//     "≥" — it is a floor, not the day;
//   - a nutrient nothing supplied shows a dash, never 0;
//   - values that are AI estimates are counted out loud ("2 estimated") so a
//     number partly built from a photo guess never reads like a printed label.
//
// Kinds (src/lib/nutrients.ts): a `target` shows progress toward the
// reference; a `limit` (sodium) shows against a CEILING and is never framed
// as something to reach; `info` nutrients (sugars, saturated fat — no NRV
// exists) show the amount only. Nothing here is red: over a ceiling reads in
// the same neutral tone as under it (CLAUDE.md: no guilt).
//
// Reached by route name 'Nutrients' with an optional `date`. Entry points
// are other screens' business.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../lib/navigation';
import { colors, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { resolveCaptureDate } from '../lib/dateNav';
import * as foodRepo from '../db/repositories/foodRepo';
import * as nutrientRepo from '../db/repositories/nutrientRepo';
import * as profileRepo from '../db/repositories/profileRepo';
import type { NutrientGroup } from '../lib/nutrients';
import {
  buildDayNutrients,
  formatCoverage,
  formatNutrientAmount,
  nutrientSexFromProfile,
  type DayNutrientLine,
  type NutrientSex,
} from '../lib/nutrientReport';
import { DateHeader } from '../components/DateHeader';
import { Card, ScreenHeader, SectionHeader } from '../components/ui';

type Route = RouteProp<RootStackParamList, 'Nutrients'>;

const GROUPS: { id: NutrientGroup; title: string }[] = [
  { id: 'carbs_fats', title: 'Carbs & fats' },
  { id: 'minerals', title: 'Minerals' },
  { id: 'vitamins', title: 'Vitamins' },
];

type Loaded = {
  entries: { id: string; grams: number }[];
  rows: nutrientRepo.FoodNutrientRow[];
  sex: NutrientSex | null;
};

export function NutrientsScreen() {
  const route = useRoute<Route>();
  const insets = useSafeAreaInsets();
  const [date, setDate] = useState(() => resolveCaptureDate(route.params?.date));
  const [data, setData] = useState<Loaded | null>(null);

  const load = useCallback(async () => {
    const db = await getDatabase();
    const [entries, rows, profile] = await Promise.all([
      foodRepo.getEntriesForDate(db, date),
      nutrientRepo.getRowsForDate(db, date),
      profileRepo.getProfile(db),
    ]);
    setData({
      entries: entries.map((e) => ({ id: e.id, grams: e.grams })),
      rows,
      sex: nutrientSexFromProfile(profile?.sex),
    });
  }, [date]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const lines = useMemo(() => (data ? buildDayNutrients(data.entries, data.rows, data.sex) : []), [data]);
  const entryCount = data?.entries.length ?? 0;
  const anyEstimate = lines.some((l) => l.estimated > 0);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
    >
      <ScreenHeader title="Nutrients" subtitle="Vitamins, minerals and more, from the foods you logged." />
      <DateHeader date={date} onChangeDate={setDate} />
      <View style={styles.body}>

      {data && entryCount === 0 ? (
        <Text style={[type.body, styles.empty]}>Nothing logged on this day, so there is nothing to total.</Text>
      ) : null}

      {data && entryCount > 0 ? (
        <>
          <Text style={[type.bodySm, styles.intro]}>
            A total only counts the entries that have a value for that nutrient. Where some do not, it reads “at least”,
            because a missing value is unknown, not zero.
          </Text>
          {data.sex === null ? (
            <Text style={[type.bodySm, styles.intro]}>
              Add your sex under Settings → Your details to see daily reference values.
            </Text>
          ) : null}

          {GROUPS.map((group) => (
            <View key={group.id}>
              <SectionHeader title={group.title} />
              <Card padded={false}>
                {lines
                  .filter((l) => l.def.group === group.id)
                  .map((l, i) => (
                    <NutrientRow key={l.def.id} line={l} divider={i > 0} />
                  ))}
              </Card>
            </View>
          ))}

          <Text style={[type.caption, styles.footnote]}>
            {anyEstimate
              ? 'Values marked “estimated” come from a photo estimate and are rough. The rest come from printed labels or food databases.'
              : 'Every value here comes from a printed label or a food database.'}
          </Text>
        </>
      ) : null}
      </View>
    </ScrollView>
  );
}

function NutrientRow({ line, divider }: { line: DayNutrientLine; divider: boolean }) {
  const { def, total, contributing, totalEntries, estimated, reference, partial, fraction } = line;
  const known = total !== null;
  const amount = known ? `${partial ? '≥ ' : ''}${formatNutrientAmount(total, def.unit)}` : '—';

  const coverage = known
    ? `${formatCoverage(contributing, totalEntries)}${estimated > 0 ? ` · ${estimated} estimated` : ''}`
    : `No data in ${formatCoverage(0, totalEntries).replace(/^0 of /, '')}`;

  let referenceText: string | null = null;
  if (reference !== null && def.kind === 'target') {
    const pct = fraction !== null && known ? `${Math.round(fraction * 100)}% of ` : 'of ';
    referenceText = `${partial && known ? 'at least ' : ''}${pct}${formatNutrientAmount(reference, def.unit)} a day`;
  }
  if (reference !== null && def.kind === 'limit') referenceText = `ceiling ${formatNutrientAmount(reference, def.unit)} a day`;

  const showBar = known && fraction !== null && def.kind !== 'info';
  // The track runs to the reference, or past it when the day went over, so the
  // reference tick is always visible and over/under read in the same neutral tone.
  const scale = fraction !== null ? Math.max(1, fraction) : 1;

  return (
    <View
      style={[styles.row, divider && styles.rowDivider]}
      accessible
      accessibilityLabel={`${def.label}, ${known ? amount : 'no data'}${referenceText ? `, ${referenceText}` : ''}, ${coverage}`}
    >
      <View style={styles.rowTop}>
        <Text style={[type.label, styles.name]}>{def.label}</Text>
        <Text style={[type.figureSm, styles.amount, !known && styles.amountUnknown]}>{amount}</Text>
      </View>
      {referenceText ? <Text style={[type.caption, styles.sub]}>{referenceText}</Text> : null}
      {showBar && fraction !== null ? (
        <View style={styles.trackWrap} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <View style={styles.track}>
            <View
              style={[
                styles.fill,
                def.kind === 'limit' && styles.fillLimit,
                { width: `${Math.round((fraction / scale) * 100)}%` },
              ]}
            />
          </View>
          <View style={[styles.marker, { left: `${Math.round((1 / scale) * 100)}%` }]} />
        </View>
      ) : null}
      <Text style={[type.caption, styles.sub]}>{coverage}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {},
  body: { paddingHorizontal: spacing.gutter },
  intro: { color: colors.textSecondary, marginTop: spacing.sm },
  empty: { color: colors.textSecondary, marginTop: spacing.lg },
  footnote: { color: colors.textSecondary, marginTop: spacing.lg },
  row: { paddingVertical: spacing.md, paddingHorizontal: spacing.md, gap: spacing.xs },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.md },
  name: { color: colors.text, flexShrink: 1 },
  amount: { color: colors.text, ...numeric },
  amountUnknown: { color: colors.textTertiary },
  sub: { color: colors.textSecondary },
  trackWrap: { marginVertical: spacing.xs, justifyContent: 'center' },
  track: { height: 8, borderRadius: radii.pill, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.accent },
  // Reference tick, standing proud of the track so it reads on a full bar too.
  marker: { position: 'absolute', width: 2, height: 14, marginLeft: -1, borderRadius: 1, backgroundColor: colors.textSecondary },
  // A ceiling is not a goal: same neutral weight, deliberately not the accent.
  fillLimit: { backgroundColor: colors.textSecondary },
});
