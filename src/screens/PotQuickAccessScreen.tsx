// ═══════════════════════════════════════════════════════════════════════
// PotQuickAccessScreen — the FAB's "Meal prep" entry point (task brief
// "Discoverability": "Add 'Meal prep' to the FAB's input-method menu
// alongside voice/barcode/photo").
//
// This is the fix for "the actual reason he never used it": pot logging
// used to be buried behind a button on the Foods tab. Now it's one FAB
// tap away, and this screen decides where that tap actually needs to
// land so it never costs more than the one extra tap of showing a list:
//   - Zero active pots   -> the two new-pot doors, with nothing to serve
//                           yet. Used to jump straight to PotCreate, which
//                           silently made that jump the DETAILED flow — the
//                           heavy one the household's second cook avoids.
//                           With nothing to pick from, the honest thing is
//                           to ask which kind of pot, not to guess.
//   - One active pot     -> straight to PotLogServing for it (this IS
//                           the "2-3 taps: tap pot, weigh, done" promise —
//                           the FAB tap replaces "find the Foods tab, find
//                           the Pots sub-tab, tap the pot").
//   - 2+ active pots     -> a short list to pick one, plus the two doors.
// Every navigation out of here is a `replace`, not a `navigate` — this
// screen is a router, not a destination; it should never sit on the back
// stack. (`replace` on the two doors below is deliberate and load-bearing:
// a `navigate` would leave this router on the stack, so backing out of the
// new pot would land the user back on the router with no way forward.)
//
// Backfill fix, second report ("I cannot still add pots and saved meals to
// the day before"): this router used to drop Today's browsed day on the
// floor, so every PotLogServing handoff landed a serving on TODAY no matter
// which day the user was browsing. It now threads `date` (resolved through
// dateNav.resolveCaptureDate) into every PotLogServing replace; the two
// PotCreate doors stay date-free because creating a pot is not day-scoped.
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { resolveCaptureDate } from '../lib/dateNav';
import { colors, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as potRepo from '../db/repositories/potRepo';
import type { PotRow } from '../db/types';
import { potRemainingStatus } from '../lib/potActions';
import { Button, Card, ListRow, ScreenHeader } from '../components/ui';

type Nav = NativeStackNavigationProp<RootStackParamList, 'PotQuickAccess'>;
type Route = RouteProp<RootStackParamList, 'PotQuickAccess'>;

export function PotQuickAccessScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const insets = useSafeAreaInsets();
  const [pots, setPots] = useState<PotRow[] | null>(null);

  // Backfill fix, second report ("I cannot still add pots and saved meals
  // to the day before"): the browsed day from Today, resolved through the
  // same choke point every capture route uses. Threaded into every
  // PotLogServing replace below; the PotCreate replaces stay date-free
  // (creating a pot is not day-scoped, only serving from one is).
  const date = resolveCaptureDate(route.params?.date);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const db = await getDatabase();
      const active = await potRepo.getActivePots(db);
      if (cancelled) return;

      // Zero pots is NOT an auto-replace to PotCreate any more: that made
      // the detailed flow the silent default for the very person most likely
      // to bounce off it. An empty list here renders the two doors below.
      if (active.length === 1) {
        navigation.replace('PotLogServing', { potId: active[0].id, date });
        return;
      }
      setPots(active);
    })();
    return () => {
      cancelled = true;
    };
  }, [navigation, date]);

  // Zero/one-pot cases replace immediately above and never render this
  // list at all — it only ever shows for 2+ active pots, while the
  // lookup itself is in flight (`pots === null`) it's a blank screen for
  // an instant rather than a flash of an empty list.
  if (pots === null) return <View style={styles.screen} />;

  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <ScreenHeader
        title="Meal prep"
        subtitle={
          pots.length === 0
            ? 'No active pots yet — start one the quick way or the detailed way.'
            : 'Log a serving from an active pot, or start a new one.'
        }
      />
      <FlatList
        data={pots}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.emptyNote}>Nothing cooked yet. Both doors below start a pot.</Text>}
        renderItem={({ item }) => (
          <Card padded={false} style={styles.rowCard}>
            {/* A pot created from ingredients alone has no kcal_per_g yet — say so, never a fabricated 0.00. */}
            <ListRow
              title={item.name}
              subtitle={item.kcal_per_g !== null ? `${item.kcal_per_g.toFixed(2)} kcal/g` : 'Not yet weighed'}
              value={item.remaining_g !== null ? potRemainingStatus(item).label : undefined}
              onPress={() => navigation.replace('PotLogServing', { potId: item.id, date })}
            />
          </Card>
        )}
      />
      {/* Two doors, deliberately different weights. "Quick pot" (photograph the
          finished pot, fix the rows, save) leads because it is the one the
          household's second cook will actually use; the detailed raw-ingredient
          flow is first-class, only second.

          Both doors (and both pot rows above) use `replace`, not `push` —
          load-bearing: this screen is a router, and leaving it on the stack
          would make backing out of a new pot land on the picker again. */}
      <View style={styles.doors}>
        <Button
          label="Quick pot"
          onPress={() => navigation.replace('PotCreate', { quick: true })}
          fullWidth
          accessibilityHint="Photograph the finished pot and fix what the model got wrong"
        />
        <Text style={styles.doorHint}>Photograph the finished pot and fix what the model got wrong</Text>
        <Button
          label="New pot — every ingredient in detail"
          variant="secondary"
          onPress={() => navigation.replace('PotCreate')}
          fullWidth
          accessibilityHint="Log every raw ingredient in detail"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.lg },
  rowCard: { marginBottom: spacing.sm },
  emptyNote: { ...type.bodySm, color: colors.textSecondary, marginTop: spacing.sm },
  doors: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.lg, gap: spacing.sm },
  doorHint: { ...type.caption, color: colors.textSecondary, textAlign: 'center', marginBottom: spacing.xs },
});
