// ═══════════════════════════════════════════════════════════════════════
// SourceIcon — small per-row glyph so the LOGGING METHOD is visible at a
// glance (PRD §9.1). Confidence itself is now signalled by EntryList's
// leading confidence stripe (design/Main.dc.html), so this glyph renders
// in one neutral tone regardless of confidence — carrying only "how was
// this logged", not "how sure are we", so the two signals don't duplicate
// each other on the same row. The confidence prop is kept for the
// accessibility label, which still announces it.
// ═══════════════════════════════════════════════════════════════════════

import { View, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../lib/theme';
import type { EntryConfidence, FoodEntrySource } from '../db/types';

const SOURCE_ICON: Record<FoodEntrySource, keyof typeof Ionicons.glyphMap> = {
  manual: 'create-outline',
  barcode: 'barcode-outline',
  label_ocr: 'document-text-outline',
  meal_photo: 'camera-outline',
  voice: 'mic-outline',
  pot: 'restaurant-outline',
  afcd: 'library-outline',
};

export const SOURCE_LABEL: Record<FoodEntrySource, string> = {
  manual: 'Typed in',
  barcode: 'Barcode',
  label_ocr: 'Nutrition label',
  meal_photo: 'Meal photo',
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
    <View
      style={styles.container}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${SOURCE_LABEL[source]}, ${confidence} confidence`}
    >
      <Ionicons name={SOURCE_ICON[source]} size={18} color={colors.textTertiary} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    minWidth: 28,
  },
});
