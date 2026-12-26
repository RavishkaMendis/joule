// ═══════════════════════════════════════════════════════════════════════
// LabelScanScreen — PRD §7.3, the workhorse in Australia.
//
// Photo of the Nutrition Information Panel -> the small/fast model tier
// reads the per-100g column, detecting kcal vs kJ -> ONE shared ConfirmSheet.
// The user enters/edits grams consumed there; "save to my foods" is
// handled by the sheet itself on every successful scan (PRD §7.3).
//
// This screen doesn't need MealPhotoScreen's review/annotate step (there
// is nothing to annotate — the label is the source of truth), but it
// shared MealPhotoScreen's exact "dead end while analysing" bug: a
// gallery pick used to land straight on a static ActivityIndicator with
// no way back. Fixed the same way: `processing` renders the picked/shot
// photo dimmed behind ProcessingOverlay, with a Cancel action and the
// Android hardware back button (useCaptureBackHandler) both wired to
// return to `camera` rather than trapping the user. The camera-phase
// chrome, hint pill, and control row are shared with MealPhotoScreen/
// BarcodeScanScreen via src/components/capture/* so the three capture
// screens read as one family.
//
// PRD §7's non-negotiable rule applies here like everywhere else: this
// screen never calls foodRepo directly. `runLabelOcr` only ever returns
// PendingEntry[] for the ConfirmSheet to render and the user to confirm.
//
// Missing proxy config degrades gracefully: shows a plain "add a key" message
// and a link straight to manual entry, camera view never even mounts.
//
// Date threading (task fix): reads `route.params.date` — the date
// TodayScreen was showing when this route was opened — instead of always
// calling `todayLocalISO()`. A nutrition-label photo for something eaten
// yesterday is a legitimate backfill, not a live-capture-only action.
// `CaptureDateBanner` surfaces a non-today date plainly rather than
// silently changing which day this logs against.
//
// ─── Background analysis ─────────────────────────────────────────────
// Same src/lib/captureJobs wiring as MealPhotoScreen (see that file's
// header for the full mechanism/rationale) — `processPhoto` submits a
// job and returns immediately instead of awaiting `runLabelOcr` inline.
// A label scan is normally the fastest of the three AI paths (a few
// seconds, the cheap label model, no vision-heavy meal-photo reasoning), so the
// common case is unaffected in feel: this screen stays subscribed via
// `useCaptureJob` and shows ConfirmSheet the moment it settles, same as
// before. The queue only becomes visible on a slow/flaky network, via
// ProcessingOverlay's new "Leave — I'll get notified" action.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { CameraView, useCameraPermissions, type CameraCapturedPicture } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, radii, spacing } from '../lib/theme';
import { resolveCaptureDate } from '../lib/dateNav';
import { computeScanGuideRect, placeGuideInPreview, type GuidePlacement } from '../lib/scanGuide';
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
import {
  toCamera,
  toConfirming,
  toError,
  toProcessing,
  INITIAL_CAPTURE_PHASE,
  type CapturedPhoto,
  type CapturePhase,
} from '../components/capture/capturePhases';
import { CaptureControlBar } from '../components/capture/CaptureControlBar';
import { CaptureHint } from '../components/capture/CaptureHint';
import { CaptureStatusScreen } from '../components/capture/CaptureStatusScreen';
import { ProcessingOverlay } from '../components/capture/ProcessingOverlay';
import { CaptureDateBanner } from '../components/capture/CaptureDateBanner';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Route = RouteProp<RootStackParamList, 'LabelScan'>;

/**
 * LabelScanScreen has no `review`/annotate step (there is nothing to
 * annotate — see file header) and never carries a typed note, but it
 * reuses the phase machine's `processing`/`error` shape (with an empty
 * empty-`textNote` draft) purely so it can share
 * ProcessingOverlay with MealPhotoScreen instead of re-implementing an
 * equivalent dead-end fix twice. It does NOT reuse
 * useCaptureBackHandler/handleHardwareBack, since those resolve `error`
 * back to a genuine `review` phase this screen never renders — see the
 * screen-local back handler below instead, which only ever moves
 * between the phases this screen actually has.
 */
function toProcessingDraft(photo: CapturedPhoto): CapturePhase {
  return toProcessing({ phase: 'review', draft: { photo, textNote: '' } });
}

export function LabelScanScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const date = resolveCaptureDate(route.params?.date);
  const insets = useSafeAreaInsets();
  const { width: viewportWidth, height: viewportHeight } = useWindowDimensions();
  const scanGuide = computeScanGuideRect(viewportWidth, viewportHeight, insets);
  // The camera preview's real size, measured — not the window's. The guide is
  // laid out centred inside this view, and the crop is computed from where it
  // actually is. Null until the first layout (and a capture before that sends
  // the full frame, which is the safe fallback).
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [phase, setPhase] = useState<CapturePhase>(INITIAL_CAPTURE_PHASE);
  const [cameraRef, setCameraRef] = useState<CameraView | null>(null);
  const [confirmEntries, setConfirmEntries] = useState<PendingEntry[]>([]);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const activeJob = useCaptureJob(activeJobId);
  const { ensureConsent, consentSheet } = useAiConsent();
  const singleFlight = useSingleFlight();
  const [notice, setNotice] = useState<string>();
  const [torch, setTorch] = useState(false);
  useWatchCaptureJob(activeJobId);

  const finishActiveJob = useCallback(async () => {
    if (!activeJobId) return;
    const db = await getDatabase();
    dismissJob(db, activeJobId);
    setActiveJobId(null);
  }, [activeJobId]);

  // Applies a watched job's eventual outcome — same mechanism as
  // MealPhotoScreen's identical effect; see that file's header.
  useEffect(() => {
    if (!activeJob) return;
    if (activeJob.status === 'done') {
      setConfirmEntries(activeJob.entries ?? []);
      setPhase((prev) => toConfirming(prev));
    } else if (activeJob.status === 'error') {
      setPhase((prev) => toError(prev, activeJob.errorMessage ?? 'Something went wrong.'));
    }
  }, [activeJob]);

  // Hardware back: `processing` cancels back to `camera` (this screen has
  // no review phase to restore, unlike MealPhotoScreen); `error` also
  // goes back to `camera` (there is nothing else to retry into); `camera`
  // and `confirming` defer to default navigation/Modal behaviour. Both
  // of those transitions abandon the in-flight job (see cancelScan).
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (phase.phase === 'processing' || phase.phase === 'error') {
          void finishActiveJob();
          setPhase(toCamera());
          return true;
        }
        return false;
      });
      return () => subscription.remove();
    }, [phase.phase, finishActiveJob])
  );

  const goToManualEntry = useCallback(() => {
    navigation.navigate('FoodEntry', { date });
  }, [navigation, date]);

  // Closing the confirm sheet keeps the finished scan on Today.
  const keepForLater = useCallback(() => {
    navigation.goBack();
    showToast('Kept on Today, ready to review');
  }, [navigation]);
  const cancelScan = useCallback(() => {
    void finishActiveJob();
    setPhase(toCamera());
  }, [finishActiveJob]);
  const leaveScanInBackground = useCallback(() => {
    // Job keeps running — see MealPhotoScreen's identical action for why.
    navigation.goBack();
  }, [navigation]);
  const retryAfterError = useCallback(() => {
    void finishActiveJob();
    setPhase(toCamera());
  }, [finishActiveJob]);

  const processPhoto = useCallback(
    async (photo: CapturedPhoto, guide?: GuidePlacement) => {
      if (!(await ensureConsent())) {
        setNotice('Nothing was sent. Allow AI features to read labels.');
        return;
      }
      const db = await getDatabase();
      setNotice(undefined);
      setPhase(toProcessingDraft(photo));
      const input: CaptureJobInput = { kind: 'label_ocr', photoUri: photo.uri, ...(guide ? { guide } : {}) };
      setActiveJobId(submitJob(db, date, input).id);
    },
    [date, ensureConsent]
  );

  const handleCapture = useCallback(() => singleFlight('photo', async () => {
    if (!cameraRef) return;
    try {
      // No base64 — the job runner crops and downsizes from the file.
      const photo: CameraCapturedPicture = await cameraRef.takePictureAsync({ quality: 0.7 });
      // Record where the guide sat so the runner can crop to it. The mapping to
      // real photo pixels happens there, against the decoded image's actual size
      // (ai/imagePrep.ts → scanGuide.mapGuideToPhotoCrop), and falls back to the
      // full frame if it cannot be done reliably.
      const guide = previewSize ? placeGuideInPreview(previewSize.width, previewSize.height, scanGuide) : undefined;
      await processPhoto({ uri: photo.uri }, guide);
    } catch (err) {
      console.error('[LabelScan] capture failed', err);
      showToast('Couldn\u2019t take the photo. Try again.');
    }
  }), [cameraRef, processPhoto, previewSize, scanGuide, singleFlight]);

  const handlePickFromGallery = useCallback(() => singleFlight('photo', async () => {
    // A gallery pick was not framed against the guide, so it is never cropped,
    // only downsized by the runner.
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.7,
      });
      if (result.canceled || result.assets.length === 0) return;
      await processPhoto({ uri: result.assets[0].uri });
    } catch (err) {
      console.error('[LabelScan] gallery failed', err);
      showToast('Couldn\u2019t open your photos. Try again.');
    }
  }), [processPhoto, singleFlight]);

  if (!isAiConfigured()) {
    return (
      <CaptureStatusScreen
        title="Label scan unavailable"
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
        title="Couldn't get the figures"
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
    return (
      <ProcessingOverlay
        photo={phase.draft.photo}
        stages={['Reading the label…', 'Checking the numbers…']}
        onCancel={cancelScan}
        onLeaveInBackground={leaveScanInBackground}
      />
    );
  }

  if (!permission) {
    return <View style={styles.screen} />;
  }

  if (!permission.granted) {
    return (
      <>
        <CaptureStatusScreen
          title="Camera access needed"
          message={
            notice ??
            (permission.canAskAgain
              ? 'Joule needs the camera to photograph nutrition labels.'
              : 'Camera access is off for Joule. Turn it on in your phone settings, pick a photo from your gallery, or enter the food yourself.')
          }
          actions={[
            permission.canAskAgain
              ? { label: 'Allow camera access', onPress: () => void requestPermission() }
              : { label: 'Open settings', onPress: () => void Linking.openSettings() },
            { label: 'Pick from gallery instead', onPress: () => void handlePickFromGallery(), variant: 'secondary' as const },
            { label: 'Enter manually instead', onPress: goToManualEntry, variant: 'secondary' as const },
          ]}
        />
        {consentSheet}
      </>
    );
  }

  // Dimmed scrim with a clear window around `scanGuide`, built from plain
  // views: a full-width band above and below the guide, plus a row that
  // scrims the left/right of it. The two bands are equal flex, so the guide
  // is exactly centred — which is what `placeGuideInPreview` assumes when
  // the captured photo is cropped to it. The hint says so: the box is a
  // real crop now, not just a framing aid.
  return (
    <View
      style={styles.screen}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setPreviewSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
      }}
    >
      <CameraView style={StyleSheet.absoluteFill} facing="back" ref={setCameraRef} enableTorch={torch} />
      <CaptureCloseButton />
      <View style={styles.overlay}>
        <View style={[styles.scrimBand, { paddingTop: insets.top + spacing.lg }]}>
          <CaptureDateBanner date={date} />
        </View>

        <View style={[styles.guideRow, { height: scanGuide.height }]}>
          <View style={styles.scrimSide} />
          <View style={[styles.guideBox, { width: scanGuide.width, height: scanGuide.height }]} />
          <View style={styles.scrimSide} />
        </View>

        <View style={[styles.scrimBand, { paddingBottom: insets.bottom + spacing.lg }]}>
          <CaptureHint>{notice ?? 'Fit the panel inside the box. Only the box is sent.'}</CaptureHint>

          <View style={styles.spacer} />

          <CaptureControlBar
            onShutterPress={() => void handleCapture()}
            onGalleryPress={() => void handlePickFromGallery()}
            onManualEntryPress={goToManualEntry}
            leadingAccessory={<TorchButton on={torch} onToggle={() => setTorch((v) => !v)} />}
          />
        </View>
      </View>
      {consentSheet}
    </View>
  );
}

/** The guide legend's own backdrop, over the live preview — see `colors.cameraScrim`. */
const SCRIM_COLOR = colors.cameraScrim;

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  overlay: {
    flex: 1,
  },
  scrimBand: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: spacing.gutter,
    backgroundColor: SCRIM_COLOR,
  },
  guideRow: {
    flexDirection: 'row',
  },
  scrimSide: {
    flex: 1,
    backgroundColor: SCRIM_COLOR,
  },
  guideBox: {
    borderWidth: 2,
    borderColor: colors.accent,
    borderRadius: radii.md,
  },
  spacer: {
    flex: 1,
  },
});
