// ═══════════════════════════════════════════════════════════════════════
// APP ROOT — navigator wiring.
//
// Tab navigator (Today / Trends / Train) nested inside a root stack that
// layers modal routes on top (weight entry, food entry, weekly check-in,
// onboarding, restore offer, settings, pot create/serve) — matches the
// route shape declared in src/lib/navigation.ts.
//
// On first launch (no user_profile row yet), the app opens into
// RestoreOffer rather than straight into Onboarding — "restore from a
// backup" or "start fresh" (backup/restore task brief §4: this is the
// moment restore matters most, and the user won't think to go hunting in
// Settings for it before they've even met the app). RestoreOfferScreen
// pushes Onboarding itself if the user picks "start fresh"; Onboarding's
// own reset-to-Tabs-if-nothing-to-go-back-to logic still works unchanged
// since it just checks navigation.canGoBack().
//
// ⚠️ Onboarding is FIRST-RUN ONLY. Editing your details afterwards goes
// through Settings → Profile (ProfileScreen), not back through the
// wizard — the wizard has no prefill, so re-entering it blanks every
// field and silently resets anything the user doesn't retype. This
// comment previously claimed Onboarding "writes user_profile only (never
// targets)"; it also calls `seedProvisionalTarget` (guarded, so it can
// never clobber an accepted target) — see onboardingActions.ts for what
// it actually writes.
//
// Also runs the automatic backup snapshot (src/lib/backup/autoBackup.ts)
// on cold start and on every foreground transition. Both call sites are
// fire-and-forget (`void`, never awaited by anything that blocks
// rendering): the function is itself throttled to once/day, a no-op if
// no backup folder has been granted, and swallows every failure
// internally — see that file's header for why none of this may ever
// delay startup or surface as a crash/modal.
//
// The splash screen stays up until the database is open (or has failed, which
// shows StartupError with "Try again" and a way to get the data out).
// ═══════════════════════════════════════════════════════════════════════

import { useEffect, useRef, useState } from 'react';
import { AppState, type AppStateStatus, StyleSheet, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer, DarkTheme, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  useFonts,
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
  Geist_700Bold,
} from '@expo-google-fonts/geist';
import type { RootStackParamList, TabParamList } from './src/lib/navigation';
import { ToastHost } from './src/components/ui';
import { colors, fonts } from './src/lib/theme';
import { getDatabase } from './src/lib/db';
import * as profileRepo from './src/db/repositories/profileRepo';
import { runAutoBackupIfDue } from './src/lib/backup/autoBackup';
import {
  configureForegroundPresentation,
  addWeighInResponseListener,
  wasLaunchedFromWeighInReminder,
} from './src/lib/notifications/scheduler';
import { syncWeighInReminder } from './src/lib/notifications/reminderActions';
import { clearSharedFiles } from './src/lib/exportActions';
import { recordError } from './src/lib/errorLog';
import type { Database } from './src/db/database';

import { ErrorBoundary } from './src/components/ErrorBoundary';
import { StartupError } from './src/components/StartupError';
import { AboutScreen } from './src/screens/AboutScreen';
import { PrivacyScreen } from './src/screens/PrivacyScreen';
import { TodayScreen } from './src/screens/TodayScreen';
import { TrendsScreen } from './src/screens/TrendsScreen';
import { FoodsScreen } from './src/screens/FoodsScreen';
import { SavedFoodEditScreen } from './src/screens/SavedFoodEditScreen';
import { MealTemplateEditScreen } from './src/screens/MealTemplateEditScreen';
import { WeightEntryScreen } from './src/screens/WeightEntryScreen';
import { WeightHistoryScreen } from './src/screens/WeightHistoryScreen';
import { FoodEntryScreen } from './src/screens/FoodEntryScreen';
import { WeeklyCheckInScreen } from './src/screens/WeeklyCheckInScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { RestoreOfferScreen } from './src/screens/RestoreOfferScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { BackupScreen } from './src/screens/BackupScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { DataHealthScreen } from './src/screens/DataHealthScreen';
import { NutrientsScreen } from './src/screens/NutrientsScreen';
import { TdeeExplainerScreen } from './src/screens/TdeeExplainerScreen';
import { TargetsScreen } from './src/screens/TargetsScreen';
import { PotImportScreen } from './src/screens/PotImportScreen';
import { PotCreateScreen } from './src/screens/PotCreateScreen';
import { PotLogServingScreen } from './src/screens/PotLogServingScreen';
import { PotIngredientsPhotoScreen } from './src/screens/PotIngredientsPhotoScreen';
import { PotBarcodeAddScreen } from './src/screens/PotBarcodeAddScreen';
import { PotQuickAccessScreen } from './src/screens/PotQuickAccessScreen';
import { SupplementsScreen } from './src/screens/SupplementsScreen';
import { VesselsScreen } from './src/screens/VesselsScreen';
import { SupplementFormScreen } from './src/screens/SupplementFormScreen';
import { ZeppImportScreen } from './src/screens/ZeppImportScreen';
// Strength training (Train tab) — PRD §1 non-goal reminder: none of these
// screens ever write a calorie-burn figure or touch day_intake/weight_log.
import { WorkoutHomeScreen } from './src/screens/WorkoutHomeScreen';
import { WorkoutSessionScreen } from './src/screens/WorkoutSessionScreen';
import { WorkoutExercisePickerScreen } from './src/screens/WorkoutExercisePickerScreen';
import { WorkoutExerciseHistoryScreen } from './src/screens/WorkoutExerciseHistoryScreen';
import { WorkoutDashboardScreen } from './src/screens/WorkoutDashboardScreen';
import { WorkoutExerciseFormScreen } from './src/screens/WorkoutExerciseFormScreen';
import { WorkoutSummaryScreen } from './src/screens/WorkoutSummaryScreen';
// Capture routes (PRD §7) — five input paths, one shared ConfirmSheet.
import { BarcodeScanScreen } from './src/screens/BarcodeScanScreen';
import { LabelScanScreen } from './src/screens/LabelScanScreen';
import { MealPhotoScreen } from './src/screens/MealPhotoScreen';
// AI coach (Coach tab) and its two pushed screens.
import { CoachScreen } from './src/screens/CoachScreen';
import { CoachMemoryScreen } from './src/screens/CoachMemoryScreen';
import { ProgressPhotosScreen } from './src/screens/ProgressPhotosScreen';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

// Module-level ref (not a hook) so the notification-response listener —
// which is not itself a React component — can navigate without needing
// to be told about it. Standard react-navigation pattern for "navigate
// from outside a screen" (https://reactnavigation.org/docs/navigating-without-navigation-prop/).
const navigationRef = createNavigationContainerRef<RootStackParamList>();

function navigateToWeightEntry(): void {
  if (!navigationRef.isReady()) return;
  // Not over the welcome or first-run questions (a reminder left from before).
  const current = navigationRef.getCurrentRoute()?.name;
  if (current === 'RestoreOffer' || current === 'Onboarding') return;
  navigationRef.navigate('WeightEntry');
}

// Held until the database has opened or failed to.
void SplashScreen.preventAutoHideAsync().catch(() => {});

/** Upkeep on open and on return to the app. Each part fails on its own, quietly. */
function runUpkeep(db: Database): void {
  void runAutoBackupIfDue(db);
  syncWeighInReminder(db).catch((e: unknown) => recordError('reminder', e));
}

type Startup = { phase: 'loading' } | { phase: 'ready'; hasProfile: boolean } | { phase: 'failed'; error: unknown };

const NAV_THEME = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.surface,
    border: colors.border,
    text: colors.text,
    primary: colors.accent,
  },
  // react-navigation v7 reads fonts from the theme (header titles, tab
  // labels). Geist families, one per weight — Android ignores fontWeight.
  fonts: {
    regular: { fontFamily: fonts.regular, fontWeight: '400' as const },
    medium: { fontFamily: fonts.medium, fontWeight: '500' as const },
    bold: { fontFamily: fonts.semibold, fontWeight: '600' as const },
    heavy: { fontFamily: fonts.bold, fontWeight: '700' as const },
  },
};

// Stack header: same ground as the screen so the title floats on it, a
// Geist semibold title, and a bare back chevron (no "Back" caption).
const STACK_HEADER_OPTIONS = {
  headerStyle: { backgroundColor: colors.background },
  headerTintColor: colors.text,
  headerShadowVisible: false,
  headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 17 },
  headerBackButtonDisplayMode: 'minimal' as const,
};

// Screens that draw their own large in-content title (ScreenHeader) keep the
// native header only for its back button, so the native title is blanked.
const LARGE_TITLE = { title: '', headerTitle: '' } as const;

// Icon glyphs per tab. Ionicons ships every name referenced below (verified
// against its bundled glyph map) — outline variant when inactive, filled
// variant when active, matching standard Android/iOS tab conventions.
type IoniconName = keyof typeof Ionicons.glyphMap;
const TAB_ICONS: Record<keyof TabParamList, { active: IoniconName; inactive: IoniconName }> = {
  Today: { active: 'home', inactive: 'home-outline' },
  Trends: { active: 'stats-chart', inactive: 'stats-chart-outline' },
  Train: { active: 'barbell', inactive: 'barbell-outline' },
  Coach: { active: 'chatbubbles', inactive: 'chatbubbles-outline' },
  // Registration point: if a new tab is added later (e.g. a dedicated
  // "Scan" tab for barcode/photo capture), add its icon names here — do
  // not guess at the route name until it's actually wired into
  // src/lib/navigation.ts's TabParamList.
};

function TabNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        // Surface ground (one tonal step above the screens), no hairline on
        // top — the step in tone is the separator.
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopWidth: 0,
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 11, letterSpacing: 0.1 },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textTertiary,
        headerShown: false,
        tabBarIcon: ({ focused, color, size }) => {
          const icons = TAB_ICONS[route.name as keyof TabParamList];
          return <Ionicons name={focused ? icons.active : icons.inactive} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Today" component={TodayScreen} />
      <Tab.Screen name="Trends" component={TrendsScreen} />
      <Tab.Screen name="Train" component={WorkoutHomeScreen} />
      <Tab.Screen name="Coach" component={CoachScreen} />
    </Tab.Navigator>
  );
}

// How long the first render may wait for Geist before giving up and
// showing the system font. The faces are bundled (no network), so this is
// a safety net for a pathological device, not an expected wait.
const FONT_TIMEOUT_MS = 3000;

export default function App() {
  const [startup, setStartup] = useState<Startup>({ phase: 'loading' });
  const [attempt, setAttempt] = useState(0);
  // Fonts gate the first real render so there is no flash of unstyled
  // text. `fontsError` and the timeout both release the gate: a font
  // failure must degrade to the system font, never to a blank screen.
  const [fontsLoaded, fontsError] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
  });
  const [fontsTimedOut, setFontsTimedOut] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFontsTimedOut(true), FONT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);
  const fontsReady = fontsLoaded || fontsError !== null || fontsTimedOut;
  const appState = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const db = await getDatabase();
        const profile = await profileRepo.getProfile(db);
        if (cancelled) return;
        setStartup({ phase: 'ready', hasProfile: profile !== null });
        clearSharedFiles();
        // Fire-and-forget: nothing here may delay first paint.
        runUpkeep(db);
      } catch (error) {
        console.error('[startup]', error);
        recordError('startup', error);
        if (!cancelled) setStartup({ phase: 'failed', error });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const settled = startup.phase !== 'loading' && fontsReady;
  useEffect(() => {
    if (settled) void SplashScreen.hideAsync().catch(() => {});
  }, [settled]);

  // Weigh-in reminder wiring (morning-reminder task) — this effect owns
  // exactly two things: (1) the in-foreground presentation config, so the
  // reminder still shows (quietly) if it happens to fire while Joule is
  // already open, and (2) the tap-response listener, so tapping the
  // notification lands on weight entry rather than just opening the app
  // (the cold-start case — app launched BY the tap — is handled via
  // NavigationContainer's `onReady` below, since navigationRef isn't
  // ready yet at the time this effect first runs).
  useEffect(() => {
    configureForegroundPresentation();
    const subscription = addWeighInResponseListener(navigateToWeightEntry);
    return () => subscription.remove();
  }, []);

  // "Write a full JSON snapshot on app foreground" (task brief §2) — cold
  // start is handled by the effect above; this covers backgrounding then
  // resuming without a full process restart (the common case on Android).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (appState.current.match(/inactive|background/) && nextState === 'active') {
        // A failed open is already on screen; nothing more to do here.
        getDatabase().then(runUpkeep, () => {});
      }
      appState.current = nextState;
    });
    return () => subscription.remove();
  }, []);

  if (startup.phase !== 'ready' || !fontsReady) {
    return (
      <SafeAreaProvider>
        <ErrorBoundary>
          {startup.phase === 'failed' && fontsReady ? (
            <StartupError
              error={startup.error}
              onRetry={() => {
                setStartup({ phase: 'loading' });
                setAttempt((n) => n + 1);
              }}
            />
          ) : (
            <View style={styles.loadingScreen} />
          )}
        </ErrorBoundary>
        <StatusBar style="light" />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <GestureHandlerRootView style={styles.root}>
        {/*
          Wraps NavigationContainer — not just the reports. A render error
          anywhere in the tree below unmounts the whole navigator and
          leaves a blank black screen with no way out; this is the only
          thing standing between that and a legible "try again". Outside
          SafeAreaProvider so the fallback screen still gets correct
          insets, and outside NavigationContainer because a boundary
          INSIDE it can't save you from a crash in the navigator itself.
          See the component's header for what it does and does not catch.
        */}
        <ErrorBoundary>
        <NavigationContainer
          ref={navigationRef}
          theme={NAV_THEME}
          onReady={() => {
            // Cold start via notification tap: the response listener above
            // was registered after this launch already happened, so it
            // can't catch the event that caused it — this is the one
            // additional check that covers that case (see
            // scheduler.ts's wasLaunchedFromWeighInReminder for why).
            if (wasLaunchedFromWeighInReminder()) {
              navigateToWeightEntry();
            }
          }}
        >
          <Stack.Navigator
            initialRouteName={startup.hasProfile ? 'Tabs' : 'RestoreOffer'}
            screenOptions={STACK_HEADER_OPTIONS}
          >
            <Stack.Screen name="Tabs" component={TabNavigator} options={{ headerShown: false }} />
            <Stack.Screen name="WeightEntry" component={WeightEntryScreen} options={{ presentation: 'modal', ...LARGE_TITLE }} />
            {/* The weight history/manage list — and, since weight moved off
                Today, the app's only door to WeightEntryScreen. See
                WeightHistoryScreen's header before moving or removing it. */}
            <Stack.Screen name="WeightHistory" component={WeightHistoryScreen} options={LARGE_TITLE} />
            {/* Saved foods and pots — moved off the tab bar (see
                navigation.ts's Foods doc). Reached from the `+` menu. */}
            <Stack.Screen name="Foods" component={FoodsScreen} options={LARGE_TITLE} />
            {/* Plain pushed routes (NOT modal) — SCREEN_KEYBOARD_BEHAVIOR. */}
            <Stack.Screen name="SavedFoodEdit" component={SavedFoodEditScreen} options={{ title: 'Edit food' }} />
            <Stack.Screen name="MealTemplateEdit" component={MealTemplateEditScreen} options={{ title: 'Edit meal' }} />
            <Stack.Screen name="FoodEntry" component={FoodEntryScreen} options={{ presentation: 'modal', ...LARGE_TITLE }} />
            <Stack.Screen name="WeeklyCheckIn" component={WeeklyCheckInScreen} options={{ presentation: 'fullScreenModal', headerShown: false }} />
            <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="RestoreOffer" component={RestoreOfferScreen} options={{ headerShown: false, gestureEnabled: false }} />
            <Stack.Screen name="Settings" component={SettingsScreen} options={LARGE_TITLE} />
            <Stack.Screen name="Backup" component={BackupScreen} options={LARGE_TITLE} />
            <Stack.Screen name="About" component={AboutScreen} options={LARGE_TITLE} />
            <Stack.Screen name="Privacy" component={PrivacyScreen} options={LARGE_TITLE} />
            <Stack.Screen name="Profile" component={ProfileScreen} options={LARGE_TITLE} />
            <Stack.Screen name="DataHealth" component={DataHealthScreen} options={LARGE_TITLE} />
            <Stack.Screen name="Nutrients" component={NutrientsScreen} options={LARGE_TITLE} />
            <Stack.Screen name="TdeeExplainer" component={TdeeExplainerScreen} options={LARGE_TITLE} />
            {/* The user's own hand-set targets (src/lib/targetOverrideStore.ts) — separate from WeeklyCheckIn, which reviews the app's measured one. */}
            <Stack.Screen name="Targets" component={TargetsScreen} options={LARGE_TITLE} />
            <Stack.Screen
              name="PotCreate"
              component={PotCreateScreen}
              // Edit mode (task brief #4) reuses this same screen — the
              // header title is the one visible cue distinguishing
              // "New pot" from "Edit pot" before any content loads.
              options={({ route }) => ({ presentation: 'modal', title: route.params?.potId ? 'Edit pot' : 'New pot' })}
            />
            <Stack.Screen name="PotLogServing" component={PotLogServingScreen} options={{ presentation: 'modal', title: 'Log serving' }} />
            <Stack.Screen name="PotIngredientsPhoto" component={PotIngredientsPhotoScreen} options={{ presentation: 'modal', headerShown: false }} />
            <Stack.Screen name="PotBarcodeAdd" component={PotBarcodeAddScreen} options={{ presentation: 'modal', headerShown: false }} />
            <Stack.Screen name="PotQuickAccess" component={PotQuickAccessScreen} options={{ presentation: 'modal', headerShown: false }} />
            <Stack.Screen name="PotImport" component={PotImportScreen} options={{ presentation: 'modal', title: 'Import pot' }} />
            <Stack.Screen name="Supplements" component={SupplementsScreen} options={LARGE_TITLE} />
            {/* Saved dish/bowl tare weights (the `pot_container` rows the
                serving-weigh flow already offers). A normal stack screen, not
                a modal: it's a settings-style list, nothing is raised that
                needs dismissing. */}
            <Stack.Screen name="Vessels" component={VesselsScreen} options={{ title: 'Containers' }} />
            <Stack.Screen name="SupplementForm" component={SupplementFormScreen} options={{ presentation: 'modal', ...LARGE_TITLE }} />
            <Stack.Screen name="ZeppImport" component={ZeppImportScreen} options={LARGE_TITLE} />
            {/* Strength training (Train tab) — WorkoutSession doubles as both
                "log live" and "edit a past session" (see navigation.ts). */}
            <Stack.Screen name="WorkoutSession" component={WorkoutSessionScreen} options={{ title: 'Workout' }} />
            <Stack.Screen name="WorkoutExercisePicker" component={WorkoutExercisePickerScreen} options={{ presentation: 'modal', title: 'Add exercise' }} />
            <Stack.Screen name="WorkoutExerciseHistory" component={WorkoutExerciseHistoryScreen} options={{ title: 'History' }} />
            <Stack.Screen name="WorkoutDashboard" component={WorkoutDashboardScreen} options={LARGE_TITLE} />
            {/* AI coach — memory list and the progress-photo gallery. Plain pushed routes (NOT modal), so both use SCREEN_KEYBOARD_BEHAVIOR. */}
            <Stack.Screen name="CoachMemory" component={CoachMemoryScreen} options={{ title: 'What the coach remembers' }} />
            <Stack.Screen name="ProgressPhotos" component={ProgressPhotosScreen} options={{ title: 'Progress photos' }} />
            <Stack.Screen name="WorkoutExerciseForm" component={WorkoutExerciseFormScreen} options={{ presentation: 'modal', ...LARGE_TITLE }} />
            <Stack.Screen name="WorkoutSummary" component={WorkoutSummaryScreen} options={{ title: 'Workout complete', headerBackVisible: false }} />
          {/*
            Capture routes. These hide the header so the viewfinder is
            unobstructed. Voice logging (a fourth capture route) was
            removed — the owner didn't use it; see InputMethodMenu.tsx and
            navigation.ts for the rest of that removal.
          */}
          <Stack.Screen name="BarcodeScan" component={BarcodeScanScreen} options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="LabelScan" component={LabelScanScreen} options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen name="MealPhoto" component={MealPhotoScreen} options={{ presentation: 'modal', headerShown: false }} />
          </Stack.Navigator>
        </NavigationContainer>
        </ErrorBoundary>
        <ToastHost />
        <StatusBar style="light" />
      </GestureHandlerRootView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  loadingScreen: {
    flex: 1,
    backgroundColor: colors.background,
  },
});
