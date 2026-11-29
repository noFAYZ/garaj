/**
 * Whose pump prices Home's hero shows, and which grades: picked in onboarding or Settings and kept
 * on this phone, as `appearance.ts` keeps the scheme. Until someone picks, the phone's country and
 * its petrol and diesel.
 *
 * ponytail: device-local; a profile column if it should follow the account to another phone.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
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

/** How many grades Home shows: one either side of the hero's disc (user asked, 2026-11-29). */
export const MAX_SHOWN = 2;

/** The grades shown: the picked ones the country has, else its petrol and diesel, else its first two. */
export function shownGrades(
  available: readonly string[],
  picked: readonly string[] | null,
): string[] {
  const kept = (picked ?? []).filter((grade) => available.includes(grade));
  if (kept.length > 0) return kept.slice(0, MAX_SHOWN);
  const usual = ['gasoline', 'diesel'].filter((grade) => available.includes(grade));
  return usual.length > 0 ? usual : available.slice(0, 2);
}

const symbols = new Map<string, string>();

/*
 * Signs Android's Intl gives back as the bare code (it has no `narrowSymbol`), for currencies
 * whose pumps write a sign. ponytail: the common ones; a code is still a correct fallback.
 */
const PUMP_SIGNS: Readonly<Record<string, string>> = {
  PKR: 'Rs',
  INR: '₹',
  LKR: 'Rs',
  NPR: 'Rs',
  BDT: '৳',
  NGN: '₦',
  PHP: '₱',
  TRY: '₺',
};

/** A currency's sign as a pump writes it — Rs, $, £, € — else its code. */
function symbolOf(currency: string): string {
  let symbol = symbols.get(currency);
  if (symbol !== undefined) return symbol;
  if (PUMP_SIGNS[currency]) {
    symbols.set(currency, PUMP_SIGNS[currency]);
    return PUMP_SIGNS[currency];
  }
  symbol = currency;
  // `narrowSymbol` where the engine has it (PKR is "Rs" there, "PKR" otherwise).
  for (const currencyDisplay of ['narrowSymbol', 'symbol'] as const) {
    try {
      symbol = new Intl.NumberFormat('en-US', { style: 'currency', currency, currencyDisplay })
        .format(0)
        .replace(/[\d\s.,\u00a0]/g, '');
      break;
    } catch {
      // The next display, or the code.
    }
  }
  symbols.set(currency, symbol || currency);
  return symbol || currency;
}

/** A pump price as its sign and its digits: whole units where they run to hundreds, else cents. */
export function pumpParts(price: number, currency: string): { symbol: string; digits: string } {
  const places = price >= 100 ? 0 : 2;
  return {
    symbol: symbolOf(currency),
    digits: price.toLocaleString('en-US', {
      minimumFractionDigits: places,
      maximumFractionDigits: places,
    }),
  };
}

export function pumpFigure(price: number, currency: string): string {
  const { symbol, digits } = pumpParts(price, currency);
  return `${symbol} ${digits}`;
}

/** The size of a week's move, without its sign: "10", "15.55", "0.17". */
export function changeFigure(change: number): string {
  const size = Math.abs(change);
  return size >= 100 ? Math.round(size).toLocaleString('en-US') : String(Number(size.toFixed(2)));
}
