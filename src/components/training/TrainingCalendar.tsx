// ═══════════════════════════════════════════════════════════════════════
// TrainingCalendar — a month grid with the days you trained marked. Tap a
// marked day to open that workout. There is no streak, no "missed" colour
// and no count-down: an unmarked day is just a day.
// ═══════════════════════════════════════════════════════════════════════

import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Card } from '../ui';
import * as haptics from '../../lib/haptics';
import { colors, fonts, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import { buildMonthGrid, shiftMonth } from '../../lib/training/trainingCalendar';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

type Props = {
  /** ISO dates on which at least one set was logged. */
  trained: ReadonlySet<string>;
  todayISO: string;
  onDayPress: (dateISO: string) => void;
};

export function TrainingCalendar({ trained, todayISO, onDayPress }: Props) {
  const [ty, tm] = todayISO.split('-').map(Number);
  const [view, setView] = useState({ year: ty, month: tm - 1 });
  const grid = useMemo(() => buildMonthGrid(view.year, view.month, trained, todayISO), [view, trained, todayISO]);
  const atCurrent = view.year === ty && view.month === tm - 1;

  const go = (delta: number) => {
    haptics.selection();
    setView((v) => shiftMonth(v.year, v.month, delta));
  };

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Pressable onPress={() => go(-1)} style={styles.nav} accessibilityRole="button" accessibilityLabel="Previous month">
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <View style={styles.headText}>
          <Text style={styles.title}>{grid.title}</Text>
          <Text style={styles.sub}>
            {grid.trainedDays} {grid.trainedDays === 1 ? 'day' : 'days'} trained
          </Text>
        </View>
        <Pressable
          onPress={() => go(1)}
          disabled={atCurrent}
          style={[styles.nav, atCurrent && styles.navOff]}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          accessibilityState={{ disabled: atCurrent }}
        >
          <Ionicons name="chevron-forward" size={20} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.week}>
        {WEEKDAYS.map((d, i) => (
          <Text key={i} style={styles.weekday}>
            {d}
          </Text>
        ))}
      </View>
      {grid.weeks.map((w, wi) => (
        <View key={wi} style={styles.week}>
          {w.map((c, ci) => {
            if (c.date === null) return <View key={ci} style={styles.cell} />;
            const date = c.date;
            return (
              <View key={ci} style={styles.cell}>
                <Pressable
                  disabled={!c.trained}
                  onPress={() => onDayPress(date)}
                  accessibilityRole={c.trained ? 'button' : 'text'}
                  accessibilityLabel={`${c.day}${c.trained ? ', trained. Opens that workout' : ''}`}
                  style={[styles.day, c.trained && styles.dayTrained, c.isToday && !c.trained && styles.dayToday]}
                >
                  <Text style={[styles.dayText, c.trained && styles.dayTextTrained, c.isFuture && styles.dayFuture]}>{c.day}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.xs },
  headText: { flex: 1, alignItems: 'center' },
  title: { ...type.h3, color: colors.text },
  sub: { ...type.caption, color: colors.textSecondary },
  nav: { width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: radii.btn },
  navOff: { opacity: 0.3 },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', ...type.small, color: colors.textTertiary, paddingBottom: 2 },
  cell: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  day: { minWidth: 36, minHeight: 36, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center' },
  dayTrained: { backgroundColor: colors.accent },
  dayToday: { borderWidth: 1, borderColor: colors.borderStrong },
  dayText: { ...type.caption, fontFamily: fonts.medium, color: colors.text, fontVariant: ['tabular-nums'] },
  dayTextTrained: { color: colors.onAccent, fontFamily: fonts.semibold },
  dayFuture: { color: colors.textTertiary },
});
