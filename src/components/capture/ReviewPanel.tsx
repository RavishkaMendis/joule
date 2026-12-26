// ═══════════════════════════════════════════════════════════════════════
// ReviewPanel — the new "review" phase for MealPhotoScreen. Reported bug
// #1: the "what is it?" field used to sit BEFORE capture; the user wants
// to shoot/pick the photo FIRST, then add context, which is also the
// only order that makes sense for a gallery pick.
//
// Shows the captured/picked photo, a pre-focused text field for context
// ("chicken sushi", "5 pieces", "fried in 2 tbsp oil"), the existing
// hold-to-record voice note control, retake/re-pick, and a single
// unambiguous "Analyse" action.
//
// PRD §9.1's 10-second test still governs: analysing with no annotation
// must stay a single tap from here — "Analyse" is always enabled and
// always visible, never gated behind filling in the text field.
//
// ─── Keyboard-hides-the-field bug (reported 3 times) ─────────────────────
// A previous pass shipped this as a full-bleed overlay: the photo filled
// the entire screen via `StyleSheet.absoluteFill`, with a scrim, a
// floating top bar, and this panel's note field pinned to the bottom via
// `marginTop: 'auto'` — all riding on Android's `windowSoftInputMode:
// "resize"` (app.json) to shrink the window and let flexbox reposition
// the sheet when the keyboard opens, with `KeyboardAvoidingView`
// contributing nothing on Android (`behavior={undefined}` there is a
// plain View — no-op).
//
// That is the ONE capture-adjacent screen in the app built that way.
// Every other text-entry screen (FoodEntryScreen, OnboardingScreen,
// PotCreateScreen, WeightEntryScreen) pairs `KeyboardAvoidingView` with a
// real `ScrollView`, and none of them use full-screen absolute
// positioning for their content. That pairing is what actually saves
// them on Android: even where `adjustResize` under-delivers (it
// reliably does on this stack — RN/RNScreens' own resize propagation
// through a `react-native-screens` native Screen is not guaranteed to
// reach a nested absolutely-positioned layer), a genuine `ScrollView`
// gives Android's native "scroll the focused input into view" behaviour
// something to act on. A `marginTop: 'auto'` sheet floating over an
// absolute-fill sibling has no such fallback — if the window doesn't
// visually resize, nothing here ever would have moved, no matter how
// correct the `behavior` prop looked.
//
// The fix: stop treating the photo as a full-bleed background at all.
// It's a captured still, not a live camera feed — it can lay out like
// any other image. This panel is now a plain top-to-bottom document
// (photo, then form) inside `KeyboardAvoidingView` + `ScrollView`,
// exactly the pattern proven on the other four screens. The "Retake"
// button now overlays only the photo's own (bounded, aspect-ratio-sized)
// box, not the whole screen, so nothing here is absolutely positioned
// against an ancestor larger than the element it decorates.
// ═══════════════════════════════════════════════════════════════════════

import { useRef } from 'react';
import { Image, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, minTouchTarget, radii, spacing, type } from '../../lib/theme';
import * as haptics from '../../lib/haptics';
import { Button, Pill } from '../ui';
import { MODAL_KEYBOARD_BEHAVIOR } from '../../lib/keyboardBehavior';
import { MAX_MEAL_PHOTOS, type CapturedPhoto } from './capturePhases';

// ⚠️ 2026-09-29: the hold-to-record voice-note button (and the
// `micPermissionDenied` warning that went with it) was removed with the
// voice-note feature — see runs.ts's `runMealPhoto` for why. The typed
// note field is the whole annotation UI now, so `noteRow` is a plain
// wrapper rather than a text-input-plus-mic row.
type Props = {
  /** Every photo of the meal, primary first. The big preview shows `photos[0]`. */
  photos: CapturedPhoto[];
  /** Remove photo `index` (0 = primary — the screen decides what that means). */
  onRemovePhoto: (index: number) => void;
  /** Add another angle from the OS camera / the gallery. Hidden once `photos.length` hits `MAX_MEAL_PHOTOS`. */
  onAddAngleFromCamera: () => void;
  onAddAngleFromGallery: () => void;
  textNote: string;
  onChangeTextNote: (value: string) => void;
  onRetake: () => void;
  onAnalyse: () => void;
  /** Why nothing happened (AI not allowed, a photo source failed to open). */
  notice?: string;
};

export function ReviewPanel({
  photos,
  onRemovePhoto,
  onAddAngleFromCamera,
  onAddAngleFromGallery,
  textNote,
  onChangeTextNote,
  onRetake,
  onAnalyse,
  notice,
}: Props) {
  const photo = photos[0];
  const canAddMore = photos.length < MAX_MEAL_PHOTOS;
  // Pre-focused per the task brief ("a text field pre-focused for
  // context") — the review phase's whole point is that context now has
  // somewhere useful to land the instant it appears.
  const inputRef = useRef<TextInput>(null);

  return (
    // MODAL_KEYBOARD_BEHAVIOR, not the screen one — this panel renders
    // inside MealPhotoScreen, which App.tsx registers `presentation:
    // 'modal'`, and a native modal is a separate window that the app-level
    // windowSoftInputMode "resize" never reaches (see keyboardBehavior.ts).
    // It used to inline the screen expression here, on the reasoning that
    // Android's resize would cover it — the same reasoning the pot-import
    // bug disproved. On Android that made this a no-op View sitting under
    // an auto-focused multiline field with the "Analyse" button below it.
    //
    // The ScrollView stays: it is what gives Android's native "scroll the
    // focused input into view" something to act on (see the file header on
    // why the previous full-bleed overlay had no such fallback).
    <KeyboardAvoidingView behavior={MODAL_KEYBOARD_BEHAVIOR} style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={styles.photoWrap}>
          <Image source={{ uri: photo.uri }} style={styles.photo} resizeMode="cover" />
          <Pressable onPress={onRetake} style={styles.retakeButton} accessibilityRole="button" accessibilityLabel="Retake or choose a different photo">
            <View style={styles.retakeChip}>
              <Ionicons name="chevron-back" size={16} color={colors.text} />
              <Text style={styles.retakeText}>Retake</Text>
            </View>
          </Pressable>
        </View>

        {/* Extra angles are opt-in: with one photo this is a single quiet row,
            no extra tap between the shutter and "Analyse". Thumbnails only
            appear once there is more than one photo to manage. */}
        <View style={styles.anglesBlock}>
          {photos.length > 1 && (
            <View style={styles.thumbRow}>
              {photos.map((p, i) => (
                <View key={`${p.uri}-${i}`} style={styles.thumbWrap}>
                  <Image source={{ uri: p.uri }} style={styles.thumb} resizeMode="cover" />
                  <Pressable
                    onPress={() => onRemovePhoto(i)}
                    hitSlop={12}
                    style={styles.thumbRemove}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove photo ${i + 1}`}
                  >
                    <Ionicons name="close" size={14} color={colors.text} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}
          {canAddMore && (
            <View style={styles.angleActions}>
              <Text style={styles.angleLabel}>
                {photos.length > 1 ? `${photos.length} of ${MAX_MEAL_PHOTOS} photos` : 'Another angle helps with portion size'}
              </Text>
              <Pill label="Camera" onPress={onAddAngleFromCamera} />
              <Pill label="Gallery" onPress={onAddAngleFromGallery} />
            </View>
          )}
        </View>

        <View style={styles.form}>
          <TextInput
            ref={inputRef}
            autoFocus
            style={styles.noteInput}
            value={textNote}
            onChangeText={onChangeTextNote}
            placeholder="What is it? e.g. chicken sushi, 5 pieces, 2 tbsp oil"
            placeholderTextColor={colors.textTertiary}
            returnKeyType="done"
            onSubmitEditing={onAnalyse}
            accessibilityLabel="Describe the meal to help the estimate"
            multiline
          />

          {notice ? (
            <Text style={styles.angleLabel} accessibilityLiveRegion="polite">
              {notice}
            </Text>
          ) : null}

          <Button
            label="Analyse"
            onPress={() => {
              haptics.tap();
              onAnalyse();
            }}
            fullWidth
            style={styles.analyseButton}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    flexGrow: 1,
  },
  photoWrap: {
    width: '100%',
    aspectRatio: 4 / 3,
    backgroundColor: colors.surface,
    borderBottomLeftRadius: radii.lg,
    borderBottomRightRadius: radii.lg,
    overflow: 'hidden',
  },
  photo: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  retakeButton: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  retakeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.cameraScrim,
    paddingLeft: spacing.sm,
    paddingRight: spacing.md,
    paddingVertical: spacing.xs + 2,
    borderRadius: radii.pill,
  },
  retakeText: {
    ...type.label,
    color: colors.text,
  },
  anglesBlock: {
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  thumbRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  thumbWrap: {
    width: 64,
    height: 64,
  },
  thumb: {
    width: 64,
    height: 64,
    borderRadius: radii.btn,
    backgroundColor: colors.surface,
  },
  thumbRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: radii.pill,
    backgroundColor: colors.cameraScrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  angleActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  angleLabel: {
    ...type.caption,
    color: colors.textSecondary,
    flex: 1,
  },
  form: {
    padding: spacing.gutter,
    gap: spacing.sm,
  },
  noteInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.btn,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    minHeight: 52,
    maxHeight: 96,
  },
  analyseButton: {
    marginTop: spacing.xs,
  },
});
