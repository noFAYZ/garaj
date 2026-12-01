import { Type, type Static } from '@sinclair/typebox';
import {
  CurrencyCode,
  DistanceUnit,
  EventTypeSchema,
  IsoDate,
  IsoDateTime,
  MoneyOutput,
  Nullable,
  Uuid,
} from './common';
import { DueItem } from './maintenance';
import { ExpiringDocument } from './documents';
import { TripRoute } from './events';

export const ActivityItem = Type.Object({
  id: Uuid,
  eventType: EventTypeSchema,
  title: Type.String(),
  occurredAt: IsoDateTime,
  vehicleId: Uuid,
  vehicleName: Type.String(),
  cost: Nullable(MoneyOutput),
  /** A trip's ends, and its trace cut to a few dozen points: enough to draw it small. */
  route: Type.Optional(Nullable(TripRoute)),
  /** How far a trip went, in its own unit. */
  trip: Type.Optional(Nullable(Type.Object({ distance: Type.Integer(), unit: DistanceUnit }))),
});
export type ActivityItem = Static<typeof ActivityItem>;

/**
 * The home dashboard (PRD §25), assembled server-side.
 *
 * One response rather than five: every figure here is derived from the same handful of bulk
 * queries, and against a hosted database five round trips from the browser cost five times
 * what one does. It also keeps the briefing and the totals computed in the one place that
 * has all the inputs (§27).
 */
export const Dashboard = Type.Object({
  summary: Type.Object({
    vehicles: Type.Integer(),
    garages: Type.Integer(),
    /** Purchase prices summed where they share a currency; null when they do not. */
    totalValue: Nullable(MoneyOutput),
    /** Purchase prices plus all recorded running spend, same currency rule. */
    ownershipCost: Nullable(MoneyOutput),
    /** Mean health across vehicles that could be assessed at all. */
    averageHealth: Nullable(Type.Integer()),
    worstVehicle: Nullable(
      Type.Object({ vehicleId: Uuid, vehicleName: Type.String(), health: Type.Integer() }),
    ),
    /**
     * Running spend (purchases left out) this calendar month and last, UTC, across every vehicle.
     * Null when nothing was spent, or when it was spent in more than one currency.
     */
    spentThisMonth: Nullable(MoneyOutput),
    spentLastMonth: Nullable(MoneyOutput),
    /**
     * Running spend for Home's chart, in one currency: this month's, else last month's, else the
     * one most was spent in. Per UTC day since the first of the month five months back, and per
     * UTC month all time, oldest first; days and months with nothing spent are left out. Null when
     * nothing has been spent.
     */
    spending: Nullable(
      Type.Object({
        currency: CurrencyCode,
        days: Type.Array(Type.Object({ day: IsoDate, amountMinor: Type.Integer() })),
        months: Type.Array(
          Type.Object({
            month: Type.String({ pattern: '^\\d{4}-\\d{2}$' }),
            amountMinor: Type.Integer(),
          }),
        ),
      }),
    ),
  }),

  /**
   * Each vehicle's lifetime running spend, keyed by vehicle id, in the currency its own cost
   * summary reports in. One response for the whole fleet rather than a request per vehicle.
   */
  vehicleSpend: Type.Record(Type.String(), MoneyOutput),

  attention: Type.Object({
    maintenance: Type.Array(DueItem),
    documents: Type.Array(ExpiringDocument),
    overdueTasks: Type.Integer(),
    tasksDueToday: Type.Integer(),
    /**
     * Recall campaigns that *may* apply, from the caller's unread recall notifications. A
     * make/model/year match, never a VIN one — clients word it as "may be affected". Marking
     * the notification read is how it leaves this list.
     */
    recalls: Type.Array(
      Type.Object({
        notificationId: Uuid,
        vehicleId: Uuid,
        vehicleName: Type.String(),
        campaign: Type.String(),
        component: Type.String(),
      }),
    ),
    /** Everything above, as one number for the headline stat. */
    total: Type.Integer(),
  }),

  recentActivity: Type.Array(ActivityItem),

  /**
   * The briefing (PRD §25), already written as sentences.
   *
   * Composed here because it is a summary of the whole garage, and a client stitching it
   * together would produce a different one per platform out of the same facts.
   */
  briefing: Type.Array(Type.String()),
});
export type Dashboard = Static<typeof Dashboard>;

/**
 * Pump prices for one country, as published, for Home's hero. From OpenVan.camp under CC BY 4.0:
 * the attribution travels with the figures because the licence requires it shown beside them.
 * Each grade carries its own currency and unit — a country can quote LPG per kilogram beside
 * petrol per litre.
 */
export const PumpPrice = Type.Object({
  /** OpenVan's grade key: `gasoline`, `gasoline_premium`, `diesel`, `lpg`, `cng`… */
  grade: Type.String(),
  price: Type.Number(),
  currency: Type.String(),
  /** `liter`, `gallon` or `kg`. */
  unit: Type.String(),
  /** The move since the feed's previous figure, in the same money; null where it has none. */
  change: Type.Optional(Nullable(Type.Number())),
});
export type PumpPrice = Static<typeof PumpPrice>;

export const PumpPrices = Type.Object({
  country: Type.String(),
  countryName: Type.String(),
  fetchedAt: IsoDateTime,
  prices: Type.Array(PumpPrice),
  attribution: Type.Object({ label: Type.String(), url: Type.String() }),
});
export type PumpPrices = Static<typeof PumpPrices>;

/** A country prices are published for, and its grades — what Settings and onboarding pick from. */
export const PumpCountry = Type.Object({
  code: Type.String(),
  name: Type.String(),
  grades: Type.Array(Type.String()),
});
export type PumpCountry = Static<typeof PumpCountry>;

export const PumpCountryParam = Type.Object({
  country: Type.String({ pattern: '^[A-Za-z]{2}$' }),
});
