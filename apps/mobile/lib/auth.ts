/**
 * Mobile authentication.
 *
 * The API is Better Auth with the `bearer` plugin, so signing in is an ordinary POST whose
 * response carries a `set-auth-token` header. There is no Better Auth *client* here on
 * purpose: the two calls this app makes are a sign-in and a sign-out, and pulling a second
 * HTTP stack and its own storage adapter into the bundle to make them is a poor trade.
 *
 * The session itself — the token, and who else is listening for it — lives in `./api`.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { TurboModuleRegistry } from 'react-native';
import { api, API_URL, sessionToken, setSessionToken } from './api';
import { clearQueue } from './offline';
import { unregisterForPush } from './push';
import { forgetStoreAccount } from './store';

export { useSession, type Session } from './api';

/** Whose writes the offline queue holds: the last account signed in on this phone. */
const ACCOUNT_KEY = 'vehicleos.account';

/*
 * What forgets the cached garage (the query cache, on disk too). Set by the root layout, which owns
 * the cache; run before a different account's session lands, so the gate never opens one person's
 * garage onto another's records.
 */
let forgetCache: () => void = () => undefined;
export function onAccountChange(listener: () => void): void {
  forgetCache = listener;
}

export interface Credentials {
  readonly email: string;
  readonly password: string;
}

/** Auth calls get the same patience as the API client, so a dead network is an answer too. */
async function call(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  method: 'GET' | 'POST' = 'POST',
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    return await fetch(`${API_URL}/api/auth${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      /*
       * React Native has one process-wide cookie jar and attaches it to every request. This
       * app is bearer-only — the token lives in the keystore — so those cookies are not just
       * unused, they are actively harmful: Better Auth runs its CSRF origin check whenever a
       * request carries a cookie, and a native `fetch` sends no `Origin`, so sign-in comes
       * back 403 "Missing or null Origin". Omitting them skips the check the honest way.
       */
      credentials: 'omit',
      body: body === undefined ? undefined : JSON.stringify(body),
      // Typed for RN's `fetch`; Expo's globals also declare Node's AbortSignal (see api-client).
      signal: controller.signal as RequestInit['signal'],
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('The server took too long to answer. Check your connection.');
    }
    throw new Error('Could not reach Garajj. Check your connection and try again.', {
      cause: error,
    });
  } finally {
    clearTimeout(timer);
  }
}

function errorFrom(payload: unknown, fallback: string): string {
  const message = (payload as { message?: string })?.message;
  return typeof message === 'string' && message ? message : fallback;
}

/**
 * Keeps the session a response handed over. The token comes back in a header, not the body,
 * and goes straight into the keystore.
 *
 * A different account than the last one on this phone starts with an empty queue. Writes left
 * by a session that expired wait for their owner to sign back in; sent under someone else's
 * session they would be refused and lost, or worse, recorded as that person's.
 */
async function adopt(response: Response, fallback: string): Promise<void> {
  const payload = (await response.json().catch(() => null)) as {
    user?: { id?: string };
  } | null;
  if (!response.ok) throw new Error(errorFrom(payload, fallback));

  const token = response.headers.get('set-auth-token');
  if (!token) throw new Error('The server did not return a session token.');

  const account = payload?.user?.id ?? null;
  const previous = await AsyncStorage.getItem(ACCOUNT_KEY).catch(() => null);
  if (account && previous && previous !== account) await clearQueue();
  /*
   * The same account signing back in after its session expired keeps its garage: the cache is
   * what it has been reading offline, and a failed attempt must not have wiped it either.
   */
  if (!account || previous !== account) forgetCache();
  if (account) await AsyncStorage.setItem(ACCOUNT_KEY, account).catch(() => undefined);

  await setSessionToken(token);
}

export async function signIn({ email, password }: Credentials): Promise<void> {
  await adopt(
    await call('/sign-in/email', { email, password }),
    'That email and password did not match.',
  );
}

export async function signUp(input: Credentials & { name: string }): Promise<void> {
  await adopt(await call('/sign-up/email', input), 'Could not create that account.');
}

/**
 * The Web OAuth client's id (public): Google signs the phone's ID token for it, and the API checks
 * it against its own `GOOGLE_CLIENT_ID`.
 */
const googleClient: unknown = Constants.expoConfig?.extra?.googleWebClientId;
const GOOGLE_WEB_CLIENT_ID = typeof googleClient === 'string' ? googleClient : '';

/**
 * Whether the Google button shows: a client id in `app.json`, and a binary that has the native
 * module. Expo Go and an OTA update on an older build have none — and loading the library there is
 * a fatal error (Metro reports a module that throws while loading before any `catch` sees it), so
 * it is asked for by name first.
 */
export const GOOGLE_SIGN_IN = Boolean(
  GOOGLE_WEB_CLIENT_ID && TurboModuleRegistry.get('RNGoogleSignin'),
);

/**
 * Google's own account sheet: the chosen account's ID token, or `null` when the sheet is dismissed.
 * Only reachable when `GOOGLE_SIGN_IN`.
 */
async function googleIdToken(): Promise<string | null> {
  // Loaded on first press, not at launch: nobody signed in needs it.
  const { GoogleSignin, isErrorWithCode, statusCodes } =
    await import('@react-native-google-signin/google-signin');

  GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID });
  let result: Awaited<ReturnType<typeof GoogleSignin.signIn>>;
  try {
    await GoogleSignin.hasPlayServices();
    result = await GoogleSignin.signIn();
  } catch (error) {
    // The library's own messages are codes and a troubleshooting URL, not something to show.
    const code = isErrorWithCode(error) ? error.code : null;
    // The first press's sheet is still up.
    if (code === statusCodes.IN_PROGRESS) return null;
    let message = 'Google sign-in failed. Try again, or use your email and password.';
    if (code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE)
      message = 'This phone has no Google Play services. Use your email and password instead.';
    // DEVELOPER_ERROR: no Android OAuth client for the key this build is signed with (pending.md).
    if (code === '10')
      message = 'Google sign-in is not set up for this build yet. Use your email and password.';
    throw new Error(message, { cause: error });
  }
  if (result.type !== 'success') return null;
  // Forgotten straight away, so the next press offers every account again instead of this one.
  void GoogleSignin.signOut().catch(() => undefined);
  if (!result.data.idToken) throw new Error('Google did not hand over the account. Try again.');
  return result.data.idToken;
}

/**
 * Google's sheet, then its ID token to the API — signing in and signing up are the same call.
 * Resolves `false` when the sheet is dismissed.
 */
export async function signInWithGoogle(): Promise<boolean> {
  const token = await googleIdToken();
  if (!token) return false;

  const response = await call('/sign-in/social', { provider: 'google', idToken: { token } });
  if (response.status === 401) {
    const payload = (await response
      .clone()
      .json()
      .catch(() => null)) as { message?: string } | null;
    if (payload?.message === 'account not linked')
      throw new Error(
        'That email already has a Garajj password. Sign in with it, then link Google in Settings → Account.',
      );
  }
  await adopt(response, 'Could not sign in with Google.');
  return true;
}

/** An auth call as the signed-in account: a read without a body, a change with one. */
const asMe = (path: string, body?: unknown) =>
  call(
    path,
    body,
    { authorization: `Bearer ${sessionToken() ?? ''}` },
    body === undefined ? 'GET' : 'POST',
  );

/** What Better Auth answers a refused link or unlink with, said for this app. */
const ACCOUNT_ERRORS: Record<string, string> = {
  LINKING_DIFFERENT_EMAILS_NOT_ALLOWED:
    'That Google account uses a different email. Choose the one with your Garajj email.',
  SOCIAL_ACCOUNT_ALREADY_LINKED: 'That Google account already signs in to another Garajj account.',
  LINKING_NOT_ALLOWED: 'Google has not confirmed that address, so it cannot be linked.',
  FAILED_TO_UNLINK_LAST_ACCOUNT: 'Google is your only way in. Set a password first.',
  // Unlinking asks for a session under a day old, so a phone left unlocked cannot do it.
  SESSION_NOT_FRESH:
    'For your safety, Google can only be unlinked within a day of signing in. Sign out, sign back in, then try again.',
};

async function expectOk(response: Response, fallback: string): Promise<void> {
  if (response.ok) return;
  const payload = (await response.json().catch(() => null)) as {
    code?: string;
    message?: string;
  } | null;
  throw new Error(ACCOUNT_ERRORS[payload?.code ?? ''] ?? errorFrom(payload, fallback));
}

export interface SignInMethods {
  /** The linked Google account's id (Better Auth's, for unlinking), or `null`. */
  readonly google: string | null;
  readonly password: boolean;
}

/** The ways into this account. */
export async function signInMethods(): Promise<SignInMethods> {
  const response = await asMe('/list-accounts');
  await expectOk(response, 'Could not load how you sign in.');
  const accounts = (await response.json()) as { id: string; providerId: string }[];
  return {
    google: accounts.find((account) => account.providerId === 'google')?.id ?? null,
    password: accounts.some((account) => account.providerId === 'credential'),
  };
}

/**
 * Google's sheet again, its account added as a way into this one. Only the Google account with
 * this account's email links (Better Auth's default). Resolves `false` when the sheet is dismissed.
 */
export async function linkGoogle(): Promise<boolean> {
  const token = await googleIdToken();
  if (!token) return false;
  await expectOk(
    await asMe('/link-social', { provider: 'google', idToken: { token } }),
    'Could not link Google.',
  );
  return true;
}

export async function unlinkGoogle(accountId: string): Promise<void> {
  await expectOk(await asMe('/unlink-account', { accountId }), 'Could not unlink Google.');
}

/**
 * Asks for a reset link. The email opens the web app's reset page — the phone has no page to set a
 * password on — and the answer is the same whether or not the address has an account, so this can
 * never tell anyone who uses Garajj.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const response = await call('/request-password-reset', { email });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    throw new Error(errorFrom(payload, 'Could not send the link. Try again.'));
  }
}

/** Sends the confirmation link again, to the signed-in account's own address. */
export async function sendConfirmationEmail(email: string): Promise<void> {
  const token = sessionToken();
  const response = await call(
    '/send-verification-email',
    { email },
    token ? { authorization: `Bearer ${token}` } : {},
  );
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    throw new Error(errorFrom(payload, 'Could not send the link. Try again.'));
  }
}

/**
 * Ends the session on this phone, whatever the network says.
 *
 * The server is told when it can be — this phone's push token first, while the session still
 * authenticates the request that removes it — but neither call can stop the local token going.
 * A session left alive server-side expires on its own; a credential left on a phone because the
 * network was down is the worse of the two outcomes.
 */
export async function signOut(): Promise<void> {
  const token = sessionToken();
  await unregisterForPush().catch(() => undefined);
  if (token) {
    await call('/sign-out', undefined, { authorization: `Bearer ${token}` }).catch(() => undefined);
  }
  await setSessionToken(null);
  await AsyncStorage.removeItem(ACCOUNT_KEY).catch(() => undefined);
  // The store too: the next account on this phone must not inherit this one's purchases.
  await forgetStoreAccount();
}

/**
 * Deletes the account on the server — its live subscription cancelled, the garages it owns and
 * everything in them — then forgets it here. The server's answer comes first: nothing local is
 * dropped for an account that still exists.
 */
export async function deleteAccount(): Promise<void> {
  await api.users.deleteMe();
  await setSessionToken(null);
  await AsyncStorage.removeItem(ACCOUNT_KEY).catch(() => undefined);
  await forgetStoreAccount();
}
