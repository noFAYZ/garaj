import { describe, expect, it } from 'vitest';
import type {
  CostTrends,
  Dashboard,
  Expense,
  MaintenancePlan,
  Vehicle,
  VehicleActivity,
  VehicleEvent,
  VehicleHealth,
  VehicleParts,
} from '@vehicle-os/contracts';
import type { PendingWrite, SentWrite } from './offline';
import {
  overlayActivity,
  overlayDashboard,
  overlayEvent,
  overlayEvents,
  overlayFor,
  overlayHealth,
  overlayLedger,
  overlayParts,
  overlayTrends,
  overlayUnread,
  overlayValuations,
  overlayVehicle,
  overlayVehicles,
  type Write,
} from './overlay';

/**
 * What the phone shows between saving an entry and the server answering for it. These are the
 * rules a person checks with their eyes at a pump with no signal, so they are pinned here.
 */

const V = '0190a000-0000-7000-8000-000000000001';
const E1 = '0190a000-0000-7000-8000-0000000000e1';
const E2 = '0190a000-0000-7000-8000-0000000000e2';
const PLAN = '0190a000-0000-7000-8000-0000000000p1';
const NOW = new Date('2026-12-06T12:00:00.000Z');
const READ_AT = Date.parse('2026-12-06T10:00:00.000Z');

let n = 0;
function queued<T extends Omit<PendingWrite, 'id' | 'queuedAt'>>(
  write: T,
  extra: Partial<PendingWrite> = {},
): Write {
  n += 1;
  return {
    ...write,
    id: `w${n}`,
    queuedAt: Date.parse('2026-12-06T11:00:00.000Z'),
    ...extra,
  } as Write;
}
const sent = (write: Write, sentAt: number): SentWrite => ({ ...(write as PendingWrite), sentAt });

const fillUp = (id: string, overrides: Record<string, unknown> = {}) =>
  queued({
    kind: 'event',
    vehicleId: V,
    body: {
      id,
      eventType: 'FUEL',
      title: 'Fuel',
      occurredAt: '2026-12-06T08:30:00.000Z',
      description: '42.5 L full tank',
      odometer: 50_420,
      odometerUnit: 'KM',
      costAmountMinor: 9_000,
      costCurrency: 'EUR',
      ...overrides,
    },
  } as Omit<PendingWrite, 'id' | 'queuedAt'>);

function serverEvent(
  id: string,
  occurredAt: string,
  extra: Partial<VehicleEvent> = {},
): VehicleEvent {
  return {
    id,
    vehicleId: V,
    eventType: 'NOTE',
    title: 'Server entry',
    description: null,
    occurredAt,
    odometer: null,
    odometerUnit: null,
    engineHours: null,
    cost: null,
    provider: null,
    trip: null,
    location: null,
    route: null,
    source: 'USER',
    createdBy: null,
    createdAt: occurredAt,
    updatedAt: occurredAt,
    ...extra,
  };
}

function vehicle(extra: Partial<Vehicle> = {}): Vehicle {
  return {
    id: V,
    garageId: 'g1',
    vehicleType: 'CAR',
    status: 'ACTIVE',
    nickname: null,
    make: 'Toyota',
    model: 'Tacoma',
    variant: null,
    year: 2021,
    color: null,
    displayName: '2021 Toyota Tacoma',
    identificationNumber: null,
    registrationIdentifier: null,
    purchaseDate: null,
    purchasePrice: null,
    currentOdometer: 50_000,
    odometerUnit: 'KM',
    currentEngineHours: null,
    primaryPhoto: null,
    specs: {} as Vehicle['specs'],
    capabilities: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

describe('the logbook', () => {
  it('slots a queued entry in by when it happened, not on top', () => {
    const events = [
      serverEvent(E2, '2026-12-06T09:00:00.000Z'),
      serverEvent('old', '2026-12-01T09:00:00.000Z'),
    ];
    const shown = overlayEvents(events, [fillUp(E1)], V, READ_AT);
    expect(shown.map((event) => event.id)).toEqual([E2, E1, 'old']);
    expect('local' in shown[1]!).toBe(true);
  });

  it('lets the server copy replace the queued one in place, never both', () => {
    const write = fillUp(E1);
    const events = [serverEvent(E1, '2026-12-06T08:30:00.000Z', { eventType: 'FUEL' })];
    const shown = overlayEvents(events, [write], V, READ_AT);
    expect(shown).toHaveLength(1);
    expect('local' in shown[0]!).toBe(false);
  });

  it('drops a sent entry once a read newer than the send has it', () => {
    const write = sent(fillUp(E1), READ_AT - 1);
    expect(overlayEvents([], [write], V, READ_AT)).toHaveLength(0);
    // Sent after the read: the server's copy is not in this data yet, so the queued one stays.
    expect(overlayEvents([], [sent(fillUp(E1), READ_AT + 1)], V, READ_AT)).toHaveLength(1);
  });

  it('hides a deleted entry and applies a correction', () => {
    const events = [
      serverEvent(E1, '2026-12-05T09:00:00.000Z'),
      serverEvent(E2, '2026-12-04T09:00:00.000Z'),
    ];
    const writes = [
      queued({ kind: 'event-delete', vehicleId: V, eventId: E1 }),
      queued({ kind: 'event-update', vehicleId: V, eventId: E2, body: { title: 'Fixed' } }),
    ];
    const shown = overlayEvents(events, writes, V, READ_AT);
    expect(shown.map((event) => [event.id, event.title])).toEqual([[E2, 'Fixed']]);
  });

  it('keeps an entry whose delete the server refused', () => {
    const events = [serverEvent(E1, '2026-12-05T09:00:00.000Z')];
    const refused = queued(
      { kind: 'event-delete', vehicleId: V, eventId: E1 },
      { error: 'Not allowed' },
    );
    expect(overlayEvents(events, [refused], V, READ_AT)).toHaveLength(1);
  });

  it('opens an entry that has not reached the server, and not one that was deleted', () => {
    expect(overlayEvent(undefined, [fillUp(E1)], V, E1, READ_AT)?.title).toBe('Fuel');
    const deleted = [fillUp(E1), queued({ kind: 'event-delete', vehicleId: V, eventId: E1 })];
    expect(overlayEvent(undefined, deleted, V, E1, READ_AT)).toBeUndefined();
  });
});

describe('money', () => {
  it('files a queued fill-up as the fuel expense the server will, litres read off the note', () => {
    const [row] = overlayLedger([], [fillUp(E1)], V, READ_AT) as Expense[];
    expect(row).toMatchObject({
      eventId: E1,
      category: 'FUEL',
      amount: { amountMinor: 9_000, currency: 'EUR' },
      quantity: '42.5',
      quantityUnit: 'LITER',
      isFullTank: true,
    });
  });

  it('takes a deleted entry’s cost out of the ledger', () => {
    const rows = [
      {
        id: 'x1',
        vehicleId: V,
        eventId: E1,
        amount: { amountMinor: 500, currency: 'EUR' },
        occurredAt: '2026-12-01T00:00:00.000Z',
      },
    ] as Expense[];
    const writes = [queued({ kind: 'event-delete', vehicleId: V, eventId: E1 })];
    expect(overlayLedger(rows, writes, V, READ_AT)).toHaveLength(0);
  });

  it('measures a queued fill against the last reading, as the server will, and adds its cost', () => {
    const trends: CostTrends = {
      currency: 'EUR',
      distanceUnit: 'KM',
      efficiency: [
        {
          fuelType: null,
          unit: 'LITER',
          points: [
            {
              occurredAt: '2026-11-20T08:00:00.000Z',
              distanceCovered: 500,
              quantity: 40,
              per100Km: 8,
              distancePerUnit: 12.5,
            },
          ],
        },
      ],
      ownership: [
        { month: '2026-11', spentMinor: 7_000, cumulativeMinor: 7_000 },
        { month: '2026-12', spentMinor: 0, cumulativeMinor: 7_000 },
      ],
      distancePerYear: [],
    };
    // The fill that closed the server's last point, as the cached ledger holds it.
    const rows = [
      {
        id: 'x1',
        vehicleId: V,
        eventId: null,
        category: 'FUEL',
        amount: { amountMinor: 7_000, currency: 'EUR' },
        occurredAt: '2026-11-20T08:00:00.000Z',
        odometer: 50_000,
        odometerUnit: 'KM',
        fuelType: null,
        quantity: '40',
        quantityUnit: 'LITER',
        isFullTank: true,
      },
    ] as Expense[];

    const shown = overlayTrends(trends, [fillUp(E1)], V, READ_AT, {
      ledger: () => ({ rows, at: READ_AT }),
    });

    expect(shown.efficiency[0]?.points).toHaveLength(2);
    expect(shown.efficiency[0]?.points[1]).toEqual({
      occurredAt: '2026-12-06T08:30:00.000Z',
      distanceCovered: 420,
      quantity: 42.5,
      per100Km: 10.12,
      distancePerUnit: 9.88,
    });
    expect(shown.ownership).toEqual([
      { month: '2026-11', spentMinor: 7_000, cumulativeMinor: 7_000 },
      { month: '2026-12', spentMinor: 9_000, cumulativeMinor: 16_000 },
    ]);
    // Nothing queued: the server's own answer, untouched.
    expect(overlayTrends(trends, [], V, READ_AT)).toBe(trends);
  });

  it('adds a queued reading’s distance to its year, and nothing for a gap it cannot see', () => {
    const trends: CostTrends = {
      currency: 'EUR',
      distanceUnit: 'KM',
      efficiency: [],
      ownership: [],
      distancePerYear: [{ year: 2026, distance: 5_000, distanceUnit: 'KM' }],
    };
    const readings = [{ occurredAt: '2026-11-20T08:00:00.000Z', odometer: 50_000 }];

    const shown = overlayTrends(trends, [fillUp(E1)], V, READ_AT, {
      readings: () => ({ rows: readings, at: READ_AT }),
    });
    expect(shown.distancePerYear).toEqual([{ year: 2026, distance: 5_420, distanceUnit: 'KM' }]);

    // No earlier reading cached: the server's figure stands.
    const blind = overlayTrends(trends, [fillUp(E1)], V, READ_AT, {
      readings: () => ({ rows: [], at: READ_AT }),
    });
    expect(blind.distancePerYear).toEqual(trends.distancePerYear);
  });

  it('works the change since purchase from a price changed here', () => {
    const summary = {
      vehicleId: V,
      purchasePrice: { amountMinor: 2_000_000, currency: 'EUR' },
      currentValue: { amountMinor: 1_500_000, currency: 'EUR' },
      currentValueDate: '2026-11-01',
      changeSincePurchase: { amountMinor: -500_000, currency: 'EUR' },
      changePercent: -25,
      history: [],
    };
    const edit = queued({
      kind: 'vehicle-update',
      vehicleId: V,
      body: { purchasePriceAmountMinor: 2_500_000, purchasePriceCurrency: 'EUR' },
    });

    const shown = overlayValuations(summary, [edit], V, READ_AT, { vehicle: () => vehicle() });

    expect(shown.purchasePrice).toEqual({ amountMinor: 2_500_000, currency: 'EUR' });
    expect(shown.changeSincePurchase).toEqual({ amountMinor: -1_000_000, currency: 'EUR' });
    expect(shown.changePercent).toBe(-40);
    expect(overlayValuations(summary, [], V, READ_AT)).toBe(summary);
  });

  it('leaves entries before the window out of a windowed ledger', () => {
    const write = fillUp(E1, { occurredAt: '2026-01-01T00:00:00.000Z' });
    expect(overlayLedger([], [write], V, READ_AT, '2026-06-01')).toHaveLength(0);
  });

  it('adds the month’s spend and the day on Home’s chart, in the chart’s currency only', () => {
    const dashboard = {
      summary: {
        vehicles: 1,
        garages: 1,
        totalValue: null,
        ownershipCost: null,
        averageHealth: null,
        worstVehicle: null,
        spentThisMonth: { amountMinor: 1_000, currency: 'EUR' },
        spentLastMonth: null,
        spending: {
          currency: 'EUR',
          days: [{ day: '2026-12-01', amountMinor: 1_000 }],
          months: [{ month: '2026-12', amountMinor: 1_000 }],
        },
      },
      vehicleSpend: { [V]: { amountMinor: 1_000, currency: 'EUR' } },
      attention: {
        maintenance: [],
        documents: [],
        overdueTasks: 0,
        tasksDueToday: 0,
        recalls: [],
        total: 0,
      },
      recentActivity: [],
      briefing: [],
    } as Dashboard;
    const writes = [fillUp(E1), fillUp(E2, { costCurrency: 'USD' })];
    const shown = overlayDashboard(dashboard, writes, READ_AT, { now: NOW });
    expect(shown.summary.spentThisMonth).toEqual({ amountMinor: 10_000, currency: 'EUR' });
    expect(shown.summary.spending?.days).toEqual([
      { day: '2026-12-01', amountMinor: 1_000 },
      { day: '2026-12-06', amountMinor: 9_000 },
    ]);
    expect(shown.vehicleSpend[V]).toEqual({ amountMinor: 10_000, currency: 'EUR' });
    expect(shown.recentActivity.map((item) => item.id)).toEqual(expect.arrayContaining([E1, E2]));
  });
});

describe('vehicles', () => {
  it('raises the odometer to a queued reading in the vehicle’s unit, and ignores other units', () => {
    expect(overlayVehicle(vehicle(), [fillUp(E1)], V, READ_AT)?.currentOdometer).toBe(50_420);
    const miles = fillUp(E1, { odometer: 99_999, odometerUnit: 'MI' });
    expect(overlayVehicle(vehicle(), [miles], V, READ_AT)?.currentOdometer).toBe(50_000);
  });

  it('draws a vehicle added offline, and takes an archived one off the list', () => {
    const NEW = '0190a000-0000-7000-8000-0000000000v2';
    const writes = [
      queued({
        kind: 'vehicle-create',
        body: { id: NEW, garageId: 'g1', vehicleType: 'MOTORCYCLE', make: 'Honda' },
      }),
      queued({ kind: 'vehicle-archive', vehicleId: V }),
    ];
    const page = overlayVehicles(
      { data: [vehicle()], pagination: { nextCursor: null, hasMore: false } },
      writes,
      READ_AT,
    );
    expect(page.data.map((item) => [item.id, item.displayName])).toEqual([[NEW, 'Honda']]);
    expect(overlayVehicle(undefined, writes, NEW, READ_AT)?.vehicleType).toBe('MOTORCYCLE');
  });
});

describe('reminders', () => {
  const overdue: MaintenancePlan = {
    id: PLAN,
    vehicleId: V,
    title: 'Oil change',
    description: null,
    priority: 'MEDIUM',
    intervalDistance: 10_000,
    intervalDistanceUnit: 'KM',
    intervalMonths: 12,
    intervalEngineHours: null,
    lastPerformedAt: '2025-06-01T00:00:00.000Z',
    lastPerformedOdometer: 38_000,
    lastPerformedEngineHours: null,
    nextDueDate: '2026-06-01',
    nextDueOdometer: 48_000,
    nextDueEngineHours: null,
    status: 'OVERDUE',
    trigger: 'DISTANCE',
    daysRemaining: -188,
    distanceRemaining: -2_000,
    engineHoursRemaining: null,
    isActive: true,
    createdAt: '2025-06-01T00:00:00.000Z',
    updatedAt: '2025-06-01T00:00:00.000Z',
  };

  it('restarts a schedule’s clock when its service is logged here', () => {
    const activity: VehicleActivity = {
      planned: [{ kind: 'SCHEDULE', schedule: overdue }],
      done: { data: [], pagination: { nextCursor: null, hasMore: false } },
    };
    const done = queued({
      kind: 'maintenance',
      vehicleId: V,
      planId: PLAN,
      body: {
        id: 'r1',
        performedAt: '2026-12-06T08:00:00.000Z',
        odometer: 50_100,
        odometerUnit: 'KM',
      },
    });
    const shown = overlayActivity(
      activity,
      [done],
      V,
      READ_AT,
      {},
      { vehicle: () => vehicle(), now: NOW },
    );
    const schedule = shown.planned[0]!;
    expect(schedule.kind === 'SCHEDULE' && schedule.schedule.status).toBe('OK');
    expect(schedule.kind === 'SCHEDULE' && schedule.schedule.nextDueOdometer).toBe(60_100);
    // The service itself is in the logbook, titled after its schedule.
    expect(shown.done.data[0]?.title).toBe('Oil change');
  });

  it('takes a service done here off the health score, and keeps the server’s other parts', () => {
    const activity: VehicleActivity = {
      planned: [{ kind: 'SCHEDULE', schedule: overdue }],
      done: { data: [], pagination: { nextCursor: null, hasMore: false } },
    };
    const health: VehicleHealth = {
      vehicleId: V,
      overall: 83,
      categories: [
        { category: 'MAINTENANCE', score: 75, basis: '1 schedule.' },
        { category: 'TASKS', score: null, basis: 'No open tasks.' },
        { category: 'CONDITION', score: null, basis: 'Nothing assessed in the last year.' },
        { category: 'DOCUMENTATION', score: 90, basis: '1 document with an expiry.' },
      ],
      factors: [
        { category: 'MAINTENANCE', label: 'Oil change', detail: 'Overdue.', penalty: 25 },
        {
          category: 'DOCUMENTATION',
          label: 'Insurance',
          detail: 'Expires in 20 days.',
          penalty: 10,
        },
      ],
      summary: 'Oil change: Overdue and 1 other item.',
      calculatedAt: '2026-12-06T10:00:00.000Z',
    };
    const done = queued({
      kind: 'maintenance',
      vehicleId: V,
      planId: PLAN,
      body: {
        id: 'r2',
        performedAt: '2026-12-06T08:00:00.000Z',
        odometer: 50_100,
        odometerUnit: 'KM',
      },
    });
    const context = {
      activity: () => ({ data: activity, at: READ_AT }),
      vehicle: () => vehicle(),
      now: NOW,
    };

    const shown = overlayHealth(health, [done], V, context);

    expect(shown.overall).toBe(95);
    expect(shown.categories[0]).toEqual({
      category: 'MAINTENANCE',
      score: 100,
      basis: '1 schedule.',
    });
    expect(shown.factors).toEqual([health.factors[1]]);
    expect(shown.summary).toBe('Insurance: Expires in 20 days.');
    expect(overlayHealth(health, [], V, context)).toBe(health);
  });
});

describe('parts and notices', () => {
  it('shows queued lines and hides a removed one', () => {
    const parts: VehicleParts = {
      data: [
        {
          id: 'p1',
          vehicleId: V,
          eventId: null,
          position: 'Engine oil',
          action: 'REPLACED',
          brand: null,
          name: null,
          spec: null,
          partNumber: null,
          quantity: null,
          unit: null,
          cost: null,
          fittedAt: '2026-11-01T00:00:00.000Z',
          odometer: null,
          odometerUnit: null,
          warrantyUntil: null,
          notes: null,
          createdAt: '2026-11-01T00:00:00.000Z',
        },
      ],
      products: [],
    };
    const writes = [
      queued({ kind: 'part-remove', vehicleId: V, partId: 'p1' }),
      queued({
        kind: 'part-record',
        vehicleId: V,
        body: { parts: [{ id: 'p2', position: 'Wipers' }] },
      } as Omit<PendingWrite, 'id' | 'queuedAt'>),
    ];
    expect(overlayParts(parts, writes, V, READ_AT).data.map((part) => part.id)).toEqual(['p2']);
  });

  it('reads every notice at once', () => {
    expect(
      overlayUnread(
        { unread: 4 },
        [queued({ kind: 'notification-read', notificationId: null })],
        READ_AT,
      ),
    ).toEqual({ unread: 0 });
  });
});

describe('overlayFor', () => {
  it('hands back the very same data when no write touches it', () => {
    const data = { data: [vehicle()], pagination: { nextCursor: null, hasMore: false } };
    const unrelated = [queued({ kind: 'profile-update', body: { name: 'Sam' } })];
    expect(overlayFor(['vehicles', {}], data, unrelated, READ_AT)).toBe(data);
    expect(overlayFor(['vehicles', V, 'photos'], data, [fillUp(E1)], READ_AT)).toBe(data);
  });
});
