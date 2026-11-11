// ═══════════════════════════════════════════════════════════════════════
// CoachMemoryScreen — "What the coach remembers".
//
// The coach carries a handful of short facts between conversations (a goal,
// an injury, your split). This screen is the user's window onto them: every
// item is readable, every item is deletable, and there is a "forget
// everything". Nothing here is hidden from the person it describes.
//
// Reads/writes only `coach_memory`.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { formatDayLabel } from '../lib/localDate';
import * as coachRepo from '../db/repositories/coachRepo';
import type { CoachMemoryRow } from '../db/repositories/coachRepo';
import { Button, Card } from '../components/ui';

function isoOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function CoachMemoryScreen() {
  const [items, setItems] = useState<CoachMemoryRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const db = await getDatabase();
    setItems(await coachRepo.listMemory(db));
    setLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const remove = useCallback(
    async (id: string) => {
      const db = await getDatabase();
      await coachRepo.deleteMemory(db, id);
      await load();
    },
    [load]
  );

  const forgetAll = useCallback(() => {
    Alert.alert('Forget everything?', 'The coach will start from your logged data alone. Your conversation and photos are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Forget everything',
        onPress: () => {
          void (async () => {
            const db = await getDatabase();
            await coachRepo.clearMemory(db);
            await load();
          })();
        },
      },
    ]);
  }, [load]);

  return (
    <View style={styles.screen}>
      <FlatList
        data={items}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <Text style={[type.bodySm, styles.secondary, styles.intro]}>
            Short notes the coach keeps between conversations — only things you told it. They are sent to the AI service with each message so it can use them. Delete any you don&apos;t want it to keep.
          </Text>
        }
        renderItem={({ item }) => (
          <Card style={styles.item}>
            <View style={styles.itemText}>
              <Text style={[type.body, styles.text]}>{item.text}</Text>
              <Text style={[type.caption, styles.secondary]}>Added {formatDayLabel(isoOf(item.created_at))}</Text>
            </View>
            <Pressable
              onPress={() => void remove(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Delete: ${item.text}`}
              hitSlop={4}
              style={({ pressed }) => [styles.delete, pressed && styles.pressed]}
            >
              <Ionicons name="trash-outline" size={20} color={colors.textSecondary} />
            </Pressable>
          </Card>
        )}
        ListEmptyComponent={
          loaded ? (
            <Card>
              <Text style={[type.bodyStrong, styles.text]}>Nothing remembered yet</Text>
              <Text style={[type.bodySm, styles.secondary]}>
                When you tell the coach something that will still matter later — a goal, an injury, how you train — it may note it here.
              </Text>
            </Card>
          ) : null
        }
        ListFooterComponent={items.length > 0 ? <Button label="Forget everything" variant="secondary" onPress={forgetAll} style={styles.forgetAll} /> : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, gap: spacing.sm },
  intro: { marginBottom: spacing.sm },
  text: { color: colors.text },
  secondary: { color: colors.textSecondary },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  itemText: { flex: 1, gap: spacing.xs },
  delete: { width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: colors.surfaceAlt, borderRadius: radii.pill },
  forgetAll: { marginTop: spacing.md },
});
