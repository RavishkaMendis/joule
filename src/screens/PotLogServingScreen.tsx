// ═══════════════════════════════════════════════════════════════════════
// PotLogServingScreen — PRD §7.5: "Every serving after: tap pot -> weigh
// bowl -> done." Task brief's central complaint this screen exists to
// fix, in the user's own words: "I've also bought a scale and usually
// weigh the whole thing (sometimes with the plate weight, sometimes
// without)."
//
// Two weighing modes, always one tap to switch between, and the active
// one is ALWAYS stated in a single un-missable line above the number pad
// — never a silent default, because a silently-unsubtracted 250g plate is
// roughly a 300 kcal error on a rice dish, invisible and repeated every
// serving:
//   - "Tared to zero"  — the scale was zeroed with the empty bowl on it,
//                         so the typed number IS the food's net weight.
//   - "Using a container" — the scale shows bowl+food together; pick a
//                         saved container (one tap, remembered from last
//                         time — task brief: "Remember commonly used
//                         container weights for one-tap reuse") or type a
//                         one-off tare weight, and the app subtracts it.
//
// All the actual gross-minus-tare arithmetic lives in
// src/lib/potActions.ts's pure, unit-tested `computeNetServingGrams` /
// `logPotServing` — this screen only collects the mode/reading/container
// and renders the result; it never does the subtraction itself.
//
// Confidence for the resulting entry is 'high' (set in potRepo.logServing,
// not here) — a scale reading against a computed kcal/g is genuinely
// trustworthy, materially better than a photo estimate, but the pot's own
// kcal_per_g inherits whatever uncertainty its ingredients were entered
// with, so it stops one rung short of 'exact' (reserved for a scanned
// nutrition panel).
//
// REWORK ("the pots going to zero thing" — see potRepo.ts's own header):
// this screen now has FOUR states instead of two, keyed off `pot.is_active`
// and `isWeighedPot(pot)`:
//   1. Finished (`!pot.is_active`) — the pot's own numbers, honest even
//      with no food physically left, plus "Reopen this pot" / "Cook this
//      again". A pot getting here is never a dead end.
//   2. Active, not yet weighed — unchanged "weigh this pot first" capture.
//   3. Active, weighed — the serving form, now showing an honest
//      "About empty"/"running low" remaining status instead of a bare
//      "0g remaining", and a neutral (never scolding) note when the typed
//      reading exceeds the pot's own estimate — the full amount still logs.
//   4. Every active state also offers "Finish this pot" (`finishLink`,
//      next to "Edit pot") — the ONLY way a pot becomes archived now; see
//      potRepo.archivePot's own doc for why this replaced the old
//      "auto-archive when the arithmetic hits zero" behavior.
//
// BACKFILL (owner report: "I forgot to log a meal yesterday and I can't
// log a saved meal for yesterday"). This screen used to hardcode
// `todayLocalISO()` for every serving it wrote, so a pot was the one food
// source that could not be backfilled at all. It now takes a `date` param
// (FoodsScreen's own date switcher supplies it) resolved through
// `resolveCaptureDate`, and offers the same one-tap meal-type chip row
// ConfirmSheet uses, so a pot serving lands in Breakfast/Lunch/Dinner/Snack
// like any other entry instead of always in Unsorted. The screen states the
// day it's writing to in one quiet line before the Log button, because
// silently landing on the wrong day is a worse failure than refusing.
//
// The DateHeader that used to live on Today's pot row — and the "Hide from
// Today" toggle here that was its reverse — are both gone: Today no longer
// renders pots at all (see TodayScreen's header), so a dismissal control
// would have been a button that hides nothing. `potActions`'s
// dismiss/undismiss functions and their tests are deliberately left in
// place; only the UI affordance was removed.
// ═══════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../lib/navigation';
import { colors, minTouchTarget, numeric, radii, spacing, type } from '../lib/theme';
import { getDatabase } from '../lib/db';
import { MODAL_KEYBOARD_BEHAVIOR } from '../lib/keyboardBehavior';
import { relativeDayLabel, todayLocalISO } from '../lib/localDate';
import { resolveCaptureDate } from '../lib/dateNav';
import { defaultMealTypeForNow, MEAL_TYPES, MEAL_TYPE_LABEL } from '../lib/mealType';
import * as potRepo from '../db/repositories/potRepo';
import type { PotRow, PotContainerRow, MealType } from '../db/types';
import {
  applyServingPhotoScale,
  computeNetServingGrams,
  logPotServing,
  saveContainer,
  renameContainer,
  deleteContainer,
  deletePot,
  countPotServings,
  potConfidenceSummary,
  formatPotConfidence,
  setPotCookedWeight,
  potIngredientTotals,
  potFatPlausibility,
  isFatPlausibilityNoteDismissed,
  dismissFatPlausibilityNote,
  isWeighedPot,
  finishPot,
  reopenPot,
  duplicatePotForCookAgain,
  potRemainingStatus,
  FAT_PLAUSIBILITY_NOTE,
  type ServingWeighMode,
} from '../lib/potActions';
import { parseRequiredNumber } from '../lib/numericInput';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { encodePotCode } from '../lib/potShare';
import { AI_UNAVAILABLE_MESSAGE, isAiConfigured } from '../lib/ai/transport';
import { runServingPhotoAdjust } from '../lib/ai/runs';
import { downsizedBase64 } from '../lib/ai/imagePrep';
import type { ServingPhotoAdjustment } from '../lib/ai/schema';
import { describeAiFailure } from '../lib/captureJobs/jobReducer';
import { confidenceLabel, formatPhotoScale } from '../lib/confidenceLabels';

type Nav = NativeStackNavigationProp<RootStackParamList, 'PotLogServing'>;
type Route = RouteProp<RootStackParamList, 'PotLogServing'>;

export function PotLogServingScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { potId } = route.params;
  // The share sheet is a bottom sheet (see shareSheet below), so its last
  // row has to clear the Android navigation bar / iOS home indicator —
  // spacing.xl alone is a guess that happens to be right on one device.
  const insets = useSafeAreaInsets();

  // Backfill fix (owner report: "I forgot to log a meal yesterday") — the
  // day this serving lands on, handed in by FoodsScreen's own date
  // switcher and resolved through the same `resolveCaptureDate` choke
  // point every other capture route uses, so an absent param (the FAB /
  // "Cook this again" callers) falls back to today and a future-dated one
  // can never reach `food_entry` (see dateNav.ts's header).
  const date = resolveCaptureDate(route.params.date);

  // The meal-type default is a time-of-day guess, which only means
  // anything for TODAY — "it's 1pm so this is lunch" is nonsense for a
  // serving being backfilled onto last Tuesday. On a past day this starts
  // unset and stays Unsorted unless the user says otherwise, rather than
  // writing a fabricated meal tag onto a backdated row.
  const [mealType, setMealType] = useState<MealType | null>(() =>
    date === todayLocalISO() ? defaultMealTypeForNow() : null
  );

  const [pot, setPot] = useState<PotRow | null>(null);
  const [containers, setContainers] = useState<PotContainerRow[]>([]);
  const [mode, setMode] = useState<ServingWeighMode>('tared');
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(null);
  const [manualTareText, setManualTareText] = useState('');
  const [scaleReadingText, setScaleReadingText] = useState('');
  const [saveContainerName, setSaveContainerName] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // "Capture the cooked weight at first serve" (task brief #1): a pot
  // created from ingredients alone has no kcal_per_g yet — this is where
  // the user, already holding a scale, supplies it. `settingWeight` guards
  // the one-time async write; the input's own text is separate from
  // `scaleReadingText` below so switching between "weigh the pot" and
  // "weigh a serving" never cross-contaminates the two numbers.
  const [cookedWeightText, setCookedWeightText] = useState('');
  const [settingWeight, setSettingWeight] = useState(false);

  // Vessel picker for the "weigh this pot first" branch (owner request: "add
  // another option in the setting to add dish weights as well so then we can
  // automatically remove them from the finished pot weight"). That branch's
  // number is a SCALE READING of vessel + food, so a tare has to come off
  // before it can become the pot's cooked weight — the same subtraction the
  // serving form below already does with the same rows. Kept in its own
  // state, never shared with the serving form's picker: the two numbers are
  // different weighings and cross-contaminating them would silently subtract
  // one vessel from the other's reading.
  const [cookedVesselId, setCookedVesselId] = useState<string | null>(null);
  const [cookedManualTareText, setCookedManualTareText] = useState('');
  const [saveCookedVesselName, setSaveCookedVesselName] = useState('');

  // Finish / reopen / cook-again (task brief: "finished" is an explicit
  // action, and archive must be reversible and reachable). One busy flag
  // covers all three — they're mutually exclusive, never triggered from
  // the same tap, and none of them needs its own loading text beyond
  // disabling the buttons for the moment the write takes.
  const [potActionBusy, setPotActionBusy] = useState(false);

  // Fat-plausibility note (task brief "Also" section) — dismissal is
  // per-pot and persisted, so `null` means "not loaded yet" (render
  // nothing rather than flash the note on for a beat).
  const [fatNoteDismissed, setFatNoteDismissed] = useState<boolean | null>(null);

  // Container rename/delete UI (task brief: "the repo functions exist,
  // the screen doesn't expose them" — deleteContainer already did;
  // renameContainer is new, see potActions.ts/potRepo.ts). Collapsed
  // behind a "Manage" toggle so the common case (just pick a container
  // and log) stays exactly as uncluttered as before.
  const [managingContainers, setManagingContainers] = useState(false);

  // Share-a-pot (src/lib/potShare.ts): the code while the sheet is open,
  // and its own error slot — an encode failure ("this pot has no
  // ingredients") is about the pot, not about the serving this screen is
  // mostly for, so it must not land in the screen's shared errorMessage.
  const [shareCode, setShareCode] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [renamingContainerId, setRenamingContainerId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  // Serving photo — "nudge the pot's average" (src/lib/ai/runs.ts →
  // runServingPhotoAdjust). Three pieces of state, deliberately separate:
  //
  //   - `photoAdjustment` is the model's PROPOSAL — a bounded multiplier,
  //     its one-sentence reason, and its own confidence. It is never the
  //     number that gets written; it is what the before/after block is
  //     built from while the owner is deciding.
  //   - `photoScale` is what the owner ACCEPTED, and the only value that
  //     reaches `logPotServing`. `null` means "the pot's average", which is
  //     both the starting state and what "Keep" returns to — so the default
  //     is the measured basis, not the guess. See the module header's rule:
  //     the model never writes to the log.
  //   - `photoBusy` / `photoError` cover the capture-and-call in flight and
  //     the transport failures that every AI path shares.
  //
  // All four reset whenever the scale reading changes: a multiplier judged
  // against a 300 g plate says nothing about a 500 g one, and carrying it
  // over would silently re-apply a stale correction to a different serving.
  const [photoAdjustment, setPhotoAdjustment] = useState<ServingPhotoAdjustment | null>(null);
  const [photoScale, setPhotoScale] = useState<number | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  // Optional typed context for the serving photo ("mostly chicken, picked the
  // peas out"). Typed BEFORE the shot — the OS camera app takes the picture and
  // hands straight back, so there is no review step to hang it on, and adding
  // one would put a tap into a flow that must stay quick. Untouched = ignored.
  const [photoNote, setPhotoNote] = useState('');

  const refreshContainers = useCallback(async () => {
    const db = await getDatabase();
    setContainers(await potRepo.getContainers(db));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const db = await getDatabase();
      const [row, savedContainers, dismissed] = await Promise.all([
        potRepo.getPot(db, potId),
        potRepo.getContainers(db),
        isFatPlausibilityNoteDismissed(db, potId),
      ]);
      if (cancelled) return;
      setPot(row);
      setContainers(savedContainers);
      setFatNoteDismissed(dismissed);
    })();
    return () => {
      cancelled = true;
    };
  }, [potId]);

  const handleDismissFatNote = async () => {
    setFatNoteDismissed(true); // optimistic — this is a low-stakes preference, not worth a loading state
    const db = await getDatabase();
    await dismissFatPlausibilityNote(db, potId);
  };

  const parsedCookedWeight = parseRequiredNumber(cookedWeightText);

  const selectedCookedVessel = containers.find((c) => c.id === cookedVesselId) ?? null;
  const parsedCookedTare = parseRequiredNumber(cookedManualTareText);
  // Zero when nothing is picked and nothing is typed — a pot weighed on a
  // tared scale, or one weighed straight in its own serving dish, is the
  // common case and must not require a vessel to exist.
  const cookedVesselTareG = selectedCookedVessel
    ? selectedCookedVessel.tare_g
    : parsedCookedTare.valid && parsedCookedTare.value > 0
      ? parsedCookedTare.value
      : 0;

  // Always routed through `computeNetServingGrams` with the container mode,
  // even when the tare is 0 — that function is the single home of the
  // subtraction (and of the "tare ≥ reading" refusal), so this branch can
  // never drift from the serving form's arithmetic. A tare of 0 makes it an
  // identity, which is exactly right for a tared scale.
  const cookedWeighResult = parsedCookedWeight.valid
    ? computeNetServingGrams('container', parsedCookedWeight.value, cookedVesselTareG)
    : null;
  const canSetCookedWeight = pot !== null && !settingWeight && cookedWeighResult?.ok === true;
  // Mirrors `showSaveContainerOffer` below: a typed-but-unsaved vessel is
  // offered the same one-tap save, so the bowl you weigh a batch in once
  // doesn't have to be given a name at the exact moment you're mid-cook —
  // but it can be, in one step, without a trip to Settings.
  const showSaveCookedVesselOffer =
    !selectedCookedVessel && parsedCookedTare.valid && parsedCookedTare.value > 0;

  const handleSetCookedWeight = async () => {
    if (!canSetCookedWeight || !pot || !cookedWeighResult?.ok) return;
    setSettingWeight(true);
    try {
      const db = await getDatabase();

      // Persist a freshly-typed, not-yet-saved vessel before the weight
      // write — same ordering and reasoning as `handleLog`'s container
      // branch: the save is the user's explicit act (they typed a name),
      // and doing it first means the tare is a saved fact rather than a
      // number that only ever existed inside this one subtraction.
      if (showSaveCookedVesselOffer && saveCookedVesselName.trim().length > 0) {
        await saveContainer(db, saveCookedVesselName.trim(), parsedCookedTare.value as number);
      }

      // The NET weight is what the pot stores — it is the food's weight, and
      // the vessel is not food. Storing the raw scale reading here instead
      // would make every future serving's kcal_per_g wrong by the vessel's
      // share of the batch.
      const updated = await setPotCookedWeight(db, pot.id, cookedWeighResult.netGrams);
      setPot(updated);
      setCookedWeightText('');
      setCookedManualTareText('');
      setSaveCookedVesselName('');
      await refreshContainers();
    } finally {
      setSettingWeight(false);
    }
  };

  /**
   * "I've finished this pot" (task brief: explicit action, never an
   * arithmetic threshold). Available regardless of remaining_g — a pot
   * can be finished with food still left in it (moving on to a new
   * dish) exactly as validly as one that's genuinely empty.
   */
  const handleFinishPot = async () => {
    if (!pot || potActionBusy) return;
    setPotActionBusy(true);
    try {
      const db = await getDatabase();
      const updated = await finishPot(db, pot.id);
      setPot(updated);
    } finally {
      setPotActionBusy(false);
    }
  };

  /** The explicit reverse — "there's actually more in this" / picking a finished pot back up. */
  const handleReopenPot = async () => {
    if (!pot || potActionBusy) return;
    setPotActionBusy(true);
    try {
      const db = await getDatabase();
      const updated = await reopenPot(db, pot.id);
      setPot(updated);
    } finally {
      setPotActionBusy(false);
    }
  };

  /**
   * "Cook this again" (task brief: "an old pot is a recipe... the single
   * most valuable thing here"). Creates a brand new, independent pot with
   * the same name/ingredients and no cooked weight yet, then replaces this
   * screen with THAT pot — landing straight in the existing "weigh this
   * pot first" capture flow, since a fresh batch needs a fresh weigh-in.
   * Never touches this (the source) pot or anything already logged
   * against it.
   */
  const handleCookAgain = async () => {
    if (!pot || potActionBusy) return;
    setPotActionBusy(true);
    try {
      const db = await getDatabase();
      const created = await duplicatePotForCookAgain(db, pot.id);
      // Carries the day through: if the user was backfilling onto a past
      // date, "cook this again" is just as likely to be a backfill, and
      // silently snapping the new pot back to today would be the same
      // wrong-day trap this param exists to close.
      navigation.replace('PotLogServing', { potId: created.id, date: route.params.date });
    } finally {
      setPotActionBusy(false);
    }
  };

  /**
   * "Delete pot" (task brief, the owner's own words: "make sure I have the
   * option to remove pots"). The confirmation names exactly what will and
   * will not happen — task brief's explicit requirement, and the one place
   * this matters most: `deletePot` NEVER touches a `food_entry` row (see
   * potRepo.deletePot's own doc), so the copy says so honestly rather than
   * a generic "are you sure?". `countPotServings` is read fresh right
   * before asking, so the number in the dialog is never stale.
   */
  const handleDeletePot = async () => {
    if (!pot || potActionBusy) return;
    const db = await getDatabase();
    const servingCount = await countPotServings(db, pot.id);
    const keepsMessage =
      servingCount > 0
        ? `The ${servingCount} serving${servingCount === 1 ? '' : 's'} you already logged from it stay in your diary — deleting the pot never changes what you ate. This can't be undone.`
        : "Nothing has been logged from it yet, so there's nothing else to keep. This can't be undone.";
    Alert.alert('Delete this pot?', keepsMessage, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setPotActionBusy(true);
            try {
              await deletePot(db, pot.id);
              navigation.goBack();
            } finally {
              setPotActionBusy(false);
            }
          })();
        },
      },
    ]);
  };

  const startRenameContainer = (c: PotContainerRow) => {
    setRenamingContainerId(c.id);
    setRenameText(c.name);
  };

  const commitRenameContainer = async () => {
    if (!renamingContainerId || renameText.trim().length === 0) return;
    const db = await getDatabase();
    await renameContainer(db, renamingContainerId, renameText.trim());
    setRenamingContainerId(null);
    setRenameText('');
    await refreshContainers();
  };

  const handleDeleteContainer = async (id: string) => {
    const db = await getDatabase();
    await deleteContainer(db, id);
    if (selectedContainerId === id) setSelectedContainerId(null);
    if (renamingContainerId === id) setRenamingContainerId(null);
    await refreshContainers();
  };

  const selectedContainer = containers.find((c) => c.id === selectedContainerId) ?? null;
  const parsedManualTare = parseRequiredNumber(manualTareText);
  const containerTareG =
    mode === 'container' ? (selectedContainer ? selectedContainer.tare_g : parsedManualTare.valid ? parsedManualTare.value : NaN) : 0;

  const parsedScaleReading = parseRequiredNumber(scaleReadingText);
  const weighResult =
    parsedScaleReading.valid && (mode === 'tared' || Number.isFinite(containerTareG))
      ? computeNetServingGrams(mode, parsedScaleReading.value, mode === 'container' ? containerTareG : 0)
      : null;

  // Every custom (non-saved) tare weight the user typed is offered as a
  // one-tap-save-for-next-time affordance (task brief: "Remember commonly
  // used container weights for one-tap reuse") — but never forced; a
  // one-off container never needs a name.
  const showSaveContainerOffer = mode === 'container' && !selectedContainer && parsedManualTare.valid && parsedManualTare.value > 0;

  // A photo adjustment is judged against ONE serving's size. Change the
  // reading — a different plate, a different mode, a different bowl tare —
  // and the multiplier no longer refers to anything, so it goes rather than
  // silently riding along onto a different number. Keyed on the resolved
  // net grams (a number, compared by value) rather than on `weighResult`,
  // whose object identity is fresh on every render and would reset the
  // proposal the instant it was shown.
  const netGramsForPhoto = weighResult?.ok ? weighResult.netGrams : null;
  useEffect(() => {
    setPhotoAdjustment(null);
    setPhotoScale(null);
    setPhotoError(null);
  }, [netGramsForPhoto]);

  // `weighResult?.ok === true` alone is sufficient: it already requires a
  // valid positive scale reading AND (in container mode) a resolved,
  // finite container tare weight — see its computation above.
  // `pot.total_weight_g === null` (task brief #1) means there's no
  // kcal_per_g to value a serving against yet — the render below shows
  // the "weigh this pot first" capture UI instead of the scale-a-serving
  // form in that case, so this is mostly a defensive belt-and-braces
  // check rather than something the user can actually hit.
  const canLog = pot !== null && pot.total_weight_g !== null && !saving && weighResult?.ok === true;

  const switchMode = (next: ServingWeighMode) => {
    setMode(next);
    setErrorMessage(null);
  };

  const handleLog = async () => {
    if (!canLog || !pot || !weighResult?.ok) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      const db = await getDatabase();

      // Persist a freshly-typed, not-yet-saved container weight if the
      // user named it — done BEFORE logging so the fresh container's id
      // can be threaded through for the use_count bump on this very
      // serving, exactly as if they had picked a saved one from the start.
      let containerId = selectedContainer?.id;
      if (mode === 'container' && !containerId && showSaveContainerOffer && saveContainerName.trim().length > 0) {
        const created = await saveContainer(db, saveContainerName.trim(), parsedManualTare.value as number);
        containerId = created.id;
      }

      const result = await logPotServing(db, {
        potId: pot.id,
        date,
        mode,
        scaleReadingG: parsedScaleReading.value as number,
        containerTareG: mode === 'container' ? containerTareG : undefined,
        containerId,
        mealType,
        // `null` (the default, and what "Keep" returns to) means the pot's
        // own average is logged, i.e. exactly today's behaviour. Only an
        // explicit tap on "Use …" puts a number here.
        photoScale,
      });

      if (!result.ok) {
        setErrorMessage(
          result.reason === 'net_not_positive'
            ? "That container's weight is more than (or equal to) the scale reading — check the numbers."
            : result.reason === 'needs_cooked_weight'
              ? 'This pot needs a cooked weight before a serving can be valued — set one above.'
              : 'Enter a scale reading greater than zero.'
        );
        return;
      }

      navigation.goBack();
    } finally {
      setSaving(false);
    }
  };

  if (!pot) return <View style={styles.screen} />;

  const confidenceSummary = potConfidenceSummary(pot);
  const editLink = (
    <Pressable onPress={() => navigation.navigate('PotCreate', { potId: pot.id })} accessibilityRole="button" hitSlop={8}>
      <Text style={styles.editLink}>Edit pot</Text>
    </Pressable>
  );

  // Share (src/lib/potShare.ts): encodes the recipe — name, cooked
  // weight, ingredients — so the same batch doesn't have to be typed in
  // twice on a second phone. Offered on every branch below, including a
  // FINISHED pot: this app already treats an archived pot as a recipe
  // worth cooking again (see potRepo.ts's header), and handing that
  // recipe to the person you cook it with is exactly the same intent.
  const shareLink = (
    <Pressable
      onPress={() => {
        try {
          setShareCode(encodePotCode(pot));
          setShareError(null);
        } catch (e) {
          setShareCode(null);
          setShareError(e instanceof Error ? e.message : String(e));
        }
      }}
      accessibilityRole="button"
      hitSlop={8}
    >
      <Text style={styles.editLink}>Share</Text>
    </Pressable>
  );

  // The share sheet itself — the code, plainly selectable, plus the OS
  // share sheet. React Native's built-in `Share` is deliberate: it needs no
  // new dependency (`expo-clipboard` isn't installed, and `expo-sharing` is
  // file-based), and it reaches WhatsApp/Messages/SMS — whichever app the
  // two of them actually use — in one tap. The code is also rendered as
  // selectable text so it can be copied by hand if the share sheet offers
  // nothing useful.
  //
  // An encode failure lands in shareError, NOT in the screen's shared
  // errorMessage: "this pot has no ingredients to share" is a fact about
  // the pot, not about the serving this screen is mostly for, and it must
  // not look like the serving form rejected something.
  const shareModal = (
    <Modal
      visible={shareCode !== null || shareError !== null}
      animationType="slide"
      transparent
      // Matches ConfirmSheet: without it the sheet is laid out inside the
      // status-bar inset on Android and floats below the bottom edge.
      statusBarTranslucent
      onRequestClose={() => {
        setShareCode(null);
        setShareError(null);
      }}
    >
      {/*
        A BOTTOM sheet, matching every other overlay in this app —
        MealTypeSheet, SaveTemplateSheet, InputMethodMenu and DateHeader all
        render the same backdrop + `colors.surface` panel with a grabber and
        top-only radii. This one was a centred card that faded in, which is
        why the owner called it "a bit weird": it was the only overlay in
        the app that didn't come up from the bottom, and its Send/Close
        buttons floated in the middle of the screen instead of landing under
        the thumb.

        ⚠️ No `elevation`/`shadow*`, deliberately, even though a sheet over
        a scrim is the one place a shadow is tempting. cardStyle.ts states
        the rule for this codebase: cards separate by surface STEP and a
        hairline border, never by a drop shadow ("invisible on OLED black"
        — this app's background is #000000). Slide-up + a full-bleed edge is
        what makes this sheet read as above the screen, not a shadow.
      */}
      <View style={styles.shareBackdrop}>
        <View style={[styles.shareSheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={styles.shareGrabber} />
          <Text style={styles.shareTitle}>Share “{pot.name}”</Text>
          {shareError ? (
            <Text style={styles.shareError}>{shareError}</Text>
          ) : (
            <>
              <Text style={styles.shareHint}>
                Send this to the other phone. They open Foods → Import pot and paste it in.
              </Text>
              <ScrollView style={styles.shareCodeBox} nestedScrollEnabled>
                <Text style={styles.shareCode} selectable>
                  {shareCode}
                </Text>
              </ScrollView>
            </>
          )}
          <View style={styles.shareActions}>
            {!shareError && (
              <Pressable
                onPress={() => {
                  if (shareCode) {
                    // Fire-and-forget: the share sheet resolving to
                    // "dismissed" is not an error worth surfacing.
                    void Share.share({ message: shareCode });
                  }
                }}
                style={styles.sharePrimaryButton}
                accessibilityRole="button"
              >
                <Text style={styles.sharePrimaryButtonText}>Send</Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => {
                setShareCode(null);
                setShareError(null);
              }}
              style={styles.shareSecondaryButton}
              accessibilityRole="button"
            >
              <Text style={styles.shareSecondaryButtonText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );

  // "Delete pot" (task brief: "make sure I have the option to remove
  // pots") — available regardless of active/finished state, same as Edit.
  // Quiet, full-width, bottom-of-screen text link, matching
  // WorkoutSessionScreen's "Delete session" exactly (PRD §10: no red, no
  // guilt — severity is carried by the confirmation copy in
  // handleDeletePot, never by colour).
  const deleteLink = (
    <Pressable onPress={() => void handleDeletePot()} disabled={potActionBusy} style={styles.deletePotButton} accessibilityRole="button">
      <Text style={styles.deletePotText}>Delete pot</Text>
    </Pressable>
  );

  // Task brief: "an archived pot is a recipe... reachable and reopenable."
  // A finished pot no longer disappears from the app — it lands here with
  // its own view: the batch's own numbers (honest whether or not there was
  // anything physically left when it was finished) and the two actions
  // that matter for a repeat-cook household — pick it back up, or start a
  // fresh batch of the same recipe.
  if (!pot.is_active) {
    const totals = potIngredientTotals(pot);
    const remaining = potRemainingStatus(pot);
    return (
      <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.titleRow}>
            <Text style={styles.title}>{pot.name}</Text>
            <View style={styles.titleLinks}>
              {editLink}
              {shareLink}
            </View>
          </View>
          {shareModal}
          <Text style={styles.subtitle}>
            Finished{pot.remaining_g !== null ? ` · ${remaining.label} when it was finished` : ''}
            {pot.kcal_per_g !== null ? ` · ${pot.kcal_per_g.toFixed(2)} kcal/g` : ''}
          </Text>
          {totals.kcal > 0 && (
            <Text style={styles.subtitle}>
              Batch total: {Math.round(totals.kcal)} kcal · P{Math.round(totals.protein_g)} C{Math.round(totals.carbs_g)} F
              {Math.round(totals.fat_g)}
            </Text>
          )}
          {confidenceSummary.totalKcal > 0 && <Text style={styles.confidenceSummary}>{formatPotConfidence(confidenceSummary)}</Text>}

          <Text style={styles.needsWeightNotice}>
            This pot is finished, but it&apos;s still here — nothing about it was deleted. Reopen it if there&apos;s
            actually more left, or cook the same recipe again with a fresh batch.
          </Text>

          <Pressable
            onPress={() => void handleCookAgain()}
            disabled={potActionBusy}
            style={[styles.primaryActionButton, potActionBusy && styles.saveButtonDisabled]}
            accessibilityRole="button"
          >
            <Text style={styles.primaryActionText}>Cook this again</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleReopenPot()}
            disabled={potActionBusy}
            style={[styles.secondaryButton, potActionBusy && styles.saveButtonDisabled]}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryButtonText}>Reopen this pot</Text>
          </Pressable>

          <View style={styles.actions}>
            <Pressable onPress={() => navigation.goBack()} style={styles.cancelButton} accessibilityRole="button">
              <Text style={styles.cancelText}>Back</Text>
            </Pressable>
          </View>

          {deleteLink}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // Reaching this point means `pot.is_active` — the archived branch above
  // already returned otherwise. "Finish this pot" is offered from here on
  // regardless of whether it's been weighed yet or how much is left
  // (task brief: an explicit action, never inferred from remaining_g).
  const finishLink = (
    <Pressable onPress={() => void handleFinishPot()} disabled={potActionBusy} accessibilityRole="button" hitSlop={8}>
      <Text style={styles.editLink}>Finish pot</Text>
    </Pressable>
  );

  // Task brief #1: "Capture the cooked weight at first serve if it's
  // missing — that's when the user is already holding a scale." A pot
  // created from ingredients alone has no kcal_per_g yet, so there's
  // nothing to value a scale reading against — show the totals honestly
  // (never a fabricated/zero kcal/g) and ask for the one number needed,
  // instead of the normal weigh-a-serving form.
  if (!isWeighedPot(pot)) {
    const totals = potIngredientTotals(pot);
    return (
      <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          <View style={styles.titleRow}>
            <Text style={styles.title}>{pot.name}</Text>
            <View style={styles.titleLinks}>
              {editLink}
              {shareLink}
              {finishLink}
            </View>
          </View>
          {shareModal}
          {totals.kcal > 0 && (
            <Text style={styles.subtitle}>
              Batch total: {Math.round(totals.kcal)} kcal · P{Math.round(totals.protein_g)} C{Math.round(totals.carbs_g)} F
              {Math.round(totals.fat_g)}
            </Text>
          )}
          {confidenceSummary.totalKcal > 0 && <Text style={styles.confidenceSummary}>{formatPotConfidence(confidenceSummary)}</Text>}

          <Text style={styles.needsWeightNotice}>
            This pot hasn&apos;t been weighed yet — servings can&apos;t be valued until it is. Weigh the whole pot now
            (you&apos;re already holding the scale) to log a serving.
          </Text>
          {/* Vessel picker (owner request: save dish weights once, then
              "automatically remove them from the finished pot weight").
              "None" is the first chip and the default, because a scale
              tared to zero — or a pot weighed straight onto the scale —
              must never be made to look like it needs a saved vessel. */}
          {containers.length > 0 && (
            <>
              <Text style={styles.label}>Weighing it in a dish or vessel?</Text>
              <View style={styles.containerChipRow}>
                <Pressable
                  onPress={() => {
                    setCookedVesselId(null);
                    setCookedManualTareText('');
                  }}
                  style={({ pressed }) => [
                    styles.containerChip,
                    cookedVesselTareG === 0 && styles.containerChipActive,
                    pressed && styles.containerChipPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: cookedVesselTareG === 0 }}
                >
                  <Text style={[styles.containerChipText, cookedVesselTareG === 0 && styles.containerChipTextActive]}>
                    None — tared to zero
                  </Text>
                </Pressable>
                {containers.map((c) => (
                  <Pressable
                    key={c.id}
                    onPress={() => {
                      setCookedVesselId((prev) => (prev === c.id ? null : c.id));
                      setCookedManualTareText('');
                    }}
                    style={({ pressed }) => [
                      styles.containerChip,
                      cookedVesselId === c.id && styles.containerChipActive,
                      pressed && styles.containerChipPressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: cookedVesselId === c.id }}
                  >
                    <Text
                      style={[styles.containerChipText, cookedVesselId === c.id && styles.containerChipTextActive]}
                    >
                      {c.name} ({Math.round(c.tare_g)}g)
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}

          {!selectedCookedVessel && (
            <>
              <Text style={styles.label}>Vessel weight (empty, grams)</Text>
              <TextInput
                style={[styles.textInput, numeric]}
                value={cookedManualTareText}
                onChangeText={(v) => {
                  setCookedManualTareText(v);
                  setCookedVesselId(null);
                }}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Empty vessel weight in grams"
              />
              {showSaveCookedVesselOffer && (
                <>
                  <Text style={styles.hintSmall}>Save this vessel for one-tap reuse next time (optional)</Text>
                  <TextInput
                    style={styles.textInput}
                    value={saveCookedVesselName}
                    onChangeText={setSaveCookedVesselName}
                    placeholder="e.g. Large glass bowl"
                    placeholderTextColor={colors.textTertiary}
                    maxLength={60}
                    accessibilityLabel="Vessel name"
                  />
                </>
              )}
            </>
          )}

          <Text style={styles.label}>{cookedVesselTareG > 0 ? 'Scale reading — vessel + food (g)' : 'Cooked weight (g)'}</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              value={cookedWeightText}
              onChangeText={setCookedWeightText}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.textTertiary}
              autoFocus
            />
            <Text style={styles.unit}>g</Text>
          </View>

          {/* The itemised subtraction, said out loud — the same promise
              Settings → Dish & vessel weights makes, kept here where the
              sum actually happens. Shown only once both numbers exist, so
              it is never a row of placeholders. */}
          {cookedVesselTareG > 0 && parsedCookedWeight.valid && cookedWeighResult?.ok && (
            <Text style={styles.netGramsText}>
              Scale reads {Math.round(parsedCookedWeight.value)} g − Vessel {Math.round(cookedVesselTareG)} g = Cooked
              food {Math.round(cookedWeighResult.netGrams)} g
            </Text>
          )}
          {cookedVesselTareG > 0 && cookedWeighResult !== null && !cookedWeighResult.ok && (
            <Text style={styles.errorText}>
              That vessel weighs more than (or the same as) the scale reading — check the two numbers.
            </Text>
          )}

          <View style={styles.actions}>
            <Pressable onPress={() => navigation.goBack()} style={styles.cancelButton} accessibilityRole="button">
              <Text style={styles.cancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleSetCookedWeight()}
              disabled={!canSetCookedWeight}
              style={[styles.saveButton, !canSetCookedWeight && styles.saveButtonDisabled]}
              accessibilityRole="button"
            >
              <Text style={styles.saveText}>{settingWeight ? 'Saving…' : 'Save weight'}</Text>
            </Pressable>
          </View>

          {deleteLink}
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  const netGrams = weighResult?.ok ? weighResult.netGrams : null;
  // The pot's own average — the baseline, and the number every "Keep" path
  // below falls back to. Never scaled: it is what the batch measures at.
  const averageKcal = netGrams !== null ? Math.round(netGrams * pot.kcal_per_g) : null;
  // What actually gets logged. `applyServingPhotoScale` is the same pure
  // function `logPotServing` applies to the stored grams (it clamps and
  // rounds identically), so the figure shown here is the figure written —
  // the preview cannot drift from the write. `null` scale returns the
  // reading untouched, which is the default and every pre-photo case.
  const servedGrams = netGrams !== null ? applyServingPhotoScale(netGrams, photoScale) : null;
  const servedKcal = servedGrams !== null ? Math.round(servedGrams * pot.kcal_per_g) : null;
  // The model's proposal, priced — what "Use …" would put in effect. This
  // is a PREVIEW of a write that has not happened: `photoScale` is still
  // null while it shows, so nothing here is logged until the tap.
  const proposedGrams =
    netGrams !== null && photoAdjustment !== null
      ? applyServingPhotoScale(netGrams, photoAdjustment.multiplier)
      : null;
  const proposedKcal = proposedGrams !== null ? Math.round(proposedGrams * pot.kcal_per_g) : null;

  /**
   * Take a photo of this portion and ask the model how it differs from the
   * pot's average. Never writes anything: the result lands in
   * `photoAdjustment` and the owner taps either way (see the module rule —
   * the model never writes to the log).
   *
   * `expo-image-picker`'s `launchCameraAsync` rather than an in-app
   * `CameraView` (which is what PotIngredientsPhotoScreen uses): this is a
   * form screen mid-log with the keyboard possibly up, and handing off to
   * the OS camera app for one frame is a tap-and-return — no viewfinder to
   * manage, no overlay competing with the form, and no second reason for
   * this route to hold a camera permission screen. The manifest already
   * declares `android.permission.CAMERA` and expo-image-picker's plugin
   * already adds it, so this is not a native change.
   */
  const handlePhotoThisPortion = async () => {
    if (netGrams === null || photoBusy) return;

    if (!isAiConfigured()) {
      setPhotoError(AI_UNAVAILABLE_MESSAGE);
      return;
    }

    setPhotoError(null);
    setPhotoAdjustment(null);
    setPhotoScale(null);

    let assets: ImagePicker.ImagePickerAsset[];
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setPhotoError('Joule needs camera access to photograph this portion. You can still log the weighed amount.');
        return;
      }
      // quality 0.5 — this photo is judged for composition, not read for
      // text, so it is the one AI path that can afford to be cheap. No base64
      // here: the file is downsized and encoded below (ai/imagePrep.ts).
      const shot = await ImagePicker.launchCameraAsync({ quality: 0.5 });
      if (shot.canceled) return;
      assets = shot.assets;
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : String(e));
      return;
    }

    const shotUri = assets[0]?.uri;
    let base64: string | null;
    try {
      base64 = shotUri ? await downsizedBase64(shotUri, assets[0]?.base64 ?? undefined) : null;
    } catch {
      base64 = null;
    }
    if (!base64) {
      setPhotoError("That photo couldn't be read. The weighed amount above still logs as normal.");
      return;
    }

    setPhotoBusy(true);
    try {
      const result = await runServingPhotoAdjust(base64, {
        potName: pot.name,
        perGram: {
          kcal: pot.kcal_per_g,
          protein_g: pot.protein_per_g,
          carbs_g: pot.carbs_per_g,
          fat_g: pot.fat_per_g,
        },
        textNote: photoNote.trim() || undefined,
      });

      if (!result.ok) {
        // The exhaustive mapper, not a local ternary: a ternary would
        // silently collapse the proxy-specific reasons into the generic
        // network copy. Same convention as PotIngredientsPhotoScreen.
        setPhotoError(describeAiFailure('meal_photo', result));
        return;
      }

      // A 1.0 answer is a real answer — "this looks like an average
      // serving" (or "I couldn't judge it"), not a failure — so it is
      // shown like any other, with its reason. The block below offers
      // Keep, and Keep is the default anyway.
      setPhotoAdjustment(result.adjustment);
    } finally {
      setPhotoBusy(false);
    }
  };
  const fatCheck = potFatPlausibility(pot);
  const showFatNote = fatCheck.flagged && fatNoteDismissed === false;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={styles.titleRow}>
          <Text style={styles.title}>{pot.name}</Text>
          <View style={styles.titleLinks}>
            {editLink}
            {shareLink}
            {finishLink}
          </View>
        </View>
          {shareModal}
        {/* Honest remaining status (task brief: "running low is a state,
            not a cliff" / "show remaining honestly, including 'about
            empty'") — never a bare, precise-looking "0g remaining" for a
            number that was only ever a computed estimate. */}
        <Text style={styles.subtitle}>{potRemainingStatus(pot).label} · {pot.kcal_per_g.toFixed(2)} kcal/g</Text>
        {/* The pot's own honesty (task brief): how much of THIS pot's
            calories are backed by a scanned/database match, right where
            the user is about to trust a serving estimate from it. */}
        {confidenceSummary.totalKcal > 0 && <Text style={styles.confidenceSummary}>{formatPotConfidence(confidenceSummary)}</Text>}

        {/* Backfill fix: say out loud which day is about to be written to.
            The owner's report was that a past-day serving was impossible —
            not that it silently landed on the wrong day, which is worse.
            This is the one line that makes the answer checkable before the
            tap rather than after. */}
        <Text style={styles.loggingDateNote}>Logging to {relativeDayLabel(date)}</Text>

        {/* Task brief "Also" section: neutral, factual, dismissible —
            never a warning (PRD §10 forbids red/guilt). Shown right where
            the user is about to trust this pot's numbers, same spot the
            confidence summary above already occupies. */}
        {showFatNote && (
          <View style={styles.fatNoteRow}>
            <Text style={styles.fatNoteText}>{FAT_PLAUSIBILITY_NOTE}</Text>
            <Pressable onPress={() => void handleDismissFatNote()} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.fatNoteDismiss}>Dismiss</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.modeRow}>
          <ModeButton label="Tared to zero" active={mode === 'tared'} onPress={() => switchMode('tared')} />
          <ModeButton label="Using a container" active={mode === 'container'} onPress={() => switchMode('container')} />
        </View>

        {/* The single un-missable "which mode is active" statement — a
            silently-unsubtracted plate is the whole reason this screen
            exists to be redone. */}
        {mode === 'tared' ? (
          <Text style={styles.activeModeCallout}>
            Active: scale tared to zero — the number you type is the food&apos;s weight, nothing subtracted.
          </Text>
        ) : (
          <Text style={styles.activeModeCallout}>
            Active: using a container — the number you type is the SCALE READING (bowl + food); the container&apos;s
            weight below will be subtracted.
          </Text>
        )}

        {mode === 'container' && (
          <>
            {containers.length > 0 && (
              <>
                <View style={styles.containerChipRow}>
                  {containers.map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={() => {
                        setSelectedContainerId((prev) => (prev === c.id ? null : c.id));
                        setManualTareText('');
                      }}
                      style={({ pressed }) => [
                        styles.containerChip,
                        selectedContainerId === c.id && styles.containerChipActive,
                        pressed && styles.containerChipPressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: selectedContainerId === c.id }}
                    >
                      <Text style={[styles.containerChipText, selectedContainerId === c.id && styles.containerChipTextActive]}>
                        {c.name} ({Math.round(c.tare_g)}g)
                      </Text>
                    </Pressable>
                  ))}
                </View>

                {/* Container rename/delete UI (task brief) — collapsed
                    behind a toggle so picking a container to log with
                    stays the one-tap common case. */}
                <Pressable onPress={() => setManagingContainers((v) => !v)} accessibilityRole="button">
                  <Text style={styles.manageContainersLink}>{managingContainers ? 'Done managing' : 'Manage saved containers'}</Text>
                </Pressable>

                {managingContainers && (
                  <View style={styles.manageContainersList}>
                    {containers.map((c) => (
                      <View key={c.id} style={styles.manageContainerRow}>
                        {renamingContainerId === c.id ? (
                          <>
                            <TextInput
                              style={[styles.textInput, styles.manageContainerRenameInput]}
                              value={renameText}
                              onChangeText={setRenameText}
                              autoFocus
                            />
                            <Pressable onPress={() => void commitRenameContainer()} accessibilityRole="button" hitSlop={8}>
                              <Text style={styles.manageContainerActionText}>Save</Text>
                            </Pressable>
                            <Pressable onPress={() => setRenamingContainerId(null)} accessibilityRole="button" hitSlop={8}>
                              <Text style={styles.manageContainerActionTextSecondary}>Cancel</Text>
                            </Pressable>
                          </>
                        ) : (
                          <>
                            <Text style={styles.manageContainerName} numberOfLines={1}>
                              {c.name} ({Math.round(c.tare_g)}g)
                            </Text>
                            <Pressable onPress={() => startRenameContainer(c)} accessibilityRole="button" hitSlop={8}>
                              <Text style={styles.manageContainerActionText}>Rename</Text>
                            </Pressable>
                            <Pressable onPress={() => void handleDeleteContainer(c.id)} accessibilityRole="button" hitSlop={8}>
                              <Text style={styles.manageContainerActionTextSecondary}>Delete</Text>
                            </Pressable>
                          </>
                        )}
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}

            {!selectedContainer && (
              <>
                <Text style={styles.label}>Container weight (empty, grams)</Text>
                <TextInput
                  style={[styles.textInput, numeric]}
                  value={manualTareText}
                  onChangeText={(v) => {
                    setManualTareText(v);
                    setSelectedContainerId(null);
                  }}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.textTertiary}
                />
                {showSaveContainerOffer && (
                  <>
                    <Text style={styles.hintSmall}>Save this container for one-tap reuse next time (optional)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={saveContainerName}
                      onChangeText={setSaveContainerName}
                      placeholder="e.g. Blue bowl"
                      placeholderTextColor={colors.textTertiary}
                    />
                  </>
                )}
              </>
            )}
          </>
        )}

        <Text style={styles.label}>{mode === 'tared' ? 'Food weight (g)' : 'Scale reading — bowl + food (g)'}</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={scaleReadingText}
            onChangeText={setScaleReadingText}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.textTertiary}
            autoFocus
          />
          <Text style={styles.unit}>g</Text>
        </View>

        {servedGrams !== null && (
          <Text style={styles.netGramsText}>
            {mode === 'container' ? `= ${Math.round(servedGrams)}g of food · ` : ''}≈ {servedKcal} kcal
            {photoScale !== null ? ` after ${formatPhotoScale(photoScale)}` : ''}
          </Text>
        )}

        {/* ── Serving photo — "nudge the pot's average" ────────────────
            The pot's kcal/g is a batch average and a serving is rarely an
            average one: a plate that came out mostly chicken, priced at the
            batch average, is the complaint this answers. The photo never
            replaces the basis, it only says how far THIS serving sits from
            it, and only the owner's tap puts a number in the write.

            Three states, and the third is the point: Idle → a proposal
            with a before/after and the reason in one sentence → accepted,
            collapsed to a single line naming what is in effect. "Keep"
            returns to the pot's own number, and is what an untouched
            screen logs. */}
        {servedGrams !== null && (
          <View style={styles.photoBlock}>
            {photoBusy ? (
              <View style={styles.photoBusyRow}>
                <ActivityIndicator color={colors.textSecondary} />
                <Text style={styles.hintSmall}>Looking at this portion…</Text>
              </View>
            ) : photoAdjustment === null ? (
              /* Idle — either not tried yet, or tried and then kept. When a
                 scale is in effect this row is the way back to the
                 average, so it stays reachable rather than disappearing. */
              <>
                <TextInput
                  style={styles.photoNoteInput}
                  value={photoNote}
                  onChangeText={setPhotoNote}
                  placeholder="Optional note for the photo — e.g. mostly chicken, no rice"
                  placeholderTextColor={colors.textTertiary}
                  maxLength={160}
                  returnKeyType="done"
                  accessibilityLabel="Optional note about this serving, sent with the photo"
                />
                <Pressable
                  onPress={() => void handlePhotoThisPortion()}
                  style={styles.photoButton}
                  accessibilityRole="button"
                >
                  <Text style={styles.photoButtonText}>
                    {photoScale !== null ? 'Photograph again' : '📷 Photo this portion'}
                  </Text>
                </Pressable>
              </>
            ) : (
              /* A proposal is on screen. Nothing below is logged until one
                 of these two is tapped — and if neither is, `photoScale`
                 stays null and the pot's average is what gets written. */
              <>
                <Text style={styles.photoLine}>
                  Pot&apos;s average — {averageKcal} kcal
                </Text>
                <Text style={styles.photoLineStrong}>
                  From photo — {proposedKcal} kcal{'  '}
                  <Text style={styles.photoScaleMark}>{formatPhotoScale(photoAdjustment.multiplier)}</Text>
                </Text>
                {/* The reason is the whole point of asking for one: it is
                    what lets the owner disagree usefully ("no, that plate
                    had less rice") instead of trusting a bare number. */}
                <Text style={styles.photoReason}>{photoAdjustment.reason}</Text>
                <Text style={styles.photoConfidence}>{confidenceLabel(photoAdjustment.confidence)}</Text>
                <View style={styles.photoActions}>
                  <Pressable
                    onPress={() => setPhotoScale(photoAdjustment.multiplier)}
                    style={styles.photoUseButton}
                    accessibilityRole="button"
                  >
                    <Text style={styles.photoUseButtonText}>Use {proposedKcal}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setPhotoAdjustment(null)}
                    style={styles.photoKeepButton}
                    accessibilityRole="button"
                  >
                    <Text style={styles.photoKeepButtonText}>Keep {averageKcal}</Text>
                  </Pressable>
                </View>
              </>
            )}

            {photoScale !== null && photoAdjustment === null && (
              <Text style={styles.hintSmall}>
                Using {formatPhotoScale(photoScale)} from the photo for this serving — the pot&apos;s own
                kcal/g is unchanged.
              </Text>
            )}

            {photoError && <Text style={styles.errorText}>{photoError}</Text>}
          </View>
        )}

        {/* Overrun (task brief: "serving more than the computed remainder
            is entirely normal... never a refusal to log food the user
            actually ate, and no scolding"). Purely informational, same
            neutral tone as every other honesty note on this screen — the
            scale wins and the full amount above logs regardless; this
            just explains why the pot's own estimate is about to floor at
            zero rather than go negative. */}
        {servedGrams !== null && servedGrams > pot.remaining_g && (
          <Text style={styles.hintSmall}>
            That&apos;s more than this pot&apos;s estimated {Math.round(pot.remaining_g)}g left — the batch was
            plainly bigger than the estimate. The full amount above will be logged; the pot&apos;s own estimate will
            read as about empty afterwards.
          </Text>
        )}

        {weighResult?.ok === false && weighResult.reason === 'net_not_positive' && (
          <Text style={styles.errorText}>That container weight looks too high for this reading.</Text>
        )}
        {errorMessage && <Text style={styles.errorText}>{errorMessage}</Text>}

        {/* Meal type — the same one-tap chip row ConfirmSheet uses (PRD:
            "meal type, chosen at log time"), so a pot serving groups on
            Today under Breakfast/Lunch/Dinner/Snack exactly like every
            other entry rather than landing in Unsorted. Tapping the active
            chip clears it back to Unsorted, which is a real state (Today
            already renders it), not an error. */}
        <Text style={styles.label}>Meal</Text>
        <View style={styles.mealChipRow}>
          {MEAL_TYPES.map((t) => {
            const active = t === mealType;
            return (
              <Pressable
                key={t}
                onPress={() => setMealType(active ? null : t)}
                style={({ pressed }) => [styles.mealChip, active && styles.mealChipActive, pressed && styles.mealChipPressed]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Set meal type to ${MEAL_TYPE_LABEL[t]}`}
              >
                <Text style={[styles.mealChipText, active && styles.mealChipTextActive]}>{MEAL_TYPE_LABEL[t]}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.actions}>
          <Pressable onPress={() => navigation.goBack()} style={styles.cancelButton} accessibilityRole="button">
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleLog()}
            disabled={!canLog}
            style={[styles.saveButton, !canLog && styles.saveButtonDisabled]}
            accessibilityRole="button"
          >
            <Text style={styles.saveText}>{saving ? 'Logging…' : 'Log serving'}</Text>
          </Pressable>
        </View>

        {deleteLink}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ModeButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.modeButton, active && styles.modeButtonActive, pressed && styles.modeButtonPressed]}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.modeButtonText, active && styles.modeButtonTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    ...type.h2,
    color: colors.text,
  },
  editLink: {
    ...type.caption,
    color: colors.accent,
  },
  titleLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.md,
  },
  subtitle: {
    ...type.caption,
    ...numeric,
    color: colors.textTertiary,
    marginBottom: spacing.lg,
  },
  needsWeightNotice: {
    ...type.body,
    color: colors.textSecondary,
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  fatNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  fatNoteText: {
    ...type.small,
    color: colors.textSecondary,
    flex: 1,
    marginRight: spacing.sm,
  },
  fatNoteDismiss: {
    ...type.caption,
    color: colors.accent,
  },
  modeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  modeButton: {
    flex: 1,
    minHeight: minTouchTarget,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  modeButtonActive: {
    borderColor: colors.accent,
    backgroundColor: colors.surfaceAlt,
  },
  modeButtonPressed: {
    opacity: 0.85,
  },
  modeButtonText: {
    ...type.caption,
    color: colors.textSecondary,
  },
  modeButtonTextActive: {
    color: colors.accent,
    fontWeight: '600',
  },
  activeModeCallout: {
    ...type.small,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  containerChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  containerChip: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  containerChipActive: {
    backgroundColor: colors.accent,
  },
  containerChipPressed: {
    opacity: 0.85,
  },
  containerChipText: {
    ...type.caption,
    ...numeric,
    color: colors.text,
  },
  containerChipTextActive: {
    color: colors.background,
    fontWeight: '600',
  },
  manageContainersLink: {
    ...type.small,
    color: colors.accent,
    marginBottom: spacing.sm,
  },
  manageContainersList: {
    marginBottom: spacing.md,
    gap: spacing.xs,
  },
  manageContainerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  manageContainerName: {
    ...type.caption,
    ...numeric,
    color: colors.text,
    flex: 1,
  },
  manageContainerRenameInput: {
    flex: 1,
    paddingVertical: spacing.xs,
  },
  manageContainerActionText: {
    ...type.caption,
    color: colors.accent,
  },
  manageContainerActionTextSecondary: {
    ...type.caption,
    color: colors.textSecondary,
  },
  confidenceSummary: {
    ...type.caption,
    ...numeric,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  /** "Logging to Yesterday" — quiet, factual, sits with the other honesty lines rather than shouting. */
  loggingDateNote: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  mealChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  mealChip: {
    minHeight: minTouchTarget,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  mealChipActive: {
    backgroundColor: colors.surfaceAlt,
    borderColor: colors.accent,
  },
  mealChipPressed: {
    backgroundColor: colors.surface,
  },
  mealChipText: {
    ...type.caption,
    color: colors.textSecondary,
  },
  mealChipTextActive: {
    color: colors.accent,
    fontWeight: '600',
  },
  label: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  hintSmall: {
    ...type.small,
    color: colors.textTertiary,
    marginTop: spacing.sm,
  },
  textInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: spacing.sm,
  },
  input: {
    ...type.display,
    ...numeric,
    color: colors.text,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    minWidth: 140,
    paddingVertical: spacing.xs,
  },
  unit: {
    ...type.h2,
    color: colors.textSecondary,
  },
  netGramsText: {
    ...type.body,
    ...numeric,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  errorText: {
    ...type.caption,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  // ── Serving photo ───────────────────────────────────────────────────
  // Flat surfaces with a hairline border, per cardStyle.ts — this is a
  // neutral nudge (PRD §10: no red, no scolding), so it reads as one of
  // the screen's own panels, not as an alert about the serving.
  photoBlock: {
    marginTop: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  photoBusyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  photoNoteInput: {
    ...type.body,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: minTouchTarget,
    marginBottom: spacing.sm,
  },
  photoButton: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  photoButtonText: {
    ...type.body,
    color: colors.accent,
  },
  photoLine: {
    ...type.body,
    ...numeric,
    color: colors.textSecondary,
  },
  photoLineStrong: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.text,
    marginTop: spacing.xs,
  },
  photoScaleMark: {
    ...type.small,
    ...numeric,
    color: colors.textTertiary,
  },
  photoReason: {
    ...type.small,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  photoConfidence: {
    ...type.caption,
    color: colors.textTertiary,
    marginTop: spacing.xs,
  },
  photoActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  photoUseButton: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    backgroundColor: colors.accent,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  photoUseButtonText: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.background,
  },
  photoKeepButton: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    minHeight: minTouchTarget,
    justifyContent: 'center',
  },
  photoKeepButtonText: {
    ...type.body,
    ...numeric,
    color: colors.text,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  cancelButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
  },
  cancelText: {
    ...type.body,
    color: colors.textSecondary,
  },
  saveButton: {
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radii.sm,
    justifyContent: 'center',
  },
  saveButtonDisabled: {
    opacity: 0.4,
  },
  saveText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  // Standalone full-width actions for the finished-pot view — deliberately
  // separate from saveButton/cancelButton above (those live inline inside
  // a flexDirection: 'row' actions bar; these two are the primary content
  // of their own screen state, so they get the full-width, minTouchTarget
  // treatment instead).
  primaryActionButton: {
    marginTop: spacing.lg,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
  },
  primaryActionText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  secondaryButton: {
    marginTop: spacing.sm,
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  secondaryButtonText: {
    ...type.bodyStrong,
    color: colors.accent,
  },
  // "Delete pot" — same quiet, bottom-of-screen text-button treatment as
  // WorkoutSessionScreen's "Delete session" (colors.textTertiary, never
  // red: PRD §10 forbids a "danger" colour, so severity lives in the
  // confirmation copy alone).
  deletePotButton: {
    marginTop: spacing.lg,
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  deletePotText: {
    ...type.caption,
    color: colors.textTertiary,
  },
  // Share-a-pot sheet (src/lib/potShare.ts). Deliberately plain: no accent
  // colour on the code itself, no "success" green, nothing that reads as a
  // reward — this is a utility, not a milestone (PRD §10).
  shareBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  // Same chrome as MealTypeSheet / SaveTemplateSheet / InputMethodMenu: a
  // `colors.surface` panel with top-only radii and a grabber. The sheet's
  // own bottom padding is applied inline from `insets.bottom` — see the
  // render site.
  shareSheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.lg,
    borderTopRightRadius: radii.lg,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  shareGrabber: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: radii.pill,
    backgroundColor: colors.border,
    marginBottom: spacing.md,
  },
  shareTitle: {
    ...type.h2,
    color: colors.text,
    marginBottom: spacing.sm,
  },
  shareHint: {
    ...type.small,
    color: colors.textSecondary,
    marginBottom: spacing.md,
  },
  shareError: {
    ...type.small,
    color: colors.textSecondary,
  },
  // Bounded height so a long ingredient list can never push the Send/Close
  // buttons off the bottom of the screen — the code scrolls inside its own
  // box instead (nestedScrollEnabled, since this sits in a Modal above an
  // already-scrollable screen).
  shareCodeBox: {
    maxHeight: 160,
    backgroundColor: colors.background,
    borderRadius: radii.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.sm,
  },
  shareCode: {
    ...type.small,
    ...numeric,
    color: colors.textSecondary,
  },
  shareActions: {
    marginTop: spacing.lg,
    gap: spacing.sm,
  },
  sharePrimaryButton: {
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
    borderRadius: radii.sm,
  },
  sharePrimaryButtonText: {
    ...type.bodyStrong,
    color: colors.background,
  },
  shareSecondaryButton: {
    minHeight: minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.sm,
  },
  shareSecondaryButtonText: {
    ...type.bodyStrong,
    color: colors.text,
  },
});
