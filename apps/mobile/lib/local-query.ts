/**
 * `useQuery`, with what this phone has saved and not yet sent drawn in (`overlay.ts`).
 *
 * The server's answer is what is cached and kept on disk; the queued writes are laid over it at
 * render, so they can never be baked into the cache and then sent a second time, and a write that
 * is refused simply stops being drawn. A screen that reads a vehicle, its logbook, its ledger, its
 * parts or Home through this sees an entry the moment it is saved, with or without a signal.
 *
 * Data the server has never sent — a vehicle added offline, an entry opened before it synced — is
 * drawn from the queue alone, and reads as loaded rather than as a spinner or a 404.
 */

import {
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
} from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Page } from '@vehicle-os/api-client';
import type { Expense, Vehicle, VehicleActivity } from '@vehicle-os/contracts';
import { usePendingWrites } from './offline';
import { overlayFor, type OverlayContext } from './overlay';

/** A vehicle as the cache last had it: its own entry, else any list that holds it. */
function cachedVehicle(queryClient: QueryClient, vehicleId: string): Vehicle | undefined {
  const own = queryClient.getQueryData<Vehicle>(['vehicles', vehicleId]);
  if (own) return own;
  for (const [, page] of queryClient.getQueriesData<Page<Vehicle>>({
    predicate: ({ queryKey }) => queryKey[0] === 'vehicles' && typeof queryKey[1] === 'object',
  })) {
    const found = page?.data?.find((vehicle) => vehicle.id === vehicleId);
    if (found) return found;
  }
  return undefined;
}

const GONE = new Error('This was deleted.');

/** A cached answer and when it was read, which is what decides whether a sent write still shows. */
function cached<T>(queryClient: QueryClient, queryKey: QueryKey) {
  const state = queryClient.getQueryState<T>(queryKey);
  return state?.data === undefined ? undefined : { data: state.data, at: state.dataUpdatedAt };
}

/**
 * The window under `queryKey` holding the most rows — Stats' "All" when it has been read, else
 * its year — and when it was read.
 */
function widest<T>(queryClient: QueryClient, queryKey: QueryKey) {
  let found: { rows: readonly T[]; at: number } | undefined;
  for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
    const rows = query.state.data as T[] | undefined;
    if (rows && rows.length > (found?.rows.length ?? -1)) {
      found = { rows, at: query.state.dataUpdatedAt };
    }
  }
  return found;
}

export function overlayContext(queryClient: QueryClient): OverlayContext {
  return {
    vehicle: (id) => cachedVehicle(queryClient, id),
    activity: (id) => cached<VehicleActivity>(queryClient, ['vehicles', id, 'activity', {}]),
    ledger: (id) => widest<Expense>(queryClient, ['vehicles', id, 'cost', 'ledger']),
    readings: (id) =>
      widest<{ occurredAt: string; odometer: number | null }>(queryClient, [
        'vehicles',
        id,
        'events',
        'readings',
      ]),
  };
}

export function useLocalQuery<TData, TSelected = TData>(
  options: Omit<UseQueryOptions<TData, Error, TData, QueryKey>, 'select'> & {
    select?: (data: TData) => TSelected;
  },
): UseQueryResult<TSelected, Error> {
  const { select, ...rest } = options;
  const queryClient = useQueryClient();
  const writes = usePendingWrites();
  const query = useQuery(rest);
  const raw = query.data;
  const at = query.dataUpdatedAt;

  const data = useMemo(() => {
    const local = overlayFor(options.queryKey, raw, writes, at, overlayContext(queryClient)) as
      TData | undefined;
    if (local === undefined) return undefined;
    return select ? select(local) : (local as unknown as TSelected);
    // `options.queryKey` is compared by content: a new array of the same key is the same query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, writes, at, select, queryClient, JSON.stringify(options.queryKey)]);

  /*
   * Drawn from the queue alone: loaded, as far as the screen is concerned. A proxy rather than a
   * spread, so React Query still re-renders only for the fields the screen reads.
   */
  const overrides: Record<PropertyKey, unknown> =
    raw === undefined && data !== undefined
      ? {
          data,
          status: 'success',
          isPending: false,
          isLoading: false,
          isSuccess: true,
          isError: false,
          error: null,
          isLoadingError: false,
        }
      : raw !== undefined && data === undefined
        ? // Deleted here and not yet on the server: gone, as far as the screen is concerned.
          { data, status: 'error', isSuccess: false, isError: true, error: GONE }
        : { data };
  return new Proxy(query, {
    get: (target, key) => (key in overrides ? overrides[key] : Reflect.get(target, key)),
  }) as UseQueryResult<TSelected, Error>;
}
