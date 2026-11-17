import 'react-native-gesture-handler';
import { useEffect, useState, type ComponentType } from 'react';
import { StatusBar, View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
// Only the weights the type scale uses (theme/index.ts).
import { Fraunces_400Regular_Italic } from '@expo-google-fonts/fraunces/400Regular_Italic';
import { Fraunces_500Medium } from '@expo-google-fonts/fraunces/500Medium';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import { InstrumentSans_400Regular } from '@expo-google-fonts/instrument-sans/400Regular';
import { InstrumentSans_500Medium } from '@expo-google-fonts/instrument-sans/500Medium';
import { InstrumentSans_600SemiBold } from '@expo-google-fonts/instrument-sans/600SemiBold';
import { Amiri_400Regular } from '@expo-google-fonts/amiri/400Regular';
import { Amiri_700Bold } from '@expo-google-fonts/amiri/700Bold';
import { IBMPlexSansArabic_400Regular } from '@expo-google-fonts/ibm-plex-sans-arabic/400Regular';
import { IBMPlexSansArabic_500Medium } from '@expo-google-fonts/ibm-plex-sans-arabic/500Medium';
import { IBMPlexSansArabic_600SemiBold } from '@expo-google-fonts/ibm-plex-sans-arabic/600SemiBold';
import { DarkTheme, DefaultTheme, NavigationContainer, type LinkingOptions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useRoles, useToday } from '@/api/queries';
import { Dock } from '@/components/Dock';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ToastHost } from '@/components/Sheet';
import { parseDeepLink, SCHEME, stateForRoute } from '@/lib/deeplink';
import { loadLocale, useLocale } from '@/lib/i18n';
import { loadLock, resetLock, useLock, watchAppState } from '@/lib/lock';
import { navigationRef, type RootStack, type TabsParams } from '@/lib/nav';
import { queue, startQueue, stopQueueTimer } from '@/lib/offline';
import { tabsFor, type TabName } from '@/lib/permissions';
import { listenToNotifications, registerPush, unregisterPush } from '@/lib/push';
import { CACHE_BUSTER, persister, purgeQueryCache, queryClient, wireQueryManagers } from '@/lib/query';
import { getSession, loadSession, onSignOut, renewIfNeeded, useSession } from '@/lib/session';
import { loadThemePreference, useTheme } from '@/theme';
import { BiometricOffer, LockScreen } from '@/features/auth/LockScreen';
import { LoginScreen } from '@/features/auth/LoginScreen';
import { TodayScreen } from '@/features/today/TodayScreen';
import { DossiersScreen } from '@/features/dossiers/DossiersScreen';
import { DossierScreen } from '@/features/dossiers/DossierScreen';
import { ProspectScreen } from '@/features/dossiers/ProspectScreen';
import { SearchScreen } from '@/features/search/SearchScreen';
import { DeparturesScreen, DeparturesTabScreen } from '@/features/departures/DeparturesScreen';
import { DepartureScreen } from '@/features/departures/DepartureScreen';
import { NotificationsScreen } from '@/features/notifications/NotificationsScreen';
import { ProfileScreen } from '@/features/profile/ProfileScreen';
import { CashTab, MessagesTab, MyFiguresTab, PilotageTab, SoonScreen } from '@/features/soon/SoonScreen';
import { CollectSheet } from '@/features/payments/CollectSheet';
import { openCollect } from '@/features/payments/collectStore';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const Stack = createNativeStackNavigator<RootStack>();
const Tab = createBottomTabNavigator<TabsParams>();

const TAB_SCREENS: Record<TabName, ComponentType> = {
  Today: TodayScreen,
  Dossiers: DossiersScreen,
  Messages: MessagesTab,
  Pilotage: PilotageTab,
  MyFigures: MyFiguresTab,
  DeparturesTab: DeparturesTabScreen,
  Cash: CashTab,
};

// What leaves with the session (sign-out, expiry, remote revocation): spec §8, U-AUTH-03.
onSignOut(async (reason) => {
  if (reason === 'user') await unregisterPush();
  stopQueueTimer();
  await queue.clear();
  await purgeQueryCache();
  await resetLock();
});

function MainTabs() {
  useLocale();
  const roles = useRoles();
  const tabs = tabsFor(roles);
  // The Dossiers badge: dossiers nobody has opened yet (Aujourd'hui › À traiter).
  const today = useToday();
  const newCount = today.data?.todo.find((i) => i.kind === 'new_reservations')?.count ?? 0;
  return (
    <Tab.Navigator screenOptions={{ headerShown: false, lazy: true }} tabBar={(props) => <Dock {...props} badges={{ Dossiers: newCount }} onActions={() => openCollect(null)} />}>
      {tabs.map((name) => (
        <Tab.Screen key={name} name={name} component={TAB_SCREENS[name]} />
      ))}
    </Tab.Navigator>
  );
}

/** Registers for push once signed in, and opens what a notification points to (E-20). */
function SignedInEffects() {
  useEffect(() => {
    void registerPush().catch(() => undefined);
    void startQueue();
    void renewIfNeeded();
    return listenToNotifications(() => getSession()?.user.roles ?? []);
  }, []);
  return null;
}

const linking: LinkingOptions<RootStack> = {
  prefixes: [`${SCHEME}://`],
  getStateFromPath: (path) => {
    const route = parseDeepLink(`${SCHEME}://${path.replace(/^\//, '')}`, getSession()?.user.roles ?? []);
    return route ? (stateForRoute(route) as never) : undefined;
  },
};

function Root() {
  const th = useTheme();
  const session = useSession();
  const lock = useLock();
  useLocale();
  const base = th.isDark ? DarkTheme : DefaultTheme;
  return (
    <View style={{ flex: 1, backgroundColor: th.bg }}>
      <StatusBar barStyle={th.isDark ? 'light-content' : 'dark-content'} />
      <NavigationContainer ref={navigationRef} linking={session ? linking : undefined} theme={{ ...base, colors: { ...base.colors, background: th.bg, card: th.bg, text: th.text, primary: th.brand, border: th.hairline } }}>
        {session ? (
          <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: th.bg } }}>
            <Stack.Screen name="Tabs" component={MainTabs} />
            <Stack.Screen name="Dossier" component={DossierScreen} />
            <Stack.Screen name="Prospect" component={ProspectScreen} />
            <Stack.Screen name="Search" component={SearchScreen} options={{ animation: 'fade' }} />
            <Stack.Screen name="Departures" component={DeparturesScreen} />
            <Stack.Screen name="Departure" component={DepartureScreen} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="Profile" component={ProfileScreen} />
            <Stack.Screen name="Soon" component={SoonScreen} />
          </Stack.Navigator>
        ) : (
          <LoginScreen />
        )}
      </NavigationContainer>
      {session ? (
        <>
          <SignedInEffects />
          <CollectSheet />
          <OfflineBanner />
          {!lock.locked ? <BiometricOffer /> : null}
        </>
      ) : null}
      <ToastHost />
      {session && lock.locked ? <LockScreen /> : null}
    </View>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [fonts] = useFonts({
    Fraunces_400Regular_Italic,
    Fraunces_500Medium,
    Fraunces_600SemiBold,
    InstrumentSans_400Regular,
    InstrumentSans_500Medium,
    InstrumentSans_600SemiBold,
    Amiri_400Regular,
    Amiri_700Bold,
    IBMPlexSansArabic_400Regular,
    IBMPlexSansArabic_500Medium,
    IBMPlexSansArabic_600SemiBold,
  });
  useEffect(() => {
    wireQueryManagers();
    watchAppState();
    void (async () => {
      await Promise.all([loadLocale(), loadThemePreference(), loadSession()]);
      await loadLock(!!getSession());
    })().finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (ready && fonts) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready, fonts]);
  if (!ready || !fonts) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PersistQueryClientProvider client={queryClient} persistOptions={{ persister, maxAge: 24 * 3_600_000, buster: CACHE_BUSTER }}>
          <ErrorBoundary>
            <Root />
          </ErrorBoundary>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
