// ═══════════════════════════════════════════════════════════════════════
// PotLogServingScreen — log from a pot by PORTION or by WEIGHT.
//
// Portion (¼, ½, a serving, what's left) needs no scale and no cooked weight:
// the pot's calories are known from its ingredients. Weigh is for people with
// scales, and needs the pot's cooked weight once. The last-used way is
// remembered; an unweighed pot always opens on Portion, so weighing is never
// in the way.
//
// Within Weigh there are two readings, and the active one is stated above the
// number — a silently-unsubtracted plate is roughly a 300 kcal error:
//   - "Food only"      — the scale was zeroed with the empty bowl on it.
//   - "With container" — the scale shows bowl+food; the container comes off.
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

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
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
  logPotPortion,
  cookedWeightProblem,
  containerTareProblem,
  restoreContainer,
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
import { Button, InfoButton, Pill } from '../components/ui';
import { PortionPicker } from '../components/pot/PortionPicker';
import { getPotLogMode, setPotLogMode, type PotLogMode } from '../lib/potPortion';
import { PotTitleBar, type PotMenuItem } from '../components/pot/PotMenu';
import { useAiConsent } from '../components/AiConsent';
import { runAction } from '../lib/runAction';
import { showToast } from '../lib/toast';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useToday } from '../lib/useToday';
import { formatGrams, formatKcal } from '../lib/format';
import { formatPhotoScale } from '../lib/confidenceLabels';

/** How sure the model is about its "more or less than the scale" call. Not an entry's confidence. */
const PHOTO_JUDGEMENT = { exact: 'Very sure', high: 'Fairly sure', medium: 'Not very sure', low: 'A guess' } as const;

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
  const once = useSingleFlight();
  const { ensureConsent, consentSheet } = useAiConsent();
  // Re-renders at midnight, so "today" below is never yesterday's.
  useToday();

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
  const [loadProblem, setLoadProblem] = useState<string | null>(null);
  // A toast would sit behind this sheet, so Undo lives on the screen itself.
  const [removedContainer, setRemovedContainer] = useState<PotContainerRow | null>(null);
  const [containerError, setContainerError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mode, setMode] = useState<ServingWeighMode>('tared');
  const [logMode, setLogMode] = useState<PotLogMode>('portion');
  const [fraction, setFraction] = useState<number | null>(null);
  // The remembered mode and the default portion are applied once, not on every refocus.
  const started = useRef(false);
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
  // Bumped whenever the weighed amount changes: a reply for an older portion is dropped.
  const photoRequest = useRef(0);
  // Optional typed context for the serving photo ("mostly chicken, picked the
  // peas out"). Typed BEFORE the shot — the OS camera app takes the picture and
  // hands straight back, so there is no review step to hang it on, and adding
  // one would put a tap into a flow that must stay quick. Untouched = ignored.
  const [photoNote, setPhotoNote] = useState('');

  const refreshContainers = useCallback(async () => {
    const db = await getDatabase();
    setContainers(await potRepo.getContainers(db));
  }, []);

  // On every focus, not just the first: coming back from Edit must show the
  // edited pot, not the one that was here before.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void (async () => {
        try {
          const db = await getDatabase();
          const [row, savedContainers, dismissed, lastMode] = await Promise.all([
            potRepo.getPot(db, potId),
            potRepo.getContainers(db),
            isFatPlausibilityNoteDismissed(db, potId),
            getPotLogMode(db),
          ]);
          if (cancelled) return;
          if (row && !started.current) {
            started.current = true;
            // An unweighed pot opens on Portion: weighing is never in the way.
            setLogMode(isWeighedPot(row) ? lastMode : 'portion');
            if (row.servings) setFraction(Math.min(1, 1 / row.servings));
          }
          setPot(row);
          setContainers(savedContainers);
          setFatNoteDismissed(dismissed);
          setLoadProblem(row ? null : 'This pot is no longer here.');
        } catch (e) {
          console.error('[PotLogServing] load', e);
          if (!cancelled) setLoadProblem('Couldn’t open this pot. Please try again.');
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [potId])
  );

  const handleDismissFatNote = async () => {
    setFatNoteDismissed(true); // optimistic — this is a low-stakes preference, not worth a loading state
    await runAction('dismiss that note', async () => dismissFatPlausibilityNote(await getDatabase(), potId));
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
  const cookedProblem =
    pot !== null && cookedWeighResult?.ok === true
      ? cookedWeightProblem(potIngredientTotals(pot).kcal, cookedWeighResult.netGrams)
      : null;
  const cookedTareProblem = cookedVesselTareG > 0 && !selectedCookedVessel ? containerTareProblem(cookedVesselTareG) : null;
  const canSetCookedWeight =
    pot !== null && !settingWeight && cookedWeighResult?.ok === true && cookedProblem === null && cookedTareProblem === null;
  // Mirrors `showSaveContainerOffer` below: a typed-but-unsaved vessel is
  // offered the same one-tap save, so the bowl you weigh a batch in once
  // doesn't have to be given a name at the exact moment you're mid-cook —
  // but it can be, in one step, without a trip to Settings.
  const showSaveCookedVesselOffer =
    !selectedCookedVessel && parsedCookedTare.valid && parsedCookedTare.value > 0;

  const handleSetCookedWeight = () =>
    once('weight', async () => {
      if (!canSetCookedWeight || !pot || !cookedWeighResult?.ok) return;
      setSettingWeight(true);
      setActionError(null);
      const ok = await runAction('save that weight', async () => {
        const db = await getDatabase();
        // Save a newly typed container first, so naming it is never lost.
        if (showSaveCookedVesselOffer && saveCookedVesselName.trim().length > 0) {
          await saveContainer(db, saveCookedVesselName.trim(), parsedCookedTare.value as number);
        }
        // The NET weight: the container is not food.
        setPot(await setPotCookedWeight(db, pot.id, cookedWeighResult.netGrams));
        setCookedWeightText('');
        setCookedManualTareText('');
        setSaveCookedVesselName('');
        await refreshContainers();
      });
      if (!ok) setActionError('Couldn’t save that weight. Please try again.');
      setSettingWeight(false);
    });

  /**
   * "I've finished this pot" (task brief: explicit action, never an
   * arithmetic threshold). Available regardless of remaining_g — a pot
   * can be finished with food still left in it (moving on to a new
   * dish) exactly as validly as one that's genuinely empty.
   */
  const potAction = (what: string, action: () => Promise<void>) =>
    once('pot', async () => {
      setPotActionBusy(true);
      setActionError(null);
      const ok = await runAction(what, action);
      if (!ok) setActionError(`Couldn’t ${what}. Please try again.`);
      setPotActionBusy(false);
    });

  /** Finishing is a choice, never inferred from the grams left. "Reopen" undoes it. */
  const handleFinishPot = () =>
    pot && potAction('finish this pot', async () => setPot(await finishPot(await getDatabase(), pot.id)));

  const handleReopenPot = () =>
    pot && potAction('reopen this pot', async () => setPot(await reopenPot(await getDatabase(), pot.id)));

  /**
   * "Cook this again" (task brief: "an old pot is a recipe... the single
   * most valuable thing here"). Creates a brand new, independent pot with
   * the same name/ingredients and no cooked weight yet, then replaces this
   * screen with THAT pot — landing straight in the existing "weigh this
   * pot first" capture flow, since a fresh batch needs a fresh weigh-in.
   * Never touches this (the source) pot or anything already logged
   * against it.
   */
  const handleCookAgain = () =>
    pot &&
    potAction('start a new batch', async () => {
      const created = await duplicatePotForCookAgain(await getDatabase(), pot.id);
      // Keeps the day: a new batch from a past day is a backfill too.
      navigation.replace('PotLogServing', { potId: created.id, date: route.params.date });
    });

  /**
   * "Delete pot" (task brief, the owner's own words: "make sure I have the
   * option to remove pots"). The confirmation names exactly what will and
   * will not happen — task brief's explicit requirement, and the one place
   * this matters most: `deletePot` NEVER touches a `food_entry` row (see
   * potRepo.deletePot's own doc), so the copy says so honestly rather than
   * a generic "are you sure?". `countPotServings` is read fresh right
   * before asking, so the number in the dialog is never stale.
   */
  const handleDeletePot = () =>
    pot &&
    potAction('delete this pot', async () => {
      const db = await getDatabase();
      const servingCount = await countPotServings(db, pot.id);
      const message =
        servingCount > 0
          ? `The ${servingCount} serving${servingCount === 1 ? '' : 's'} you logged from it stay in your food log. The pot can’t be brought back.`
          : 'Nothing has been logged from it. The pot can’t be brought back.';
      Alert.alert(`Delete “${pot.name}”?`, message, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          onPress: () =>
            void potAction('delete this pot', async () => {
              await deletePot(db, pot.id);
              navigation.goBack();
              showToast('Pot deleted');
            }),
        },
      ]);
    });

  const startRenameContainer = (c: PotContainerRow) => {
    setRenamingContainerId(c.id);
    setRenameText(c.name);
  };

  const commitRenameContainer = () =>
    once('container', async () => {
      if (!renamingContainerId || renameText.trim().length === 0) return;
      setContainerError(null);
      const ok = await runAction('rename that container', async () => {
        await renameContainer(await getDatabase(), renamingContainerId, renameText.trim());
        setRenamingContainerId(null);
        setRenameText('');
        await refreshContainers();
      });
      if (!ok) setContainerError('Couldn’t rename that container. Please try again.');
    });

  const handleDeleteContainer = (container: PotContainerRow) =>
    once('container', async () => {
      setContainerError(null);
      const ok = await runAction('remove that container', async () => {
        await deleteContainer(await getDatabase(), container.id);
        if (selectedContainerId === container.id) setSelectedContainerId(null);
        if (renamingContainerId === container.id) setRenamingContainerId(null);
        setRemovedContainer(container);
        await refreshContainers();
      });
      if (!ok) setContainerError('Couldn’t remove that container. Please try again.');
    });

  const handleUndoRemove = () =>
    once('container', async () => {
      if (!removedContainer) return;
      const ok = await runAction('bring that container back', async () => {
        await restoreContainer(await getDatabase(), removedContainer);
        setRemovedContainer(null);
        await refreshContainers();
      });
      if (!ok) setContainerError('Couldn’t bring that container back. Please try again.');
    });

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
  const tareProblem = showSaveContainerOffer ? containerTareProblem(parsedManualTare.value as number) : null;

  // A photo adjustment is judged against ONE serving's size. Change the
  // reading — a different plate, a different mode, a different bowl tare —
  // and the multiplier no longer refers to anything, so it goes rather than
  // silently riding along onto a different number. Keyed on the resolved
  // net grams (a number, compared by value) rather than on `weighResult`,
  // whose object identity is fresh on every render and would reset the
  // proposal the instant it was shown.
  const netGramsForPhoto = weighResult?.ok ? weighResult.netGrams : null;
  useEffect(() => {
    photoRequest.current += 1;
    setPhotoBusy(false);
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
  const canLog = pot !== null && pot.total_weight_g !== null && !saving && weighResult?.ok === true && tareProblem === null;

  const switchMode = (next: ServingWeighMode) => {
    setMode(next);
    setErrorMessage(null);
  };

  const writeServing = () =>
    once('log', async () => {
      if (!canLog || !pot || !weighResult?.ok) return;
      setSaving(true);
      setErrorMessage(null);
      const ok = await runAction('log this serving', async () => {
        const db = await getDatabase();

        // Save a newly named container before logging, so this serving counts towards it.
        let containerId = selectedContainer?.id;
        if (mode === 'container' && !containerId && showSaveContainerOffer && saveContainerName.trim().length > 0) {
          const created = await saveContainer(db, saveContainerName.trim(), parsedManualTare.value as number);
          containerId = created.id;
          // Selected now, so a retry after a failure doesn't save it twice.
          await refreshContainers();
          setSelectedContainerId(created.id);
        }

        const result = await logPotServing(db, {
          potId: pot.id,
          date,
          mode,
          scaleReadingG: parsedScaleReading.value as number,
          containerTareG: mode === 'container' ? containerTareG : undefined,
          containerId,
          mealType,
          photoScale,
        });

        if (!result.ok) {
          setErrorMessage(
            result.reason === 'net_not_positive'
              ? 'The container weighs as much as the scale reading, or more. Check both numbers.'
              : result.reason === 'needs_cooked_weight'
                ? 'This pot needs a cooked weight first.'
                : 'Enter a scale reading above zero.'
          );
          return;
        }

        await setPotLogMode(db, 'weigh');
        navigation.goBack();
        showToast(`Logged ${formatKcal(result.entry.kcal)}`);
      });
      if (!ok) setErrorMessage('Couldn’t log this serving. Please try again.');
      setSaving(false);
    });

  const handleLog = () => {
    if (!canLog || !pot || !weighResult?.ok) return;
    // Not a refusal: more than the whole pot is almost always a typo.
    if (pot.total_weight_g !== null && weighResult.netGrams > pot.total_weight_g) {
      Alert.alert(
        'More than the whole pot?',
        `This serving is ${formatGrams(weighResult.netGrams)}. The pot weighed ${formatGrams(pot.total_weight_g)} cooked.`,
        [
          { text: 'Check the number', style: 'cancel' },
          { text: 'Log it anyway', onPress: () => void writeServing() },
        ]
      );
      return;
    }
    void writeServing();
  };

  const handleLogPortion = () =>
    once('log', async () => {
      if (!pot || fraction === null || saving) return;
      if (potRepo.batchTotals(pot) === null) {
        setErrorMessage('This pot has no ingredients yet. Add them under ⋯, Edit, then log a portion.');
        return;
      }
      setSaving(true);
      setErrorMessage(null);
      const ok = await runAction('log this serving', async () => {
        const db = await getDatabase();
        const { entry } = await logPotPortion(db, { potId: pot.id, date, fraction, mealType });
        await setPotLogMode(db, 'portion');
        navigation.goBack();
        showToast(`Logged ${formatKcal(entry.kcal)}`);
      });
      if (!ok) setErrorMessage('Couldn’t log this serving. Please try again.');
      setSaving(false);
    });

  if (!pot || loadProblem) {
    return (
      <View style={[styles.screen, styles.content]}>
        {loadProblem && (
          <>
            <Text style={styles.needsWeightNotice}>{loadProblem}</Text>
            <Button label="Close" variant="secondary" onPress={() => navigation.goBack()} />
          </>
        )}
      </View>
    );
  }

  const confidenceSummary = potConfidenceSummary(pot);

  const openShare = () => {
    try {
      setShareCode(encodePotCode(pot));
      setShareError(null);
    } catch (e) {
      setShareCode(null);
      setShareError(e instanceof Error ? e.message : 'Couldn’t make a code for this pot.');
    }
  };

  const menuItems: PotMenuItem[] = [
    { label: 'Edit pot', onPress: () => navigation.navigate('PotCreate', { potId: pot.id }) },
    { label: 'Share pot', onPress: openShare },
    ...(pot.is_active ? [{ label: 'Finish pot', onPress: () => void handleFinishPot() }] : []),
    { label: 'Start a new pot', onPress: () => navigation.replace('PotCreate') },
    { label: 'Delete pot', onPress: () => void handleDeletePot() },
  ];
  const titleBar = (
    <>
      <PotTitleBar title={pot.name} items={menuItems} />
      {actionError && <Text style={styles.errorText}>{actionError}</Text>}
    </>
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
                On the other phone: Foods → Import pot, then paste this.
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
              <Button
                label="Send"
                fullWidth
                onPress={() => {
                  if (shareCode) {
                    void runAction('share this pot', () => Share.share({ message: shareCode }));
                  }
                }}
              />
            )}
            <Button
              label="Close"
              variant="secondary"
              fullWidth
              onPress={() => {
                setShareCode(null);
                setShareError(null);
              }}
            />
          </View>
        </View>
      </View>
    </Modal>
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
          {titleBar}
          {shareModal}
          <Text style={styles.subtitle}>
            Finished · {remaining.label}
            {pot.kcal_per_g !== null ? ` · ${pot.kcal_per_g.toFixed(2)} kcal/g` : ''}
          </Text>
          {totals.kcal > 0 && (
            <Text style={styles.subtitle}>
              Whole pot: {formatKcal(totals.kcal)} · protein {Math.round(totals.protein_g)} g · carbs{' '}
              {Math.round(totals.carbs_g)} g · fat {Math.round(totals.fat_g)} g
            </Text>
          )}
          {confidenceSummary.totalKcal > 0 && <Text style={styles.confidenceSummary}>{formatPotConfidence(confidenceSummary)}</Text>}

          <View style={styles.stackedActions}>
            <Button label="Cook this again" onPress={() => void handleCookAgain()} disabled={potActionBusy} fullWidth />
            <Button label="Reopen this pot" variant="secondary" onPress={() => void handleReopenPot()} disabled={potActionBusy} fullWidth />
            <Button label="Close" variant="ghost" onPress={() => navigation.goBack()} fullWidth />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // Task brief #1: "Capture the cooked weight at first serve if it's
  // missing — that's when the user is already holding a scale." A pot
  // created from ingredients alone has no kcal_per_g yet, so there's
  // nothing to value a scale reading against — show the totals honestly
  // (never a fabricated/zero kcal/g) and ask for the one number needed,
  // instead of the normal weigh-a-serving form.
  const weighed = isWeighedPot(pot) ? pot : null;
  const totals = potIngredientTotals(pot);

  // Only inside Weigh: Portion needs none of this.
  const weightSetup = weighed ? null : (
    <>
      <Text style={styles.needsWeightNotice}>To log by weight, weigh the cooked pot once. Portion works without it.</Text>
          {containers.length > 0 && (
            <>
              <View style={styles.labelRow}>
                <Text style={styles.label}>Weighing it in a container?</Text>
                <InfoButton id="containers" />
              </View>
              <View style={styles.containerChipRow}>
                <Pill
                  label="No container"
                  selected={cookedVesselTareG === 0}
                  onPress={() => {
                    setCookedVesselId(null);
                    setCookedManualTareText('');
                  }}
                />
                {containers.map((c) => (
                  <Pill
                    key={c.id}
                    label={`${c.name} (${formatGrams(c.tare_g)})`}
                    selected={cookedVesselId === c.id}
                    onPress={() => {
                      setCookedVesselId((prev) => (prev === c.id ? null : c.id));
                      setCookedManualTareText('');
                    }}
                  />
                ))}
              </View>
            </>
          )}

          {!selectedCookedVessel && (
            <>
              <Text style={styles.label}>Empty container weight, g (leave at 0 if none)</Text>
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
                accessibilityLabel="Empty container weight in grams"
              />
              {showSaveCookedVesselOffer && (
                <>
                  <Text style={styles.hintSmall}>Name it to save it for next time (optional)</Text>
                  <TextInput
                    style={styles.textInput}
                    value={saveCookedVesselName}
                    onChangeText={setSaveCookedVesselName}
                    placeholder="e.g. Large glass bowl"
                    placeholderTextColor={colors.textTertiary}
                    maxLength={60}
                    accessibilityLabel="Container name"
                  />
                </>
              )}
            </>
          )}

          <Text style={styles.label}>{cookedVesselTareG > 0 ? 'Scale reading: container and food (g)' : 'Cooked weight, food only (g)'}</Text>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              value={cookedWeightText}
              onChangeText={setCookedWeightText}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel={cookedVesselTareG > 0 ? 'Scale reading, container and food, in grams' : 'Cooked weight in grams'}
            />
            <Text style={styles.unit}>g</Text>
          </View>

          {/* The itemised subtraction, said out loud — the same promise
              Settings → Dish & vessel weights makes, kept here where the
              sum actually happens. Shown only once both numbers exist, so
              it is never a row of placeholders. */}
          {cookedVesselTareG > 0 && parsedCookedWeight.valid && cookedWeighResult?.ok && (
            <Text style={styles.netGramsText}>
              {formatGrams(parsedCookedWeight.value)} − container {formatGrams(cookedVesselTareG)} ={' '}
              {formatGrams(cookedWeighResult.netGrams)} of food
            </Text>
          )}
          {cookedVesselTareG > 0 && cookedWeighResult !== null && !cookedWeighResult.ok && (
            <Text style={styles.errorText}>
              The container weighs as much as the scale reading, or more. Check both numbers.
            </Text>
          )}
          {(cookedProblem ?? cookedTareProblem) && <Text style={styles.errorText}>{cookedProblem ?? cookedTareProblem}</Text>}

          <Button
            label="Save weight"
            onPress={() => void handleSetCookedWeight()}
            disabled={!canSetCookedWeight}
            loading={settingWeight}
            style={styles.weightButton}
          />
    </>
  );

  const netGrams = weighResult?.ok ? weighResult.netGrams : null;
  // The pot's own average — the baseline, and the number every "Keep" path
  // below falls back to. Never scaled: it is what the batch measures at.
  const averageKcal = netGrams !== null && weighed ? Math.round(netGrams * weighed.kcal_per_g) : null;
  // What actually gets logged. `applyServingPhotoScale` is the same pure
  // function `logPotServing` applies to the stored grams (it clamps and
  // rounds identically), so the figure shown here is the figure written —
  // the preview cannot drift from the write. `null` scale returns the
  // reading untouched, which is the default and every pre-photo case.
  const servedGrams = netGrams !== null ? applyServingPhotoScale(netGrams, photoScale) : null;
  const servedKcal = servedGrams !== null && weighed ? Math.round(servedGrams * weighed.kcal_per_g) : null;
  // The model's proposal, priced — what "Use …" would put in effect. This
  // is a PREVIEW of a write that has not happened: `photoScale` is still
  // null while it shows, so nothing here is logged until the tap.
  const proposedGrams =
    netGrams !== null && photoAdjustment !== null
      ? applyServingPhotoScale(netGrams, photoAdjustment.multiplier)
      : null;
  const proposedKcal = proposedGrams !== null && weighed ? Math.round(proposedGrams * weighed.kcal_per_g) : null;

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
    if (netGrams === null || !weighed || photoBusy) return;

    if (!isAiConfigured()) {
      setPhotoError(AI_UNAVAILABLE_MESSAGE);
      return;
    }

    if (!(await ensureConsent())) return;

    setPhotoError(null);
    setPhotoAdjustment(null);
    setPhotoScale(null);
    const request = photoRequest.current;

    let assets: ImagePicker.ImagePickerAsset[];
    try {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setPhotoError('Camera access is off. Allow it in your phone settings, or just log the weighed amount.');
        return;
      }
      // quality 0.5 — this photo is judged for composition, not read for
      // text, so it is the one AI path that can afford to be cheap. No base64
      // here: the file is downsized and encoded below (ai/imagePrep.ts).
      const shot = await ImagePicker.launchCameraAsync({ quality: 0.5 });
      if (shot.canceled) return;
      assets = shot.assets;
    } catch (e) {
      console.error('[PotLogServing] camera', e);
      setPhotoError('Couldn’t open the camera. The weighed amount still logs as normal.');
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
          kcal: weighed.kcal_per_g,
          protein_g: weighed.protein_per_g,
          carbs_g: weighed.carbs_per_g,
          fat_g: weighed.fat_per_g,
        },
        textNote: photoNote.trim() || undefined,
      });
      if (photoRequest.current !== request) return;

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
    } catch (e) {
      console.error('[PotLogServing] portion photo', e);
      if (photoRequest.current === request) setPhotoError('Couldn’t check that photo. Please try again.');
    } finally {
      if (photoRequest.current === request) setPhotoBusy(false);
    }
  };
  // What the button below would log, in either mode.
  const chosen =
    logMode === 'portion'
      ? fraction === null
        ? null
        : { kcal: fraction * totals.kcal, protein_g: fraction * totals.protein_g }
      : servedGrams !== null && weighed
        ? { kcal: servedGrams * weighed.kcal_per_g, protein_g: servedGrams * weighed.protein_per_g }
        : null;
  const fatCheck = potFatPlausibility(pot);
  const showFatNote = fatCheck.flagged && fatNoteDismissed === false;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={MODAL_KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {titleBar}
        {shareModal}
        {consentSheet}
        {/* Honest remaining status (task brief: "running low is a state,
            not a cliff" / "show remaining honestly, including 'about
            empty'") — never a bare, precise-looking "0g remaining" for a
            number that was only ever a computed estimate. */}
        <Text style={styles.subtitle}>
          {potRemainingStatus(pot).label}
          {weighed ? ` · ${weighed.kcal_per_g.toFixed(2)} kcal/g` : ` · ${formatKcal(totals.kcal)} in the whole pot`}
        </Text>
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
            <Button label="Dismiss" variant="ghost" size="sm" onPress={() => void handleDismissFatNote()} />
          </View>
        )}

        <View style={styles.modeRow}>
          <ModeButton label="Portion" active={logMode === 'portion'} onPress={() => setLogMode('portion')} />
          <ModeButton label="Weigh" active={logMode === 'weigh'} onPress={() => setLogMode('weigh')} />
        </View>

        {logMode === 'portion' && (
          <PortionPicker
            fraction={fraction}
            onChange={setFraction}
            servings={pot.servings}
            left={potRepo.potFractionLeft(pot)}
            totals={totals}
            hideEstimate
          />
        )}

        {logMode === 'weigh' && weightSetup}

        {logMode === 'weigh' && weighed && (
          <>
        <View style={styles.modeRow}>
          <ModeButton label="Food only" active={mode === 'tared'} onPress={() => switchMode('tared')} />
          <ModeButton label="With container" active={mode === 'container'} onPress={() => switchMode('container')} />
        </View>

        {/* The single un-missable "which mode is active" statement — a
            silently-unsubtracted plate is the whole reason this screen
            exists to be redone. */}
        <Text style={styles.activeModeCallout}>
          {mode === 'tared'
            ? 'Scale set to zero with the bowl on it: type what it shows.'
            : 'Type the scale reading, bowl and food together. The container’s weight comes off.'}
        </Text>

        {mode === 'container' && (
          <>
            {containers.length > 0 && (
              <>
                <View style={styles.containerChipRow}>
                  {containers.map((c) => (
                    <Pill
                      key={c.id}
                      label={`${c.name} (${formatGrams(c.tare_g)})`}
                      selected={selectedContainerId === c.id}
                      onPress={() => {
                        setSelectedContainerId((prev) => (prev === c.id ? null : c.id));
                        setManualTareText('');
                      }}
                    />
                  ))}
                </View>

                {/* Container rename/delete UI (task brief) — collapsed
                    behind a toggle so picking a container to log with
                    stays the one-tap common case. */}
                <Button
                  label={managingContainers ? 'Done' : 'Edit saved containers'}
                  variant="ghost"
                  size="sm"
                  onPress={() => setManagingContainers((v) => !v)}
                  style={styles.manageContainersLink}
                />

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
                              maxLength={60}
                              accessibilityLabel={`New name for ${c.name}`}
                            />
                            <Button label="Save" variant="ghost" size="sm" onPress={() => void commitRenameContainer()} />
                            <Button label="Cancel" variant="ghost" size="sm" onPress={() => setRenamingContainerId(null)} />
                          </>
                        ) : (
                          <>
                            <Text style={styles.manageContainerName} numberOfLines={1}>
                              {c.name} ({formatGrams(c.tare_g)})
                            </Text>
                            <Button label="Rename" variant="ghost" size="sm" onPress={() => startRenameContainer(c)} />
                            <Button label="Remove" variant="ghost" size="sm" onPress={() => void handleDeleteContainer(c)} accessibilityHint={`Remove ${c.name}`} />
                          </>
                        )}
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}

            {removedContainer && (
              <View style={styles.fatNoteRow}>
                <Text style={styles.fatNoteText} accessibilityLiveRegion="polite">
                  Removed {removedContainer.name}.
                </Text>
                <Button label="Undo" variant="ghost" size="sm" onPress={() => void handleUndoRemove()} />
              </View>
            )}
            {containerError && <Text style={styles.errorText}>{containerError}</Text>}

            {!selectedContainer && (
              <>
                <Text style={styles.label}>Empty container weight (g)</Text>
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
                  accessibilityLabel="Empty container weight in grams"
                />
                {tareProblem && <Text style={styles.errorText}>{tareProblem}</Text>}
                {showSaveContainerOffer && (
                  <>
                    <Text style={styles.hintSmall}>Name it to save it for next time (optional)</Text>
                    <TextInput
                      style={styles.textInput}
                      value={saveContainerName}
                      onChangeText={setSaveContainerName}
                      placeholder="e.g. Blue bowl"
                      placeholderTextColor={colors.textTertiary}
                      maxLength={60}
                      accessibilityLabel="Container name"
                    />
                  </>
                )}
              </>
            )}
          </>
        )}

        <Text style={styles.label}>{mode === 'tared' ? 'Food weight (g)' : 'Scale reading: bowl and food (g)'}</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={scaleReadingText}
            onChangeText={setScaleReadingText}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.textTertiary}
            autoFocus
            accessibilityLabel={mode === 'tared' ? 'Food weight in grams' : 'Scale reading, bowl and food, in grams'}
          />
          <Text style={styles.unit}>g</Text>
        </View>

        {servedGrams !== null && (
          <Text style={styles.netGramsText}>
            {mode === 'container' ? `${formatGrams(servedGrams)} of food · ` : ''}about {formatKcal(servedKcal)}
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
                  placeholder="Note for the photo (optional), e.g. mostly chicken"
                  placeholderTextColor={colors.textTertiary}
                  maxLength={160}
                  returnKeyType="done"
                  accessibilityLabel="Optional note about this serving, sent with the photo"
                />
                <Button
                  label={photoScale !== null ? 'Photograph again' : 'Photograph this serving'}
                  variant="secondary"
                  size="sm"
                  onPress={() => void handlePhotoThisPortion()}
                  style={styles.photoButton}
                />
              </>
            ) : (
              /* A proposal is on screen. Nothing below is logged until one
                 of these two is tapped — and if neither is, `photoScale`
                 stays null and the pot's average is what gets written. */
              <>
                <Text style={styles.photoLine}>
                  Pot average: {formatKcal(averageKcal)}
                </Text>
                <Text style={styles.photoLineStrong}>
                  From photo: {formatKcal(proposedKcal)}{'  '}
                  <Text style={styles.photoScaleMark}>{formatPhotoScale(photoAdjustment.multiplier)}</Text>
                </Text>
                {/* The reason is the whole point of asking for one: it is
                    what lets the owner disagree usefully ("no, that plate
                    had less rice") instead of trusting a bare number. */}
                <Text style={styles.photoReason}>{photoAdjustment.reason}</Text>
                <Text style={styles.photoConfidence}>{PHOTO_JUDGEMENT[photoAdjustment.confidence]}</Text>
                <View style={styles.photoActions}>
                  <Button
                    label={`Use ${proposedKcal}`}
                    size="sm"
                    style={styles.flexButton}
                    onPress={() => setPhotoScale(photoAdjustment.multiplier)}
                  />
                  <Button
                    label={`Keep ${averageKcal}`}
                    variant="secondary"
                    size="sm"
                    style={styles.flexButton}
                    onPress={() => setPhotoAdjustment(null)}
                  />
                </View>
              </>
            )}

            {photoScale !== null && photoAdjustment === null && (
              <Text style={styles.hintSmall}>
                Using {formatPhotoScale(photoScale)} from the photo, for this serving only.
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
        {servedGrams !== null && servedGrams > weighed.remaining_g && (
          <Text style={styles.hintSmall}>
            That’s more than the pot was thought to have left. The full amount will be logged.
          </Text>
        )}

        {weighResult?.ok === false && weighResult.reason === 'net_not_positive' && (
          <Text style={styles.errorText}>The container weighs as much as the scale reading, or more.</Text>
        )}
          </>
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
              <Pill key={t} label={MEAL_TYPE_LABEL[t]} selected={active} onPress={() => setMealType(active ? null : t)} />
            );
          })}
        </View>

        {chosen && (
          <Text style={styles.chosen} accessibilityLiveRegion="polite">
            {formatKcal(chosen.kcal)} · protein {formatGrams(chosen.protein_g)}
          </Text>
        )}

        <View style={styles.actions}>
          <Button label="Cancel" variant="ghost" onPress={() => navigation.goBack()} />
          {logMode === 'portion' ? (
            <Button
              label="Log serving"
              onPress={() => void handleLogPortion()}
              disabled={fraction === null || saving}
              loading={saving}
              style={styles.saveButton}
            />
          ) : (
            weighed && <Button label="Log serving" onPress={handleLog} disabled={!canLog} loading={saving} style={styles.saveButton} />
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ModeButton({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return <Pill label={label} selected={active} onPress={onPress} style={styles.modeButton} />;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
  },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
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
  modeRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    marginBottom: spacing.md,
  },
  modeButton: { flex: 1 },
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
  manageContainersLink: { alignSelf: 'flex-start', marginBottom: spacing.xs },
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
    marginTop: spacing.md,
  },
  mealChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  label: {
    ...type.sectionLabel,
    color: colors.textTertiary,
    marginTop: spacing.md,
    marginBottom: spacing.sm,
  },
  chosen: {
    ...type.bodyStrong,
    ...numeric,
    color: colors.text,
    marginTop: spacing.md,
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
    borderBottomWidth: 2,
    borderBottomColor: colors.accent,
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
    borderRadius: radii.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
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
  photoButton: { alignSelf: 'flex-start' },
  flexButton: { flex: 1 },
  stackedActions: { marginTop: spacing.lg, gap: spacing.sm },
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
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  saveButton: { minWidth: 160 },
  weightButton: { marginTop: spacing.md, marginBottom: spacing.sm },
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
    backgroundColor: colors.surfaceRaised,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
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
});
