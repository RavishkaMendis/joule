// A stored progress photo, saying so plainly if its file is no longer there
// (cleared by the system, or a row restored without its picture).

import { useState } from 'react';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp } from 'react-native';
import { colors, type } from '../lib/theme';

type Props = { uri: string; style: StyleProp<ImageStyle>; resizeMode?: 'cover' | 'contain'; label?: string };

export function PhotoImage({ uri, style, resizeMode, label }: Props) {
  const [missingUri, setMissingUri] = useState<string | null>(null);
  if (missingUri === uri) {
    return (
      <View style={[style as object, styles.missing]} accessible accessibilityLabel="Photo file is missing">
        <Text style={styles.text}>Photo missing</Text>
      </View>
    );
  }
  return (
    <Image source={{ uri }} style={style} resizeMode={resizeMode} accessibilityLabel={label} onError={() => setMissingUri(uri)} />
  );
}

const styles = StyleSheet.create({
  missing: { alignItems: 'center', justifyContent: 'center' },
  text: { ...type.small, color: colors.textSecondary, textAlign: 'center' },
});
