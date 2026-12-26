// ═══════════════════════════════════════════════════════════════════════
// CoachScreen — the Coach tab: chat with an AI coach that has read your
// logs.
//
// ⚠️ Safe-for-strangers defaults, all of them load-bearing:
//   - Nothing leaves the phone before the shared AI consent sheet has been
//     allowed (useAiConsent): sending, retrying and starter questions ask.
//   - Photos are sent ONLY when the user attaches them to a message (max 3),
//     and the composer shows what is attached. Nothing is attached by
//     default and nothing is sent in the background.
//   - The user's message is saved BEFORE the AI call, and the composer is
//     only cleared once it is saved. A failed call leaves the message in the
//     thread with an honest reason and a Retry button — the text is never
//     lost, and a retry never duplicates it.
//   - The coach is read-only on the user's data. This screen calls no
//     target/entry/workout writer.
//
// ⚠️ KEYBOARD: this is a TAB route (not a modal) so it uses
// SCREEN_KEYBOARD_BEHAVIOR. If its route is ever registered
// `presentation: 'modal'`, switch to MODAL_KEYBOARD_BEHAVIOR (CLAUDE.md).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../lib/navigation';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { todayLocalISO, toLocalISO, formatDate } from '../lib/localDate';
import { isAiConfigured } from '../lib/ai/transport';
import { callCoach } from '../lib/ai/coachClient';
import * as coachRepo from '../db/repositories/coachRepo';
import { parsePhotoIds, type CoachMessageRow } from '../db/repositories/coachRepo';
import * as photoRepo from '../db/repositories/progressPhotoRepo';
import type { ProgressPhotoRow } from '../db/repositories/progressPhotoRepo';
import { loadCoachDigest } from '../lib/coach/digestLoader';
import { expoPhotoFs } from '../lib/coach/photoFs';
import { MAX_ATTACHED_PHOTOS, MAX_USER_MESSAGE_CHARS, runCoachTurn, saveUserMessage } from '../lib/coach/coachService';
import { formatReplyText } from '../lib/coach/replyText';
import { Button, Card, ListRow, Pill, ScreenHeader } from '../components/ui';
import { useAiConsent } from '../components/AiConsent';
import { PhotoImage } from '../components/PhotoImage';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import { loadStarterFacts } from '../lib/coach/starterFacts';
import { NO_STARTER_FACTS, starterPrompts, type StarterFacts } from '../lib/coach/starters';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function CoachScreen() {
  const navigation = useNavigation<Nav>();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<CoachMessageRow>>(null);
  const configured = isAiConfigured();

  const [messages, setMessages] = useState<CoachMessageRow[]>([]);
  const [photos, setPhotos] = useState<ProgressPhotoRow[]>([]);
  const [facts, setFacts] = useState<StarterFacts>(NO_STARTER_FACTS);
  const [menuOpen, setMenuOpen] = useState(false);
  const once = useSingleFlight();
  const { ensureConsent, consentSheet } = useAiConsent();
  const shownLast = useRef<string | null>(null);
  const [draft, setDraft] = useState('');
  const [attached, setAttached] = useState<string[]>([]);
  const [trayOpen, setTrayOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ messageId: string; reason: string } | null>(null);
  const [memoryNote, setMemoryNote] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    await runAction('load your chat', async () => {
      const db = await getDatabase();
      const [rows, photoRows, nextFacts] = await Promise.all([
        coachRepo.listMessages(db),
        photoRepo.listPhotos(db),
        loadStarterFacts(db, todayLocalISO()),
      ]);
      setMessages(rows);
      setPhotos(photoRows);
      setFacts(nextFacts);
      // A photo deleted in the gallery can no longer be attached.
      const alive = new Set(photoRows.map((p) => p.id));
      setAttached((prev) => prev.filter((id) => alive.has(id)));
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  // A new reply is shown from its first line, so a long one reads top down.
  // Anything else (your message, the spinner) goes to the bottom.
  const scrollToLatest = useCallback(() => {
    const last = messages[messages.length - 1];
    if (!last) return;
    if (last.role === 'assistant' && !busy) {
      listRef.current?.scrollToIndex({ index: messages.length - 1, viewPosition: 0, animated: true });
    } else {
      listRef.current?.scrollToEnd({ animated: true });
    }
  }, [messages, busy]);

  useEffect(() => {
    const key = `${messages[messages.length - 1]?.id}:${busy}`;
    if (shownLast.current === key) return;
    shownLast.current = key;
    const t = setTimeout(scrollToLatest, 50);
    return () => clearTimeout(t);
  }, [messages, busy, scrollToLatest]);

  const runTurn = useCallback(
    async (messageId: string) => {
      setBusy(true);
      setFailure(null);
      setMemoryNote(null);
      try {
        const db = await getDatabase();
        const result = await runCoachTurn(db, messageId, todayLocalISO(), {
          loadDigest: loadCoachDigest,
          call: (input) => callCoach(input),
          photoFs: expoPhotoFs,
        });
        if (!result.ok) {
          setFailure({ messageId, reason: result.reason });
        } else {
          const bits: string[] = [];
          if (result.memory.added > 0) bits.push(`remembered ${result.memory.added} new ${result.memory.added === 1 ? 'thing' : 'things'}`);
          if (result.memory.removed > 0) bits.push(`forgot ${result.memory.removed}`);
          if (bits.length > 0) setMemoryNote(`The coach ${bits.join(' and ')}.`);
          if (result.memory.full) setMemoryNote('The coach’s memory is full. Delete some notes to make room.');
          if (result.skippedPhotos > 0) {
            setMemoryNote(
              `${result.skippedPhotos === 1 ? 'A photo' : `${result.skippedPhotos} photos`} you attached was no longer on this phone, so it was not sent.`
            );
          }
        }
      } catch (e) {
        console.error('[Coach] turn', e);
        setFailure({ messageId, reason: 'Something went wrong.' });
      } finally {
        setBusy(false);
        await load();
      }
    },
    [load]
  );

  // One turn at a time: a second tap while one is running does nothing.
  const send = useCallback(
    () =>
      once('turn', async () => {
        const text = draft.trim();
        if (text.length === 0 || !configured) return;
        setSaveError(null);
        let id: string;
        try {
          if (!(await ensureConsent())) return;
          const db = await getDatabase();
          id = await saveUserMessage(db, text, attached);
        } catch (e) {
          // Not saved: leave the draft exactly as typed.
          console.error('[Coach] send', e);
          setSaveError("Couldn't save your message. It's still in the box. Please try again.");
          return;
        }
        // Only now is it safe to clear the box: the message is saved.
        setDraft('');
        setAttached([]);
        setTrayOpen(false);
        await load();
        await runTurn(id);
      }),
    [once, draft, configured, ensureConsent, attached, load, runTurn]
  );

  const retry = useCallback(
    (messageId: string) =>
      once('turn', async () => {
        await runAction('ask the coach', async () => {
          if (await ensureConsent()) await runTurn(messageId);
        });
      }),
    [once, ensureConsent, runTurn]
  );

  const pickStarter = useCallback(
    (prompt: string) =>
      once('starter', async () => {
        await runAction('start the chat', async () => {
          if (await ensureConsent()) setDraft(prompt);
        });
      }),
    [once, ensureConsent]
  );

  const toggleAttach = useCallback((id: string) => {
    setAttached((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_ATTACHED_PHOTOS) return prev;
      return [...prev, id];
    });
  }, []);

  const confirmClear = useCallback(() => {
    Alert.alert(
      'Clear conversation?',
      'Your messages are deleted for good. What the coach remembers and your progress photos are kept.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          onPress: () => {
            void runAction('clear the chat', async () => {
              await coachRepo.clearConversation(await getDatabase());
              setFailure(null);
              setMemoryNote(null);
              await load();
            });
          },
        },
      ]
    );
  }, [load]);

  const photoById = new Map(photos.map((p) => [p.id, p]));
  const last = messages[messages.length - 1];
  const awaitingAnswer = last !== undefined && last.role === 'user' && !busy;
  const composerLocked = !configured;
  const menuItems = [
    { label: 'What the coach remembers', onPress: () => navigation.navigate('CoachMemory') },
    { label: 'Progress photos', onPress: () => navigation.navigate('ProgressPhotos') },
    ...(messages.length > 0 ? [{ label: 'Clear conversation', onPress: confirmClear }] : []),
  ];

  const header = (
    <>
      <ScreenHeader
        title="Coach"
        subtitle="Ask about your food, weight and training"
        style={{ paddingTop: insets.top + spacing.md }}
        right={<HeaderIcon icon="ellipsis-horizontal" label="Coach options" onPress={() => setMenuOpen((v) => !v)} />}
      />
      {menuOpen ? (
        <Card padded={false} raised style={styles.menu}>
          {menuItems.map((item, i) => (
            <ListRow
              key={item.label}
              title={item.label}
              divider={i < menuItems.length - 1}
              onPress={() => {
                setMenuOpen(false);
                item.onPress();
              }}
            />
          ))}
        </Card>
      ) : null}
    </>
  );

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      {header}

      <FlatList
        ref={listRef}
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={messages}
        keyExtractor={(m) => m.id}
        keyboardShouldPersistTaps="handled"
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
          setTimeout(scrollToLatest, 100);
        }}
        renderItem={({ item }) => <MessageBubble message={item} photoById={photoById} />}
        ListEmptyComponent={
          <View style={styles.empty}>
            {!configured ? (
              <Card>
                <Text style={[type.bodyStrong, styles.text]}>The coach isn’t available in this version of Joule</Text>
                <Text style={[type.bodySm, styles.secondary]}>Everything else works as normal.</Text>
              </Card>
            ) : (
              <>
                <Text style={[type.body, styles.secondary]}>
                  I answer from what you’ve logged. Try one of these, or ask your own.
                </Text>
                <View style={styles.starters}>
                  {starterPrompts(facts).map((p) => (
                    <Pill key={p} label={p} onPress={() => void pickStarter(p)} />
                  ))}
                </View>
              </>
            )}
          </View>
        }
        ListFooterComponent={
          <View>
            {busy ? (
              <View style={styles.thinking} accessibilityLiveRegion="polite">
                <ActivityIndicator color={colors.accent} />
                <Text style={[type.bodySm, styles.secondary]}>Thinking…</Text>
              </View>
            ) : null}
            {awaitingAnswer && last ? (
              <Card style={styles.retryCard}>
                <Text style={[type.bodyStrong, styles.text]}>No answer yet</Text>
                <Text style={[type.bodySm, styles.secondary]}>
                  {failure && failure.messageId === last.id ? failure.reason : "This message hasn't been answered."} Your message is saved.
                </Text>
                <Button label="Retry" size="sm" onPress={() => void retry(last.id)} style={styles.retryButton} />
              </Card>
            ) : null}
            {memoryNote ? <Text style={[type.caption, styles.secondary, styles.memoryNote]}>{memoryNote}</Text> : null}
          </View>
        }
      />

      {trayOpen ? (
        <View style={styles.tray}>
          <Text style={[type.caption, styles.secondary]}>
            {attached.length} of {MAX_ATTACHED_PHOTOS} attached. Attached photos are sent to the AI service with your message.
          </Text>
          {photos.length === 0 ? (
            <Button label="Add a progress photo" variant="secondary" size="sm" onPress={() => navigation.navigate('ProgressPhotos')} style={styles.trayAdd} />
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.trayRow} keyboardShouldPersistTaps="handled">
              {photos.map((p) => {
                const selected = attached.includes(p.id);
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => toggleAttach(p.id)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: selected }}
                    accessibilityLabel={`Photo from ${formatDate(toLocalISO(new Date(p.taken_at)))}`}
                    style={[styles.thumbWrap, selected && styles.thumbSelected]}
                  >
                    <PhotoImage uri={expoPhotoFs.uriFor(p.file_path)} style={styles.thumb} />
                    {selected ? (
                      <View style={styles.thumbCheck}>
                        <Ionicons name="checkmark" size={14} color={colors.onAccent} />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      <View style={[styles.composer, { paddingBottom: spacing.sm }]}>
        {attached.length > 0 && !trayOpen ? (
          <Text style={[type.caption, styles.secondary, styles.attachedLine]}>
            {attached.length} {attached.length === 1 ? 'photo' : 'photos'} attached, to be sent with this message
          </Text>
        ) : null}
        {saveError ? <Text style={[type.caption, styles.secondary, styles.attachedLine]}>{saveError}</Text> : null}
        <View style={styles.composerRow}>
          <Pressable
            onPress={() => setTrayOpen((v) => !v)}
            disabled={composerLocked}
            accessibilityRole="button"
            accessibilityLabel="Attach progress photos"
            hitSlop={4}
            style={({ pressed }) => [styles.iconButton, pressed && styles.pressed, composerLocked && styles.disabled]}
          >
            <Ionicons name={attached.length > 0 ? 'image' : 'image-outline'} size={22} color={colors.accent} />
          </Pressable>
          <TextInput
            style={[styles.input, type.body]}
            value={draft}
            onChangeText={setDraft}
            placeholder="Ask your coach…"
            placeholderTextColor={colors.textTertiary}
            editable={!composerLocked}
            multiline
            maxLength={MAX_USER_MESSAGE_CHARS}
            accessibilityLabel="Message to your coach"
          />
          <Pressable
            onPress={() => void send()}
            disabled={composerLocked || busy || draft.trim().length === 0}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            style={({ pressed }) => [
              styles.sendButton,
              pressed && styles.sendPressed,
              (composerLocked || busy || draft.trim().length === 0) && styles.disabled,
            ]}
          >
            <Ionicons name="arrow-up" size={20} color={colors.onAccent} />
          </Pressable>
        </View>
        <Text style={[type.small, styles.secondary, styles.disclaimer]}>General guidance, not medical advice.</Text>
      </View>
      {consentSheet}
    </KeyboardAvoidingView>
  );
}

function HeaderIcon({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [styles.headerIcon, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={22} color={colors.textSecondary} />
    </Pressable>
  );
}

function MessageBubble({ message, photoById }: { message: CoachMessageRow; photoById: Map<string, ProgressPhotoRow> }) {
  const mine = message.role === 'user';
  const ids = parsePhotoIds(message.photo_ids);
  return (
    <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : styles.bubbleRowCoach]}>
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleCoach]}>
        {ids.length > 0 ? (
          <View style={styles.bubblePhotos}>
            {ids.map((id) => {
              const photo = photoById.get(id);
              return photo ? (
                <PhotoImage key={id} uri={expoPhotoFs.uriFor(photo.file_path)} style={styles.bubbleThumb} label="Attached progress photo" />
              ) : (
                <View key={id} style={[styles.bubbleThumb, styles.bubbleThumbGone]}>
                  <Text style={[type.small, styles.secondary]}>Photo deleted</Text>
                </View>
              );
            })}
          </View>
        ) : null}
        <Text selectable style={[type.body, styles.text, !mine && styles.coachText]}>
          {mine ? message.text : formatReplyText(message.text)}
        </Text>
      </View>
    </View>
  );
}

const THUMB = 64;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { flex: 1 },
  listContent: { paddingHorizontal: spacing.gutter, paddingBottom: spacing.md, flexGrow: 1 },
  menu: { marginHorizontal: spacing.gutter, marginBottom: spacing.sm },
  headerIcon: { width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  text: { color: colors.text },
  secondary: { color: colors.textSecondary },
  empty: { paddingTop: spacing.md, gap: spacing.md },
  starters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  bubbleRow: { marginTop: spacing.md, flexDirection: 'row' },
  bubbleRowMine: { justifyContent: 'flex-end' },
  bubbleRowCoach: { justifyContent: 'flex-start' },
  bubble: { gap: spacing.sm },
  // The user's words sit in an accent-wash bubble; the coach answers in plain
  // text blocks on the ground, which read better at length than a bubble.
  bubbleMine: {
    maxWidth: '82%',
    backgroundColor: colors.accentSubtle,
    borderRadius: radii.lg,
    borderBottomRightRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
  },
  bubbleCoach: { maxWidth: '100%', paddingVertical: spacing.xs },
  coachText: { lineHeight: 25 },
  bubblePhotos: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  bubbleThumb: { width: THUMB, height: THUMB, borderRadius: radii.sm, backgroundColor: colors.surfaceAlt },
  bubbleThumbGone: { alignItems: 'center', justifyContent: 'center' },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  retryCard: { marginTop: spacing.md, gap: spacing.xs },
  retryButton: { alignSelf: 'flex-start', marginTop: spacing.sm },
  memoryNote: { marginTop: spacing.sm },
  tray: {
    paddingHorizontal: spacing.gutter,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  trayRow: { gap: spacing.sm },
  trayAdd: { alignSelf: 'flex-start' },
  thumbWrap: { width: THUMB, height: THUMB, borderRadius: radii.sm, borderWidth: 2, borderColor: 'transparent', overflow: 'hidden' },
  thumbSelected: { borderColor: colors.accent },
  thumb: { width: '100%', height: '100%', backgroundColor: colors.surfaceAlt },
  thumbCheck: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  composer: {
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  attachedLine: { marginBottom: spacing.xs },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  iconButton: { width: minTouchTarget, height: minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  input: {
    flex: 1,
    minHeight: minTouchTarget,
    maxHeight: 140,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.cozy,
    paddingBottom: spacing.cozy,
  },
  sendButton: {
    width: minTouchTarget,
    height: minTouchTarget,
    borderRadius: radii.pill,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
  sendPressed: { backgroundColor: colors.accentPressed },
  pressed: { backgroundColor: colors.surfaceAlt, borderRadius: radii.pill },
  disclaimer: { textAlign: 'center', marginTop: spacing.xs },
});
