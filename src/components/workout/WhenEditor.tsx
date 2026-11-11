// ═══════════════════════════════════════════════════════════════════════
// WhenEditor — date, start time and duration, edited with steppers (no
// native picker module, nothing to break between builds).
//
// Used by "Log a past workout" on the Train home (date + start time) and by
// the finish screen (start time + duration). A field is only shown when its
// value and setter are given. A duration that was never set reads "Not set"
// rather than a made-up number; the first tap starts it from 60 min.
// ═══════════════════════════════════════════════════════════════════════

import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';
import { formatDuration } from '../../lib/training/finishSummary';
import { formatClock, relativeDayLabel } from '../../lib/training/sessionTime';
import { formatSessionDate } from '../../lib/training/sessionTitle';

type Props = {
  today: string;
  /** ISO date; omit to hide the date row. */
  date?: string;
  onDateChange?: (deltaDays: number) => void;
  /** Minutes since midnight. */
  startMinutes: number;
  onStartChange: (deltaMinutes: number) => void;
  /** Minutes, or null for "not set"; omit `onDurationChange` to hide the row. */
  durationMinutes?: number | null;
  onDurationChange?: (deltaMinutes: number) => void;
};

export function WhenEditor(props: Props) {
  return (
    <View style={styles.wrap}>
      {props.date !== undefined && props.onDateChange ? (
        <Row label="Date">
          <Step label="−1d" a11y="Previous day" onPress={() => props.onDateChange!(-1)} />
          <Value>{relativeDayLabel(props.date, props.today, formatSessionDate)}</Value>
          <Step
            label="+1d"
            a11y="Next day"
            disabled={props.date >= props.today}
            onPress={() => props.onDateChange!(1)}
          />
        </Row>
      ) : null}
      <Row label="Start">
        <Step label="−1h" a11y="Start one hour earlier" onPress={() => props.onStartChange(-60)} />
        <Step label="−15" a11y="Start 15 minutes earlier" onPress={() => props.onStartChange(-15)} />
        <Value>{formatClock(props.startMinutes)}</Value>
        <Step label="+15" a11y="Start 15 minutes later" onPress={() => props.onStartChange(15)} />
        <Step label="+1h" a11y="Start one hour later" onPress={() => props.onStartChange(60)} />
      </Row>
      {props.onDurationChange ? (
        <Row label="Duration">
          <Step label="−15" a11y="15 minutes shorter" onPress={() => props.onDurationChange!(-15)} />
          <Step label="−5" a11y="5 minutes shorter" onPress={() => props.onDurationChange!(-5)} />
          <Value>{props.durationMinutes == null ? 'Not set' : formatDuration(props.durationMinutes)}</Value>
          <Step label="+5" a11y="5 minutes longer" onPress={() => props.onDurationChange!(5)} />
          <Step label="+15" a11y="15 minutes longer" onPress={() => props.onDurationChange!(15)} />
        </Row>
      ) : null}
    </View>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <View style={styles.controls}>{children}</View>
    </View>
  );
}

function Value({ children }: { children: ReactNode }) {
  return (
    <View style={styles.value}>
      <Text style={styles.valueText} numberOfLines={1} adjustsFontSizeToFit>
        {children}
      </Text>
    </View>
  );
}

function Step({ label, a11y, onPress, disabled = false }: { label: string; a11y: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={() => {
        if (disabled) return;
        haptics.selection();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [styles.step, pressed && styles.stepPressed, disabled && styles.stepDisabled]}
    >
      <Text style={styles.stepText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.cozy },
  row: { gap: spacing.xs },
  rowLabel: { ...type.sectionLabel, color: colors.textTertiary },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  value: { flex: 1, minHeight: minTouchTarget, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xs },
  valueText: { ...type.figureSm, color: colors.text },
  step: {
    minWidth: minTouchTarget + 4,
    minHeight: minTouchTarget,
    borderRadius: radii.btn,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  stepPressed: { backgroundColor: colors.surfaceRaised },
  stepDisabled: { opacity: 0.35 },
  stepText: { ...type.label, fontFamily: fonts.medium, color: colors.text },
});
