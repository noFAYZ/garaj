/**
 * What a vehicle has cost as it happened, rather than as one total (GAPS §13).
 *
 * `cost.ts` answers "what has this cost" with a figure. These answer the same question with a
 * shape — which is what tells you whether the figure is normal. A year of £40 months and one
 * £900 month average to the same number, and only one of them is a gearbox.
 *
 * Pure: the caller does the SQL, this does the arithmetic. Every function here takes rows
 * already filtered to one currency, because a curve that adds euros to dollars is a chart of
 * exchange rates (the same rule `cost.ts` and `fuel-price.ts` follow).
 */

/** A month's spend and the running total behind it. `month` is `YYYY-MM`. */
export interface CumulativePoint {
  readonly month: string;
  readonly spentMinor: number;
  readonly cumulativeMinor: number;
}

export interface MonthTotal {
  readonly month: string;
  readonly amountMinor: number;
}

const monthKey = (date: Date) =>
  `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

function nextMonth(key: string): string {
  const [year, month] = key.split('-').map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

/**
 * The ownership curve: every month from the first record to now, with its running total.
 *
 * Empty months are drawn rather than skipped. A curve of only the months that had spending
 * puts January beside July and reports a quiet summer as a busy one — the same reason the
 * spend chart draws its zeros.
 *
 * The purchase starts the curve rather than sitting in a month of its own, because what the
 * line is for is "what has this vehicle cost me by now", and on the day you bought it the
 * answer was the price.
 */
export function ownershipCurve(
  months: readonly MonthTotal[],
  purchase: { amountMinor: number; occurredAt: Date } | null,
  now: Date,
): CumulativePoint[] {
  const byMonth = new Map(months.map((month) => [month.month, month.amountMinor]));
  if (purchase) {
    const key = monthKey(purchase.occurredAt);
    byMonth.set(key, (byMonth.get(key) ?? 0) + purchase.amountMinor);
  }
  if (byMonth.size === 0) return [];

  const keys = [...byMonth.keys()].sort();
  const last = monthKey(now);
  const points: CumulativePoint[] = [];
  let cumulative = 0;

  for (let key = keys[0]!; key <= last; key = nextMonth(key)) {
    const spentMinor = byMonth.get(key) ?? 0;
    cumulative += spentMinor;
    points.push({ month: key, spentMinor, cumulativeMinor: cumulative });
    // A record dated in the future — a prepaid insurance year — would otherwise run the loop
    // to it one month at a time and then stop; the guard keeps the curve to what has happened.
    if (points.length > 600) break;
  }

  return points;
}
