// ═══════════════════════════════════════════════════════════════════════
// WeeklyMuscleSetsGrid — working sets per muscle group for each of the last
// 8 weeks, as a heat grid (rows = muscle, columns = weeks, newest on the
// right). A week with nothing is a quiet empty cell, not a warning: a missed
// week is neutral data. Numbers are always printed, so the shading is never
// the only signal.
// ═══════════════════════════════════════════════════════════════════════

import { StyleSheet, Text, View } from 'react-native';
import { Card } from '../ui';
import { colors, fonts, radii, spacing, type } from '../../lib/theme';
import { MUSCLE_ORDER, type WeeklyMuscleGrid } from '../../lib/training/weeklyMuscleSets';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ACCENT_RGB = '138,164,255'; // colors.accent, as a wash

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function cellColor(n: number, max: number): string {
  if (n <= 0) return colors.surfaceAlt;
  return `rgba(${ACCENT_RGB},${(0.14 + 0.41 * (n / max)).toFixed(2)})`;
}

export function WeeklyMuscleSetsGrid({ grid }: { grid: WeeklyMuscleGrid }) {
  const anything = grid.weeks.some((w) => w.total > 0);
  return (
    <Card style={styles.card}>
      <Text style={styles.title}>Sets per muscle, by week</Text>
      {!anything ? (
        <Text style={styles.empty}>Once you log a few workouts, working sets per muscle group for each of the last 8 weeks show up here.</Text>
      ) : (
        <>
          <View style={styles.row}>
            <View style={styles.labelCell} />
            {grid.weeks.map((w, i) => {
              const [, m, d] = w.weekStart.split('-').map(Number);
              const showMonth = i === 0 || grid.weeks[i - 1].weekStart.slice(5, 7) !== w.weekStart.slice(5, 7);
              return (
                <View key={w.weekStart} style={styles.cell} accessible accessibilityLabel={`Week of ${d} ${MONTHS[m - 1]}`}>
                  <Text style={styles.weekDay}>{d}</Text>
                  <Text style={styles.weekMonth}>{showMonth ? MONTHS[m - 1] : ' '}</Text>
                </View>
              );
            })}
          </View>
          {MUSCLE_ORDER.map((c) => (
            <View key={c} style={styles.row}>
              <View style={styles.labelCell}>
                <Text style={styles.label} numberOfLines={1}>
                  {cap(c)}
                </Text>
              </View>
              {grid.weeks.map((w) => {
                const n = w.byCategory[c];
                return (
                  <View key={w.weekStart} style={styles.cell}>
                    <View style={[styles.box, { backgroundColor: cellColor(n, grid.max) }]} accessible accessibilityLabel={`${cap(c)}, ${n} sets`}>
                      <Text style={[styles.boxText, n === 0 && styles.boxZero]}>{n === 0 ? '·' : n}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
          <View style={[styles.row, styles.totalRow]}>
            <View style={styles.labelCell}>
              <Text style={styles.label}>Total</Text>
            </View>
            {grid.weeks.map((w) => (
              <View key={w.weekStart} style={styles.cell}>
                <Text style={styles.totalText}>{w.total}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.footnote}>Weeks start Monday; the right-hand column is this week so far. Warm-ups are not counted.</Text>
        </>
      )}
    </Card>
  );
}

const LABEL_W = 70;

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  title: { ...type.h3, color: colors.text, marginBottom: spacing.xs },
  empty: { ...type.bodySm, color: colors.textSecondary },
  row: { flexDirection: 'row', alignItems: 'center' },
  totalRow: { marginTop: spacing.xs },
  labelCell: { width: LABEL_W, justifyContent: 'center' },
  label: { ...type.caption, color: colors.textSecondary },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 },
  weekDay: { ...type.caption, fontFamily: fonts.medium, color: colors.text },
  weekMonth: { ...type.small, color: colors.textSecondary },
  box: { width: '92%', height: 32, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center' },
  boxText: { ...type.label, fontFamily: fonts.semibold, color: colors.text, fontVariant: ['tabular-nums'] },
  boxZero: { color: colors.textTertiary, fontFamily: fonts.regular },
  totalText: { ...type.caption, fontFamily: fonts.medium, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  footnote: { ...type.small, color: colors.textSecondary, marginTop: spacing.xs },
});
