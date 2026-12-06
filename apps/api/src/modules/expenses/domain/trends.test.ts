import { describe, expect, it } from 'vitest';
import { ownershipCurve } from './trends';

const on = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('ownershipCurve', () => {
  it('draws the quiet months, so a busy one reads as busy', () => {
    const points = ownershipCurve(
      [
        { month: '2026-01', amountMinor: 5_000 },
        { month: '2026-04', amountMinor: 90_000 },
      ],
      null,
      on('2026-04-20'),
    );

    expect(points.map((point) => point.month)).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
    expect(points.map((point) => point.spentMinor)).toEqual([5_000, 0, 0, 90_000]);
    expect(points.map((point) => point.cumulativeMinor)).toEqual([5_000, 5_000, 5_000, 95_000]);
  });

  it('starts the curve at the price, in the month it was bought', () => {
    const points = ownershipCurve(
      [{ month: '2026-02', amountMinor: 10_000 }],
      { amountMinor: 1_500_000, occurredAt: on('2026-01-15') },
      on('2026-02-10'),
    );

    expect(points[0]).toEqual({
      month: '2026-01',
      spentMinor: 1_500_000,
      cumulativeMinor: 1_500_000,
    });
    expect(points.at(-1)?.cumulativeMinor).toBe(1_510_000);
  });

  it('crosses a year boundary', () => {
    const points = ownershipCurve(
      [
        { month: '2025-11', amountMinor: 1_000 },
        { month: '2026-01', amountMinor: 2_000 },
      ],
      null,
      on('2026-01-05'),
    );
    expect(points.map((point) => point.month)).toEqual(['2025-11', '2025-12', '2026-01']);
  });

  it('has nothing to draw with no records', () => {
    expect(ownershipCurve([], null, on('2026-01-01'))).toEqual([]);
  });
});
