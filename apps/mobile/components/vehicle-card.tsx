import type { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import type { Vehicle } from '@vehicle-os/contracts';
import type { VehicleType } from '@vehicle-os/domain';
import { dashboardQuery } from '@vehicle-os/api-client/react';
import { api } from '@/lib/api';

const TYPE_ICONS: Partial<Record<VehicleType, keyof typeof Ionicons.glyphMap>> = {
  CAR: 'car-sport-outline',
  VAN: 'bus-outline',
  RV: 'bus-outline',
  MOTORCYCLE: 'bicycle-outline',
  SCOOTER: 'bicycle-outline',
  BICYCLE: 'bicycle-outline',
  BOAT: 'boat-outline',
};

export const vehicleIcon = (type: VehicleType) => TYPE_ICONS[type] ?? 'car-outline';

type Money = { amountMinor: number; currency: string };

/**
 * What each vehicle has cost to run: everything spent on it except buying it, lifetime, in its own
 * currency — the web's `useSpent`, from the same cost summaries, cached and shared with Stats.
 *
 * ponytail: one request per card. Plans cap a garage at a handful of vehicles.
 *
 * `undefined` while it loads, `null` when it could not be had.
 */
export function useSpent(
  vehicles: readonly Vehicle[],
): ReadonlyMap<string, Money | null | undefined> {
  /*
   * From the dashboard, which carries every vehicle's figure in one response — the screen has
   * it already. One cost request per vehicle was a hundred round trips for a Business fleet on
   * every launch, each re-rendering the screen as it landed.
   */
  // An API from before the figure existed answers without it: a dash, not a spinner for ever.
  const spend = useQuery({ ...dashboardQuery(api), select: (data) => data.vehicleSpend ?? {} });
  return new Map(
    vehicles.map((vehicle) => [
      vehicle.id,
      spend.data ? (spend.data[vehicle.id] ?? null) : spend.isError ? null : undefined,
    ]),
  );
}
