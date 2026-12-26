// ═══════════════════════════════════════════════════════════════════════
// MealPhotoScreen — PRD §7.4, meal photo + optional annotation.
//
// Phase order (see src/components/capture/capturePhases.ts for the pure
// state machine): camera -> review -> processing -> confirming, with
// `error` reachable from `processing`. This replaced an earlier
// "annotate-before-capture" layout after real device use surfaced two
// problems:
//
//   1. The "what is it?" text field used to sit on the camera screen
//      BEFORE capture. Users shoot/pick the photo first and only then
//      know what's worth describing — doubly true for gallery picks,
//      where a pre-capture field made no sense at all. Now: capture (or
//      pick) lands on `review`, where the photo is shown, the text field
//      is pre-focused, and a single "Analyse" action sits under it.
//   2. A gallery pick used to leave the user stuck on the camera screen
//      showing a static "reading food" message — no way back, no cancel.
//      `processing` now shows the captured photo dimmed behind a genuine
//      (if honest-not-literal) progress indicator via ProcessingOverlay,
//      and its Cancel action — plus the Android hardware back button,
//      wired via useCaptureBackHandler — always returns to `review` with
//      the photo and typed note fully intact (never a blank camera).
//
// ⚠️ 2026-09-29: the hold-to-record voice note was REMOVED from this
// screen (and from ReviewPanel, capturePhases, captureJobs, and
// prompts.ts) when Google Gemini was dropped and OpenRouter became the
// only provider — see runs.ts's `runMealPhoto`. The typed note is now
// the whole annotation UI, and it still carries PRD §7.4's rule to the
// model: "the user's stated quantities win".
//
// Where the user gives no quantity for a component, PRD §7.4 says the
// model estimates and marks confidence 'low' — this screen never
// upgrades that confidence itself; it is surfaced honestly by the
// ConfirmSheet via the existing confidence ladder (PRD §10).
//
// Missing proxy config degrades gracefully, same pattern as the other
// two AI screens: no camera permission prompt fires, just a message and
// a link to manual entry.
//
// Date threading (task fix): reads `route.params.date` — the date
// TodayScreen was showing when this route was opened — instead of always
// calling `todayLocalISO()`. Photographing a plate eaten yesterday and
// annotating it this morning is a legitimate backfill, not a
// live-capture-only action. `CaptureDateBanner` surfaces a non-today date
// on the camera/review phases rather than silently changing which day
// this logs against.
//
// ─── Background analysis (task brief: "the scan can take a minute and
// I'm stuck waiting") ─────────────────────────────────────────────────
// The actual AI call no longer lives in this screen's own async
// function — `runAnalysis` now submits a job to src/lib/captureJobs and
// returns immediately, and a background job outlives this component
// entirely. `capturePhases.ts` itself is UNCHANGED (still owns exactly
// the draft/phase shape it always did — its own tests are untouched) —
// `activeJobId` is separate screen-local state that tracks which
// submitted job this screen is currently watching via `useCaptureJob`. A
// `useEffect` below applies the job's eventual `done`/`error` outcome to
// the existing phase machine exactly the way the old inline `await`
// used to, which is what keeps a fast scan (the common case) feeling
// exactly as synchronous as before: nothing here artificially waits or
// polls, the ConfirmSheet just appears the moment the job settles while
// this screen is still around to see it. If the user leaves first (the
// new "Leave — I'll get notified" action on ProcessingOverlay, or simply
// backgrounding/closing the app), `useWatchCaptureJob`'s cleanup stops
// suppressing the job's completion, and it surfaces later via a local
// notification plus the Today indicator pill instead — see
// src/lib/captureJobs/store.ts's header for why this needed no timeout
// heuristic to decide which path a given capture takes.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type CameraCapturedPicture } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing, type } from '../lib/theme';
import * as haptics from '../lib/haptics';
import { resolveCaptureDate } from '../lib/dateNav';
import { getDatabase } from '../lib/db';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { useAiConsent } from '../components/AiConsent';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { CaptureCloseButton } from '../components/capture/CaptureCloseButton';
import { TorchButton } from '../components/capture/TorchButton';
import type { PendingEntry } from '../lib/pendingEntry';
import { AI_UNAVAILABLE_MESSAGE, isAiConfigured } from '../lib/ai/transport';
import { dismissJob, submitJob, useCaptureJob, useWatchCaptureJob, type CaptureJobInput } from '../lib/captureJobs';
import * as potRepo from '../db/repositories/potRepo';
import { dismissPotNudge, hasPotNudgeBeenDismissed } from '../lib/potActions';
import {
  addExtraPhotos,
  cancelProcessing,
  draftPhotos,
  remainingPhotoSlots,
  removePhotoAt,
  retryFromError,
  toCamera,
  toConfirming,
  toError,
  toProcessing,
  toReview,
  updateTextNote,
  INITIAL_CAPTURE_PHASE,
  type CapturedPhoto,
  type CapturePhase,
  type ReviewDraft,
  MAX_MEAL_PHOTOS,
} from '../components/capture/capturePhases';
import { CaptureControlBar } from '../components/capture/CaptureControlBar';
import { CaptureHint } from '../components/capture/CaptureHint';
import { CaptureStatusScreen } from '../components/capture/CaptureStatusScreen';
import { ProcessingOverlay } from '../components/capture/ProcessingOverlay';
import { ReviewPanel } from '../components/capture/ReviewPanel';
import { useCaptureBackHandler } from '../components/capture/useCaptureBackHandler';
import { CaptureDateBanner } from '../components/capture/CaptureDateBanner';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Route = RouteProp<RootStackParamList, 'MealPhoto'>;

export function MealPhotoScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const date = resolveCaptureDate(route.params?.date);
  const insets = useSafeAreaInsets();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [cameraRef, setCameraRef] = useState<CameraView | null>(null);
  const [phase, setPhase] = useState<CapturePhase>(INITIAL_CAPTURE_PHASE);
  // AI result for the confirm phase — not part of the phase machine's
  // draft (that's user-entered state; this is the model's output), set
  // at the same moment the phase flips to 'confirming'.
  const [confirmEntries, setConfirmEntries] = useState<PendingEntry[]>([]);
  // Which background job (src/lib/captureJobs) this screen is currently
  // watching, if any. Separate from `phase`/`ReviewDraft` deliberately —
  // the phase machine stays exactly as it was (still fully covered by
  // capturePhases.test.ts); this is purely screen-local bookkeeping for
  // "which job do I apply once it settles".
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const activeJob = useCaptureJob(activeJobId);
  const { ensureConsent, consentSheet } = useAiConsent();
  const singleFlight = useSingleFlight();
  const [notice, setNotice] = useState<string>();
  const [torch, setTorch] = useState(false);
  // Suppresses the background notification while this screen is mounted
  // and tracking the job — see useCaptureJob.ts / store.ts's "fast path"
  // docs for exactly what this changes.
  useWatchCaptureJob(activeJobId);

  // Meal-photo -> pot nudge (task brief): when an active pot exists, offer
  // "log from your pot instead — it's more accurate" ONCE (persisted via
  // potActions.hasPotNudgeBeenDismissed/dismissPotNudge — the same
  // additive-table pattern src/lib/notifications/settingsStore.ts uses),
  // non-modally (a dismissable banner on the camera phase only, not a
  // popup blocking the shutter), dismissible. Checked only while on the
  // `camera` phase — the decision this nudge is trying to influence
  // ("should I even take this photo, or log from my pot instead?") is
  // only live at that moment; it would be noise on review/processing.
  const [showPotNudge, setShowPotNudge] = useState(false);
  useEffect(() => {
    if (phase.phase !== 'camera') return;
    let cancelled = false;
    (async () => {
      const db = await getDatabase();
      const [dismissed, activePots] = await Promise.all([hasPotNudgeBeenDismissed(db), potRepo.getActivePots(db)]);
      if (!cancelled) setShowPotNudge(!dismissed && activePots.length > 0);
    })();
    return () => {
      cancelled = true;
    };
  }, [phase.phase]);

  const dismissPotNudgeBanner = useCallback(() => {
    setShowPotNudge(false);
    void getDatabase().then((db) => dismissPotNudge(db));
  }, []);

  const goToPotFromNudge = useCallback(() => {
    dismissPotNudgeBanner();
    // Backfill consistency: this screen already holds the threaded date —
    // hand it to the pot router instead of letting the handoff reset the
    // day to today (PotQuickAccess threads it into PotLogServing).
    navigation.navigate('PotQuickAccess', { date });
  }, [dismissPotNudgeBanner, navigation, date]);

  // Abandons whatever job this screen is currently tracking — the shared
  // meaning behind "Cancel", the hardware back button during processing,
  // discarding the ConfirmSheet, and re-submitting after an inline error
  // (see each call site below for why each of those counts as
  // "abandon"). Deliberately NOT what "Leave — I'll get notified" does —
  // that leaves the job running; see ProcessingOverlay's file header.
  const finishActiveJob = useCallback(async () => {
    if (!activeJobId) return;
    const db = await getDatabase();
    dismissJob(db, activeJobId);
    setActiveJobId(null);
  }, [activeJobId]);

  useCaptureBackHandler(phase, setPhase, finishActiveJob);

  // Applies a watched job's eventual outcome to the existing phase
  // machine — the exact same `toConfirming`/`toError` calls the old
  // inline `await runMealPhoto(...)` used to make directly. This is what
  // makes the fast path feel unchanged: when the job settles while this
  // effect is still subscribed, the transition happens immediately, no
  // different from the previous synchronous flow.
  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status === 'done') {
      setConfirmEntries(activeJob.entries ?? []);
      setPhase((prev) => toConfirming(prev));
    } else if (activeJob.status === 'error') {
      setPhase((prev) => toError(prev, activeJob.errorMessage ?? 'Something went wrong.'));
    }
  }, [activeJob]);

  const goToManualEntry = useCallback(() => {
    navigation.navigate('FoodEntry', { date });
  }, [navigation, date]);

  const cancelAnalysis = useCallback(() => {
    void finishActiveJob();
    setPhase((prev) => cancelProcessing(prev));
  }, [finishActiveJob]);

  const leaveAnalysisInBackground = useCallback(() => {
    // Deliberately does NOT touch activeJobId/dismissJob — the job keeps
    // running; unmounting this screen just stops watching it, so its
    // eventual result surfaces via notification + the Today pill instead.
    navigation.goBack();
  }, [navigation]);

  const retakePhoto = useCallback(() => setPhase(toCamera()), []);
  const retryAfterError = useCallback(() => {
    // "Try again" re-shows `review` for a fresh Analyse tap (unchanged
    // behaviour) — the job that just errored has already been shown to
    // the user inline, so it's done being useful; drop it rather than
    // leaving it to also show up as a stale "failed" pill on Today.
    void finishActiveJob();
    setPhase((prev) => retryFromError(prev));
  }, [finishActiveJob]);

  // Closing the confirm sheet keeps the finished scan on Today.
  const keepForLater = useCallback(() => {
    navigation.goBack();
    showToast('Kept on Today, ready to review');
  }, [navigation]);

  // Submits the review draft as a background job (src/lib/captureJobs)
  // and returns immediately — the actual AI call happens outside this
  // screen's lifecycle from here on. Called only from the 'review' phase
  // (see the Analyse button below), so it takes the draft directly rather
  // than re-reading it back out of state.
  //
  // Only the file URIs are submitted (all of them, primary first). The
  // runner (src/lib/captureJobs/runner.ts) decodes, downsizes and encodes
  // each file itself — which keeps up to four photos under the proxy's
  // body limit and is what lets a retry after this process restarted work.
  const submitAnalysis = useCallback(
    (draft: ReviewDraft) =>
      singleFlight('analyse', async () => {
        try {
          if (!(await ensureConsent())) {
            setNotice('Nothing was sent. Allow AI features to get an estimate, or enter it yourself.');
            return;
          }
          const db = await getDatabase();
          setNotice(undefined);
          setPhase((prev) => toProcessing(prev));

          const photos = draftPhotos(draft);
          const input: CaptureJobInput = {
            kind: 'meal_photo',
            photoUri: photos[0].uri,
            photoUris: photos.map((p) => p.uri),
            textNote: draft.textNote.trim() || undefined,
          };
          setActiveJobId(submitJob(db, date, input).id);
        } catch (err) {
          console.error('[MealPhoto] could not start', err);
          setNotice('Couldn\u2019t start the estimate. Please try again.');
        }
      }),
    [date, ensureConsent, singleFlight]
  );

  const capturePhotoAndReview = useCallback(async () => {
    if (!cameraRef) return;
    try {
      // No base64: the job runner downsizes from the file, so encoding a
      // full-size frame here would only slow the shutter.
      const photo: CameraCapturedPicture = await cameraRef.takePictureAsync({ quality: 0.7 });
      setNotice(undefined);
      setPhase(toReview({ uri: photo.uri }));
    } catch (err) {
      console.error('[MealPhoto] capture failed', err);
      showToast('Couldn\u2019t take the photo. Try again.');
    }
  }, [cameraRef]);

  const pickFromGalleryAndReview = useCallback(async () => {
    // Multi-select is allowed from the start: picking three angles of a plate
    // in one go is the gallery equivalent of tapping "add angle" twice.
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.7,
        allowsMultipleSelection: true,
        selectionLimit: MAX_MEAL_PHOTOS,
      });
      if (result.canceled || result.assets.length === 0) return;
      const [first, ...rest] = result.assets.map((a): CapturedPhoto => ({ uri: a.uri }));
      setNotice(undefined);
      setPhase(addExtraPhotos(toReview(first), rest));
    } catch (err) {
      console.error('[MealPhoto] gallery failed', err);
      showToast('Couldn\u2019t open your photos. Try again.');
    }
  }, []);

  // Extra angles, added from the review phase. The OS camera (a tap-and-return,
  // same as PotLogServingScreen's serving photo) rather than re-entering the
  // in-app viewfinder, which would mean threading "adding" state through the
  // phase machine just to land back on the same review screen.
  const addAngleFromCamera = useCallback(async () => {
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setNotice('Allow camera access in Settings, or add the photo from your gallery.');
        return;
      }
      const shot = await ImagePicker.launchCameraAsync({ quality: 0.7 });
      if (shot.canceled || shot.assets.length === 0) return;
      const added = shot.assets.map((a): CapturedPhoto => ({ uri: a.uri }));
      setPhase((prev) => addExtraPhotos(prev, added));
    } catch (err) {
      console.error('[MealPhoto] camera failed', err);
      setNotice('The camera didn\u2019t open. Try again.');
    }
  }, []);

  const addAngleFromGallery = useCallback(async (slots: number) => {
    if (slots <= 0) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.7,
        allowsMultipleSelection: true,
        selectionLimit: slots,
      });
      if (result.canceled || result.assets.length === 0) return;
      const added = result.assets.map((a): CapturedPhoto => ({ uri: a.uri }));
      setPhase((prev) => addExtraPhotos(prev, added));
    } catch (err) {
      console.error('[MealPhoto] gallery failed', err);
      setNotice('Couldn\u2019t open your photos. Try again.');
    }
  }, []);

  if (!isAiConfigured()) {
    return (
      <CaptureStatusScreen
        title="Meal photo unavailable"
        message={AI_UNAVAILABLE_MESSAGE}
        actions={[{ label: 'Enter manually instead', onPress: goToManualEntry }]}
      />
    );
  }

  if (phase.phase === 'confirming') {
    return (
      <ConfirmSheet
        entries={confirmEntries}
        date={date}
        onConfirm={async () => {
          // The job has done everything it's going to do — its entries
          // are saved by ConfirmSheet itself; drop it so it doesn't also
          // linger as a stale "ready to confirm" pill on Today.
          await finishActiveJob();
          navigation.goBack();
        }}
        onCancel={keepForLater}
        fallbackAction={undefined}
      />
    );
  }

  if (phase.phase === 'error') {
    return (
      <CaptureStatusScreen
        title="Couldn't get an estimate"
        message={phase.message}
        actions={[
          { label: 'Try again', onPress: retryAfterError },
          {
            label: 'Enter manually instead',
            onPress: () => {
              void finishActiveJob();
              goToManualEntry();
            },
            variant: 'secondary',
          },
        ]}
      />
    );
  }

  if (phase.phase === 'processing') {
    const photoCount = draftPhotos(phase.draft).length;
    return (
      <ProcessingOverlay
        photo={phase.draft.photo}
        stages={
          photoCount > 1
            ? [`Uploading ${photoCount} photos…`, 'Putting the angles together…', 'Working out portions…']
            : undefined
        }
        onCancel={cancelAnalysis}
        onLeaveInBackground={leaveAnalysisInBackground}
      />
    );
  }

  if (phase.phase === 'review') {
    return (
      <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <CaptureDateBanner date={date} />
        <ReviewPanel
          photos={draftPhotos(phase.draft)}
          onRemovePhoto={(i) => setPhase((prev) => removePhotoAt(prev, i))}
          onAddAngleFromCamera={() => void addAngleFromCamera()}
          onAddAngleFromGallery={() => void addAngleFromGallery(remainingPhotoSlots(phase.draft))}
          textNote={phase.draft.textNote}
          onChangeTextNote={(v) => setPhase((prev) => updateTextNote(prev, v))}
          onRetake={retakePhoto}
          onAnalyse={() => void submitAnalysis(phase.draft)}
          notice={notice}
        />
        {consentSheet}
      </View>
    );
  }

  // phase.phase === 'camera' from here down.

  if (!cameraPermission) {
    return <View style={styles.screen} />;
  }

  if (!cameraPermission.granted) {
    return (
      <CaptureStatusScreen
        title="Camera access needed"
        message={
          cameraPermission.canAskAgain
            ? 'Joule needs the camera to photograph your meal.'
            : 'Camera access is off for Joule. Turn it on in your phone settings, pick a photo from your gallery, or enter the food yourself.'
        }
        actions={[
          cameraPermission.canAskAgain
            ? { label: 'Allow camera access', onPress: () => void requestCameraPermission() }
            : { label: 'Open settings', onPress: () => void Linking.openSettings() },
          { label: 'Pick from gallery instead', onPress: () => void pickFromGalleryAndReview(), variant: 'secondary' as const },
          { label: 'Enter manually instead', onPress: goToManualEntry, variant: 'secondary' as const },
        ]}
      />
    );
  }

  return (
    <View style={styles.screen}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" ref={setCameraRef} enableTorch={torch} />
      <CaptureCloseButton />
      <View style={[styles.overlay, { paddingTop: insets.top + spacing.xxxl, paddingBottom: insets.bottom + spacing.lg }]}>
        <CaptureDateBanner date={date} />
        <CaptureHint>Photograph the plate. You can add a note next.</CaptureHint>

        {showPotNudge && (
          <Pressable
            onPress={() => {
              haptics.tap();
              goToPotFromNudge();
            }}
            style={({ pressed }) => [styles.potNudge, pressed && styles.potNudgePressed]}
            accessibilityRole="button"
          >
            <Text style={styles.potNudgeText}>Log from your pot instead — it&apos;s more accurate</Text>
            <Pressable onPress={dismissPotNudgeBanner} hitSlop={14} accessibilityRole="button" accessibilityLabel="Dismiss">
              <Ionicons name="close" size={18} color={colors.textSecondary} />
            </Pressable>
          </Pressable>
        )}

        <View style={styles.spacer} />

        <CaptureControlBar
          onShutterPress={() => void capturePhotoAndReview()}
          onGalleryPress={() => void pickFromGalleryAndReview()}
          onManualEntryPress={goToManualEntry}
          leadingAccessory={<TorchButton on={torch} onToggle={() => setTorch((v) => !v)} />}
        />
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
    paddingHorizontal: spacing.gutter,
  },
  spacer: {
    flex: 1,
  },
  potNudge: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.overlay,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.cozy,
    maxWidth: '100%',
  },
  potNudgePressed: {
    backgroundColor: colors.cameraScrim,
  },
  potNudgeText: {
    ...type.label,
    color: colors.accent,
    flexShrink: 1,
  },
});
