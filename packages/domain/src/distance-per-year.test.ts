import { describe, expect, it } from 'vitest';
import { distancePerYear } from './distance-per-year';

const on = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('distancePerYear', () => {
  it('splits a gap across the years it spans, by days', () => {
    const years = distancePerYear(
      [
        { occurredAt: on('2025-12-17'), odometer: 10_000, odometerUnit: 'KM' },
        // 30 days later: 14.5 of them in 2025 and 15.5 in 2026, so 1000 km splits 483/517
        // rather than evenly — which is the point of splitting by days at all.
        { occurredAt: on('2026-01-16'), odometer: 11_000, odometerUnit: 'KM' },
      ],
      'KM',
    );

    expect(years.map((year) => year.year)).toEqual([2025, 2026]);
    expect(years[0]!.distance).toBe(483);
    expect(years[1]!.distance).toBe(517);
    expect(years[0]!.distance + years[1]!.distance).toBe(1_000);
  });

  it('converts a reading taken in the other unit', () => {
    const [year] = distancePerYear(
      [
        { occurredAt: on('2026-02-01'), odometer: 1_000, odometerUnit: 'MI' },
        { occurredAt: on('2026-03-01'), odometer: 1_100, odometerUnit: 'MI' },
      ],
      'KM',
    );
    // 100 miles is 160.9 km.
    expect(year?.distance).toBe(161);
  });

  it('ends the run on a reading that went backwards', () => {
    const years = distancePerYear(
      [
        { occurredAt: on('2026-01-01'), odometer: 50_000, odometerUnit: 'KM' },
        { occurredAt: on('2026-02-01'), odometer: 51_000, odometerUnit: 'KM' },
        // A replacement cluster reading from zero: not minus 51,000 km of driving.
        { occurredAt: on('2026-03-01'), odometer: 10, odometerUnit: 'KM' },
        { occurredAt: on('2026-04-01'), odometer: 510, odometerUnit: 'KM' },
      ],
      'KM',
    );
    expect(years).toHaveLength(1);
    expect(years[0]!.distance).toBe(1_500);
  });

  it('says nothing from a single reading', () => {
    expect(
      distancePerYear([{ occurredAt: on('2026-01-01'), odometer: 10, odometerUnit: 'KM' }], 'KM'),
    ).toEqual([]);
  });
});
