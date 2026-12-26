// ═══════════════════════════════════════════════════════════════════════
// ProgressPhotosScreen — the progress-photo gallery.
//
// Photos live ONLY on this phone (app document storage, downscaled). The
// screen says so, and says that Joule's backup file does not include them.
// Nothing here ever sends a photo anywhere. A photo goes to the AI service
// only if the user attaches it to a message on the Coach tab.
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
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useFocusEffect, usePreventRemove } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { SCREEN_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { formatDate, toLocalISO } from '../lib/localDate';
import { DateHeader } from '../components/DateHeader';
import { PhotoImage } from '../components/PhotoImage';
import { runAction } from '../lib/runAction';
import { useSingleFlight } from '../lib/useSingleFlight';
import * as photoRepo from '../db/repositories/progressPhotoRepo';
import type { ProgressPhotoRow } from '../db/repositories/progressPhotoRepo';
import { expoPhotoFs } from '../lib/coach/photoFs';
import { MAX_PHOTO_NOTE_CHARS, addProgressPhoto, deleteProgressPhoto } from '../lib/coach/progressPhotos';
import { Button, Card } from '../components/ui';

const COLUMNS = 3;

function isoOf(ms: number): string {
  return toLocalISO(new Date(ms));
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
  const once = useSingleFlight();

  const load = useCallback(async () => {
    await runAction('load your photos', async () => {
      const db = await getDatabase();
      setPhotos(await photoRepo.listPhotos(db));
      setLoaded(true);
    });
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const addFrom = useCallback(
    (source: 'camera' | 'library') =>
      once('add', async () => {
        setError(null);
        try {
          if (source === 'camera') {
            const perm = await ImagePicker.requestCameraPermissionsAsync();
            if (!perm.granted) {
              setError('Camera access is off. Allow it in your phone settings, or choose from your gallery.');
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
          console.error('[ProgressPhotos] add', e);
          setError("Couldn't add that photo. Please try again.");
        } finally {
          setAdding(false);
        }
      }),
    [once, load]
  );

  const open = useCallback((photo: ProgressPhotoRow) => {
    setOpenId(photo.id);
    setNoteDraft(photo.note ?? '');
    setDateDraft(isoOf(photo.taken_at));
  }, []);

  const opened = openId ? (photos.find((p) => p.id === openId) ?? null) : null;

  const close = useCallback(
    () =>
      once('close', async () => {
        if (opened) {
          const ok = await runAction('save that photo', async () => {
            const db = await getDatabase();
            const note = noteDraft.trim().length > 0 ? noteDraft.trim().slice(0, MAX_PHOTO_NOTE_CHARS) : null;
            if (note !== opened.note) await photoRepo.updateNote(db, opened.id, note);
            if (dateDraft !== isoOf(opened.taken_at)) await photoRepo.updateTakenAt(db, opened.id, noonOf(dateDraft));
            await load();
          });
          if (!ok) return;
        }
        setOpenId(null);
      }),
    [once, opened, noteDraft, dateDraft, load]
  );

  // Back closes the photo (and keeps the note), not the whole screen.
  usePreventRemove(opened !== null, () => void close());

  const confirmDelete = useCallback(() => {
    if (!opened) return;
    Alert.alert(
      'Delete this photo?',
      'It’s gone from this phone for good. Coach messages that included it will say it was deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: () => {
            void once('delete', async () => {
              await runAction('delete that photo', async () => {
                await deleteProgressPhoto(await getDatabase(), opened.id, expoPhotoFs);
                setOpenId(null);
                await load();
              });
            });
          },
        },
      ]
    );
  }, [opened, load, once]);

  const cell = (width - spacing.gutter * 2 - spacing.sm * (COLUMNS - 1)) / COLUMNS;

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
                Photos stay on this phone. Joule’s backup file doesn’t include them; your phone’s own cloud backup might. One is only sent anywhere if you attach it to a coach message.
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
          loaded ? <Text style={[type.body, styles.secondary]}>No photos yet. The same lighting and pose each time makes them easier to compare.</Text> : <ActivityIndicator color={colors.accent} />
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => open(item)}
            accessibilityRole="button"
            accessibilityLabel={`Photo from ${formatDate(isoOf(item.taken_at))}`}
            style={({ pressed }) => [{ width: cell, gap: spacing.xs }, pressed && styles.pressed]}
          >
            <PhotoImage uri={expoPhotoFs.uriFor(item.file_path)} style={{ width: cell, height: cell * 1.3, borderRadius: radii.md, backgroundColor: colors.surfaceAlt }} />
            <Text style={[type.caption, styles.secondary]} numberOfLines={1}>
              {formatDate(isoOf(item.taken_at))}
            </Text>
          </Pressable>
        )}
      />

      {opened ? (
        <View style={styles.overlay} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.overlayContent} keyboardShouldPersistTaps="handled">
            <PhotoImage uri={expoPhotoFs.uriFor(opened.file_path)} style={styles.full} resizeMode="contain" label="Progress photo" />
            <Text style={[type.label, styles.secondary]}>Date taken</Text>
            <View style={styles.dateRow}>
              <DateHeader date={dateDraft} onChangeDate={setDateDraft} />
            </View>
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
  // DateHeader brings its own gutter.
  dateRow: { marginHorizontal: -spacing.gutter },
  full: { width: '100%', height: 420, borderRadius: radii.md, backgroundColor: colors.surfaceAlt },
  field: {
    minHeight: minTouchTarget,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.btn,
    paddingHorizontal: spacing.md,
  },
});
