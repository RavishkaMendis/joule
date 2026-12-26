// ═══════════════════════════════════════════════════════════════════════
// PotIngredientsPhotoScreen — PRD §7.5 / task brief "meal-prep workflow":
// "Photograph the ingredients (raw, pre-cook) and have the model
// identify them into an editable ingredient list."
//
// Deliberately self-contained rather than reusing src/lib/captureJobs or
// src/components/capture/** (both off-limits to this feature — they're
// tightly coupled to the four existing capture paths and owned by
// concurrent agents). This is a much simpler flow than those: one photo,
// one AI call, then straight back to PotCreateScreen with the result
// — no review/annotate step, no continuous-capture basket, no background
// job queue. `runPotIngredientsPhoto` (src/lib/ai/runs.ts) reuses the
// exact same `callOpenRouterStructured` plumbing and kJ/plausibility rail as
// every other AI path; only the prompt (and this screen) are new.
//
// PRD §7's "always a human beat before save" applies here exactly like
// everywhere else: this screen never creates the pot or writes anything.
// It only ever hands PotCreateScreen a batch of EDITABLE draft rows —
// every field (name, raw grams, kcal, macros) stays a plain text input
// there, identical to a manually typed ingredient.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions, type CameraCapturedPicture } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { PotIngredientDraftParam, RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, radii, spacing, type } from '../lib/theme';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { AI_UNAVAILABLE_MESSAGE, isAiConfigured } from '../lib/ai/transport';
import { runPotIngredientsPhoto } from '../lib/ai/runs';
import { downsizedBase64 } from '../lib/ai/imagePrep';
import { describeAiFailure } from '../lib/captureJobs/jobReducer';
import { generateId } from '../lib/ids';
import { pendingEntryToDraftParam } from '../lib/potActions';
import { Button } from '../components/ui';
import { useAiConsent } from '../components/AiConsent';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';

type Nav = NativeStackNavigationProp<RootStackParamList, 'PotIngredientsPhoto'>;
type Route = RouteProp<RootStackParamList, 'PotIngredientsPhoto'>;

// `review` is where the context note lives: shoot (or pick) first, THEN say what
// it is. The note used to sit on the camera overlay before the shutter, where
// a photo of a pot of dal is already analysing the instant it is taken — and a
// gallery pick has no "before" at all — so in practice nobody could add context
// to the photo they had actually just taken. Same fix MealPhotoScreen got.
type Phase =
  | { phase: 'camera' }
  | { phase: 'review'; uri: string; base64?: string }
  | { phase: 'analysing' }
  | { phase: 'error'; message: string; uri: string; base64?: string };

export function PotIngredientsPhotoScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  // 'raw' is the original flow: photograph the ingredients before cooking.
  // The quick-pot door opens this same screen with `basis: 'cooked'`, and
  // everything below — the prompt the model is given, the on-screen hint, the
  // label on the resulting rows — follows from it. See navigation.ts.
  const basis = route.params?.basis ?? 'raw';
  const insets = useSafeAreaInsets();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [cameraRef, setCameraRef] = useState<CameraView | null>(null);
  const [phase, setPhase] = useState<Phase>({ phase: 'camera' });
  // Optional typed context for the model — "chicken thighs, bone-in", "skin
  // off", "this is paneer not tofu". The whole reason this field exists: a
  // photo of a cut of meat cannot tell the model whether the bone is still
  // in it, and that is a several-hundred-kcal difference on a pot. Entered on
  // the `review` phase, after the photo exists.
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string>();
  // The photo being analysed, so Cancel can go back to it.
  const [pendingUri, setPendingUri] = useState<string | null>(null);
  const { ensureConsent, consentSheet } = useAiConsent();
  const singleFlight = useSingleFlight();
  // Which analysis is still wanted. Cancelling or leaving bumps it, so a late
  // answer can never navigate or overwrite the screen.
  const run = useRef(0);
  useEffect(() => () => void (run.current += 1), []);

  const backToPotCreate = useCallback(() => navigation.goBack(), [navigation]);

  const analyse = useCallback(
    async (uri: string, fallbackBase64?: string) => {
      if (!(await ensureConsent())) {
        setNotice('Nothing was sent. Allow AI features to get an estimate, or add the ingredients yourself.');
        return;
      }
      setNotice(undefined);
      const mine = (run.current += 1);
      setPhase({ phase: 'analysing' });
      let base64: string;
      try {
        base64 = await downsizedBase64(uri, fallbackBase64);
      } catch (err) {
        console.error('[PotIngredientsPhoto] could not read photo', err);
        if (run.current !== mine) return;
        setPhase({
          phase: 'error',
          message: "That photo couldn't be read. Try again, or add the ingredients yourself.",
          uri,
          base64: fallbackBase64,
        });
        return;
      }
      const result = await runPotIngredientsPhoto(base64, { textNote: note.trim() || undefined, basis });
      if (run.current !== mine) return;

      if (!result.ok) {
        // Use the shared, EXHAUSTIVE mapping rather than a local ternary
        // chain. A ternary silently collapses any unhandled reason into
        // the generic network message — which is exactly what happened
        // when the proxy transport added `proxy_unauthorized` and
        // `proxy_model_not_permitted`: a token misconfiguration would
        // have told the user to check their connection. `describeAiFailure`
        // is a switch over the full union, so a future reason is a compile
        // error here instead of a quietly wrong message.
        const message =
          result.reason === 'no_items'
            ? "Couldn't make out any ingredients. Try again in better light with the food spread out, or add them yourself."
            : describeAiFailure('meal_photo', result);
        setPhase({ phase: 'error', message, uri, base64: fallbackBase64 });
        return;
      }

      // Stamp the basis onto every row: PotCreateScreen labels its grams
      // column from the ROW's basis, so a cooked row never gets shown under a
      // "raw weight" label. Only set for the cooked door — a raw row that
      // carries `basis: 'raw'` explicitly is the same as one that omits it,
      // and omitting keeps every existing raw-flow row byte-identical.
      const draftIngredients: PotIngredientDraftParam[] = result.entries.map((e) => ({
        ...pendingEntryToDraftParam(e),
        ...(basis === 'cooked' ? { basis: 'cooked' as const } : {}),
      }));
      // BUG FIX (same class as PotBarcodeAddScreen's — see its handleAddNew
      // comment): React Navigation v7's `navigate()` no longer pops back to
      // an existing same-named route unless it's already focused, so this
      // used to PUSH a second, blank PotCreateScreen instead of returning
      // to the in-progress one — losing the pot's name/cooked weight/every
      // other ingredient from the user's perspective. `popTo` is v7's
      // dedicated "go back to this screen, merging params" action.
      // `quick` is deliberately NOT passed: merge keeps whatever mode
      // PotCreate was opened in, and the rows already carry their own basis.
      navigation.popTo('PotCreate', { draftIngredients, draftKey: generateId('draft') }, { merge: true });
    },
    [navigation, note, basis, ensureConsent]
  );

  const cancelAnalysis = (uri: string | null) => {
    run.current += 1;
    setPhase(uri ? { phase: 'review', uri } : { phase: 'camera' });
  };

  const capturePhoto = useCallback(async () => {
    if (!cameraRef) return;
    try {
      // No base64: `analyse` downsizes from the file (ai/imagePrep.ts).
      const photo: CameraCapturedPicture = await cameraRef.takePictureAsync({ quality: 0.7 });
      setPhase({ phase: 'review', uri: photo.uri });
    } catch (err) {
      console.error('[PotIngredientsPhoto] capture failed', err);
      showToast('Couldn\u2019t take the photo. Try again.');
    }
  }, [cameraRef]);

  const pickFromGallery = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (result.canceled || result.assets.length === 0) return;
      setPhase({ phase: 'review', uri: result.assets[0].uri });
    } catch (err) {
      console.error('[PotIngredientsPhoto] gallery failed', err);
      showToast('Couldn\u2019t open your photos. Try again.');
    }
  }, []);

  if (!isAiConfigured()) {
    return (
      <View style={[styles.statusScreen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Text style={styles.statusTitle}>Ingredient photo unavailable</Text>
        <Text style={styles.statusMessage}>{AI_UNAVAILABLE_MESSAGE}</Text>
        <Button label="Back to manual entry" onPress={backToPotCreate} fullWidth />
      </View>
    );
  }

  if (phase.phase === 'analysing') {
    return (
      <View style={[styles.statusScreen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <ActivityIndicator color={colors.accent} size="large" />
        <Text style={styles.statusMessage}>
          {basis === 'cooked' ? 'Reading the finished pot…' : 'Identifying ingredients…'}
        </Text>
        {note.trim().length > 0 && (
          // Show it back verbatim: the user should be able to see exactly what
          // context the model was given, and to check it was actually sent.
          <Text style={styles.noteEcho}>Your note: “{note.trim()}”</Text>
        )}
        <Button label="Cancel" variant="secondary" onPress={() => cancelAnalysis(pendingUri)} fullWidth />
      </View>
    );
  }

  if (phase.phase === 'error') {
    return (
      <View style={[styles.statusScreen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Text style={styles.statusTitle}>Couldn&apos;t read that photo</Text>
        <Text style={styles.statusMessage}>{phase.message}</Text>
        <Button label="Try again" onPress={() => setPhase({ phase: 'review', uri: phase.uri, base64: phase.base64 })} fullWidth />
        <Button label="Add ingredients yourself" variant="ghost" onPress={backToPotCreate} fullWidth />
      </View>
    );
  }

  if (phase.phase === 'review') {
    const reviewPhase = phase;
    return (
      // ⚠️ `presentation: 'modal'` route — see the camera overlay's note below.
      <KeyboardAvoidingView
        style={[styles.reviewScreen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}
        behavior={MODAL_KEYBOARD_BEHAVIOR}
      >
        <ScrollView contentContainerStyle={styles.reviewContent} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <Image source={{ uri: reviewPhase.uri }} style={styles.reviewPhoto} resizeMode="cover" />
          <Text style={styles.reviewHint}>
            {basis === 'cooked'
              ? 'Add context for the finished pot — what is in it, what is not visible'
              : 'Add context for these raw ingredients — cut, bone, skin, brand'}
          </Text>
          <TextInput
            style={styles.reviewNoteInput}
            value={note}
            onChangeText={setNote}
            placeholder={
              basis === 'cooked'
                ? 'e.g. chicken curry with coconut milk, 3 tbsp oil'
                : 'e.g. chicken thighs, bone-in, skin on'
            }
            placeholderTextColor={colors.textTertiary}
            multiline
            maxLength={300}
            accessibilityLabel="Note about this photo"
          />
          {notice ? (
            <Text style={styles.reviewHint} accessibilityLiveRegion="polite">
              {notice}
            </Text>
          ) : null}
          <Button
            label="Analyse"
            onPress={() => {
              setPendingUri(reviewPhase.uri);
              void singleFlight('analyse', () => analyse(reviewPhase.uri, reviewPhase.base64));
            }}
            fullWidth
          />
          <Button label="Retake" variant="ghost" onPress={() => setPhase({ phase: 'camera' })} fullWidth />
          <Button label="Close" variant="ghost" onPress={backToPotCreate} fullWidth />
        </ScrollView>
        {consentSheet}
      </KeyboardAvoidingView>
    );
  }

  if (!cameraPermission) {
    return <View style={styles.screen} />;
  }

  if (!cameraPermission.granted) {
    return (
      <View style={[styles.statusScreen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <Text style={styles.statusTitle}>Camera access needed</Text>
        <Text style={styles.statusMessage}>
          {cameraPermission.canAskAgain
            ? 'Joule needs the camera to photograph raw ingredients.'
            : 'Camera access is off for Joule. Turn it on in your phone settings, pick a photo from your gallery, or add the ingredients yourself.'}
        </Text>
        {cameraPermission.canAskAgain ? (
          <Button label="Allow camera access" onPress={() => void requestCameraPermission()} fullWidth />
        ) : (
          <Button label="Open settings" onPress={() => void Linking.openSettings()} fullWidth />
        )}
        <Button label="Pick from gallery instead" variant="ghost" onPress={() => void pickFromGallery()} fullWidth />
        <Button label="Add ingredients yourself" variant="ghost" onPress={backToPotCreate} fullWidth />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" ref={setCameraRef} />
      <View style={[styles.overlay, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={styles.hintPill}>
          <Text style={styles.hintText}>
            {basis === 'cooked'
              ? 'Photograph the COOKED pot: the finished dish, not the raw ingredients'
              : 'Lay out the RAW ingredients, before cooking and before any oil'}
          </Text>
        </View>

        <View style={styles.spacer} />

        <View style={styles.controlRow}>
          <Pressable onPress={() => void pickFromGallery()} style={styles.smallButton} accessibilityRole="button">
            <Text style={styles.smallButtonText}>Gallery</Text>
          </Pressable>
          <Pressable onPress={() => void capturePhoto()} style={styles.shutter} accessibilityRole="button" accessibilityLabel="Take photo" />
          <Pressable onPress={backToPotCreate} style={styles.smallButton} accessibilityRole="button">
            <Text style={styles.smallButtonText}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  overlay: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
  },
  hintPill: {
    backgroundColor: colors.cameraScrim,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  hintText: {
    ...type.caption,
    color: colors.text,
  },
  reviewScreen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  reviewContent: {
    flexGrow: 1,
    padding: spacing.lg,
    gap: spacing.md,
    alignItems: 'stretch',
  },
  reviewPhoto: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  reviewHint: {
    ...type.caption,
    color: colors.textSecondary,
  },
  reviewNoteInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    minHeight: minTouchTarget * 2,
    maxHeight: 140,
    textAlignVertical: 'top',
  },
  noteEcho: {
    ...type.caption,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  spacer: {
    flex: 1,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  shutter: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.text,
    borderWidth: 4,
    borderColor: colors.surfaceAlt,
  },
  smallButton: {
    minHeight: minTouchTarget,
    minWidth: minTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
  },
  smallButtonText: {
    ...type.caption,
    color: colors.text,
  },
  statusScreen: {
    flex: 1,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.gutter,
    gap: spacing.md,
  },
  statusTitle: {
    ...type.h2,
    color: colors.text,
    textAlign: 'center',
  },
  statusMessage: {
    ...type.body,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
