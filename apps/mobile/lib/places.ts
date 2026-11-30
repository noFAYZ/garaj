import { requireOptionalNativeModule } from 'expo';
import { useEffect, useState } from 'react';
import { TurboModuleRegistry } from 'react-native';
import type * as ExpoLocation from 'expo-location';

/**
 * Places for entries and trips (user, 2026-12-01: "better locations", from/to on trips, a trip
 * tracked live by GPS): search by name, the phone's own position, live fixes, and the arithmetic
 * a trace needs.
 *
 * Search and naming a point are OpenStreetMap's, through Photon (photon.komoot.io): free and
 * keyless, with POIs ("Shell, Main Street") rather than bare addresses, biased toward where the
 * phone is. ponytail: called from the phone, debounced; move behind our API (as /fuel-prices is)
 * if its fair-use limit bites.
 */

/** A named point on the map. */
export interface Place {
  readonly name: string;
  readonly latitude: number;
  readonly longitude: number;
  /** The street, town and country under the name, for a list of results. */
  readonly detail?: string;
}

import { metersBetween, thinPath, type LngLat } from './geo';

export { boundsOf, metersBetween, thinPath, type LngLat } from './geo';

/** A trip as GPS measured it, handed to the Log dialog to save. */
export interface TrackedTrip {
  readonly meters: number;
  readonly from: Place | null;
  readonly to: Place | null;
  readonly path: LngLat[];
}

/**
 * Whether this binary can draw a map. MapLibre is native and is not in Expo Go (nor in a build
 * from before it was added); loading it there throws while the module graph loads, so it is asked
 * for by name first (the pattern `lib/auth` uses for Google sign-in).
 */
export const CAN_MAP = Boolean(TurboModuleRegistry.get('MLRNCameraModule'));

type LocationModule = typeof ExpoLocation;

/** expo-location, when this binary has it (an OTA update can land on a build that does not). */
function locationModule(): LocationModule | null {
  if (!requireOptionalNativeModule('ExpoLocation')) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('expo-location') as LocationModule;
}

export class LocationUnavailableError extends Error {}

/** The module, with foreground permission asked for; a clear error when either is missing. */
async function located(): Promise<LocationModule> {
  const Location = locationModule();
  if (!Location)
    throw new LocationUnavailableError('Location needs the latest version of the app.');
  const { granted } = await Location.requestForegroundPermissionsAsync();
  if (!granted) {
    throw new LocationUnavailableError('Location is off for Garajj. Turn it on in Settings.');
  }
  return Location;
}

/** Where the phone is now. */
export async function here(): Promise<{ latitude: number; longitude: number }> {
  const Location = await located();
  const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { latitude: fix.coords.latitude, longitude: fix.coords.longitude };
}

/**
 * Where the phone last was, without asking: a bias for search when location is already allowed,
 * null otherwise. Never prompts — a search box should not open a permission dialog.
 */
export async function nearby(): Promise<{ latitude: number; longitude: number } | null> {
  try {
    const Location = locationModule();
    if (!Location || !(await Location.getForegroundPermissionsAsync()).granted) return null;
    const fix = await Location.getLastKnownPositionAsync();
    return fix ? { latitude: fix.coords.latitude, longitude: fix.coords.longitude } : null;
  } catch {
    return null;
  }
}

/** Where the phone is now, named. */
export async function herePlace(): Promise<Place> {
  const point = await here();
  return (await nameOf(point)) ?? { name: 'Current location', ...point };
}

/**
 * Live fixes for a trip: about every two seconds or ten metres, accurate enough to drive by.
 * Returns the way to stop. Foreground only — the screen stays on while it runs.
 * ponytail: no background tracking; add expo-task-manager + background permission if trips
 * should keep recording with the screen off.
 */
export async function watchFixes(
  onFix: (fix: { point: LngLat; accuracy: number | null; at: number }) => void,
): Promise<() => void> {
  const Location = await located();
  const subscription = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 2000, distanceInterval: 10 },
    (fix) =>
      onFix({
        point: [fix.coords.longitude, fix.coords.latitude],
        accuracy: fix.coords.accuracy,
        at: fix.timestamp,
      }),
  );
  return () => subscription.remove();
}

const PHOTON = 'https://photon.komoot.io';
/**
 * Photon refuses Android's default `okhttp/…` user agent (403, seen 2026-12-01): the app names
 * itself, as its fair-use policy asks.
 */
const HEADERS = { 'User-Agent': 'Garajj/1.0 (+https://garajj.fayzan.xyz)' };

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    town?: string;
    village?: string;
    district?: string;
    state?: string;
    country?: string;
  };
}

function toPlace(feature: PhotonFeature): Place {
  const p = feature.properties;
  const [longitude, latitude] = feature.geometry.coordinates;
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const town = p.city ?? p.town ?? p.village ?? p.district ?? p.state;
  const name = p.name ?? (street || town || 'Pinned place');
  const detail = [p.name ? street : null, town, p.country]
    .filter((part): part is string => Boolean(part) && part !== name)
    .join(', ');
  return { name, latitude, longitude, ...(detail ? { detail } : {}) };
}

/** Places matching what was typed, the nearest first when the phone's position is known. */
export async function searchPlaces(
  query: string,
  near: { latitude: number; longitude: number } | null,
  signal?: AbortSignal,
): Promise<Place[]> {
  const params = new URLSearchParams({ q: query, limit: '6', lang: 'en' });
  if (near) {
    params.set('lat', near.latitude.toFixed(4));
    params.set('lon', near.longitude.toFixed(4));
  }
  const response = await fetch(`${PHOTON}/api/?${params}`, {
    headers: HEADERS,
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new Error('Place search is not answering. Try again.');
  const body = (await response.json()) as { features?: PhotonFeature[] };
  return (body.features ?? []).map(toPlace);
}

/** The nearest named place to a point, or null when nothing answers. */
export async function nameOf(point: {
  latitude: number;
  longitude: number;
}): Promise<Place | null> {
  try {
    const params = new URLSearchParams({
      lat: point.latitude.toFixed(5),
      lon: point.longitude.toFixed(5),
      limit: '1',
      lang: 'en',
    });
    const response = await fetch(`${PHOTON}/reverse?${params}`, { headers: HEADERS });
    if (!response.ok) return null;
    const feature = ((await response.json()) as { features?: PhotonFeature[] }).features?.[0];
    // Named for where it was asked, not where the nearest object happens to sit.
    return feature ? { ...toPlace(feature), ...point } : null;
  } catch {
    return null;
  }
}

/** A pick that may or may not be on the map: a typed name has no point. */
export interface MaybePinned {
  readonly name: string;
  readonly latitude?: number;
  readonly longitude?: number;
}

/**
 * A place named in the line ("Karachi to Hyderabad"), found on the map a moment after the typing
 * stops: the best match near the phone, or the name as written while looking or when nothing
 * matches. Only a name with a capital is looked up — "home", "the office" mean somewhere only the
 * person knows, and a search would pin a stranger's.
 */
export function useFoundPlace(text: string | null): MaybePinned | null {
  const [found, setFound] = useState<{ text: string; place: Place | null } | null>(null);
  const named = text !== null && /[A-Z]/.test(text);
  useEffect(() => {
    if (!text || !named) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void nearby()
        .then((near) => searchPlaces(text, near, controller.signal))
        .then((places) => setFound({ text, place: places[0] ?? null }))
        .catch(() => undefined);
    }, 600);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, named]);
  if (!text) return null;
  return found?.text === text && found.place ? found.place : { name: text };
}

const OSRM = 'https://router.project-osrm.org';

/**
 * The driving route between two points, by OSRM's public router (OpenStreetMap roads): its length
 * and its line. ponytail: the public demo server, fair use; host OSRM or route through our API if
 * trips get busy.
 */
export async function roadRoute(
  a: LngLat,
  b: LngLat,
  signal?: AbortSignal,
): Promise<{ meters: number; seconds: number; path: LngLat[] } | null> {
  try {
    const response = await fetch(
      `${OSRM}/route/v1/driving/${a[0]},${a[1]};${b[0]},${b[1]}?overview=simplified&geometries=geojson`,
      { headers: HEADERS, ...(signal ? { signal } : {}) },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as {
      routes?: { distance: number; duration: number; geometry: { coordinates: LngLat[] } }[];
    };
    const route = body.routes?.[0];
    return route
      ? {
          meters: route.distance,
          seconds: route.duration,
          path: thinPath(route.geometry.coordinates),
        }
      : null;
  } catch {
    return null;
  }
}

/** How far a trip between two pinned places is: by road, or in a straight line when no road answers. */
export interface TripSpan {
  readonly meters: number;
  /** The drive's time by road; absent for a straight line. */
  readonly seconds?: number;
  readonly path: LngLat[];
  readonly byRoad: boolean;
}

export function useRoad(from: MaybePinned | null, to: MaybePinned | null): TripSpan | null {
  const a: LngLat | null =
    from?.latitude !== undefined && from.longitude !== undefined
      ? [from.longitude, from.latitude]
      : null;
  const b: LngLat | null =
    to?.latitude !== undefined && to.longitude !== undefined ? [to.longitude, to.latitude] : null;
  const key = a && b ? `${a.join(',')};${b.join(',')}` : null;
  const [span, setSpan] = useState<{ key: string; value: TripSpan } | null>(null);
  useEffect(() => {
    if (!key || !a || !b) return;
    const controller = new AbortController();
    void roadRoute(a, b, controller.signal).then((road) => {
      if (controller.signal.aborted) return;
      setSpan({
        key,
        value: road
          ? { ...road, byRoad: true }
          : { meters: metersBetween(a, b), path: [a, b], byRoad: false },
      });
    });
    return () => controller.abort();
    // `a` and `b` are what `key` spells.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key && span?.key === key ? span.value : null;
}
