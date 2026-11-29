/**
 * Whose pump prices Home's hero shows, and which grades: picked in onboarding or Settings and kept
 * on this phone, as `appearance.ts` keeps the scheme. Until someone picks, the phone's country and
 * its petrol and diesel.
 *
 * ponytail: device-local; a profile column if it should follow the account to another phone.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { formatMoney, toMinorUnits } from './format';
import { regionCountry } from './onboarding';

export interface FuelChoice {
  /** ISO code; null until picked, where the phone gives no country. */
  country: string | null;
  /** The grades picked; null for the country's usual ones. */
  grades: readonly string[] | null;
}

const KEY = 'vehicleos.pump-prices';
let choice: FuelChoice = { country: regionCountry(), grades: null };
const listeners = new Set<() => void>();

function apply(next: FuelChoice) {
  choice = next;
  listeners.forEach((listener) => listener());
}

void AsyncStorage.getItem(KEY)
  .then((stored) => {
    const saved = stored ? (JSON.parse(stored) as Partial<FuelChoice>) : null;
    if (!saved) return;
    apply({
      country: typeof saved.country === 'string' ? saved.country : choice.country,
      grades: Array.isArray(saved.grades)
        ? saved.grades.filter((g) => typeof g === 'string')
        : null,
    });
  })
  // Unreadable storage costs the pick, never the screen.
  .catch(() => undefined);

export function setFuelChoice(next: Partial<FuelChoice>): void {
  apply({ ...choice, ...next });
  void AsyncStorage.setItem(KEY, JSON.stringify(choice)).catch(() => undefined);
}

export function useFuelChoice(): FuelChoice {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => choice,
  );
}

const NAMES: Readonly<Record<string, string>> = {
  gasoline_regular: 'Regular',
  gasoline: 'Petrol',
  gasoline_premium: 'Premium',
  gasoline_super: 'Super',
  diesel_regular: 'Diesel',
  diesel: 'Diesel',
  diesel_premium: 'Premium diesel',
  lpg: 'LPG',
  cng: 'CNG',
  e85: 'E85',
  kerosene: 'Kerosene',
};

/** What a grade is called at the pump: "gas" where the country says so, else "petrol". */
export function gradeName(grade: string, country: string | null): string {
  if (grade === 'gasoline' && (country === 'US' || country === 'CA')) return 'Gas';
  return NAMES[grade] ?? grade;
}

/** The pump's unit, short: L, gal, kg. */
export function unitName(unit: string): string {
  return unit === 'liter' ? 'L' : unit === 'gallon' ? 'gal' : unit;
}

/** The grades shown: the picked ones the country has, else its petrol and diesel, else its first two. */
export function shownGrades(
  available: readonly string[],
  picked: readonly string[] | null,
): string[] {
  const kept = (picked ?? []).filter((grade) => available.includes(grade));
  if (kept.length > 0) return kept;
  const usual = ['gasoline', 'diesel'].filter((grade) => available.includes(grade));
  return usual.length > 0 ? usual : available.slice(0, 2);
}

/** A pump price as it reads at a glance: whole units where they run to hundreds, else cents. */
export function pumpFigure(price: number, currency: string): string {
  try {
    return formatMoney({ amountMinor: toMinorUnits(price, currency), currency }, price >= 100);
  } catch {
    return `${currency} ${price}`;
  }
}
