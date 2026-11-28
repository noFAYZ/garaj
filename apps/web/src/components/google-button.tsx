'use client';

import { useEffect, useState } from 'react';
import { signIn } from '@/lib/auth-client';
import { Button } from '@/components/ui/primitives';

/** On once the API has a Google client (`GOOGLE_CLIENT_ID`), so no button leads nowhere. */
const ENABLED = process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === '1';

/**
 * Google's redirect, for signing in and signing up alike. The API takes the callback, sets the
 * session and sends the browser home; a failure comes back to this page as `?error=…`, which is
 * read once and handed to the page's own error line.
 */
export function GoogleButton({ onError }: { onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('error');
    if (!code) return;
    onError(
      code === 'account_not_linked'
        ? 'That email already has a Garaj password. Sign in with it — once the address is confirmed, Google works too.'
        : 'Google sign-in did not finish. Try again.',
    );
    window.history.replaceState(null, '', window.location.pathname);
  }, [onError]);

  if (!ENABLED) return null;

  async function start() {
    setBusy(true);
    const here = window.location.origin;
    try {
      const result = await signIn.social({
        provider: 'google',
        callbackURL: `${here}/`,
        errorCallbackURL: `${here}${window.location.pathname}`,
      });
      if (result.error) throw new Error(result.error.message);
      // Success leaves the page for Google, so `busy` stays on until it does.
    } catch {
      onError('Could not reach Google sign-in. Try again.');
      setBusy(false);
    }
  }

  return (
    <Button onClick={() => void start()} loading={busy} className="w-full">
      <svg aria-hidden viewBox="0 0 48 48" className="size-4">
        <path
          fill="#FFC107"
          d="M43.6 20.5H42V20H24v8h11.3A12 12 0 1 1 31.8 15l5.7-5.7A20 20 0 1 0 44 24c0-1.2-.1-2.4-.4-3.5Z"
        />
        <path
          fill="#FF3D00"
          d="m6.3 14.7 6.6 4.8A12 12 0 0 1 31.8 15l5.7-5.7A20 20 0 0 0 6.3 14.7Z"
        />
        <path
          fill="#4CAF50"
          d="M24 44a20 20 0 0 0 13.4-5.2l-6.2-5.2A12 12 0 0 1 12.7 28l-6.5 5A20 20 0 0 0 24 44Z"
        />
        <path
          fill="#1976D2"
          d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.4-.4-3.5Z"
        />
      </svg>
      Continue with Google
    </Button>
  );
}
