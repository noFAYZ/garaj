import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextInputInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import logoTextLight from '@/assets/logo-text-light.png';
import logoText from '@/assets/logo-text.png';
import { useScheme } from '@/lib/appearance';
import {
  GOOGLE_SIGN_IN,
  requestPasswordReset,
  signIn,
  signInWithGoogle,
  signUp,
  useSession,
} from '@/lib/auth';
import { PressableScale, Rise } from '@/lib/motion';
import { radius, spacing, typeScale, useTheme } from '@/lib/theme';
import { Button } from '@/lib/ui';
import { dialog, FAILED } from '@/lib/dialog';
import { Welcome } from '@/components/welcome';
import { Icon } from '@/lib/instrument';

/**
 * The way in, on the plain page: the wordmark and a short title, centred; Google first where it is
 * offered; then the fields, the copper key, and the switch between signing in and signing up.
 */
export default function SignInScreen() {
  const theme = useTheme();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // Sent here by the server ending the session, rather than by signing out: say so.
  const { ended, token } = useSession();
  /*
   * Signing back in over a garage that stayed open: the server refused the session, the records
   * did not go anywhere. The screen was opened from the app, so it can be closed back to it.
   */
  const resuming = ended === 'expired' && Boolean(token);
  // Signed out, the welcome comes first every time; its one key opens the form on Create
  // account. An expired session skips it, so the form can say why they are back.
  const [welcomed, setWelcomed] = useState(ended === 'expired');

  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  // The password in plain text, while the eye is open.
  const [shown, setShown] = useState(false);
  // Which way in is running: the form, or Google's sheet.
  const [busy, setBusy] = useState<'form' | 'google' | null>(null);
  // Return on each field moves to the next, as a native form does; the last one submits.
  const emailField = useRef<TextInputInstance>(null);
  const passwordField = useRef<TextInputInstance>(null);

  const signingUp = mode === 'sign-up';
  const shortPassword = signingUp && password.length > 0 && password.length < 12;

  const run = async (way: 'form' | 'google', action: () => Promise<unknown>) => {
    // The keyboard's Go and the button are two ways to press once.
    if (busy) return;
    setBusy(way);
    setError(null);
    try {
      /*
       * A different account's cache is cleared on the way in (`onAccountChange` in lib/auth),
       * before the session lands; the same account signing back in keeps the garage it has.
       */
      await action();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const submit = () =>
    run('form', () =>
      signingUp
        ? signUp({ name: name.trim(), email: email.trim(), password })
        : signIn({ email: email.trim(), password }),
    );

  if (!welcomed) {
    return (
      <Welcome
        onFinish={() => {
          setMode('sign-up');
          setError(null);
          setWelcomed(true);
        }}
      />
    );
  }

  return (
    <KeyboardAvoidingView
      // Otherwise the keyboard covers the password field on a small phone.
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: 'transparent' }}
    >
      <ScrollView
        contentContainerStyle={[
          styles.page,
          { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Image
          source={scheme === 'light' ? logoText : logoTextLight}
          style={styles.logo}
          contentFit="contain"
          accessibilityLabel="Garajj"
        />

        <View style={styles.middle}>
          <Rise style={{ gap: spacing.xs }}>
            <Text
              accessibilityRole="header"
              style={[
                typeScale.display,
                styles.headline,
                styles.centred,
                { color: theme.foreground },
              ]}
            >
              {signingUp ? 'Create your account' : 'Welcome back'}
            </Text>
            <Text style={[typeScale.body, styles.centred, { color: theme.mutedForeground }]}>
              {signingUp ? 'Every service and fill-up, kept.' : 'Sign in to your garage.'}
            </Text>
          </Rise>

          {/* Google first where it is offered: one tap, no password to remember. */}
          {GOOGLE_SIGN_IN ? (
            <Rise index={1} style={{ gap: spacing.lg }}>
              <GoogleButton
                onPress={() => void run('google', signInWithGoogle)}
                loading={busy === 'google'}
                disabled={busy === 'form'}
              />
              <View style={styles.or} importantForAccessibility="no-hide-descendants">
                <View style={[styles.orRule, { backgroundColor: theme.border }]} />
                <Text style={[typeScale.caption, { color: theme.mutedForeground }]}>or</Text>
                <View style={[styles.orRule, { backgroundColor: theme.border }]} />
              </View>
            </Rise>
          ) : null}

          <Rise index={2} style={{ gap: spacing.sm }}>
            {signingUp ? (
              <Input
                label="Name"
                value={name}
                onChangeText={setName}
                autoCapitalize="words"
                autoComplete="name"
                textContentType="name"
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => emailField.current?.focus()}
                placeholder="Alex Morgan"
              />
            ) : null}
            <Input
              label="Email"
              inputRef={emailField}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              // `autoComplete` is what Android's autofill (and Google Password Manager) reads;
              // `textContentType` is iOS's keychain.
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => passwordField.current?.focus()}
              placeholder="you@example.com"
            />
            <Input
              label="Password"
              inputRef={passwordField}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!shown}
              // A new one on sign-up, so the password manager offers to generate and save it.
              autoComplete={signingUp ? 'new-password' : 'current-password'}
              textContentType={signingUp ? 'newPassword' : 'password'}
              placeholder={signingUp ? 'At least 12 characters' : 'Your password'}
              // Said only while it is short: the placeholder already says the rule.
              note={shortPassword ? `${12 - password.length} more` : undefined}
              onSubmitEditing={() => void submit()}
              returnKeyType="go"
              trailing={
                <PressableScale
                  onPress={() => setShown((now) => !now)}
                  accessibilityRole="button"
                  accessibilityLabel={shown ? 'Hide password' : 'Show password'}
                  hitSlop={12}
                  scaleTo={0.9}
                >
                  <Icon
                    name={shown ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={theme.mutedForeground}
                  />
                </PressableScale>
              }
            />
            {signingUp ? null : (
              // The link opens the web app's reset page; the new password then works here too.
              <PressableScale
                onPress={() => forgot(email.trim())}
                accessibilityRole="button"
                hitSlop={10}
                style={styles.forgot}
              >
                <Text style={[typeScale.caption, styles.link, { color: theme.mutedForeground }]}>
                  Forgot password?
                </Text>
              </PressableScale>
            )}
          </Rise>

          {error || ended === 'expired' ? (
            <View
              style={[
                styles.notice,
                { backgroundColor: error ? theme.destructiveSoft : theme.card },
              ]}
            >
              <Text
                accessibilityRole="alert"
                style={[typeScale.caption, { color: error ? theme.destructive : theme.foreground }]}
              >
                {error ??
                  'Your session ended. Sign in again to keep backing up — everything on this phone stays.'}
              </Text>
            </View>
          ) : null}

          <Rise index={3}>
            <Button
              label={signingUp ? 'Create account' : 'Sign in'}
              variant="primary"
              size="lg"
              pill
              onPress={() => void submit()}
              loading={busy === 'form'}
              disabled={!email.trim() || !password || shortPassword || (signingUp && !name.trim())}
            />
          </Rise>
        </View>

        {resuming ? (
          <View style={styles.switch}>
            <PressableScale
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
              accessibilityRole="button"
              hitSlop={12}
            >
              <Text style={[typeScale.label, { color: theme.mutedForeground }]}>Not now</Text>
            </PressableScale>
          </View>
        ) : (
          <View style={styles.switch}>
            <Text style={[typeScale.label, styles.switchLead, { color: theme.mutedForeground }]}>
              {signingUp ? 'Have an account?' : 'New to Garajj?'}
            </Text>
            <PressableScale
              onPress={() => {
                setMode(signingUp ? 'sign-in' : 'sign-up');
                setError(null);
              }}
              accessibilityRole="button"
              hitSlop={12}
            >
              <Text style={[typeScale.label, { color: theme.primary }]}>
                {signingUp ? 'Sign in' : 'Create account'}
              </Text>
            </PressableScale>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * A reset link, for the address typed in. Always the same answer, whether or not it has an
 * account — a different one would tell anyone holding the phone who uses Garajj.
 */
function forgot(email: string) {
  if (!email.includes('@')) {
    dialog('Reset your password', 'Type the email you sign in with first, then tap here.', [], {
      icon: 'key-outline',
    });
    return;
  }
  dialog(
    'Reset your password',
    `Send a link to ${email}?`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send link',
        onPress: () =>
          void requestPasswordReset(email)
            .then(() =>
              dialog(
                'Check your email',
                `If ${email} has a Garajj account, a link to choose a new password is on its way. It works for an hour.`,
                [],
                { icon: 'mail-outline' },
              ),
            )
            .catch((error: unknown) =>
              dialog('Could not send the link', (error as Error).message, undefined, FAILED),
            ),
      },
    ],
    { icon: 'key-outline' },
  );
}

/**
 * Google's way in, the button people already know: its four-colour mark on a plain card face
 * edged by a hairline (white by day, the dark card at night) — not the app's copper key, which
 * stays the form's own.
 */
function GoogleButton({
  onPress,
  loading,
  disabled,
}: {
  onPress: () => void;
  loading: boolean;
  disabled: boolean;
}) {
  const theme = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled || loading}
      scaleTo={0.97}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ disabled, busy: loading }}
      style={[
        styles.google,
        { backgroundColor: theme.cardRaised, borderColor: theme.border },
        disabled ? { opacity: 0.5 } : null,
      ]}
    >
      {loading ? <ActivityIndicator color={theme.foreground} /> : <GoogleMark />}
      <Text style={[typeScale.label, { color: theme.foreground, fontWeight: '600' }]}>
        Continue with Google
      </Text>
    </PressableScale>
  );
}

/** Google's "G", in its own colours (its sign-in branding asks for the mark unchanged). */
function GoogleMark() {
  return (
    <Svg width={20} height={20} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}

/**
 * A field of its own, as Add vehicle draws them: a white card with a hairline, a small label over
 * what is typed, copper while it is typed in. A press anywhere on the card is a press on its field;
 * `note` sits at the label's far end, `trailing` beside the words.
 */
function Input({
  label,
  note,
  inputRef,
  trailing,
  ...props
}: TextInputProps & {
  label: string;
  note?: string;
  inputRef?: RefObject<TextInputInstance | null>;
  trailing?: ReactNode;
}) {
  const theme = useTheme();
  const own = useRef<TextInputInstance>(null);
  const field = inputRef ?? own;
  const [focused, setFocused] = useState(false);
  return (
    <Pressable
      onPress={() => field.current?.focus()}
      accessible={false}
      style={[
        styles.field,
        {
          backgroundColor: theme.cardRaised,
          borderColor: focused ? theme.primary : theme.hairline,
        },
      ]}
    >
      <View style={styles.fieldBody}>
        <View style={styles.fieldTop}>
          <Text
            style={[styles.fieldLabel, { color: focused ? theme.primary : theme.mutedForeground }]}
          >
            {label}
          </Text>
          {note ? (
            <Text style={[styles.fieldLabel, { color: theme.mutedForeground }]}>{note}</Text>
          ) : null}
        </View>
        <TextInput
          ref={field}
          placeholderTextColor={theme.placeholder}
          cursorColor={theme.primary}
          selectionColor={theme.primarySoft}
          selectionHandleColor={theme.primary}
          accessibilityLabel={label}
          accessibilityHint={note}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[typeScale.body, styles.fieldInput, { color: theme.foreground }]}
          {...props}
        />
      </View>
      {trailing}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: spacing.xl, gap: spacing.xl },
  logo: { width: 112, height: 30, alignSelf: 'center' },
  centred: { textAlign: 'center' },
  // The form, centred in the height the logo and the switch leave.
  middle: { flex: 1, justifyContent: 'center', gap: spacing.xl },
  headline: { fontSize: 30, lineHeight: 36, letterSpacing: -1 },
  or: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  orRule: { flex: 1, height: StyleSheet.hairlineWidth },
  google: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm + 2,
    minHeight: 52,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: 14,
    paddingRight: 14,
    paddingTop: 9,
    paddingBottom: 7,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  fieldBody: { flex: 1, minWidth: 0, gap: 1 },
  fieldTop: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  // Small and barely tracked: the field reads as its value, not its caption.
  fieldLabel: { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.3 },
  fieldInput: { minHeight: 28, paddingVertical: 2, paddingHorizontal: 0, margin: 0 },
  forgot: { alignSelf: 'flex-end', paddingTop: 2 },
  link: { fontWeight: '600' },
  notice: { borderRadius: radius.lg, padding: spacing.md + 2 },
  switch: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 },
  switchLead: { fontWeight: '500' },
});
