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
import { formatDate, toLocalISO } from '../lib/localDate';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { MAX_MEMORY_ITEMS } from '../lib/coach/memory';
import * as coachRepo from '../db/repositories/coachRepo';
import type { CoachMemoryRow } from '../db/repositories/coachRepo';
import { Button, Card } from '../components/ui';

export function CoachMemoryScreen() {
  const [items, setItems] = useState<CoachMemoryRow[]>([]);
  const [loaded, setLoaded] = useState(false);

  const once = useSingleFlight();

  const load = useCallback(async () => {
    await runAction('load these notes', async () => {
      const db = await getDatabase();
      setItems(await coachRepo.listMemory(db));
      setLoaded(true);
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const remove = useCallback(
    (item: CoachMemoryRow) =>
      once(item.id, async () => {
        await runAction('delete that note', async () => {
          await coachRepo.deleteMemory(await getDatabase(), item.id);
          await load();
          showToast('Note deleted', {
            actionLabel: 'Undo',
            onAction: async () => {
              await runAction('bring that note back', async () => {
                await coachRepo.addMemory(await getDatabase(), item);
                await load();
              });
            },
          });
        });
      }),
    [once, load]
  );

  const forgetAll = useCallback(() => {
    Alert.alert('Forget everything?', 'All these notes are deleted for good. Your chat and photos are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Forget everything',
        onPress: () => {
          void runAction('forget those notes', async () => {
            await coachRepo.clearMemory(await getDatabase());
            await load();
          });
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
            Notes the coach keeps from your chats. They’re sent with each message.
            {items.length >= MAX_MEMORY_ITEMS ? ' Memory is full: delete some to make room.' : ''}
          </Text>
        }
        renderItem={({ item }) => (
          <Card style={styles.item}>
            <View style={styles.itemText}>
              <Text style={[type.body, styles.text]}>{item.text}</Text>
              <Text style={[type.caption, styles.secondary]}>Added {formatDate(toLocalISO(new Date(item.created_at)))}</Text>
            </View>
            <Pressable
              onPress={() => void remove(item)}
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
                Tell the coach something that will matter later, like a goal or an injury, and it may note it here.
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
