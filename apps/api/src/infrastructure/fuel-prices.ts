/**
 * Pump prices by country, for Home's hero (user asked, 2026-11-29: "current fuel prices").
 *
 * From OpenVan.camp's public feed: 175 countries, each a weighted average of official and
 * retailer sources, in the country's own currency, refreshed weekly. Free and keyless under
 * CC BY 4.0 — the attribution below must be shown next to the figures, so it is part of the
 * response, not left to each client to remember.
 *
 * The whole feed is ~190 KB; a phone gets back one country's few figures. One fetch per
 * instance per six hours (the provider's own cache) serves every user.
 *
 * ponytail: one in-process cache, as `fx.ts` keeps its rates. A shared one if instances multiply.
 */

import type { PumpPrice } from '@vehicle-os/contracts';

const FEED = 'https://openvan.camp/api/fuel/prices';
const TTL_MS = 6 * 60 * 60 * 1000;

export const FUEL_ATTRIBUTION = {
  // The provider's own wording for the visible credit; the licence is named on Settings' page.
  label: 'Data: OpenVan.camp',
  url: 'https://openvan.camp/',
} as const;

/*
 * The grades kept, in the order a hero lists them. The feed's `premium` is left out: it repeats
 * whichever of `gasoline_premium` and `gasoline_super` the country has, under a second name.
 */
const GRADES = [
  'gasoline_regular',
  'gasoline',
  'gasoline_premium',
  'gasoline_super',
  'diesel_regular',
  'diesel',
  'diesel_premium',
  'lpg',
  'cng',
  'e85',
  'kerosene',
] as const;

export interface CountryFuel {
  readonly code: string;
  readonly name: string;
  readonly fetchedAt: string;
  readonly prices: readonly PumpPrice[];
}

interface FeedCountry {
  country_code?: string;
  country_name?: string;
  currency?: string;
  unit?: string;
  units?: Record<string, string> | null;
  currencies?: Record<string, string> | null;
  prices?: Record<string, number | null> | null;
  price_changes?: Record<string, number | null> | null;
  fetched_at?: string;
  is_excluded?: boolean;
}

/**
 * The feed as one entry a country, keyed by its upper-case ISO code. A grade's own unit and
 * currency win over the country's (Colombia quotes some grades per gallon). Countries the feed
 * marks excluded, or with no usable price, are dropped.
 */
export function parseFuelFeed(body: unknown): Map<string, CountryFuel> {
  const data = (body as { data?: Record<string, FeedCountry> } | null)?.data;
  if (!data || typeof data !== 'object') throw new Error('Fuel price feed returned no data');

  const table = new Map<string, CountryFuel>();
  for (const [key, entry] of Object.entries(data)) {
    if (!entry || entry.is_excluded || !entry.currency) continue;
    const code = (entry.country_code ?? key).toUpperCase();
    const prices = GRADES.flatMap((grade) => {
      const price = entry.prices?.[grade];
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return [];
      const change = entry.price_changes?.[grade];
      return [
        {
          grade,
          price,
          currency: entry.currencies?.[grade] ?? entry.currency!,
          unit: entry.units?.[grade] ?? entry.unit ?? 'liter',
          change:
            typeof change === 'number' && Number.isFinite(change)
              ? Math.round(change * 10_000) / 10_000
              : null,
        },
      ];
    });
    if (prices.length === 0) continue;
    const fetched = entry.fetched_at ? new Date(entry.fetched_at) : null;
    table.set(code, {
      code,
      name: entry.country_name ?? code,
      fetchedAt: (fetched && !Number.isNaN(fetched.getTime()) ? fetched : new Date()).toISOString(),
      prices,
    });
  }
  return table;
}

let cache: { at: number; value: Map<string, CountryFuel> } | null = null;
/** In-flight request, so a cold cache under a burst of launches makes one call, not twenty. */
let inFlight: Promise<Map<string, CountryFuel> | null> | null = null;

/** Test seam: tests must not reach the provider. */
export function __setFuelCache(value: Map<string, CountryFuel> | null, at = Date.now()): void {
  cache = value === null ? null : { at, value };
  inFlight = null;
}

/**
 * Every country's prices, or null when the feed cannot be had and nothing was ever cached. A
 * failed refresh keeps serving the last table: last week's pump price beats none.
 */
export async function fuelTable(log?: {
  warn: (o: object, m: string) => void;
}): Promise<Map<string, CountryFuel> | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  if (inFlight) return inFlight;

  inFlight = fetchFeed()
    .then((value) => {
      cache = { at: Date.now(), value };
      return value;
    })
    .catch((error: unknown) => {
      log?.warn({ err: error }, 'Could not fetch fuel prices; serving the last ones');
      return cache?.value ?? null;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

async function fetchFeed(): Promise<Map<string, CountryFuel>> {
  const response = await fetch(FEED, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Fuel price feed returned ${response.status}`);
  return parseFuelFeed(await response.json());
}
