/**
 * Every screen of every vehicle, read ahead while there is signal, so it is on this phone when
 * there is none. Without it, only what had been opened before was there offline: a vehicle's
 * Stats tab first looked at in a car park was a spinner.
 *
 * Paced and lazy on purpose — the API is one small instance with a rate limit, and this runs in
 * the background of whatever the person is doing. A read still fresh is skipped; an invalidated
 * one (an entry just synced) is read again, so what is kept matches what was sent.
 */

import { onlineManager, type QueryClient, type QueryKey } from '@tanstack/react-query';
import {
  activityQuery,
  costQuery,
  costTrendsQuery,
  dashboardQuery,
  documentsQuery,
  expenseLedgerQuery,
  garagesQuery,
  healthQuery,
  monthlySpendQuery,
  notificationsQuery,
  partsQuery,
  photosQuery,
  planQuery,
  readingsQuery,
  taskBucketsQuery,
  unreadCountQuery,
  valuationsQuery,
  vehicleQuery,
  vehiclesQuery,
} from '@vehicle-os/api-client/react';
import { ApiError } from '@vehicle-os/api-client';
import { periodOf, periodStart } from '@vehicle-os/ui';
import { api } from './api';
import { profileQuery } from './vehicle-units';

/** Twelve months, as Stats opens. Kept in step with `components/vehicle-statistics.tsx`. */
const REPORT_PERIOD = '1y';
/** The months the vehicle page's spend bar reads (`STATS_MONTHS`). */
const STATS_MONTHS = 24;
/** The notices the bell and the list read (`app/notifications.tsx`). */
const NOTICES = { limit: 50 };

/** How old a kept read may be before it is read again in the background. */
const KEEP_MS = 6 * 60 * 60 * 1000;
/** Between two background reads: a garage of five is about a minute, well inside the rate limit. */
const GAP_MS = 250;
/** How often a return to the app or a reconnect may start a run. */
const RUN_EVERY_MS = 10 * 60 * 1000;

type Read = { queryKey: QueryKey; queryFn: () => Promise<unknown> };

function vehicleReads(vehicleId: string): Read[] {
  const from = periodStart(periodOf(REPORT_PERIOD).months);
  return [
    vehicleQuery(api, vehicleId),
    activityQuery(api, vehicleId),
    partsQuery(api, vehicleId),
    documentsQuery(api, vehicleId),
    photosQuery(api, vehicleId),
    monthlySpendQuery(api, vehicleId, STATS_MONTHS),
    costTrendsQuery(api, vehicleId),
    costQuery(api, vehicleId),
    expenseLedgerQuery(api, vehicleId, from),
    readingsQuery(api, vehicleId, from),
    healthQuery(api, vehicleId),
    valuationsQuery(api, vehicleId),
  ];
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isKept(queryClient: QueryClient, read: Read): boolean {
  const state = queryClient.getQueryState(read.queryKey);
  if (!state) return false;
  const recent = (at: number) => Date.now() - at < KEEP_MS;
  /*
   * A refusal is an answer too: a report the plan does not include is not asked for again every
   * ten minutes, only as often as a kept read would be.
   */
  if (state.error instanceof ApiError && state.error.status < 500 && recent(state.errorUpdatedAt)) {
    return true;
  }
  return Boolean(state.dataUpdatedAt && !state.isInvalidated && recent(state.dataUpdatedAt));
}

async function keep(queryClient: QueryClient, reads: readonly Read[]): Promise<boolean> {
  for (const read of reads) {
    // Signal gone half-way: what is kept stays kept, the rest waits for the next run.
    if (!onlineManager.isOnline()) return false;
    if (isKept(queryClient, read)) continue;
    await queryClient.prefetchQuery(read);
    await pause(GAP_MS);
  }
  return true;
}

let running: Promise<void> | null = null;
let lastRun = 0;

/**
 * Reads ahead what is missing or old. `force` skips the ten-minute spacing — after a sync, when
 * what was just sent has been invalidated and should be kept as the server now has it.
 */
export function keepOffline(queryClient: QueryClient, { force = false } = {}): Promise<void> {
  if (running) return running;
  if (!force && Date.now() - lastRun < RUN_EVERY_MS) return Promise.resolve();
  if (!onlineManager.isOnline()) return Promise.resolve();
  lastRun = Date.now();
  running = (async () => {
    const lists = [
      vehiclesQuery(api),
      garagesQuery(api),
      dashboardQuery(api),
      profileQuery,
      planQuery(api),
      taskBucketsQuery(api),
      notificationsQuery(api, NOTICES),
      unreadCountQuery(api),
    ] as Read[];
    if (!(await keep(queryClient, lists))) return;
    const vehicles = queryClient.getQueryData<{ data: { id: string }[] }>(
      vehiclesQuery(api).queryKey,
    );
    for (const vehicle of vehicles?.data ?? []) {
      if (!(await keep(queryClient, vehicleReads(vehicle.id)))) return;
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      running = null;
    });
  return running;
}
