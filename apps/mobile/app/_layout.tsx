import '@/lib/crash';
import NetInfo from '@react-native-community/netinfo';
import {
  focusManager,
  MutationCache,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQueryClient,
  type Query,
} from '@tanstack/react-query';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  useRouter,
  type ErrorBoundaryProps,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { ApiError, planWall } from '@vehicle-os/api-client';
import { notificationsQuery } from '@vehicle-os/api-client/react';
import type { Notification } from '@vehicle-os/contracts';
import { api } from '@/lib/api';
import { noticeHref } from '@/lib/notice-route';
import { onAccountChange, useSession } from '@/lib/auth';
import { keepOffline } from '@/lib/keep-offline';
import { scheduleBackgroundSync } from '@/lib/background-sync';
import { forgetPapers } from '@/lib/papers-kept';
import { forgetAnswers, keepOnDisk, restore, saveNow } from '@/lib/query-store';
import { reportError } from '@/lib/crash';
import { registerForPush } from '@/lib/push';
import { appearanceReady } from '@/lib/appearance';
import { useAppFonts } from '@/lib/fonts';
import { flush, keptFiles, onPlanWall, onSynced } from '@/lib/offline';
import { showUpgrade } from '@/lib/upgrade';
import { sweepOrphans } from '@/lib/local-files';
import { spacing, typeScale, useTheme } from '@/lib/theme';
import { Button } from '@/lib/ui';
import { watchForUpdates } from '@/lib/updates';
import { dialog, DialogHost } from '@/lib/dialog';
import { Backdrop } from '@/components/backdrop';
import { Launch } from '@/components/launch';
import { StackHeader } from '@/components/settings-kit';

/*
 * The garage is always under whatever opened first. A link that cold-starts the app — the return
 * from a checkout, a shared vehicle — otherwise builds a stack of that one screen: no back button
 * on iOS, and Back on Android closes the app.
 */
export const unstable_settings = { anchor: '(tabs)' };

watchForUpdates();

/*
 * The native splash stays up until the launch screen (`components/launch`) has drawn its first
 * frame — the same frame — over it; the launch then plays while fonts, session and cache come in
 * behind it, and leaves for the garage once they have, never through a blank page, a "Starting"
 * spinner and a skeleton on the way.
 */
void SplashScreen.preventAutoHideAsync().catch(() => undefined);
try {
  // A cut, not a fade: what is under it is the same picture, and a fade would show both at once.
  SplashScreen.setOptions({ duration: 0, fade: false });
} catch {
  // Not every runtime has it; the splash simply cuts.
}
// However long the disk takes, the splash is never what is left on screen.
const SPLASH_PATIENCE_MS = 3_000;
/** A route drawn as a dialog card: see-through, faded in, its own header. */
const DIALOG = {
  headerShown: false,
  presentation: 'transparentModal',
  animation: 'fade',
  contentStyle: { backgroundColor: 'transparent' },
} as const;

/*
 * React Query, told what a phone knows. Out of the box it listens for a browser's window focus
 * and `online` events, neither of which exists here — so coming back to the app never refetched
 * anything stale, and a lost signal looked like a failing server. The app's foreground is the
 * focus; the radio is the connection.
 */
focusManager.setEventListener((handleFocus) => {
  const subscription = AppState.addEventListener('change', (state) =>
    handleFocus(state === 'active'),
  );
  return () => subscription.remove();
});
onlineManager.setEventListener((setOnline) =>
  /*
   * Connected to something that reaches the internet. A café's Wi-Fi before its login page is
   * "connected" and reaches nothing: counted as online, every read would wait out its timeout and
   * fail. `null` is "not known yet", which is not the same as offline.
   */
  NetInfo.addEventListener((state) =>
    setOnline(state.isConnected !== false && state.isInternetReachable !== false),
  ),
);

/**
 * Offline reads: offline-first.
 *
 * Everything the server has answered is kept on disk, one file per answer (`lib/query-store`),
 * and restored on launch, so the garage opens as it was last seen however long the phone has
 * been without signal — no day-long expiry, no screen left out. What the server has not yet seen
 * is drawn over it (`lib/overlay`), and `lib/keep-offline` reads ahead the screens not yet opened.
 */

/**
 * What is kept on disk: every answer, except what is not the person's garage — a search, a
 * file's short-lived link, the store's prices (only good with the store reachable) — or not an
 * answer at all.
 */
const NOT_KEPT = new Set(['search', 'sign-in-methods', 'passport', 'store']);
function persists(query: Query): boolean {
  const [root, , , , view] = query.queryKey;
  // A document's file is kept as a file (`lib/papers-kept`), not as a link that expires.
  if (view === 'view') return false;
  return !NOT_KEPT.has(root as string);
}

/*
 * A cache written by another version of the app is not read: the shape of a response can change
 * between releases, and a screen handed last version's shape crashes before it can refetch.
 */
const BUSTER = `${Constants.expoConfig?.version ?? '0'}+1`;

/*
 * How long a read counts as current before a focus or a remount asks again.
 *
 * A minute by default. The reports — totals, trends, the ledger, readings, income, value and
 * condition — are sums of the person's own records, and every write to a vehicle already
 * invalidates everything under it (`onSynced`, the forms), so asking again on each return to the
 * app only re-sends the same sums: with a vehicle open that was a dozen requests per foreground.
 * They keep for ten minutes; a garage member's edit made elsewhere shows within that, or at once
 * on a pull to refresh.
 */
const STALE_MS = 60_000;
const REPORT_STALE_MS = 10 * 60_000;
const REPORTS = new Set(['cost', 'income', 'mileage-report', 'condition', 'valuations']);
function staleTimeOf(query: Query): number {
  const [root, , section, part] = query.queryKey;
  const report =
    root === 'vehicles' &&
    (REPORTS.has(section as string) || (section === 'events' && part === 'readings'));
  return report ? REPORT_STALE_MS : STALE_MS;
}

function createQueryClient() {
  return new QueryClient({
    /*
     * A refusal that costs money opens the upgrade wall, from whichever screen raised it — one
     * branch here rather than one per form, so no gated action can forget to have one. Writes
     * that went through the offline queue arrive by `onPlanWall` instead, below.
     */
    mutationCache: new MutationCache({
      onError: (error) => {
        const wall = planWall(error);
        if (wall) showUpgrade(wall);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: staleTimeOf,
        /*
         * Never dropped: a read the person has not looked at since launch is still what the next
         * offline launch shows, and a query dropped from memory is dropped from disk at the next
         * write. Infinity, not a year — TanStack times this with `setTimeout`, whose 32-bit delay
         * overflows past ~24 days and would drop everything at once; Infinity sets no timer.
         * ponytail: every query seen stays in memory until sign-out; fine for one garage's
         * screens, an LRU on the query cache if memory ever shows it.
         */
        gcTime: Infinity,
        retry(failureCount, error) {
          // A 401 will not become a 200 on the second attempt, and retrying it delays the
          // sign-in screen the user actually needs.
          if (error instanceof ApiError && error.status < 500) return false;
          return failureCount < 2;
        },
      },
      /*
       * Every save goes through the offline queue, which is local work: a mutation paused for
       * "no network" would hold a fill-up typed in a car park until the signal came back.
       */
      mutations: { retry: false, networkMode: 'always' },
    },
  });
}

/**
 * The last word on a screen that threw while drawing: what happened, and the way back — rather
 * than the blank page a release build otherwise leaves. The error goes to crash reporting.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const theme = useTheme();
  useEffect(() => reportError(error, { boundary: 'root' }), [error]);
  // A launch that threw never let the native splash go: this page is not left under it.
  useEffect(() => void SplashScreen.hideAsync().catch(() => undefined), []);
  return (
    <View style={[styles.fault, { backgroundColor: theme.background }]}>
      <Text style={[typeScale.title, { color: theme.foreground, textAlign: 'center' }]}>
        Something went wrong
      </Text>
      <Text style={[typeScale.body, { color: theme.mutedForeground, textAlign: 'center' }]}>
        This screen ran into a problem. Your records are safe — nothing saved has been lost.
      </Text>
      <Button label="Try again" variant="primary" onPress={() => void retry()} />
    </View>
  );
}

export default function RootLayout() {
  const theme = useTheme();
  /*
   * The navigator in the app's colours. Without it the stack falls back to its light default, and
   * what a transition uncovers (behind a screen sliding back) flashes white in dark mode.
   */
  const navTheme = useMemo(() => {
    const base = theme.dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: theme.dark,
      colors: {
        ...base.colors,
        primary: theme.primary,
        background: theme.background,
        card: theme.background,
        text: theme.foreground,
        border: theme.border,
        notification: theme.destructive,
      },
    };
  }, [theme]);
  // The window under everything in the page colour too: app.json's is white, for light mode.
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(theme.background).catch(() => undefined);
  }, [theme.background]);
  const fontsLoaded = useAppFonts();
  const { loading, token, ended } = useSession();
  const signedIn = Boolean(token);
  // In state rather than at module scope so a fast refresh does not hand the app a client
  // whose cache belongs to the previous module instance.
  const [queryClient] = useState(createQueryClient);
  const [restored, setRestored] = useState(false);
  /*
   * Another account signing in on this phone starts from nothing: the cache (memory and disk) and
   * the papers kept for offline reading belong to the last one.
   */
  useEffect(() => {
    onAccountChange(() => {
      queryClient.clear();
      void forgetAnswers();
      void forgetPapers();
    });
  }, [queryClient]);
  /*
   * The kept answers back in the cache before the first screen, then every answer kept as it
   * lands — and written at once when the app leaves the foreground, where it may be killed.
   */
  useEffect(() => {
    let live = true;
    let stop: () => void = () => undefined;
    void restore(queryClient, BUSTER)
      .catch(() => undefined)
      .finally(() => {
        if (!live) return;
        stop = keepOnDisk(queryClient, persists, BUSTER);
        setRestored(true);
      });
    const away = AppState.addEventListener('change', (state) => {
      if (state !== 'active') void saveNow();
    });
    return () => {
      live = false;
      stop();
      away.remove();
    };
  }, [queryClient]);
  // Light or dark as chosen in Settings: read under the splash, so the first frame is already in it.
  const [schemed, setSchemed] = useState(false);
  useEffect(() => {
    void appearanceReady.then(() => setSchemed(true));
  }, []);

  const ready = fontsLoaded && !loading && restored && schemed;
  // The launch screen over everything until the app behind is ready and it has driven off.
  const [launching, setLaunching] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setRestored(true), SPLASH_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);

  /*
   * The launch screen needs no font, so it is mounted at once and takes over from the native
   * splash (in Expo Go, from Expo Go's own loading page) while the fonts are still on their way.
   * It is always the fragment's second child, so nothing that arrives in front of it remounts it.
   *
   * Nothing else renders until the font is in memory. RN has no `font-display: swap` — text
   * drawn before the file loads is drawn in the system font and then re-laid-out, which moves
   * the whole screen under the reader on every cold start. The launch screen covers the wait.
   */
  return (
    <>
      {fontsLoaded ? (
        <QueryClientProvider client={queryClient}>
          {/* The app's scheme, not the phone's: they differ once one is chosen in Settings. */}
          <StatusBar style={theme.dark ? 'light' : 'dark'} />
          {/*
           * No navigator until the keystore has been read. Mounted any sooner, its first frame is a
           * signed-out one — only sign-in exists — and the token arriving a moment later swaps the
           * whole stack under it: the garage mounts mid-change, and its tabs' history is reconciled
           * against a state that has already been replaced ('ROUTE_NAMES_CHANGED … was not handled').
           * The launch screen covers the wait.
           */}
          {loading ? null : (
            <ThemeProvider value={navTheme}>
              <AuthGate>
                <Stack
                  /*
                   * Every screen on the app's grained copper backdrop. Each keeps an opaque layer of its
                   * own (the page colour under the gradient), so a screen pushed over another never shows
                   * the one beneath through it.
                   *
                   * The header is drawn here, on that backdrop, rather than in the navigator's slot: the
                   * slot sits above this layer on the plain page colour, a white band over the gradient
                   * (user asked it gone). The app's header, not the platform's: back in a round key, the
                   * title large beside it, actions round at the side — Settings' own. Fixed above the
                   * screen, so content scrolls under an edge, not beneath a floating bar.
                   */
                  screenLayout={({ children, options }) =>
                    // A dialog route draws its own scrim and card over the screen under it.
                    options.presentation === 'transparentModal' ? (
                      children
                    ) : (
                      <View style={{ flex: 1, backgroundColor: theme.background }}>
                        <Backdrop />
                        {options.headerShown === false ? null : <StackHeader options={options} />}
                        {children}
                      </View>
                    )
                  }
                  screenOptions={{
                    // The navigator draws no header of its own: `screenLayout` above draws the app's.
                    header: () => null,
                    headerTransparent: false,
                    // A push slides with the platform's own curve; the content inside does the rest.
                    animation: 'ios_from_right',
                    contentStyle: { backgroundColor: theme.background },
                    /*
                     * A screen under another stops re-rendering until it is back on top: the garage
                     * behind a vehicle, the vehicle behind an entry. Its state is kept; a query that
                     * changed meanwhile draws once, as it returns.
                     */
                    freezeOnBlur: true,
                  }}
                >
                  {/*
                   * The session decides which screens exist at all. Signed out, the garage and everything
                   * under it are not in the stack — nothing mounts, nothing fetches, and a link into it
                   * lands on sign-in; signed in, sign-in is not there to go back to. A session that ends
                   * (signed out, or refused by the server) moves the person the moment it changes.
                   */}
                  {/*
                   * A session the server refused keeps the garage open (offline-first, lib/api):
                   * sign-in is then there to be opened over it, and leaves once the session is back.
                   */}
                  <Stack.Protected guard={!signedIn || ended === 'expired'}>
                    <Stack.Screen name="sign-in" options={{ headerShown: false }} />
                  </Stack.Protected>
                  <Stack.Protected guard={signedIn}>
                    <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                    {/*
                     * The first-run garage setup: over everything, full screen, and not swiped away — it
                     * closes from its own key, or by finishing.
                     */}
                    <Stack.Screen
                      name="onboarding"
                      options={{
                        headerShown: false,
                        presentation: 'fullScreenModal',
                        animation: 'fade_from_bottom',
                        gestureEnabled: false,
                      }}
                    />
                    <Stack.Screen name="vehicle/[id]" options={{ title: 'Vehicle' }} />
                    <Stack.Screen name="garage/[id]" options={{ title: 'Garage' }} />
                    <Stack.Screen name="vehicle/edit" options={{ title: 'Edit details' }} />
                    {/* Dialogs over the screen they came from (lib/dialog-screen). */}
                    <Stack.Screen name="add/vehicle" options={DIALOG} />
                    <Stack.Screen name="add/garage" options={DIALOG} />
                    <Stack.Screen name="add/part" options={DIALOG} />
                    <Stack.Screen name="add/document" options={{ title: 'Add a document' }} />
                    <Stack.Screen name="add/photo" options={{ title: 'Add a photo' }} />
                    <Stack.Screen name="event/[id]" options={{ title: 'Entry' }} />
                    <Stack.Screen name="document/[id]" options={{ title: 'Document' }} />
                    <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
                    {/* A trip recorded live: the map full screen, not swiped away mid-drive. */}
                    <Stack.Screen
                      name="trip"
                      options={{
                        headerShown: false,
                        presentation: 'fullScreenModal',
                        animation: 'fade',
                        gestureEnabled: false,
                      }}
                    />
                    {/* The branches of You: the root is a map, each control one level down. */}
                    <Stack.Screen name="settings/account" options={{ title: 'Account' }} />
                    <Stack.Screen name="settings/plan" options={{ title: 'Plan' }} />
                    <Stack.Screen name="settings/currency" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/timezone" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/fuel" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/device" options={{ title: 'This phone' }} />
                    <Stack.Screen name="settings/data" options={{ title: 'Data & garages' }} />
                    {/*
                     * A modal, so it rises over the screen that hit the wall and closing it returns there —
                     * the add form, the vehicle, the tab — rather than to wherever settings sat.
                     */}
                    <Stack.Screen
                      name="upgrade"
                      options={{
                        headerShown: false,
                        presentation: 'modal',
                        animation: 'slide_from_bottom',
                      }}
                    />
                    {/* Moving to a smaller plan: the diff, over the plan screen that asked for it. */}
                    <Stack.Screen
                      name="plan-change"
                      options={{
                        headerShown: false,
                        presentation: 'modal',
                        animation: 'slide_from_bottom',
                      }}
                    />
                  </Stack.Protected>
                  <Stack.Screen name="+not-found" options={{ title: 'Not found' }} />
                </Stack>
              </AuthGate>
            </ThemeProvider>
          )}
          {/* The app's own pop-up, over every screen. */}
          <DialogHost />
        </QueryClientProvider>
      ) : null}
      {launching ? <Launch ready={ready} onDone={() => setLaunching(false)} /> : null}
    </>
  );
}

/** Notification taps already acted on, so a remount does not open the same one twice. */
const opened = new Set<string>();

/**
 * What a signed-in session runs in the background: notification taps, push registration, and the
 * write queue draining. Which screens exist is the stack's own `Stack.Protected` guard, above.
 */
function AuthGate({ children }: { children: React.ReactNode }) {
  const { token, ended } = useSession();
  const router = useRouter();
  const queryClient = useQueryClient();

  /*
   * The server ended the session. Nothing on this phone goes anywhere and every entry still saves;
   * the person is told once, and signs in when it suits them (Settings keeps the way back).
   */
  useEffect(() => {
    if (ended !== 'expired') return;
    dialog(
      'Sign in to keep backing up',
      'Your session ended. Everything stays on this phone and new entries still save — they are sent once you sign in again.',
      [
        { text: 'Later', style: 'cancel' },
        { text: 'Sign in', onPress: () => router.push('/sign-in') },
      ],
      { icon: 'cloud-offline-outline' },
    );
  }, [ended, router]);

  /*
   * A reminder tapped on the lock screen opens what it is about — the vehicle, or the list when
   * it names none — whether the app was running or launched by the tap. Marked read on the way,
   * so the bell does not still count it.
   */
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!token || !response) return;
    const key = response.notification.request.identifier;
    if (opened.has(key)) return;
    opened.add(key);
    const data = (response.notification.request.content.data ?? {}) as {
      vehicleId?: unknown;
      notificationId?: unknown;
    };
    if (typeof data.notificationId === 'string') {
      void api.notifications
        .markRead(data.notificationId)
        .then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }))
        .catch(() => undefined);
    }
    /*
     * The same place the list opens it (lib/notice-route): the notice is read from the list the
     * bell keeps, so the push needs to carry only its id. A recall, or a notice not found, opens
     * the list.
     */
    const id = typeof data.notificationId === 'string' ? data.notificationId : null;
    const vehicleId = typeof data.vehicleId === 'string' ? data.vehicleId : null;
    void queryClient
      .fetchQuery(notificationsQuery(api, { limit: 50 }))
      .catch((): Notification[] => [])
      .then((list) => {
        const notice = list.find((item) => item.id === id);
        const href = notice
          ? notice.notificationType === 'RECALL'
            ? ({ pathname: '/notifications', params: { open: notice.id } } as const)
            : noticeHref(notice)
          : vehicleId
            ? ({ pathname: '/vehicle/[id]', params: { id: vehicleId } } as const)
            : null;
        router.push(href ?? '/notifications');
      });
  }, [response, token, router, queryClient]);

  /*
   * Anything queued while offline goes out on launch and every time the app comes back to
   * the foreground, and the moment the radio reports a usable connection again — which is the
   * one that matters in a basement, where the app never left the foreground and the timer would
   * otherwise be the only thing trying.
   */
  useEffect(() => {
    if (!token) return;

    void flush();
    // And with the app closed: the system wakes it for the queue when there is signal.
    void scheduleBackgroundSync();
    /*
     * Every screen of every vehicle read ahead for offline use — after the first screen has had
     * the network to itself.
     */
    const ahead = setTimeout(() => void keepOffline(queryClient), 5_000);
    // Only where permission is already given: the question itself is asked when a reminder is
    // made, the moment it means something (`lib/push`).
    void registerForPush().catch(() => undefined);
    // Bytes from a crash between copying a file and queueing the entry that names it.
    void keptFiles().then((paths) => sweepOrphans(paths).catch(() => 0));

    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void flush();
      void keepOffline(queryClient);
    });

    /*
     * The edge that matters: `isInternetReachable` going true is the phone leaving the tunnel,
     * and the queue goes out in the same second rather than up to fifteen later. Only on the
     * rising edge — a listener that fires on every state object would flush on each change of
     * signal strength.
     */
    let reachable = false;
    const stopWatching = NetInfo.addEventListener((state) => {
      const now = state.isConnected === true && state.isInternetReachable !== false;
      if (now && !reachable) {
        void flush();
        void keepOffline(queryClient);
      }
      reachable = now;
    });
    /*
     * And on a timer, cheaply, while the app is in front: a flush with nothing queued is a
     * storage read, not a request. So an entry saved in a basement still goes out even if the
     * radio never reports the change.
     */
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void flush();
    }, 15_000);
    /*
     * Once anything reaches the server, what it changed is refetched — the lists, the dashboard,
     * the task lists, and everything under the vehicles the writes were about (the feed, the
     * odometer, the reports). Not every vehicle's: a fill-up on one is no reason to refetch the
     * open screens of another.
     */
    const stopListening = onSynced((vehicles) => {
      void queryClient.invalidateQueries({
        queryKey: ['vehicles'],
        predicate: vehicles
          ? ({ queryKey: [, id] }) => typeof id !== 'string' || vehicles.has(id)
          : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      // What was just invalidated is read again in the background, so it is kept as sent.
      void keepOffline(queryClient, { force: true });
    });
    // A notification arriving while the app is open: the bell and the list count it now, not on
    // the next return to the app.
    const received = Notifications.addNotificationReceivedListener(() => {
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    });
    // A write queued offline and refused by the plan on reconnect: the form is long gone, so
    // the wall is raised from here, and the plan is refetched so the counts match the refusal.
    const stopWalls = onPlanWall((wall) => {
      showUpgrade(wall);
      void queryClient.invalidateQueries({ queryKey: ['me', 'plan'] });
    });
    return () => {
      clearTimeout(ahead);
      subscription.remove();
      stopWatching();
      clearInterval(timer);
      stopListening();
      received.remove();
      stopWalls();
    };
  }, [token, queryClient]);

  return <>{children}</>;
}

const styles = StyleSheet.create({
  fault: {
    flex: 1,
    justifyContent: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
  },
});
