import { describe, expect, it } from 'vitest';
import { parseFuelFeed } from './fuel-prices';

describe('parseFuelFeed', () => {
  const feed = {
    data: {
      PK: {
        country_code: 'PK',
        country_name: 'Pakistan',
        currency: 'PKR',
        unit: 'liter',
        units: { lpg: 'kg' },
        prices: {
          gasoline: 312,
          gasoline_premium: 399,
          premium: 399,
          diesel: 346,
          lpg: 294.07,
          cng: null,
        },
        price_changes: { gasoline: -10, diesel: -11.004001, lpg: 0 },
        fetched_at: '2026-11-28T20:17:49+03:00',
        is_excluded: false,
      },
      co: {
        country_name: 'Colombia',
        currency: 'COP',
        unit: 'liter',
        units: { diesel: 'gallon' },
        currencies: { diesel: 'USD' },
        prices: { diesel: 10.5, gasoline: 0 },
      },
      XX: { country_name: 'Nowhere', currency: 'XXX', prices: { gasoline: 1 }, is_excluded: true },
      YY: { country_name: 'Empty', currency: 'YYY', prices: { gasoline: null } },
    },
  };
  const table = parseFuelFeed(feed);

  it('keeps grades in order, drops the premium alias and nulls, and takes per-grade units', () => {
    const pk = table.get('PK')!;
    expect(pk.name).toBe('Pakistan');
    expect(pk.fetchedAt).toBe('2026-11-28T17:17:49.000Z');
    expect(pk.prices).toEqual([
      { grade: 'gasoline', price: 312, currency: 'PKR', unit: 'liter', change: -10 },
      { grade: 'gasoline_premium', price: 399, currency: 'PKR', unit: 'liter', change: null },
      { grade: 'diesel', price: 346, currency: 'PKR', unit: 'liter', change: -11.004 },
      { grade: 'lpg', price: 294.07, currency: 'PKR', unit: 'kg', change: 0 },
    ]);
  });

  it('upper-cases the key, lets a grade override currency, and drops zero prices', () => {
    expect(table.get('CO')!.prices).toEqual([
      { grade: 'diesel', price: 10.5, currency: 'USD', unit: 'gallon', change: null },
    ]);
  });

  it('drops excluded countries and countries with nothing priced', () => {
    expect(table.has('XX')).toBe(false);
    expect(table.has('YY')).toBe(false);
  });

  it('refuses a body with no data', () => {
    expect(() => parseFuelFeed({ success: false })).toThrow();
  });
});
