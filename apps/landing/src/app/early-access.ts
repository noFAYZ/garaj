'use server';

import { revalidatePath } from 'next/cache';
import { CONTACT_EMAIL, EARLY_SPOTS, EARLY_SPOTS_ISSUED } from '../site';

export type EarlyAccessState = 'idle' | 'done' | 'invalid' | 'failed';

/** The sign-ups: a Redis set of emails, so a second try from the same address isn't counted twice. */
const KEY = 'early-access';

/*
 * The API's Upstash Redis, over its REST endpoint (same host, the password as the token), so the
 * landing needs REDIS_URL and no client library. Null when it is not set or does not answer.
 */
async function redis(...command: string[]): Promise<number | null> {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  const { hostname, password } = new URL(url);
  const response = await fetch(`https://${hostname}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${decodeURIComponent(password)}` },
    body: JSON.stringify(command),
  }).catch(() => null);
  if (!response?.ok) return null;
  const { result } = (await response.json()) as { result: unknown };
  return typeof result === 'number' ? result : null;
}

/** How many of the free Premium spots are taken, for the hero's counter; null when unknown. */
export async function claimedSpots(): Promise<number | null> {
  const count = await redis('SCARD', KEY);
  return count === null ? null : Math.min(EARLY_SPOTS_ISSUED + count, EARLY_SPOTS);
}

/*
 * Each new sign-up is added to the set and emailed to the support inbox with its place in line,
 * through Resend, the API's own sender (RESEND_API_KEY + EMAIL_FROM, set on the landing's host
 * too). The first EARLY_SPOTS places are the free Premium accounts; handing them out is by hand.
 * ponytail: SADD then SCARD is two calls, so two sign-ups in the same instant can share a number;
 * a Lua script or a pipeline if that ever matters.
 */
export async function joinEarlyAccess(
  _: EarlyAccessState,
  form: FormData,
): Promise<EarlyAccessState> {
  // A field people never see; a bot that fills it is told it worked and nothing is sent.
  if (form.get('company')) return 'done';
  const email = String(form.get('email') ?? '')
    .trim()
    .toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'invalid';

  // Already on the list: nothing to send. Unknown (no Redis): send anyway rather than lose it.
  if ((await redis('SADD', KEY, email)) === 0) return 'done';
  const count = await redis('SCARD', KEY);
  const place = count === null ? null : EARLY_SPOTS_ISSUED + count;

  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) return 'failed';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from,
      to: CONTACT_EMAIL,
      reply_to: email,
      subject: `Early access${place ? ` #${place}` : ''}: ${email}`,
      text:
        `${email} asked for early access from the landing page.` +
        (place && place <= EARLY_SPOTS ? ` Place ${place} of ${EARLY_SPOTS}: free Premium.` : ''),
    }),
  }).catch(() => null);
  revalidatePath('/');
  return response?.ok ? 'done' : 'failed';
}
