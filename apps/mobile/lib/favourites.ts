/**
 * The vehicles the person has hearted on their cards — kept on this phone, as `appearance.ts`
 * keeps the scheme. ponytail: device-local; a column on vehicles if it should follow the account.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

const KEY = 'vehicleos.favourites';
let hearted: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function apply(next: ReadonlySet<string>) {
  hearted = next;
  listeners.forEach((listener) => listener());
}

void AsyncStorage.getItem(KEY)
  .then((stored) => {
    const ids: unknown = stored ? JSON.parse(stored) : [];
    if (Array.isArray(ids)) apply(new Set(ids.filter((id) => typeof id === 'string')));
  })
  // Unreadable storage costs the hearts, never the screen.
  .catch(() => undefined);

export function toggleFavourite(vehicleId: string): void {
  const next = new Set(hearted);
  if (!next.delete(vehicleId)) next.add(vehicleId);
  apply(next);
  void AsyncStorage.setItem(KEY, JSON.stringify([...next])).catch(() => undefined);
}

export function useFavourite(vehicleId: string | undefined): boolean {
  const set = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => hearted,
  );
  return vehicleId ? set.has(vehicleId) : false;
}
