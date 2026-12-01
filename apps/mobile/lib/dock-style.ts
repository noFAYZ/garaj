/**
 * Home's bottom bar, the person's choice, kept on this phone (user, 2026-12-01: "two versions"):
 * `tabs`, the places either side of the key; or `assistant`, a line to the co-driver with the key
 * at its right, as a vehicle's dock stands. Read once at launch, like the appearance.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type DockStyle = 'tabs' | 'assistant';

const KEY = 'vehicleos.dock-style';
let style: DockStyle = 'tabs';
const listeners = new Set<() => void>();

function apply(next: DockStyle) {
  style = next;
  listeners.forEach((listener) => listener());
}

void AsyncStorage.getItem(KEY)
  .then((stored) => {
    if (stored === 'assistant') apply(stored);
  })
  // Unreadable storage costs the preference, never the launch.
  .catch(() => undefined);

export function setDockStyle(next: DockStyle): void {
  apply(next);
  void AsyncStorage.setItem(KEY, next).catch(() => undefined);
}

export function useDockStyle(): DockStyle {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => style,
  );
}
