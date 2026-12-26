// ═══════════════════════════════════════════════════════════════════════
// NutrientsScreen — one day's micronutrients, Cronometer-style, but honest
// about what Joule can actually know.
//
// Joule's micronutrient sources are Open Food Facts panels (patchy beyond the
// label minimum) and AI photo estimates (rough). So this screen never shows a
// partial total as the day's intake:
//
//   - every row says how many of the day's entries contributed, and a total
//     built from fewer than all of them is prefixed "≥";
//   - a nutrient nothing supplied is named in one "No data for" line, never
//     shown as 0;
//   - values that are AI estimates are counted out loud ("2 estimated").
//
// Kinds (src/lib/nutrients.ts): a `target` shows progress toward the
// reference; a `limit` (sodium) shows against a limit and is never framed
// as something to reach; `info` nutrients (sugars, saturated fat — no NRV
// exists) show the amount only. Nothing here is red: over a limit reads in
// the same neutral tone as under it (CLAUDE.md: no guilt).
//
// Reached by route name 'Nutrients' with an optional `date`. Entry points
// are other screens' business.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useMemo, useRef, useState } from 'react';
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
  splitByData,
  type DayNutrientLine,
  type NutrientSex,
} from '../lib/nutrientReport';
import { DateHeader } from '../components/DateHeader';
import { Card, ScreenHeader, SectionHeader } from '../components/ui';
import { runAction } from '../lib/runAction';
import { useSelectedDay } from '../lib/useToday';

type Route = RouteProp<RootStackParamList, 'Nutrients'>;

const GROUPS: { id: NutrientGroup; title: string }[] = [
  { id: 'carbs_fats', title: 'Carbs & fats' },
  { id: 'minerals', title: 'Minerals' },
  { id: 'vitamins', title: 'Vitamins' },
];

type Loaded = {
  date: string;
  entries: { id: string; grams: number }[];
  rows: nutrientRepo.FoodNutrientRow[];
  sex: NutrientSex | null;
};

export function NutrientsScreen() {
  const route = useRoute<Route>();
  const insets = useSafeAreaInsets();
  const { date, setDate } = useSelectedDay(route.params?.date ? resolveCaptureDate(route.params.date) : undefined);
  const request = useRef(0);
  const [data, setData] = useState<Loaded | null>(null);

  const load = useCallback(async () => {
    const id = ++request.current;
    await runAction('load your nutrients', async () => {
      const db = await getDatabase();
      const [entries, rows, profile] = await Promise.all([
        foodRepo.getEntriesForDate(db, date),
        nutrientRepo.getRowsForDate(db, date),
        profileRepo.getProfile(db),
      ]);
      // Stepping through days quickly: only the latest one may land.
      if (request.current !== id) return;
      setData({
        date,
        entries: entries.map((e) => ({ id: e.id, grams: e.grams })),
        rows,
        sex: nutrientSexFromProfile(profile?.sex),
      });
    });
  }, [date]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  // Never show one day's figures under another day's heading.
  const current = data?.date === date ? data : null;
  const lines = useMemo(() => (current ? buildDayNutrients(current.entries, current.rows, current.sex) : []), [current]);
  const { known, missing } = splitByData(lines);
  const entryCount = current?.entries.length ?? 0;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
    >
      <ScreenHeader title="Nutrients" info="nutrients" />
      <DateHeader date={date} onChangeDate={setDate} />
      <View style={styles.body}>
        {current && entryCount === 0 ? <Text style={[type.body, styles.empty]}>Nothing logged on this day.</Text> : null}

        {current && entryCount > 0 ? (
          <>
            {current.sex === null ? (
              <Text style={[type.bodySm, styles.intro]}>Add your sex in Settings → Your details to see daily amounts to aim for.</Text>
            ) : null}

            {GROUPS.map((group) => {
              const inGroup = known.filter((l) => l.def.group === group.id);
              if (inGroup.length === 0) return null;
              return (
                <View key={group.id}>
                  <SectionHeader title={group.title} />
                  <Card padded={false}>
                    {inGroup.map((l, i) => (
                      <NutrientRow key={l.def.id} line={l} divider={i > 0} />
                    ))}
                  </Card>
                </View>
              );
            })}

            {missing.length > 0 ? (
              <Text style={[type.bodySm, styles.footnote]}>No data for: {missing.join(', ')}.</Text>
            ) : null}
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

function NutrientRow({ line, divider }: { line: DayNutrientLine; divider: boolean }) {
  const { def, total, contributing, totalEntries, estimated, reference, partial, fraction } = line;
  if (total === null) return null;
  const amount = `${partial ? '≥ ' : ''}${formatNutrientAmount(total, def.unit)}`;
  const coverage = `${formatCoverage(contributing, totalEntries)}${estimated > 0 ? ` · ${estimated} estimated` : ''}`;

  let referenceText: string | null = null;
  if (reference !== null && def.kind === 'target') {
    const pct = fraction !== null ? `${Math.round(fraction * 100)}% of ` : 'of ';
    referenceText = `${partial ? 'at least ' : ''}${pct}${formatNutrientAmount(reference, def.unit)} a day`;
  }
  if (reference !== null && def.kind === 'limit') referenceText = `limit ${formatNutrientAmount(reference, def.unit)} a day`;

  const showBar = fraction !== null && def.kind !== 'info';
  // The track runs to the reference, or past it when the day went over, so the
  // reference tick is always visible and over/under read in the same neutral tone.
  const scale = fraction !== null ? Math.max(1, fraction) : 1;

  return (
    <View
      style={[styles.row, divider && styles.rowDivider]}
      accessible
      accessibilityLabel={`${def.label}, ${amount.replace('≥', 'at least')}${referenceText ? `, ${referenceText}` : ''}, ${coverage}`}
    >
      <View style={styles.rowTop}>
        <Text style={[type.label, styles.name]}>{def.label}</Text>
        <Text style={[type.figureSm, styles.amount]}>{amount}</Text>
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
  sub: { color: colors.textSecondary },
  trackWrap: { marginVertical: spacing.xs, justifyContent: 'center' },
  track: { height: 8, borderRadius: radii.pill, backgroundColor: colors.surfaceAlt, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.accent },
  // Reference tick, standing proud of the track so it reads on a full bar too.
  marker: { position: 'absolute', width: 2, height: 14, marginLeft: -1, borderRadius: 1, backgroundColor: colors.textSecondary },
  // A limit is not a goal: same neutral weight, deliberately not the accent.
  fillLimit: { backgroundColor: colors.textSecondary },
});
