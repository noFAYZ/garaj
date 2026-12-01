'use client';

import { useActionState } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { buttonClass } from '@/components/ui/button-class';
import { joinEarlyAccess } from '../app/early-access';

const MESSAGES = {
  idle: '',
  done: '',
  invalid: 'That doesn’t look like an email address.',
  failed: 'That didn’t go through. Try again in a moment.',
};

/** The hero's ask: an email for early access, sent with the page's server action. */
export function EarlyAccessForm() {
  const [state, action, pending] = useActionState(joinEarlyAccess, 'idle');

  if (state === 'done') {
    return (
      <p
        role="status"
        className="app-card inline-flex min-h-14 items-center gap-2.5 rounded-2xl px-5 py-3 font-semibold"
      >
        <Check className="size-5 text-success" aria-hidden="true" />
        You’re on the list. We’ll email you when it’s ready.
      </p>
    );
  }

  return (
    <form action={action} className="w-full max-w-md">
      <div className="app-card relative flex items-center gap-1.5 rounded-2xl p-1.5 focus-within:ring-2 focus-within:ring-primary/40">
        <label htmlFor="early-email" className="sr-only">
          Email
        </label>
        <input
          id="early-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          aria-invalid={state === 'invalid' || undefined}
          aria-describedby="early-note"
          className="h-11 min-w-0 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-muted-foreground"
        />
        <input
          name="company"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="hidden"
        />
        <button type="submit" disabled={pending} className={buttonClass('primary', 'md', 'h-11')}>
          Get early access
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
      </div>
      <p id="early-note" aria-live="polite" className="mt-2.5 text-sm text-muted-foreground">
        {MESSAGES[state] || 'One email when it opens. No spam.'}
      </p>
    </form>
  );
}
