/**
 * Distance per calendar year, from a vehicle's odometer readings (GAPS §12). Shared by the API's
 * trends and the phone, which adds the readings it has not yet sent to the server's figures.
 */

import type { DistanceUnit } from './enums';
import { convertDistance } from './units';

export interface Reading {
  readonly occurredAt: Date;
  readonly odometer: number;
  readonly odometerUnit: DistanceUnit | null;
}

export interface YearDistance {
  readonly year: number;
  readonly distance: number;
  readonly distanceUnit: DistanceUnit;
}

/**
 * Distance covered per calendar year, from the readings on record.
 *
 * Attributed to the year the distance was *driven in*, which is not the year of the reading
 * that closed it: a reading in March measures the drive since the last one, which may have
 * been in December. A straight-line split across the days of the gap is the honest
 * approximation — the readings do not say which week the driving happened in, and pretending
 * otherwise by dumping it all into the closing year makes every January look like a road trip.
 *
 * A reading that goes backwards ends the run: a cluster swap or a corrected entry is not a
 * year of negative driving.
 */
export function distancePerYear(
  readings: readonly Reading[],
  distanceUnit: DistanceUnit,
): YearDistance[] {
  const ordered = [...readings]
    .filter((reading) => Number.isFinite(reading.odometer))
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());

  const years = new Map<number, number>();
  let previous: { at: number; reading: number } | null = null;

  for (const entry of ordered) {
    const reading = convertDistance(
      entry.odometer,
      entry.odometerUnit ?? distanceUnit,
      distanceUnit,
    );
    const at = entry.occurredAt.getTime();

    if (previous && reading > previous.reading && at > previous.at) {
      spread(years, previous.at, at, reading - previous.reading);
    }
    previous = { at, reading };
  }

  return [...years.entries()]
    .map(([year, distance]) => ({ year, distance: Math.round(distance), distanceUnit }))
    .filter((entry) => entry.distance > 0)
    .sort((a, b) => a.year - b.year);
}

/** Share a gap's distance across the calendar years it spans, by the days in each. */
function spread(years: Map<number, number>, from: number, to: number, distance: number): void {
  const span = to - from;
  let cursor = from;

  while (cursor < to) {
    const year = new Date(cursor).getUTCFullYear();
    const yearEnd = Date.UTC(year + 1, 0, 1);
    const slice = Math.min(yearEnd, to) - cursor;
    years.set(year, (years.get(year) ?? 0) + (distance * slice) / span);
    cursor = Math.min(yearEnd, to);
  }
}
