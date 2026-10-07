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
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../lib/navigation';
import { resolveCaptureDate } from '../lib/dateNav';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import * as potRepo from '../db/repositories/potRepo';
import type { PotRow } from '../db/types';
import { potRemainingStatus } from '../lib/potActions';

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
    <View style={[styles.screen, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom }]}>
      <Text style={styles.title}>Meal prep</Text>
      <Text style={styles.subtitle}>
        {pots.length === 0
          ? 'No active pots yet — start one the quick way or the detailed way.'
          : 'Log a serving from an active pot, or start a new one.'}
      </Text>
      <FlatList
        data={pots}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.emptyNote}>Nothing cooked yet. Both doors below start a pot.</Text>}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => navigation.replace('PotLogServing', { potId: item.id, date })}
            style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            accessibilityRole="button"
          >
            <View style={styles.rowText}>
              <Text style={styles.rowName}>{item.name}</Text>
              {/* Task brief #1: a pot created from ingredients alone has
                  no kcal_per_g/remaining_g yet — never show a fabricated
                  0.00 kcal/g, say so honestly instead. */}
              <Text style={styles.rowMeta}>{item.kcal_per_g !== null ? `${item.kcal_per_g.toFixed(2)} kcal/g` : 'Not yet weighed'}</Text>
            </View>
            {/* rowMeta above already says "Not yet weighed" for a null
                remaining_g — avoid saying it twice in the same row. */}
            <Text style={styles.rowGrams}>{item.remaining_g !== null ? potRemainingStatus(item).label : ''}</Text>
          </Pressable>
        )}
      />
      {/* Two doors, deliberately different weights rather than two identical
          buttons. "Quick pot" is the finished-pot photo — one photo, check
          the rows, save. "Detailed" is the original raw-ingredient flow,
          unchanged and still first-class. The quick one leads because it is
          the one the household's second cook will actually use; the detailed
          one is not hidden, only second.

          Both doors (and both pot rows above) use `replace`, not `push` —
          intended. This screen is a picker whose whole job is to hand you
          off; leaving it on the stack would put it between you and where
          you came from, so backing out of the pot you just created would
          land on the picker again rather than on Today. */}
      <Pressable
        onPress={() => navigation.replace('PotCreate', { quick: true })}
        style={({ pressed }) => [styles.newPotButton, pressed && styles.newPotButtonPressed]}
        accessibilityRole="button"
        accessibilityLabel="Quick pot — photograph the finished pot"
      >
        <Text style={styles.newPotButtonText}>📷 Quick pot</Text>
        <Text style={styles.newPotButtonHint}>Photograph the finished pot and fix what the model got wrong</Text>
      </Pressable>
      <Pressable
        onPress={() => navigation.replace('PotCreate')}
        style={({ pressed }) => [styles.newPotButtonSecondary, pressed && styles.newPotButtonPressed]}
        accessibilityRole="button"
        accessibilityLabel="New pot — log every raw ingredient in detail"
      >
        <Text style={styles.newPotButtonSecondaryText}>+ New pot — log every ingredient in detail</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
  },
  title: {
    ...type.h1,
    color: colors.text,
  },
  subtitle: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  list: {
    paddingBottom: spacing.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowPressed: {
    backgroundColor: colors.surface,
  },
  rowText: {
    flex: 1,
  },
  rowName: {
    ...type.body,
    color: colors.text,
  },
  rowMeta: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
    marginTop: 2,
  },
  rowGrams: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.text,
  },
  emptyNote: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.sm,
  },
  newPotButton: {
    marginTop: spacing.md,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  // The secondary door sits directly under the primary one, so it carries no
  // top margin of its own — the pair reads as one unit with the primary
  // first. The last element on screen owns the bottom inset.
  newPotButtonSecondary: {
    marginTop: spacing.sm,
    marginBottom: spacing.lg,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  newPotButtonPressed: {
    opacity: 0.6,
  },
  newPotButtonText: {
    ...type.bodyStrong,
    color: colors.accent,
  },
  newPotButtonHint: {
    ...type.small,
    color: colors.textSecondary,
    marginTop: 2,
    textAlign: 'center',
  },
  newPotButtonSecondaryText: {
    ...type.body,
    color: colors.accent,
  },
});
