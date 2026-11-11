// ═══════════════════════════════════════════════════════════════════════
// ProgressPhotosScreen — the progress-photo gallery.
//
// Photos live ONLY on this phone (app document storage, downscaled). The
// screen says so, and says the other two things a person should know before
// putting body photos in an app:
//   - they are NOT in JSON backups or exports (so they do not survive a lost
//     or reset phone), and
//   - nothing here ever sends a photo anywhere. A photo goes to the AI
//     service only if the user attaches it to a message on the Coach tab.
//
// Delete removes the file AND the row (src/lib/coach/progressPhotos.ts).
//
// ⚠️ KEYBOARD: pushed stack route, not a modal → SCREEN_KEYBOARD_BEHAVIOR.
// The photo viewer is an in-screen overlay, not a Modal, for the same reason
// (a Modal is a separate native window that the keyboard setting never
// reaches).
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { formatDayLabel, isValidLocalISO } from '../lib/localDate';
import * as photoRepo from '../db/repositories/progressPhotoRepo';
import type { ProgressPhotoRow } from '../db/repositories/progressPhotoRepo';
import { expoPhotoFs } from '../lib/coach/photoFs';
import { MAX_PHOTO_NOTE_CHARS, addProgressPhoto, deleteProgressPhoto } from '../lib/coach/progressPhotos';
import { Button, Card } from '../components/ui';

const COLUMNS = 3;

function isoOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local noon of an ISO date — noon keeps the day stable across timezone/DST shifts. */
function noonOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0).getTime();
}

export function ProgressPhotosScreen() {
  const { width } = useWindowDimensions();
  const [photos, setPhotos] = useState<ProgressPhotoRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [dateDraft, setDateDraft] = useState('');

  const load = useCallback(async () => {
    const db = await getDatabase();
    setPhotos(await photoRepo.listPhotos(db));
    setLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const addFrom = useCallback(
    async (source: 'camera' | 'library') => {
      setError(null);
      try {
        if (source === 'camera') {
          const perm = await ImagePicker.requestCameraPermissionsAsync();
          if (!perm.granted) {
            setError('Camera permission is off. You can allow it in your phone settings, or choose a photo from your gallery instead.');
            return;
          }
        }
        const result =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
            : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
        if (result.canceled || result.assets.length === 0) return;
        const asset = result.assets[0];
        setAdding(true);
        const db = await getDatabase();
        await addProgressPhoto(db, { sourceUri: asset.uri, size: { width: asset.width, height: asset.height } }, expoPhotoFs);
        await load();
      } catch (e) {
        setError(e instanceof Error && e.message ? `Couldn't add that photo: ${e.message}` : "Couldn't add that photo.");
      } finally {
        setAdding(false);
      }
    },
    [load]
  );

  const open = useCallback((photo: ProgressPhotoRow) => {
    setOpenId(photo.id);
    setNoteDraft(photo.note ?? '');
    setDateDraft(isoOf(photo.taken_at));
  }, []);

  const opened = openId ? (photos.find((p) => p.id === openId) ?? null) : null;

  const saveDetails = useCallback(async () => {
    if (!opened) return;
    const db = await getDatabase();
    const note = noteDraft.trim().length > 0 ? noteDraft.trim().slice(0, MAX_PHOTO_NOTE_CHARS) : null;
    if (note !== opened.note) await photoRepo.updateNote(db, opened.id, note);
    if (dateDraft !== isoOf(opened.taken_at) && isValidLocalISO(dateDraft)) {
      await photoRepo.updateTakenAt(db, opened.id, noonOf(dateDraft));
    }
    await load();
  }, [opened, noteDraft, dateDraft, load]);

  const close = useCallback(async () => {
    await saveDetails();
    setOpenId(null);
  }, [saveDetails]);

  const confirmDelete = useCallback(() => {
    if (!opened) return;
    Alert.alert(
      'Delete this photo?',
      'It is removed from this phone for good. Earlier coach messages that included it will show it as deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: () => {
            void (async () => {
              try {
                const db = await getDatabase();
                await deleteProgressPhoto(db, opened.id, expoPhotoFs);
                setOpenId(null);
                await load();
              } catch {
                setError("Couldn't delete that photo. Nothing was removed — try again.");
              }
            })();
          },
        },
      ]
    );
  }, [opened, load]);

  const cell = (width - spacing.gutter * 2 - spacing.sm * (COLUMNS - 1)) / COLUMNS;
  const dateInvalid = dateDraft.length > 0 && !isValidLocalISO(dateDraft);

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={SCREEN_KEYBOARD_BEHAVIOR}>
      <FlatList
        data={photos}
        numColumns={COLUMNS}
        keyExtractor={(p) => p.id}
        columnWrapperStyle={styles.column}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <Card style={styles.privacy}>
              <Text style={[type.bodySm, styles.secondary]}>
                Photos are stored only on this phone, in the app&apos;s private storage. They are not included in backups or exports, so they won&apos;t survive a lost or reset phone. A photo is only sent anywhere when you attach it to a message to the coach.
              </Text>
            </Card>
            <View style={styles.actions}>
              <Button label="Take photo" onPress={() => void addFrom('camera')} loading={adding} style={styles.action} />
              <Button label="From gallery" variant="secondary" onPress={() => void addFrom('library')} disabled={adding} style={styles.action} />
            </View>
            {error ? <Text style={[type.bodySm, styles.secondary]}>{error}</Text> : null}
          </View>
        }
        ListEmptyComponent={
          loaded ? <Text style={[type.body, styles.secondary]}>No photos yet. Take or choose one — same lighting and pose each time makes comparisons fairer.</Text> : <ActivityIndicator color={colors.accent} />
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => open(item)}
            accessibilityRole="button"
            accessibilityLabel={`Photo from ${formatDayLabel(isoOf(item.taken_at))}`}
            style={({ pressed }) => [{ width: cell, gap: spacing.xs }, pressed && styles.pressed]}
          >
            <Image source={{ uri: expoPhotoFs.uriFor(item.file_path) }} style={{ width: cell, height: cell * 1.3, borderRadius: radii.md, backgroundColor: colors.surfaceAlt }} />
            <Text style={[type.caption, styles.secondary]} numberOfLines={1}>
              {formatDayLabel(isoOf(item.taken_at))}
            </Text>
          </Pressable>
        )}
      />

      {opened ? (
        <View style={styles.overlay} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.overlayContent} keyboardShouldPersistTaps="handled">
            <Image source={{ uri: expoPhotoFs.uriFor(opened.file_path) }} style={styles.full} resizeMode="contain" accessibilityLabel="Progress photo" />
            <Text style={[type.label, styles.secondary]}>Date taken</Text>
            <TextInput
              style={[styles.field, type.body]}
              value={dateDraft}
              onChangeText={setDateDraft}
              placeholder="yyyy-mm-dd"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Date taken"
            />
            {dateInvalid ? <Text style={[type.caption, styles.secondary]}>Use the format yyyy-mm-dd, for example 2026-09-30.</Text> : null}
            <Text style={[type.label, styles.secondary]}>Note (optional)</Text>
            <TextInput
              style={[styles.field, type.body]}
              value={noteDraft}
              onChangeText={setNoteDraft}
              placeholder="e.g. morning, relaxed, same lighting"
              placeholderTextColor={colors.textTertiary}
              maxLength={MAX_PHOTO_NOTE_CHARS}
              accessibilityLabel="Photo note"
            />
            <View style={styles.actions}>
              <Button label="Done" onPress={() => void close()} style={styles.action} />
              <Button label="Delete photo" variant="secondary" onPress={confirmDelete} style={styles.action} />
            </View>
          </ScrollView>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.gutter, gap: spacing.sm },
  column: { gap: spacing.sm },
  header: { gap: spacing.md, marginBottom: spacing.md },
  privacy: { gap: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
  secondary: { color: colors.textSecondary },
  pressed: { opacity: 0.75 },
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: colors.background },
  overlayContent: { padding: spacing.gutter, gap: spacing.sm },
  full: { width: '100%', height: 420, borderRadius: radii.md, backgroundColor: colors.surfaceAlt },
  field: {
    minHeight: minTouchTarget,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
  },
});
