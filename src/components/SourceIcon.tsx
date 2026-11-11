// ═══════════════════════════════════════════════════════════════════════
// SourceIcon — small per-row glyph so the LOGGING METHOD is visible at a
// glance (PRD §9.1). Confidence itself is now signalled by EntryList's
// leading confidence stripe (design/Main.dc.html), so this glyph renders
// in one neutral tone regardless of confidence — carrying only "how was
// this logged", not "how sure are we", so the two signals don't duplicate
// each other on the same row. The confidence prop is kept for the
// accessibility label, which still announces it.
// ═══════════════════════════════════════════════════════════════════════

import { Text, View, StyleSheet } from 'react-native';
import { colors, type } from '../lib/theme';
import type { EntryConfidence, FoodEntrySource } from '../db/types';

const SOURCE_GLYPH: Record<FoodEntrySource, string> = {
  manual: 'M',
  barcode: 'B',
  label_ocr: 'L',
  meal_photo: 'P',
  voice: 'V',
  pot: 'PT',
  afcd: 'DB',
};

const SOURCE_LABEL: Record<FoodEntrySource, string> = {
  manual: 'Manual entry',
  barcode: 'Barcode scan',
  label_ocr: 'Label scan',
  meal_photo: 'Photo estimate',
  voice: 'Voice note',
  pot: 'Pot serving',
  afcd: 'Food database',
};

type Props = {
  source: FoodEntrySource;
  confidence: EntryConfidence;
};

export function SourceIcon({ source, confidence }: Props) {
  return (
    <View style={styles.container} accessibilityLabel={`${SOURCE_LABEL[source]}, ${confidence} confidence`}>
      <Text style={styles.glyph}>{SOURCE_GLYPH[source]}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    minWidth: 28,
  },
  glyph: {
    ...type.small,
    color: colors.textTertiary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    overflow: 'hidden',
  },
});
